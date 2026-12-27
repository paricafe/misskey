/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as mfm from 'mfm-js';
import type * as Misskey from 'misskey-js';
import { recordTelemetryCounter } from './telemetry/index.js';

export const TIMELINE_SNAPSHOT_DB_NAME = 'mk-timeline-snapshots-v1';
export const TIMELINE_SNAPSHOT_STORE_NAME = 'snapshots';
export const TIMELINE_SNAPSHOT_SCHEMA_VERSION = 1;
export const TIMELINE_SNAPSHOT_MFM_VERSION = '0.28.0';
export const TIMELINE_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
export const TIMELINE_SNAPSHOT_MAX_FUTURE_SKEW_MS = 60 * 1000;
export const TIMELINE_SNAPSHOT_MAX_NOTES = 15;
export const TIMELINE_SNAPSHOT_CATCHUP_LIMIT = 16;
export const TIMELINE_SNAPSHOT_MAX_FEEDS_PER_ACCOUNT = 2;
export const TIMELINE_SNAPSHOT_MAX_TOTAL_RECORDS = 6;
export const TIMELINE_SNAPSHOT_MAX_BYTES = 120 * 1024;
export const TIMELINE_SNAPSHOT_MAX_MFM_TEXT_LEN = 4096;
export const TIMELINE_SNAPSHOT_MAX_MFM_NODES = 512;
export const TIMELINE_SNAPSHOT_MAX_MFM_DEPTH = 16;
export const TIMELINE_SNAPSHOT_SAVE_DEBOUNCE_MS = 2500;

