/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { getEmojiNameFromReaction, normalizeLocalReaction } from './emoji-name.js';
import { isNavigatorOnline, isNetworkTimeoutError, isTransientProxyStatus } from './network.js';
import {
	clearPersistentOutboxStorage,
	createPersistentIntentOutbox,
	pausePersistentOutboxInMemory,
} from './persistent-intent-outbox.js';
import type {
	OutboxErrorDisposition,
	OutboxExecuteContext,
	PersistedIntentRecord,
	PersistentIntentOutbox,
} from './persistent-intent-outbox.js';

export const NOTE_REACTION_OUTBOX_NAMESPACE = 'note-reactions';

const FE0F_RE = /\ufe0f/g;

const ALREADY_REACTED_IDS = new Set([
	'71efcf98-86d6-4e2b-b2ad-9d032369366b',
	'51c42bb4-931a-456b-bff7-e5a8a70dd298',
]);

const NOT_REACTED_IDS = new Set([
	'92f4426d-4196-4125-aa5b-02943e2ec8fc',
	'60527ec9-b4cb-4a88-a6bd-32d3ad26817d',
]);

const TERMINAL_REACTION_ERROR_CODES = new Set([
	'NO_SUCH_NOTE',
	'YOU_HAVE_BEEN_BLOCKED',
	'CANNOT_REACT_TO_RENOTE',
	'CREDENTIAL_REQUIRED',
	'AUTHENTICATION_FAILED',
	'PERMISSION_DENIED',
	'ACCESS_DENIED',
	'ROLE_PERMISSION_DENIED',
	'YOUR_ACCOUNT_SUSPENDED',
	'YOUR_ACCOUNT_DELETED',
	'USER_IS_DELETED',
	'YOUR_ACCOUNT_MOVED',
	'INVALID_PARAM',
	'INVALID_IDEMPOTENCY_KEY',
	'IDEMPOTENCY_KEY_CONFLICT',
]);

const TERMINAL_REACTION_ERROR_IDS = new Set([
	'033d0620-5bfe-4027-965d-980b0c85a3ea',
	'764d9fce-f9f2-4a0e-92b1-6ceac9a7ad37',
	'68e9d2d1-48bf-42c2-b90a-b20e09fd3d48',
	'20ef5475-9f38-4e4c-bd33-de6d979498ec',
	'e70412a4-7197-4726-8e74-f3e0deb92aa7',
	'eaccdc08-ddef-43fe-908f-d108faad57f5',
	'12c35529-3c79-4327-b1cc-e2cf63a71925',
]);

export type NoteReactionOutboxMeta = {
	wireReaction?: string;
	emoji?: {
		name: string;
		url: string;
	};
};

export function canonicalizeNoteReaction(raw: string | null | undefined): string | null {
	if (raw == null || raw.length === 0) return null;
	const normalized = normalizeLocalReaction(raw);
	if (normalized.startsWith(':')) return normalized;
	return normalized.includes('\u200d') ? normalized : normalized.replace(FE0F_RE, '');
}

export function noteReactionComparisonKey(raw: string): string {
	const normalized = normalizeLocalReaction(raw).replace(/@\./g, '');
	return normalized.includes('\u200d') ? normalized : normalized.replace(FE0F_RE, '');
}

export function areNoteReactionsEqual(
	a: string | null | undefined,
	b: string | null | undefined,
): boolean {
	const normA = canonicalizeNoteReaction(a);
	const normB = canonicalizeNoteReaction(b);
	if (normA === null || normB === null) return normA === normB;
	return noteReactionComparisonKey(normA) === noteReactionComparisonKey(normB);
}

export function readStoredCurrentAccountId(): string | null {
	if (typeof window === 'undefined') return null;
	try {
		const raw = window.localStorage.getItem('account');
		if (!raw) return null;
		const parsed = JSON.parse(raw) as unknown;
		if (parsed && typeof parsed === 'object' && 'id' in parsed && typeof parsed.id === 'string' && parsed.id.length > 0) {
			return parsed.id;
		}
	} catch {
		return null;
	}
	return null;
}

export function clearNoteReactionOutboxForAccount(accountId: string | null | undefined): void {
	clearPersistentOutboxStorage(NOTE_REACTION_OUTBOX_NAMESPACE, accountId);
}

export function pauseNoteReactionOutboxInMemory(accountId?: string | null): void {
	pausePersistentOutboxInMemory(NOTE_REACTION_OUTBOX_NAMESPACE, accountId);
}

function extractErrorFields(error: unknown): {
	status: number;
	code: string;
	id: string;
	kind: string;
	resetMs: number | null;
} {
	if (!error || typeof error !== 'object') {
		return { status: 0, code: '', id: '', kind: '', resetMs: null };
	}
	const obj = error as Record<string, unknown>;
	const status = typeof obj.httpStatus === 'number'
		? obj.httpStatus
		: typeof obj.status === 'number'
			? obj.status
			: 0;
	const code = typeof obj.code === 'string' ? obj.code : '';
	const id = typeof obj.id === 'string' ? obj.id : '';
	const kind = typeof obj.kind === 'string' ? obj.kind : '';
	let resetMs: number | null = null;
	if (obj.info && typeof obj.info === 'object') {
		const info = obj.info as Record<string, unknown>;
		if (typeof info.resetMs === 'number' && Number.isFinite(info.resetMs)) {
			resetMs = info.resetMs;
		}
	}
	return { status, code, id, kind, resetMs };
}