const MAX_RAW_BASELINES_PER_SCOPE = 256;
const VISIBILITY_EPOCH_KEY_PREFIX = 'mk_tl_snap_vis:';
const GLOBAL_VISIBILITY_EPOCH_KEY = 'mk_tl_snap_vis_all';
const ELIGIBLE_LIST_KEY_RE = /^list:[A-Za-z0-9_-]+$/;
const SAFE_RELATIVE_URL_RE = /^[/?#]/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

const VALID_MFM_NODE_TYPES = new Set<string>([
	'text',
	'plain',
	'bold',
	'small',
	'italic',
	'strike',
	'quote',
	'center',
	'fn',
	'blockCode',
	'inlineCode',
	'mathBlock',
	'mathInline',
	'mention',
	'hashtag',
	'url',
	'link',
	'emojiCode',
	'unicodeEmoji',
	'search',
]);

export const TIMELINE_VISIBILITY_MUTATION_ENDPOINTS: ReadonlySet<string> = new Set([
	'mute/create',
	'mute/delete',
	'renote-mute/create',
	'renote-mute/delete',
	'blocking/create',
	'blocking/delete',
	'following/create',
	'following/delete',
	'followers/invalidate',
	'users/lists/push',
	'users/lists/pull',
	'users/lists/delete',
	'antennas/update',
	'antennas/delete',
	'channels/follow',
	'channels/unfollow',
	'channels/mute/create',
	'channels/mute/delete',
]);

export const I_UPDATE_TIMELINE_VISIBILITY_FIELDS = [
	'mutedWords',
	'hardMutedWords',
	'mutedInstances',
	'injectFeaturedNote',
	'makeNotesFollowersOnlyBefore',
	'makeNotesHiddenBefore',
] as const;

export function isTimelineVisibilityMutatingEndpoint(
	endpoint: string,
	params?: Record<string, unknown> | null,
): boolean {
	if (TIMELINE_VISIBILITY_MUTATION_ENDPOINTS.has(endpoint)) return true;
	if (endpoint === 'i/update' && params != null) {
		return I_UPDATE_TIMELINE_VISIBILITY_FIELDS.some((field) => params[field] !== undefined);
	}
	return false;
}

export type PersistedMfmAstEntry = {
	mode: 'full' | 'simple';
	text: string;
	ast: mfm.MfmNode[];
};

export type TimelineSnapshotScope = {
	host: string;
	accountId: string | null;
	accountScope: string;
	generation: number;
	visibilityEpoch: number;
};

export type TimelineSnapshotRecord<T extends { id: string } = Misskey.entities.Note> = {
	storageKey: string;
	schemaVersion: number;
	mfmVersion: string;
	host: string;
	accountId: string | null;
	accountScope: string;
	feedKey: string;
	filterSig: string;
	savedAt: number;
	visibilityEpoch?: number;
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	notes: T[];
	mfmAsts: PersistedMfmAstEntry[];
};

export type StagedGapPage<T extends { id: string }> = {
	items: T[];
	ceilingId: string;
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
};

export type ReconcileCatchUpResult<T extends { id: string }> = {
	kind: 'empty' | 'overlap' | 'gap';
	items: T[];
	aheadQueue: T[];
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	resetCursor: boolean;
	stagedGapPage: StagedGapPage<T> | null;
	snapshotWindow?: {
		items: T[];
		canFetchOlder: boolean;
		rawOldestCursor: string | null;
	} | null;
};

type RawReactionBaseline = {
	myReaction: string | null | undefined;
	reactions: Record<string, number>;
	reactionCount: number | undefined;
	reactionEmojis: Record<string, string> | undefined;
};

type PendingSaveEntry = {
	storageKey: string;
	scope: TimelineSnapshotScope;
	feedKey: string;
	filterSig: string;
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	notes: Misskey.entities.Note[];
	mfmAsts: PersistedMfmAstEntry[];
	useRecordedBaselines: boolean;
	isSigningOut?: () => boolean;
	timerId: number | null;
	dueAt: number;
};

let sessionGeneration = 0;
let globalVisibilityFloor = 0;
let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let cachedDbFactory: IDBFactory | null = null;
let resolvedSnapshotDb: IDBDatabase | null = null;
const pendingSaves = new Map<string, PendingSaveEntry>();
const rawBaselinesByScope = new Map<string, Map<string, RawReactionBaseline>>();
const visibilityEpochByScope = new Map<string, number>();
const purgeListeners = new Set<(accountScope: string | null) => void>();
let flushListenersBound = false;
let storageListenerBound = false;

function readStoredEpoch(key: string): number {
	if (typeof window === 'undefined') return 0;
	try {
		const raw = window.localStorage?.getItem(key);
		if (!raw) return 0;
		const parsed = Number.parseInt(raw, 10);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
	} catch {
		return 0;
	}
}

function getTimelineSnapshotVisibilityEpoch(accountScope: string): number {
	return Math.max(
		globalVisibilityFloor,
		readStoredEpoch(GLOBAL_VISIBILITY_EPOCH_KEY),
		visibilityEpochByScope.get(accountScope) ?? 0,
		readStoredEpoch(`${VISIBILITY_EPOCH_KEY_PREFIX}${accountScope}`),
	);
}

function bumpVisibilityEpoch(accountScope: string | null): void {
	if (accountScope != null) {
		const next = getTimelineSnapshotVisibilityEpoch(accountScope) + 1;
		visibilityEpochByScope.set(accountScope, next);
		try {
			window.localStorage?.setItem(`${VISIBILITY_EPOCH_KEY_PREFIX}${accountScope}`, String(next));
		} catch {
		}
		return;
	}
	let maxEpoch = Math.max(globalVisibilityFloor, readStoredEpoch(GLOBAL_VISIBILITY_EPOCH_KEY));
	for (const epoch of visibilityEpochByScope.values()) {
		if (epoch > maxEpoch) maxEpoch = epoch;
	}
	if (typeof window !== 'undefined') {
		try {
			const storage = window.localStorage;
			if (storage) {
				for (let i = 0; i < storage.length; i++) {
					const key = storage.key(i);
					if (key && key.startsWith(VISIBILITY_EPOCH_KEY_PREFIX)) {
						const epoch = readStoredEpoch(key);
						if (epoch > maxEpoch) maxEpoch = epoch;
					}
				}
			}
		} catch {
		}
	}
	const next = maxEpoch + 1;
	globalVisibilityFloor = next;
	try {
		window.localStorage?.setItem(GLOBAL_VISIBILITY_EPOCH_KEY, String(next));
	} catch {
	}
}

function notifyPurgeListeners(accountScope: string | null): void {
	for (const listener of [...purgeListeners]) {
		listener(accountScope);
	}
}

function ensureStorageListener(): void {
	if (storageListenerBound || typeof window === 'undefined') return;
	storageListenerBound = true;
	window.addEventListener('storage', (ev) => {
		const key = ev.key;
		if (!key) return;
		if (key === GLOBAL_VISIBILITY_EPOCH_KEY) {
			const stored = readStoredEpoch(key);
			if (stored > globalVisibilityFloor) globalVisibilityFloor = stored;
			notifyPurgeListeners(null);
			return;
		}
		if (key.startsWith(VISIBILITY_EPOCH_KEY_PREFIX)) {
			const accountScope = key.slice(VISIBILITY_EPOCH_KEY_PREFIX.length);
			const stored = readStoredEpoch(key);
			if (stored > (visibilityEpochByScope.get(accountScope) ?? 0)) {
				visibilityEpochByScope.set(accountScope, stored);
			}
			cancelPendingSavesMatching((entry) => entry.scope.accountScope === accountScope);
			notifyPurgeListeners(accountScope);
		}
	});
}

export function registerTimelineSnapshotPurgeListener(
	listener: (accountScope: string | null) => void,
): () => void {
	ensureStorageListener();
	purgeListeners.add(listener);
	return () => {
		purgeListeners.delete(listener);
	};
}

function readStoredCurrentAccountId(): string | null {
	if (typeof window === 'undefined') return null;
	try {
		const raw = window.localStorage?.getItem('account');
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		if (parsed && typeof parsed === 'object' && 'id' in parsed && typeof (parsed as { id?: unknown }).id === 'string') {
			const id = (parsed as { id: string }).id;
			return id.length > 0 ? id : null;
		}
	} catch {
		return null;
	}
	return null;
}

export function canUseTimelineSnapshotStorage(): boolean {
	return typeof window !== 'undefined' && window.indexedDB != null && typeof window.indexedDB.open === 'function';
}

export function isEligibleTimelineSnapshotFeed(feedKey: string, signedIn: boolean): boolean {
	if (signedIn) {
		return feedKey === 'home'
			|| feedKey === 'local'
			|| feedKey === 'social'
			|| feedKey === 'hybrid'
			|| ELIGIBLE_LIST_KEY_RE.test(feedKey);
	}
	return feedKey === 'local';
}

export function buildTimelineSnapshotAccountScope(host: string, accountId: string | null): string {
	return `${host}/${accountId ?? 'guest'}`;
}

export function buildTimelineSnapshotStorageKey(
	accountScope: string,
	feedKey: string,
	filterSig: string,
): string {
	return `${accountScope}|${feedKey}|${filterSig}`;
}

export function captureTimelineSnapshotScope(host: string, accountId: string | null): TimelineSnapshotScope {
	const accountScope = buildTimelineSnapshotAccountScope(host, accountId);
	return {
		host,
		accountId,
		accountScope,
		generation: sessionGeneration,
		visibilityEpoch: getTimelineSnapshotVisibilityEpoch(accountScope),
	};
}

export function isTimelineSnapshotScopeCurrent(
	scope: TimelineSnapshotScope,
	isSigningOut?: () => boolean,
): boolean {
	if (isSigningOut?.()) return false;
	if (scope.generation !== sessionGeneration) return false;
	if (getTimelineSnapshotVisibilityEpoch(scope.accountScope) !== scope.visibilityEpoch) return false;
	return readStoredCurrentAccountId() === scope.accountId;
}

function cancelPendingSavesMatching(predicate: (entry: PendingSaveEntry) => boolean): void {
	for (const [key, entry] of [...pendingSaves.entries()]) {
		if (!predicate(entry)) continue;
		if (entry.timerId !== null) {
			window.clearTimeout(entry.timerId);
			entry.timerId = null;
		}
		pendingSaves.delete(key);
	}
}

export function invalidateTimelineSnapshotSession(): void {
	sessionGeneration += 1;
	cancelPendingSavesMatching(() => true);
}

function clonePlainObject<T>(value: T): T {
	if (typeof globalThis.structuredClone === 'function') {
		try {
			return globalThis.structuredClone(value);
		} catch {
		}
	}
	return JSON.parse(JSON.stringify(value)) as T;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function isSafeMfmUrl(rawUrl: unknown): boolean {
	if (typeof rawUrl !== 'string' || rawUrl.length === 0) return false;
	const trimmed = rawUrl.trim();
	if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return false;
	if (SAFE_RELATIVE_URL_RE.test(trimmed)) return true;
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
	} catch {
		return false;
	}
}

function validateMfmNodeList(
	nodes: unknown,
	depth: number,
	counter: { count: number },
): boolean {
	if (!Array.isArray(nodes) || depth > TIMELINE_SNAPSHOT_MAX_MFM_DEPTH) return false;
	for (let i = 0; i < nodes.length; i++) {
		counter.count += 1;
		if (counter.count > TIMELINE_SNAPSHOT_MAX_MFM_NODES) return false;
		const node = nodes[i];
		if (!isPlainRecord(node) || typeof node.type !== 'string' || !VALID_MFM_NODE_TYPES.has(node.type)) {
			return false;
		}
		switch (node.type) {
			case 'text':
				if (!isPlainRecord(node.props) || typeof node.props.text !== 'string') return false;
				break;
			case 'url':
			case 'link':
				if (!isPlainRecord(node.props) || !isSafeMfmUrl(node.props.url)) return false;
				if (node.type === 'link' && node.children !== undefined && !validateMfmNodeList(node.children, depth + 1, counter)) {
					return false;
				}
				break;
			case 'fn':
				if (!isPlainRecord(node.props) || typeof node.props.name !== 'string' || !isPlainRecord(node.props.args)) {
					return false;
				}
				if (!validateMfmNodeList(node.children, depth + 1, counter)) return false;
				break;
			case 'mention':
				if (!isPlainRecord(node.props) || typeof node.props.username !== 'string' || typeof node.props.acct !== 'string') {
					return false;
				}
				break;
			case 'hashtag':
				if (!isPlainRecord(node.props) || typeof node.props.hashtag !== 'string') return false;
				break;
			case 'emojiCode':
				if (!isPlainRecord(node.props) || typeof node.props.name !== 'string') return false;
				break;
			case 'unicodeEmoji':
				if (!isPlainRecord(node.props) || typeof node.props.emoji !== 'string') return false;
				break;
			case 'blockCode':
			case 'inlineCode':
				if (!isPlainRecord(node.props) || typeof node.props.code !== 'string') return false;
				break;
			case 'mathBlock':
			case 'mathInline':
				if (!isPlainRecord(node.props) || typeof node.props.formula !== 'string') return false;
				break;
			case 'search':
				if (!isPlainRecord(node.props) || typeof node.props.query !== 'string') return false;
				break;
			default:
				if (node.children !== undefined && !validateMfmNodeList(node.children, depth + 1, counter)) {
					return false;
				}
				break;
		}
	}
	return true;
}

export function validatePersistedMfmAst(nodes: unknown): nodes is mfm.MfmNode[] {
	return validateMfmNodeList(nodes, 0, { count: 0 });
}

function sanitizePersistedMfmAstEntries(raw: unknown): PersistedMfmAstEntry[] {
	if (!Array.isArray(raw)) return [];
	const out: PersistedMfmAstEntry[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry)) continue;
		const mode = entry.mode;
		const text = entry.text;
		if ((mode !== 'full' && mode !== 'simple') || typeof text !== 'string') continue;
		if (text.length === 0 || text.length > TIMELINE_SNAPSHOT_MAX_MFM_TEXT_LEN) continue;
		if (!validatePersistedMfmAst(entry.ast)) continue;
		out.push({ mode, text, ast: entry.ast });
	}
	return out;
}