export function classifyNoteReactionError(
	error: unknown,
	desired: string | null,
): OutboxErrorDisposition {
	if (!isNavigatorOnline() || isNetworkTimeoutError(error) || error instanceof TypeError) {
		return { kind: 'transient' };
	}
	if (error && typeof error === 'object' && 'name' in error) {
		const errName = String(error.name);
		if (errName === 'TypeError' || errName === 'NetworkError' || errName === 'AbortError') {
			return { kind: 'transient' };
		}
	}

	const { status, code, id, kind, resetMs } = extractErrorFields(error);

	if (desired !== null && (code === 'ALREADY_REACTED' || ALREADY_REACTED_IDS.has(id))) {
		return { kind: 'converged' };
	}
	if (desired === null && (code === 'NOT_REACTED' || NOT_REACTED_IDS.has(id))) {
		return { kind: 'converged' };
	}

	if (status === 429 || code === 'RATE_LIMIT_EXCEEDED' || code === 'BRIEF_REQUEST_INTERVAL') {
		const now = Date.now();
		const targetMs = resetMs !== null
			? Math.min(now + 60 * 60 * 1000, Math.max(now + 500, resetMs))
			: now + 3_200;
		return { kind: 'rate-limit', retryAtMs: targetMs };
	}

	if (status === 0 || status === 409 || isTransientProxyStatus(status) || status >= 500 || code === 'IDEMPOTENCY_IN_PROGRESS' || code === 'INTERNAL_ERROR' || code === 'ACCOUNT_CHANGED') {
		return { kind: 'transient' };
	}

	if (TERMINAL_REACTION_ERROR_CODES.has(code) || TERMINAL_REACTION_ERROR_IDS.has(id)) {
		return { kind: 'terminal' };
	}

	if (status >= 400 && status < 500) {
		return { kind: 'terminal' };
	}

	if (kind === 'client' || kind === 'permission') {
		return { kind: 'terminal' };
	}

	return { kind: 'transient' };
}

export type NoteReactionSnapshotFields = {
	reactions: Record<string, number>;
	reactionCount?: number;
	reactionEmojis?: Record<string, string>;
	myReaction?: string | null;
};

function findMatchingReactionKey(reactions: Readonly<Record<string, number>>, target: string): string {
	if (Object.hasOwn(reactions, target)) return target;
	const canonical = canonicalizeNoteReaction(target) ?? target;
	if (Object.hasOwn(reactions, canonical)) return canonical;
	const cmp = noteReactionComparisonKey(canonical);
	for (const existing of Object.keys(reactions)) {
		if (noteReactionComparisonKey(existing) === cmp) {
			return existing;
		}
	}
	return canonical;
}

export function applyOverlayNoteReaction<T extends NoteReactionSnapshotFields>(
	note: T,
	desiredReaction: string | null,
	meta?: NoteReactionOutboxMeta,
): T {
	const canonicalDesired = canonicalizeNoteReaction(desiredReaction);
	const currentMine = canonicalizeNoteReaction(note.myReaction);
	let nextEmojis = note.reactionEmojis;
	if (meta?.emoji?.name && meta.emoji.url) {
		const bareName = getEmojiNameFromReaction(meta.emoji.name);
		if (!nextEmojis || nextEmojis[bareName] !== meta.emoji.url || nextEmojis[meta.emoji.name] !== meta.emoji.url) {
			nextEmojis = {
				...(nextEmojis ?? {}),
				[bareName]: meta.emoji.url,
				...(meta.emoji.name !== bareName ? { [meta.emoji.name]: meta.emoji.url } : {}),
			};
		}
	}

	if (areNoteReactionsEqual(currentMine, canonicalDesired)) {
		if (nextEmojis !== note.reactionEmojis) {
			return { ...note, reactionEmojis: nextEmojis };
		}
		return note;
	}

	const nextReactions: Record<string, number> = { ...note.reactions };
	let totalDelta = 0;

	if (currentMine !== null) {
		const oldKey = findMatchingReactionKey(nextReactions, currentMine);
		const oldCount = nextReactions[oldKey] ?? 0;
		if (oldCount > 1) {
			nextReactions[oldKey] = oldCount - 1;
			totalDelta -= 1;
		} else if (oldCount === 1) {
			delete nextReactions[oldKey];
			totalDelta -= 1;
		}
	}

	let nextMyReaction: string | null = null;
	if (canonicalDesired !== null) {
		const addKey = findMatchingReactionKey(nextReactions, canonicalDesired);
		nextReactions[addKey] = (nextReactions[addKey] ?? 0) + 1;
		totalDelta += 1;
		nextMyReaction = addKey;
	}

	const baseTotal = typeof note.reactionCount === 'number'
		? note.reactionCount
		: Object.values(note.reactions).reduce((sum, n) => sum + n, 0);

	return {
		...note,
		reactions: nextReactions,
		myReaction: nextMyReaction,
		...(typeof note.reactionCount === 'number' ? { reactionCount: Math.max(0, baseTotal + totalDelta) } : {}),
		...(nextEmojis !== undefined ? { reactionEmojis: nextEmojis } : {}),
	};
}