function isValidSnapshotNote(raw: unknown, depth = 0): raw is Misskey.entities.Note {
	if (depth > 2 || !isPlainRecord(raw)) return false;
	if (typeof raw.id !== 'string' || raw.id.length === 0) return false;
	if (typeof raw.createdAt !== 'string' || raw.createdAt.length === 0) return false;
	if (typeof raw.userId !== 'string' || raw.userId.length === 0) return false;
	if (raw.visibility === 'specified') return false;
	if (typeof raw.visibility !== 'string') return false;
	if (!isPlainRecord(raw.user) || typeof raw.user.id !== 'string' || typeof raw.user.username !== 'string') {
		return false;
	}
	if (!isPlainRecord(raw.reactions)) return false;
	if (typeof raw.repliesCount !== 'number' || !Number.isFinite(raw.repliesCount)) return false;
	if (typeof raw.renoteCount !== 'number' || !Number.isFinite(raw.renoteCount)) return false;
	if (raw.reply != null && !isValidSnapshotNote(raw.reply, depth + 1)) return false;
	if (raw.renote != null && !isValidSnapshotNote(raw.renote, depth + 1)) return false;
	if (raw.threadRoot != null && !isValidSnapshotNote(raw.threadRoot, depth + 1)) return false;
	return true;
}

function isDescendingNoteIds(notes: readonly { id: string }[]): boolean {
	for (let i = 1; i < notes.length; i++) {
		if (notes[i]!.id > notes[i - 1]!.id) return false;
	}
	return true;
}

function recordBaselineForNote(scopeMap: Map<string, RawReactionBaseline>, note: Misskey.entities.Note, depth = 0): void {
	if (depth > 2 || !note || typeof note.id !== 'string' || !isPlainRecord(note.reactions)) return;
	const reactions: Record<string, number> = {};
	for (const [k, v] of Object.entries(note.reactions)) {
		if (typeof v === 'number' && Number.isFinite(v)) reactions[k] = v;
	}
	const reactionEmojis = isPlainRecord(note.reactionEmojis)
		? Object.fromEntries(Object.entries(note.reactionEmojis).filter(([, v]) => typeof v === 'string')) as Record<string, string>
		: undefined;
	scopeMap.delete(note.id);
	scopeMap.set(note.id, {
		myReaction: typeof note.myReaction === 'string' || note.myReaction === null ? note.myReaction : undefined,
		reactions,
		reactionCount: typeof note.reactionCount === 'number' && Number.isFinite(note.reactionCount) ? note.reactionCount : undefined,
		reactionEmojis,
	});
	while (scopeMap.size > MAX_RAW_BASELINES_PER_SCOPE) {
		const oldest = scopeMap.keys().next().value;
		if (oldest === undefined) break;
		scopeMap.delete(oldest);
	}
	if (note.reply) recordBaselineForNote(scopeMap, note.reply, depth + 1);
	if (note.renote) recordBaselineForNote(scopeMap, note.renote, depth + 1);
	if (note.threadRoot) recordBaselineForNote(scopeMap, note.threadRoot, depth + 1);
}

export function recordRawServerNotesForSnapshot(
	accountScope: string,
	notes: readonly (Misskey.entities.Note | null | undefined)[],
): void {
	if (!accountScope || !Array.isArray(notes) || notes.length === 0) return;
	let scopeMap = rawBaselinesByScope.get(accountScope);
	if (!scopeMap) {
		scopeMap = new Map();
		rawBaselinesByScope.set(accountScope, scopeMap);
	}
	for (const note of notes) {
		if (note) recordBaselineForNote(scopeMap, note, 0);
	}
}

const TIMELINE_DISABLED_ERROR_CODES = new Set([
	'LTL_DISABLED',
	'STL_DISABLED',
	'GTL_DISABLED',
]);

export function isTimelineDisabledErrorCode(code: unknown): code is 'LTL_DISABLED' | 'STL_DISABLED' | 'GTL_DISABLED' {
	return typeof code === 'string' && TIMELINE_DISABLED_ERROR_CODES.has(code);
}

export function isRecoverableTimelineOfflineFallbackError(
	httpStatus: number | null | undefined,
	errorCode?: string | null,
): boolean {
	if (isTimelineDisabledErrorCode(errorCode)) return false;
	if (httpStatus == null || httpStatus <= 0) return true;
	if (httpStatus === 408 || httpStatus === 429) return true;
	return httpStatus >= 500;
}

export function deleteRawServerNoteBaseline(accountScope: string, noteId: string): void {
	if (!accountScope || !noteId) return;
	const scopeMap = rawBaselinesByScope.get(accountScope);
	if (!scopeMap) return;
	scopeMap.delete(noteId);
	if (scopeMap.size === 0) {
		rawBaselinesByScope.delete(accountScope);
	}
}

export function clearRawServerNoteBaselines(accountScope?: string): void {
	if (accountScope) {
		rawBaselinesByScope.delete(accountScope);
	} else {
		rawBaselinesByScope.clear();
	}
}

function sanitizeNoteForSnapshot(
	note: Misskey.entities.Note,
	scopeMap: Map<string, RawReactionBaseline> | undefined,
	depth = 0,
): Misskey.entities.Note {
	const raw = clonePlainObject(note) as Misskey.entities.Note & { _shouldInsertAd_?: boolean };
	delete raw._shouldInsertAd_;
	const baseline = scopeMap?.get(raw.id);
	if (baseline) {
		raw.reactions = { ...baseline.reactions };
		if (baseline.reactionEmojis !== undefined) {
			raw.reactionEmojis = { ...baseline.reactionEmojis };
		}
		if (baseline.myReaction !== undefined) {
			raw.myReaction = baseline.myReaction;
		}
		if (baseline.reactionCount !== undefined) {
			raw.reactionCount = baseline.reactionCount;
		}
	}
	if (depth < 2) {
		if (raw.reply) raw.reply = sanitizeNoteForSnapshot(raw.reply, scopeMap, depth + 1);
		if (raw.renote) raw.renote = sanitizeNoteForSnapshot(raw.renote, scopeMap, depth + 1);
		if (raw.threadRoot) raw.threadRoot = sanitizeNoteForSnapshot(raw.threadRoot, scopeMap, depth + 1);
	}
	return raw;
}

export function prepareNotesWindowForTimelineSnapshot(
	accountScope: string,
	notes: readonly Misskey.entities.Note[],
	maxNotes = TIMELINE_SNAPSHOT_MAX_NOTES,
	options?: { useRecordedBaselines?: boolean },
): { notes: Misskey.entities.Note[]; truncatedTail: boolean } {
	const scopeMap = options?.useRecordedBaselines === false ? undefined : rawBaselinesByScope.get(accountScope);
	const out: Misskey.entities.Note[] = [];
	let truncatedTail = false;
	for (const note of notes) {
		if (!isValidSnapshotNote(note)) continue;
		if (out.length >= maxNotes) {
			truncatedTail = true;
			break;
		}
		out.push(sanitizeNoteForSnapshot(note, scopeMap, 0));
	}
	return { notes: out, truncatedTail };
}

export function prepareNotesForTimelineSnapshot(
	accountScope: string,
	notes: readonly Misskey.entities.Note[],
	maxNotes = TIMELINE_SNAPSHOT_MAX_NOTES,
): Misskey.entities.Note[] {
	return prepareNotesWindowForTimelineSnapshot(accountScope, notes, maxNotes).notes;
}

function buildMfmAstKey(mode: 'full' | 'simple', text: string): string {
	return `${mode}:${text}`;
}

function collectAllowedMfmKeysForNote(note: Misskey.entities.Note, out: Set<string>, depth = 0): void {
	if (depth > 2 || !note) return;
	if (typeof note.cw === 'string' && note.cw.length > 0 && note.cw.length <= TIMELINE_SNAPSHOT_MAX_MFM_TEXT_LEN) {
		out.add(buildMfmAstKey('full', note.cw));
	}
	if (typeof note.text === 'string' && note.text.length > 0 && note.text.length <= TIMELINE_SNAPSHOT_MAX_MFM_TEXT_LEN) {
		out.add(buildMfmAstKey('full', note.text));
	}
	if (typeof note.user?.name === 'string' && note.user.name.length > 0 && note.user.name.length <= TIMELINE_SNAPSHOT_MAX_MFM_TEXT_LEN) {
		out.add(buildMfmAstKey('simple', note.user.name));
	}
	if (Array.isArray(note.poll?.choices)) {
		for (const choice of note.poll.choices) {
			if (typeof choice?.text === 'string' && choice.text.length > 0 && choice.text.length <= TIMELINE_SNAPSHOT_MAX_MFM_TEXT_LEN) {
				out.add(buildMfmAstKey('full', choice.text));
			}
		}
	}
	if (note.reply) collectAllowedMfmKeysForNote(note.reply, out, depth + 1);
	if (note.renote) collectAllowedMfmKeysForNote(note.renote, out, depth + 1);
	if (note.threadRoot) collectAllowedMfmKeysForNote(note.threadRoot, out, depth + 1);
}

function collectAllowedMfmKeysForNotes(notes: readonly Misskey.entities.Note[]): Set<string> {
	const allowed = new Set<string>();
	for (const note of notes) {
		collectAllowedMfmKeysForNote(note, allowed, 0);
	}
	return allowed;
}

function filterMfmAstsForNotes(
	mfmAsts: readonly PersistedMfmAstEntry[],
	notes: readonly Misskey.entities.Note[],
): PersistedMfmAstEntry[] {
	if (mfmAsts.length === 0 || notes.length === 0) return [];
	const allowed = collectAllowedMfmKeysForNotes(notes);
	return mfmAsts.filter((entry) => allowed.has(buildMfmAstKey(entry.mode, entry.text)));
}

function estimateJsonByteLength(value: unknown): number {
	const json = JSON.stringify(value);
	if (typeof TextEncoder === 'function') {
		return new TextEncoder().encode(json).byteLength;
	}
	return json.length * 2;
}

function trimSnapshotToByteLimit(record: TimelineSnapshotRecord): TimelineSnapshotRecord | null {
	const initialNotes = record.notes.slice(0, TIMELINE_SNAPSHOT_MAX_NOTES);
	let current: TimelineSnapshotRecord = {
		...record,
		notes: initialNotes,
		mfmAsts: filterMfmAstsForNotes(record.mfmAsts, initialNotes),
	};
	if (current.notes.length === 0) return null;
	if (estimateJsonByteLength(current) <= TIMELINE_SNAPSHOT_MAX_BYTES) return current;

	while (current.mfmAsts.length > 0 && estimateJsonByteLength(current) > TIMELINE_SNAPSHOT_MAX_BYTES) {
		current = { ...current, mfmAsts: current.mfmAsts.slice(0, Math.floor(current.mfmAsts.length / 2)) };
	}
	if (estimateJsonByteLength(current) <= TIMELINE_SNAPSHOT_MAX_BYTES) return current;

	while (current.notes.length > 1 && estimateJsonByteLength(current) > TIMELINE_SNAPSHOT_MAX_BYTES) {
		const nextNotes = current.notes.slice(0, current.notes.length - 1);
		current = {
			...current,
			notes: nextNotes,
			mfmAsts: filterMfmAstsForNotes(current.mfmAsts, nextNotes),
			canFetchOlder: true,
			rawOldestCursor: nextNotes.at(-1)?.id ?? null,
		};
	}
	if (estimateJsonByteLength(current) > TIMELINE_SNAPSHOT_MAX_BYTES) return null;
	return current;
}

let prewarmOpenFailed = false;
let cachedDbReportError = false;

function invalidateCachedSnapshotDb(db?: IDBDatabase | null): void {
	if (!db || resolvedSnapshotDb === db) {
		resolvedSnapshotDb = null;
	}
	cachedDbPromise = null;
	cachedDbReportError = false;
}

function openSnapshotDb(opts?: { silentError?: boolean }): Promise<IDBDatabase | null> {
	if (!canUseTimelineSnapshotStorage()) return Promise.resolve(null);
	const silentError = opts?.silentError === true;
	const factory = window.indexedDB;
	if (cachedDbPromise && cachedDbFactory === factory) {
		if (!silentError) {
			cachedDbReportError = true;
		}
		return cachedDbPromise;
	}
	resolvedSnapshotDb = null;
	cachedDbFactory = factory;
	cachedDbReportError = !silentError;
	let settledFailed = false;
	let promise: Promise<IDBDatabase | null> | null = null;
	const handleFailure = () => {
		settledFailed = true;
		const isCurrentPromise = promise !== null && cachedDbPromise === promise;
		const shouldReport = !silentError || (isCurrentPromise && cachedDbReportError);
		if (shouldReport) {
			recordTelemetryCounter('tl_snapshot_err', 'global', 1);
		} else {
			prewarmOpenFailed = true;
		}
		if (isCurrentPromise) {
			cachedDbPromise = null;
			cachedDbReportError = false;
		}
	};
	promise = new Promise<IDBDatabase | null>((resolve) => {
		try {
			const req = factory.open(TIMELINE_SNAPSHOT_DB_NAME, TIMELINE_SNAPSHOT_SCHEMA_VERSION);
			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains(TIMELINE_SNAPSHOT_STORE_NAME)) {
					db.createObjectStore(TIMELINE_SNAPSHOT_STORE_NAME, { keyPath: 'storageKey' });
				}
			};
			req.onsuccess = () => {
				const db = req.result;
				prewarmOpenFailed = false;
				if (cachedDbPromise === promise) {
					resolvedSnapshotDb = db;
				}
				const clearClosedDb = () => {
					if (resolvedSnapshotDb === db) {
						resolvedSnapshotDb = null;
					}
					if (cachedDbPromise === promise) {
						cachedDbPromise = null;
					}
				};
				db.onclose = clearClosedDb;
				db.onversionchange = () => {
					try {
						db.close();
					} catch {
					}
					clearClosedDb();
				};
				resolve(db);
			};
			req.onerror = () => {
				handleFailure();
				resolve(null);
			};
			req.onblocked = () => {
				handleFailure();
				resolve(null);
			};
		} catch {
			handleFailure();
			resolve(null);
		}
	});
	if (!settledFailed) {
		cachedDbPromise = promise;
	}
	return promise;
}