function isValidReactionOutboxRecord(
	raw: unknown,
): raw is PersistedIntentRecord<string | null, NoteReactionOutboxMeta> {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
	const rec = raw as Record<string, unknown>;
	return typeof rec.targetKey === 'string'
		&& rec.targetKey.length > 0
		&& (rec.baseline === null || typeof rec.baseline === 'string')
		&& (rec.desired === null || typeof rec.desired === 'string')
		&& typeof rec.idempotencyKey === 'string'
		&& rec.idempotencyKey.length > 0
		&& typeof rec.maybeDispatched === 'boolean'
		&& typeof rec.createdAt === 'number'
		&& typeof rec.updatedAt === 'number';
}

export function createNoteReactionOutbox(params: {
	getAccountId?: () => string | null;
	sendCreate: (args: {
		accountId: string;
		noteId: string;
		reaction: string;
		idempotencyKey: string;
		timeoutMs: number;
		keepalive: boolean;
	}) => Promise<void>;
	sendDelete: (args: {
		accountId: string;
		noteId: string;
		idempotencyKey: string;
		timeoutMs: number;
		keepalive: boolean;
	}) => Promise<void>;
	onSettled?: (event: {
		accountId: string;
		noteId: string;
		outcome: 'converged' | 'terminal' | 'cancelled';
		desired: string | null;
	}) => void;
	onRemoteUpdate?: (event: {
		accountId: string;
		noteId: string;
		desired: string | null;
		hasEntry: boolean;
		meta?: NoteReactionOutboxMeta;
	}) => void;
}): PersistentIntentOutbox<string | null, NoteReactionOutboxMeta> {
	const execute = async (ctx: OutboxExecuteContext<string | null, NoteReactionOutboxMeta>): Promise<void> => {
		if (ctx.desired !== null) {
			await params.sendCreate({
				accountId: ctx.accountId,
				noteId: ctx.targetKey,
				reaction: ctx.meta?.wireReaction ?? ctx.desired,
				idempotencyKey: ctx.idempotencyKey,
				timeoutMs: ctx.timeoutMs,
				keepalive: ctx.keepalive,
			});
			return;
		}
		await params.sendDelete({
			accountId: ctx.accountId,
			noteId: ctx.targetKey,
			idempotencyKey: ctx.idempotencyKey,
			timeoutMs: ctx.timeoutMs,
			keepalive: ctx.keepalive,
		});
	};

	const inner = createPersistentIntentOutbox<string | null, NoteReactionOutboxMeta>({
		namespace: NOTE_REACTION_OUTBOX_NAMESPACE,
		getAccountId: params.getAccountId ?? readStoredCurrentAccountId,
		isEqual: areNoteReactionsEqual,
		isValidRecord: isValidReactionOutboxRecord,
		execute,
		classifyError: classifyNoteReactionError,
		onSettled: params.onSettled
			? (ev) => params.onSettled?.({
				accountId: ev.accountId,
				noteId: ev.targetKey,
				outcome: ev.outcome,
				desired: ev.desired,
			})
			: undefined,
		onRemoteUpdate: params.onRemoteUpdate
			? (ev) => params.onRemoteUpdate?.({
				accountId: ev.accountId,
				noteId: ev.targetKey,
				desired: ev.record ? ev.record.desired : null,
				hasEntry: ev.record !== null,
				meta: ev.record?.meta,
			})
			: undefined,
	});

	return {
		...inner,
		enqueue: (args) => {
			const wireReaction = args.desired != null && args.desired.length > 0
				? (args.meta?.wireReaction ?? args.desired)
				: undefined;
			const normalizedEmoji = args.meta?.emoji?.name && args.meta.emoji.url
				? {
					name: args.meta.emoji.name.includes('@') ? args.meta.emoji.name : `${args.meta.emoji.name.replace(/:/g, '')}@.`,
					url: args.meta.emoji.url,
				}
				: undefined;
			const normalizedMeta = wireReaction !== undefined || normalizedEmoji !== undefined
				? {
					...(wireReaction !== undefined ? { wireReaction } : {}),
					...(normalizedEmoji !== undefined ? { emoji: normalizedEmoji } : {}),
				}
				: undefined;
			inner.enqueue({
				...args,
				currentConfirmed: canonicalizeNoteReaction(args.currentConfirmed),
				desired: canonicalizeNoteReaction(args.desired),
				meta: normalizedMeta,
			});
		},
	};
}