export function closeTimelineSnapshotDbForTest(): void {
	invalidateTimelineSnapshotSession();
	clearRawServerNoteBaselines();
	globalVisibilityFloor = 0;
	visibilityEpochByScope.clear();
	prewarmOpenFailed = false;
	cachedDbReportError = false;
	resolvedSnapshotDb = null;
	if (cachedDbPromise) {
		void cachedDbPromise.then((db) => {
			try {
				db?.close();
			} catch {
			}
		});
	}
	cachedDbPromise = null;
	cachedDbFactory = null;
}

function deleteKeysInStore(db: IDBDatabase, keys: string[]): Promise<void> {
	if (keys.length === 0) return Promise.resolve();
	return new Promise<void>((resolve) => {
		try {
			const tx = db.transaction(TIMELINE_SNAPSHOT_STORE_NAME, 'readwrite');
			const store = tx.objectStore(TIMELINE_SNAPSHOT_STORE_NAME);
			for (const key of keys) {
				store.delete(key);
			}
			tx.oncomplete = () => resolve();
			tx.onerror = () => resolve();
			tx.onabort = () => resolve();
		} catch {
			resolve();
		}
	});
}

function getAllRecords(db: IDBDatabase): Promise<TimelineSnapshotRecord[]> {
	return new Promise<TimelineSnapshotRecord[]>((resolve) => {
		try {
			const tx = db.transaction(TIMELINE_SNAPSHOT_STORE_NAME, 'readonly');
			const store = tx.objectStore(TIMELINE_SNAPSHOT_STORE_NAME);
			const req = store.getAll();
			req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as TimelineSnapshotRecord[]) : []);
			req.onerror = () => resolve([]);
		} catch {
			resolve([]);
		}
	});
}

function getRecordByKey(db: IDBDatabase, key: string): Promise<{ value: TimelineSnapshotRecord | undefined; staleDb: boolean }> {
	return new Promise<{ value: TimelineSnapshotRecord | undefined; staleDb: boolean }>((resolve) => {
		try {
			const tx = db.transaction(TIMELINE_SNAPSHOT_STORE_NAME, 'readonly');
			const store = tx.objectStore(TIMELINE_SNAPSHOT_STORE_NAME);
			const req = store.get(key);
			req.onsuccess = () => resolve({ value: req.result as TimelineSnapshotRecord | undefined, staleDb: false });
			req.onerror = () => {
				recordTelemetryCounter('tl_snapshot_err', 'global', 1);
				resolve({ value: undefined, staleDb: false });
			};
		} catch {
			invalidateCachedSnapshotDb(db);
			resolve({ value: undefined, staleDb: true });
		}
	});
}

export async function readTimelineSnapshot(params: {
	scope: TimelineSnapshotScope;
	feedKey: string;
	filterSig: string;
	now?: number;
	isSigningOut?: () => boolean;
}): Promise<TimelineSnapshotRecord | null> {
	const { scope, feedKey, filterSig, isSigningOut } = params;
	if (!canUseTimelineSnapshotStorage()) return null;
	if (!isEligibleTimelineSnapshotFeed(feedKey, scope.accountId !== null)) return null;
	if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return null;

	let db = await openSnapshotDb();
	if (!db || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return null;

	const storageKey = buildTimelineSnapshotStorageKey(scope.accountScope, feedKey, filterSig);
	let lookup = await getRecordByKey(db, storageKey);
	if (lookup.staleDb) {
		db = await openSnapshotDb();
		if (!db || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return null;
		lookup = await getRecordByKey(db, storageKey);
		if (lookup.staleDb) {
			recordTelemetryCounter('tl_snapshot_err', 'global', 1);
			return null;
		}
	}
	const raw = lookup.value;
	if (!raw || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return null;

	const now = params.now ?? Date.now();
	const recordVisibilityEpoch = typeof raw.visibilityEpoch === 'number' && Number.isFinite(raw.visibilityEpoch)
		? raw.visibilityEpoch
		: 0;
	const isLifecycleMiss = raw.schemaVersion !== TIMELINE_SNAPSHOT_SCHEMA_VERSION
		|| raw.mfmVersion !== TIMELINE_SNAPSHOT_MFM_VERSION
		|| recordVisibilityEpoch < scope.visibilityEpoch
		|| (typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) && now - raw.savedAt > TIMELINE_SNAPSHOT_TTL_MS);
	const invalid = isLifecycleMiss
		|| raw.storageKey !== storageKey
		|| raw.accountScope !== scope.accountScope
		|| raw.feedKey !== feedKey
		|| raw.filterSig !== filterSig
		|| typeof raw.savedAt !== 'number'
		|| !Number.isFinite(raw.savedAt)
		|| raw.savedAt > now + TIMELINE_SNAPSHOT_MAX_FUTURE_SKEW_MS
		|| !Array.isArray(raw.notes)
		|| raw.notes.length === 0
		|| raw.notes.length > TIMELINE_SNAPSHOT_MAX_NOTES
		|| !isDescendingNoteIds(raw.notes)
		|| !raw.notes.every((n) => isValidSnapshotNote(n, 0));

	if (invalid) {
		if (!isLifecycleMiss) {
			recordTelemetryCounter('tl_snapshot_err', 'global', 1);
		}
		await deleteKeysInStore(db, [storageKey]);
		return null;
	}

	const sanitized: TimelineSnapshotRecord = {
		...raw,
		mfmAsts: filterMfmAstsForNotes(sanitizePersistedMfmAstEntries(raw.mfmAsts), raw.notes),
		rawOldestCursor: typeof raw.rawOldestCursor === 'string' ? raw.rawOldestCursor : (raw.notes.at(-1)?.id ?? null),
	};
	recordTelemetryCounter('tl_snapshot_hit', 'global', 1);
	return sanitized;
}

export async function deleteTimelineSnapshotKey(params: {
	scope: TimelineSnapshotScope;
	feedKey: string;
	filterSig: string;
	isSigningOut?: () => boolean;
}): Promise<void> {
	const { scope, feedKey, filterSig, isSigningOut } = params;
	const storageKey = buildTimelineSnapshotStorageKey(scope.accountScope, feedKey, filterSig);
	cancelPendingSavesMatching((entry) => entry.storageKey === storageKey);
	if (!canUseTimelineSnapshotStorage()) return;
	if (!isEligibleTimelineSnapshotFeed(feedKey, scope.accountId !== null)) return;
	if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
	const db = await openSnapshotDb();
	if (!db || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
	await deleteKeysInStore(db, [storageKey]);
}

function buildBoundedSnapshotRecord(params: {
	scope: TimelineSnapshotScope;
	feedKey: string;
	filterSig: string;
	notes: readonly Misskey.entities.Note[];
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	mfmAsts: readonly PersistedMfmAstEntry[];
	useRecordedBaselines?: boolean;
	now?: number;
	isSigningOut?: () => boolean;
}): { storageKey: string; bounded: TimelineSnapshotRecord } | null {
	const { scope, feedKey, filterSig, isSigningOut } = params;
	if (!canUseTimelineSnapshotStorage()) return null;
	if (!isEligibleTimelineSnapshotFeed(feedKey, scope.accountId !== null)) return null;
	if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return null;

	const { notes: preparedNotes, truncatedTail } = prepareNotesWindowForTimelineSnapshot(
		scope.accountScope,
		params.notes,
		TIMELINE_SNAPSHOT_MAX_NOTES,
		{ useRecordedBaselines: params.useRecordedBaselines },
	);
	if (preparedNotes.length === 0 || !isDescendingNoteIds(preparedNotes)) return null;

	const storageKey = buildTimelineSnapshotStorageKey(scope.accountScope, feedKey, filterSig);
	const sanitizedAsts = filterMfmAstsForNotes(sanitizePersistedMfmAstEntries(params.mfmAsts), preparedNotes);
	const candidate: TimelineSnapshotRecord = {
		storageKey,
		schemaVersion: TIMELINE_SNAPSHOT_SCHEMA_VERSION,
		mfmVersion: TIMELINE_SNAPSHOT_MFM_VERSION,
		host: scope.host,
		accountId: scope.accountId,
		accountScope: scope.accountScope,
		feedKey,
		filterSig,
		savedAt: params.now ?? Date.now(),
		visibilityEpoch: scope.visibilityEpoch,
		canFetchOlder: params.canFetchOlder || truncatedTail,
		rawOldestCursor: truncatedTail
			? (preparedNotes.at(-1)?.id ?? null)
			: (params.rawOldestCursor ?? preparedNotes.at(-1)?.id ?? null),
		notes: preparedNotes,
		mfmAsts: sanitizedAsts,
	};

	const bounded = trimSnapshotToByteLimit(candidate);
	if (!bounded) return null;
	return { storageKey, bounded };
}

export async function writeTimelineSnapshot(params: {
	scope: TimelineSnapshotScope;
	feedKey: string;
	filterSig: string;
	notes: readonly Misskey.entities.Note[];
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	mfmAsts: readonly PersistedMfmAstEntry[];
	useRecordedBaselines?: boolean;
	now?: number;
	isSigningOut?: () => boolean;
}): Promise<boolean> {
	const built = buildBoundedSnapshotRecord(params);
	if (!built) return false;
	const { storageKey, bounded } = built;
	const { scope, isSigningOut } = params;

	const db = await openSnapshotDb();
	if (!db || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return false;

	const runWriteOnDb = (targetDb: IDBDatabase, allowReopenOnThrow: boolean): Promise<{ ok: boolean; staleDb: boolean }> => new Promise((resolve) => {
		if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) {
			resolve({ ok: false, staleDb: false });
			return;
		}
		let done = false;
		let abortedIntentionally = false;
		let errorRecorded = false;
		const recordWriteError = () => {
			if (errorRecorded) return;
			errorRecorded = true;
			recordTelemetryCounter('tl_snapshot_err', 'global', 1);
		};
		const finish = (ok: boolean, staleDb = false) => {
			if (done) return;
			done = true;
			resolve({ ok, staleDb });
		};
		try {
			const tx = targetDb.transaction(TIMELINE_SNAPSHOT_STORE_NAME, 'readwrite');
			const store = tx.objectStore(TIMELINE_SNAPSHOT_STORE_NAME);
			tx.oncomplete = () => finish(true);
			tx.onerror = () => {
				recordWriteError();
				finish(false);
			};
			tx.onabort = () => {
				if (!abortedIntentionally) {
					recordWriteError();
				}
				finish(false);
			};
			const getAllReq = store.getAll();
			getAllReq.onerror = () => {
				recordWriteError();
				abortedIntentionally = true;
				try {
					tx.abort();
				} catch {
				}
				finish(false);
			};
			getAllReq.onsuccess = () => {
				if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) {
					abortedIntentionally = true;
					try {
						tx.abort();
					} catch {
					}
					finish(false);
					return;
				}
				const existing = Array.isArray(getAllReq.result) ? (getAllReq.result as TimelineSnapshotRecord[]) : [];
				const others = existing.filter((rec) => rec.storageKey !== storageKey);
				const sameAccount = others.filter((rec) => rec.accountScope === scope.accountScope).sort((a, b) => a.savedAt - b.savedAt);
				const toDelete = new Set<string>();
				while (sameAccount.length >= TIMELINE_SNAPSHOT_MAX_FEEDS_PER_ACCOUNT) {
					const evicted = sameAccount.shift();
					if (evicted) toDelete.add(evicted.storageKey);
				}
				const remaining = others.filter((rec) => !toDelete.has(rec.storageKey)).sort((a, b) => a.savedAt - b.savedAt);
				while (remaining.length >= TIMELINE_SNAPSHOT_MAX_TOTAL_RECORDS) {
					const evicted = remaining.shift();
					if (evicted) toDelete.add(evicted.storageKey);
				}
				for (const key of toDelete) {
					store.delete(key);
				}
				store.put(bounded);
			};
		} catch {
			invalidateCachedSnapshotDb(targetDb);
			if (!allowReopenOnThrow) {
				recordWriteError();
			}
			finish(false, allowReopenOnThrow);
		}
	});

	const firstAttempt = await runWriteOnDb(db, true);
	if (!firstAttempt.staleDb) {
		return firstAttempt.ok;
	}
	const reopenedDb = await openSnapshotDb();
	if (!reopenedDb || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return false;
	const retryAttempt = await runWriteOnDb(reopenedDb, false);
	return retryAttempt.ok;
}

function ensureFlushListeners(): void {
	if (flushListenersBound || typeof window === 'undefined') return;
	flushListenersBound = true;
	ensureStorageListener();
	const onFlush = () => {
		flushPendingTimelineSnapshots();
	};
	window.addEventListener('pagehide', onFlush);
	window.document?.addEventListener('visibilitychange', () => {
		if (window.document.visibilityState === 'hidden') {
			onFlush();
		}
	});
}

export function scheduleTimelineSnapshotSave(params: {
	scope: TimelineSnapshotScope;
	feedKey: string;
	filterSig: string;
	notes: readonly Misskey.entities.Note[];
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	mfmAsts: readonly PersistedMfmAstEntry[];
	useRecordedBaselines?: boolean;
	debounceMs?: number;
	isSigningOut?: () => boolean;
}): void {
	if (!canUseTimelineSnapshotStorage()) return;
	if (!isEligibleTimelineSnapshotFeed(params.feedKey, params.scope.accountId !== null)) return;
	if (!isTimelineSnapshotScopeCurrent(params.scope, params.isSigningOut)) return;

	ensureFlushListeners();
	const storageKey = buildTimelineSnapshotStorageKey(params.scope.accountScope, params.feedKey, params.filterSig);
	const delayMs = params.debounceMs ?? TIMELINE_SNAPSHOT_SAVE_DEBOUNCE_MS;
	const requestedDueAt = Date.now() + delayMs;
	const truncated = params.notes.length > TIMELINE_SNAPSHOT_MAX_NOTES;
	const slicedNotes = truncated ? params.notes.slice(0, TIMELINE_SNAPSHOT_MAX_NOTES) : params.notes.slice();
	const nextCanFetchOlder = params.canFetchOlder || truncated;
	const nextRawOldestCursor = truncated ? (slicedNotes.at(-1)?.id ?? null) : params.rawOldestCursor;
	const nextMfmAsts = filterMfmAstsForNotes(params.mfmAsts, slicedNotes);
	const nextUseRecordedBaselines = params.useRecordedBaselines !== false;

	const prev = pendingSaves.get(storageKey);
	if (prev?.timerId !== null && prev?.timerId !== undefined && requestedDueAt + 10 >= prev.dueAt) {
		prev.scope = params.scope;
		prev.feedKey = params.feedKey;
		prev.filterSig = params.filterSig;
		prev.canFetchOlder = nextCanFetchOlder;
		prev.rawOldestCursor = nextRawOldestCursor;
		prev.notes = slicedNotes;
		prev.mfmAsts = nextMfmAsts;
		prev.useRecordedBaselines = nextUseRecordedBaselines;
		prev.isSigningOut = params.isSigningOut;
		return;
	}
	if (resolvedSnapshotDb === null && cachedDbPromise === null && !prewarmOpenFailed) {
		void openSnapshotDb({ silentError: true });
	}
	if (prev?.timerId !== null && prev?.timerId !== undefined) {
		window.clearTimeout(prev.timerId);
	}
	const entry: PendingSaveEntry = {
		storageKey,
		scope: params.scope,
		feedKey: params.feedKey,
		filterSig: params.filterSig,
		canFetchOlder: nextCanFetchOlder,
		rawOldestCursor: nextRawOldestCursor,
		notes: slicedNotes,
		mfmAsts: nextMfmAsts,
		useRecordedBaselines: nextUseRecordedBaselines,
		isSigningOut: params.isSigningOut,
		timerId: null,
		dueAt: requestedDueAt,
	};
	entry.timerId = window.setTimeout(() => {
		const current = pendingSaves.get(storageKey);
		if (current !== entry) return;
		pendingSaves.delete(storageKey);
		void writeTimelineSnapshot({
			scope: entry.scope,
			feedKey: entry.feedKey,
			filterSig: entry.filterSig,
			notes: entry.notes,
			canFetchOlder: entry.canFetchOlder,
			rawOldestCursor: entry.rawOldestCursor,
			mfmAsts: entry.mfmAsts,
			useRecordedBaselines: entry.useRecordedBaselines,
			isSigningOut: entry.isSigningOut,
		});
	}, delayMs);
	pendingSaves.set(storageKey, entry);
}

export function flushPendingTimelineSnapshots(): void {
	const entries = [...pendingSaves.values()];
	pendingSaves.clear();
	for (const entry of entries) {
		if (entry.timerId !== null) {
			window.clearTimeout(entry.timerId);
			entry.timerId = null;
		}
		if (!isTimelineSnapshotScopeCurrent(entry.scope, entry.isSigningOut)) continue;
		const writeParams = {
			scope: entry.scope,
			feedKey: entry.feedKey,
			filterSig: entry.filterSig,
			notes: entry.notes,
			canFetchOlder: entry.canFetchOlder,
			rawOldestCursor: entry.rawOldestCursor,
			mfmAsts: entry.mfmAsts,
			useRecordedBaselines: entry.useRecordedBaselines,
			isSigningOut: entry.isSigningOut,
		};
		if (resolvedSnapshotDb !== null) {
			const activeDb = resolvedSnapshotDb;
			const built = buildBoundedSnapshotRecord(writeParams);
			if (!built) continue;
			let flushErrorRecorded = false;
			const recordFlushError = () => {
				if (flushErrorRecorded) return;
				flushErrorRecorded = true;
				recordTelemetryCounter('tl_snapshot_err', 'global', 1);
			};
			try {
				const tx = activeDb.transaction(TIMELINE_SNAPSHOT_STORE_NAME, 'readwrite');
				tx.onerror = recordFlushError;
				tx.onabort = recordFlushError;
				tx.objectStore(TIMELINE_SNAPSHOT_STORE_NAME).put(built.bounded);
				continue;
			} catch {
				invalidateCachedSnapshotDb(activeDb);
			}
		}
		void writeTimelineSnapshot(writeParams);
	}
}

export function cancelPendingTimelineSnapshotSaves(accountScope?: string): void {
	cancelPendingSavesMatching((entry) => !accountScope || entry.scope.accountScope === accountScope);
}

export async function purgeAccountTimelineSnapshots(host: string, accountId: string | null): Promise<void> {
	const accountScope = buildTimelineSnapshotAccountScope(host, accountId);
	bumpVisibilityEpoch(accountScope);
	cancelPendingSavesMatching((entry) => entry.scope.accountScope === accountScope);
	rawBaselinesByScope.delete(accountScope);
	notifyPurgeListeners(accountScope);
	if (!canUseTimelineSnapshotStorage()) return;
	const db = await openSnapshotDb();
	if (!db) return;
	const all = await getAllRecords(db);
	const keys = all.filter((rec) => rec.accountScope === accountScope).map((rec) => rec.storageKey);
	await deleteKeysInStore(db, keys);
}

export async function clearAllTimelineSnapshots(): Promise<void> {
	sessionGeneration += 1;
	bumpVisibilityEpoch(null);
	cancelPendingSavesMatching(() => true);
	rawBaselinesByScope.clear();
	notifyPurgeListeners(null);
	if (!canUseTimelineSnapshotStorage()) return;
	const db = await openSnapshotDb();
	if (!db) return;
	await new Promise<void>((resolve) => {
		try {
			const tx = db.transaction(TIMELINE_SNAPSHOT_STORE_NAME, 'readwrite');
			tx.objectStore(TIMELINE_SNAPSHOT_STORE_NAME).clear();
			tx.oncomplete = () => resolve();
			tx.onerror = () => resolve();
			tx.onabort = () => resolve();
		} catch {
			resolve();
		}
	});
}

export function deleteTimelineSnapshotDatabase(): Promise<void> {
	sessionGeneration += 1;
	bumpVisibilityEpoch(null);
	cancelPendingSavesMatching(() => true);
	rawBaselinesByScope.clear();
	notifyPurgeListeners(null);
	resolvedSnapshotDb = null;
	if (cachedDbPromise) {
		void cachedDbPromise.then((db) => {
			try {
				db?.close();
			} catch {
			}
		});
		cachedDbPromise = null;
	}
	if (!canUseTimelineSnapshotStorage()) return Promise.resolve();
	return new Promise<void>((resolve) => {
		try {
			const req = window.indexedDB.deleteDatabase(TIMELINE_SNAPSHOT_DB_NAME);
			req.onsuccess = () => resolve();
			req.onerror = () => resolve();
			req.onblocked = () => resolve();
		} catch {
			resolve();
		}
	});
}

function newestFirstSort<T extends { id: string }>(a: T, b: T): number {
	return a.id > b.id ? -1 : a.id < b.id ? 1 : 0;
}

function dedupeNewestFirst<T extends { id: string }>(items: readonly T[]): T[] {
	const seen = new Set<string>();
	const out: T[] = [];
	for (const item of items) {
		if (seen.has(item.id)) continue;
		seen.add(item.id);
		out.push(item);
	}
	out.sort(newestFirstSort);
	return out;
}

export function reconcileTimelineSnapshotCatchUp<T extends { id: string }>(params: {
	items: readonly T[];
	aheadQueue: readonly T[];
	serverItems: readonly T[];
	rawServerCount: number;
	hydratedCeilingId?: string | null;
	hydratedIds?: ReadonlySet<string> | null;
	hadCanFetchOlder?: boolean;
	atTopAtCommit: boolean;
	maxItems?: number;
	maxQueueItems?: number;
	catchUpLimit?: number;
	mergeItem?: (fresh: T, existing: T | undefined) => T;
}): ReconcileCatchUpResult<T> {
	const maxItems = params.maxItems ?? 30;
	const maxQueueItems = params.maxQueueItems ?? 100;
	const catchUpLimit = params.catchUpLimit ?? TIMELINE_SNAPSHOT_CATCHUP_LIMIT;
	const merge = params.mergeItem ?? ((fresh: T) => fresh);

	const anchorNewestId = params.hydratedCeilingId
		?? (params.items.length > 0 ? params.items.reduce((max, item) => (item.id > max ? item.id : max), params.items[0]!.id) : null);
	const isLiveArrival = (item: T): boolean => {
		if (params.hydratedIds != null) return !params.hydratedIds.has(item.id);
		return anchorNewestId != null ? item.id > anchorNewestId : false;
	};

	const batch = dedupeNewestFirst(params.serverItems);
	if (batch.length === 0) {
		const liveVisible = dedupeNewestFirst(params.items.filter(isLiveArrival));
		const liveQueue = dedupeNewestFirst(params.aheadQueue.filter(isLiveArrival));
		return {
			kind: 'empty',
			items: liveVisible,
			aheadQueue: liveQueue,
			canFetchOlder: false,
			rawOldestCursor: liveVisible.at(-1)?.id ?? null,
			resetCursor: true,
			stagedGapPage: null,
		};
	}

	const newestBatchId = batch[0]!.id;
	const oldestBatchId = batch.at(-1)!.id;
	const existingById = new Map<string, T>();
	for (const item of params.items) existingById.set(item.id, item);
	for (const item of params.aheadQueue) existingById.set(item.id, item);

	const mergedBatch = batch.map((fresh) => merge(fresh, existingById.get(fresh.id)));
	const mergedBatchById = new Map<string, T>(mergedBatch.map((item) => [item.id, item]));

	const hasOverlap = anchorNewestId != null && oldestBatchId <= anchorNewestId;

	if (!hasOverlap) {
		const inFlightWsVisible = params.items.filter((item) => item.id > newestBatchId);
		const inFlightWsQueue = params.aheadQueue.filter((item) => item.id > newestBatchId);
		const stagedCanFetchOlder = params.rawServerCount >= catchUpLimit;
		const stagedOldestCursor = oldestBatchId;

		if (params.atTopAtCommit) {
			const replaced = dedupeNewestFirst([...inFlightWsVisible, ...mergedBatch]);
			const limit = Math.max(maxItems, mergedBatch.length);
			return {
				kind: 'gap',
				items: replaced.slice(0, limit),
				aheadQueue: dedupeNewestFirst(inFlightWsQueue).slice(0, maxQueueItems),
				canFetchOlder: stagedCanFetchOlder,
				rawOldestCursor: replaced.length > limit ? (replaced[limit - 1]?.id ?? stagedOldestCursor) : stagedOldestCursor,
				resetCursor: true,
				stagedGapPage: null,
			};
		}

		const stagedItems = dedupeNewestFirst([...inFlightWsVisible, ...mergedBatch]);
		const nextQueue = dedupeNewestFirst([...inFlightWsQueue, ...mergedBatch]).slice(0, Math.max(maxQueueItems, mergedBatch.length));
		return {
			kind: 'gap',
			items: [...params.items],
			aheadQueue: nextQueue,
			canFetchOlder: params.hadCanFetchOlder ?? params.items.length > 0,
			rawOldestCursor: params.items.at(-1)?.id ?? null,
			resetCursor: false,
			stagedGapPage: {
				items: stagedItems,
				ceilingId: newestBatchId,
				canFetchOlder: stagedCanFetchOlder,
				rawOldestCursor: stagedOldestCursor,
			},
		};
	}

	const reachedTimelineEnd = params.rawServerCount < catchUpLimit;
	const reconcileBucket = (bucket: readonly T[]): T[] => {
		const out: T[] = [];
		for (const item of bucket) {
			if (item.id >= oldestBatchId && item.id <= newestBatchId) {
				const fresh = mergedBatchById.get(item.id);
				if (fresh) out.push(fresh);
				continue;
			}
			if (item.id > newestBatchId && !isLiveArrival(item)) {
				continue;
			}
			if (item.id < oldestBatchId && reachedTimelineEnd && !isLiveArrival(item)) {
				continue;
			}
			out.push(item);
		}
		return out;
	};

	const reconciledVisible = reconcileBucket(params.items);
	const reconciledQueue = reconcileBucket(params.aheadQueue);
	if (reconciledVisible.length === 0 && mergedBatch.length > 0) {
		const liveFromQueue = dedupeNewestFirst(reconciledQueue.filter((item) => isLiveArrival(item) && item.id > newestBatchId));
		const limit = Math.max(maxItems, mergedBatch.length);
		const trimmed = mergedBatch.length > limit;
		const nextItems = trimmed ? mergedBatch.slice(0, limit) : mergedBatch;
		return {
			kind: 'overlap',
			items: nextItems,
			aheadQueue: liveFromQueue,
			canFetchOlder: trimmed || params.rawServerCount >= catchUpLimit,
			rawOldestCursor: nextItems.at(-1)?.id ?? oldestBatchId,
			resetCursor: true,
			stagedGapPage: null,
		};
	}
	const seenAfterReconcile = new Set<string>([
		...reconciledVisible.map((item) => item.id),
		...reconciledQueue.map((item) => item.id),
	]);
	const oldestExistingId = params.items.length > 0
		? params.items.reduce((min, item) => (item.id < min ? item.id : min), params.items[0]!.id)
		: null;
	const olderTailItems = mergedBatch.filter((item) => !seenAfterReconcile.has(item.id) && oldestExistingId != null && item.id < oldestExistingId);
	const brandNewTopItems = mergedBatch.filter((item) => !seenAfterReconcile.has(item.id) && (oldestExistingId == null || item.id >= oldestExistingId));

	if (params.atTopAtCommit && reconciledQueue.length === 0) {
		const combined = dedupeNewestFirst([...brandNewTopItems, ...reconciledVisible, ...olderTailItems]);
		const limit = Math.max(maxItems, mergedBatch.length);
		const trimmed = combined.length > limit;
		const nextItems = trimmed ? combined.slice(0, limit) : combined;
		const oldestNext = nextItems.at(-1)?.id ?? oldestBatchId;
		return {
			kind: 'overlap',
			items: nextItems,
			aheadQueue: [],
			canFetchOlder: trimmed || params.rawServerCount >= catchUpLimit,
			rawOldestCursor: oldestNext,
			resetCursor: false,
			stagedGapPage: null,
		};
	}

	const nextQueue = dedupeNewestFirst([...brandNewTopItems, ...reconciledQueue]).slice(0, Math.max(maxQueueItems, brandNewTopItems.length));
	const continuous = dedupeNewestFirst([...reconciledQueue, ...brandNewTopItems, ...reconciledVisible, ...olderTailItems]);
	const snapLimit = Math.max(maxItems, mergedBatch.length);
	const snapTrimmed = continuous.length > snapLimit;
	const snapItems = snapTrimmed ? continuous.slice(0, snapLimit) : continuous;
	return {
		kind: 'overlap',
		items: dedupeNewestFirst(reconciledVisible),
		aheadQueue: nextQueue,
		canFetchOlder: olderTailItems.length > 0
			|| params.rawServerCount >= catchUpLimit
			|| (params.hadCanFetchOlder !== undefined ? (params.hadCanFetchOlder && reconciledVisible.length > 0) : reconciledVisible.length > 0),
		rawOldestCursor: reconciledVisible.at(-1)?.id ?? oldestBatchId,
		resetCursor: false,
		stagedGapPage: null,
		snapshotWindow: {
			items: snapItems,
			canFetchOlder: snapTrimmed || params.rawServerCount >= catchUpLimit,
			rawOldestCursor: snapItems.at(-1)?.id ?? oldestBatchId,
		},
	};
}
