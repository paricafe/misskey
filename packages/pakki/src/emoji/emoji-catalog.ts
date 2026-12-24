/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createContext, createElement, useContext, useMemo, useSyncExternalStore } from 'react';
import { DEFAULT_EMOJIS } from '@@/js/const.js';
import {
	emojiCharByCategory,
	emojilist,
	getEmojiName,
	getUnicodeEmoji,
	unicodeEmojiCategories,
} from '@@/js/emojilist.js';
import { pakkiStorage } from '../core/storage.js';
import type { ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import type { UnicodeEmojiDef } from '@@/js/emojilist.js';

export {
	DEFAULT_EMOJIS,
	emojiCharByCategory,
	emojilist,
	getEmojiName,
	getUnicodeEmoji,
	unicodeEmojiCategories,
};
export type { UnicodeEmojiDef };

export type PakkiCustomEmojiFolderNode = {
	value: string;
	category: string;
	children: PakkiCustomEmojiFolderNode[];
};

export type PakkiCustomEmojiCatalog = {
	customEmojisMap: Map<string, Misskey.entities.EmojiSimple>;
	customEmojiCategories: [...string[], null];
	customEmojiNamesByCategory: Map<string, string[]>;
	customEmojiFolderRoot: PakkiCustomEmojiFolderNode;
};

export type PakkiEmojiPickerScale = 1 | 2 | 3 | 4 | 5;
export type PakkiEmojiPickerWidth = 1 | 2 | 3 | 4 | 5;
export type PakkiEmojiPickerHeight = 1 | 2 | 3 | 4;
export type PakkiEmojiPickerStyle = 'auto' | 'popup' | 'drawer';

export type PakkiEmojiPickerCurrentUser = {
	host?: string | null;
	roles?: readonly { id: string }[];
};

export type PakkiEmojiPickerRuntime = {
	customEmojis: readonly Misskey.entities.EmojiSimple[];
	ensureCustomEmojis?: () => Promise<readonly Misskey.entities.EmojiSimple[]> | void;
	additionalUnicodeEmojiIndexes?: Record<string, Record<string, string[]>>;
	pinnedEmojisForMain?: readonly string[];
	pinnedEmojisForReaction?: readonly string[];
	recentlyUsedEmojis?: readonly string[];
	onUpdateRecentlyUsedEmojis?: (next: string[]) => void;
	emojiPickerScale?: PakkiEmojiPickerScale;
	emojiPickerWidth?: PakkiEmojiPickerWidth;
	emojiPickerHeight?: PakkiEmojiPickerHeight;
	emojiPickerStyle?: PakkiEmojiPickerStyle;
	emojiPickerShowRandom?: boolean;
	mutingEmojis?: readonly string[];
	menuStyle?: PakkiEmojiPickerStyle;
	animation?: boolean;
	enableHapticFeedback?: boolean;
	currentUser?: PakkiEmojiPickerCurrentUser | null;
	onNavigateSettings?: (path: string) => void;
};

export type PakkiEmojiSearchOptions = {
	customEmojis: readonly Misskey.entities.EmojiSimple[];
	customEmojisMap?: ReadonlyMap<string, Misskey.entities.EmojiSimple>;
	additionalUnicodeEmojiIndexes?: Record<string, Record<string, string[]>>;
	max?: number;
};

export type PakkiEmojiSearchResult = {
	custom: Misskey.entities.EmojiSimple[];
	unicode: UnicodeEmojiDef[];
};

const RECENTLY_USED_EMOJIS_STORAGE_KEY = 'pakki:recentlyUsedEmojis';
const EMPTY_STRING_ARRAY: string[] = [];
const catalogCache = new WeakMap<readonly Misskey.entities.EmojiSimple[], PakkiCustomEmojiCatalog>();

function normalizeCategoryParts(rawCategory: string | null | undefined): string[] {
	if (!rawCategory || rawCategory === 'null') return [];
	return rawCategory
		.split('/')
		.map((part) => part.trim())
		.filter((part) => part.length > 0);
}

export function buildPakkiCustomEmojiCatalog(
	customEmojis: readonly Misskey.entities.EmojiSimple[],
): PakkiCustomEmojiCatalog {
	const cached = catalogCache.get(customEmojis);
	if (cached) return cached;

	const customEmojisMap = new Map<string, Misskey.entities.EmojiSimple>();
	const categorySet = new Set<string>();
	const customEmojiNamesByCategory = new Map<string, string[]>();

	for (const emoji of customEmojis) {
		customEmojisMap.set(emoji.name, emoji);

		const parts = normalizeCategoryParts(emoji.category);
		const normalizedKey = parts.length === 0 ? '' : parts.join('/');

		if (normalizedKey !== '') {
			categorySet.add(normalizedKey);
		}

		let list = customEmojiNamesByCategory.get(normalizedKey);
		if (list == null) {
			list = [];
			customEmojiNamesByCategory.set(normalizedKey, list);
		}
		list.push(`:${emoji.name}:`);
	}

	const customEmojiCategories: [...string[], null] = [...Array.from(categorySet), null];

	const root: PakkiCustomEmojiFolderNode = {
		value: '',
		category: '',
		children: [],
	};

	const merge = (input: string) => {
		if (input === '') {
			if (!root.children.some((node) => node.value === '')) {
				root.children.push({ value: '', category: '', children: [] });
			}
			return;
		}
		const parts = input.split('/').map((part) => part.trim()).filter((part) => part.length > 0);
		let currentNode = root;
		const cumulativeParts: string[] = [];
		for (const part of parts) {
			cumulativeParts.push(part);
			const cumulativeCategory = cumulativeParts.join('/');
			let existingNode = currentNode.children.find((node) => node.value === part);
			if (!existingNode) {
				existingNode = {
					value: part,
					category: cumulativeCategory,
					children: [],
				};
				currentNode.children.push(existingNode);
			}
			currentNode = existingNode;
		}
	};

	for (const ec of customEmojiCategories) {
		if (ec !== null) merge(ec);
	}
	merge('');

	const result: PakkiCustomEmojiCatalog = {
		customEmojisMap,
		customEmojiCategories,
		customEmojiNamesByCategory,
		customEmojiFolderRoot: root,
	};
	catalogCache.set(customEmojis, result);
	return result;
}

function searchCustomEmojis(
	newQ: string,
	emojis: readonly Misskey.entities.EmojiSimple[],
	customEmojisMap: ReadonlyMap<string, Misskey.entities.EmojiSimple>,
	max: number,
): Misskey.entities.EmojiSimple[] {
	const matches = new Set<Misskey.entities.EmojiSimple>();

	const exactMatch = emojis.find((emoji) => emoji.name === newQ);
	if (exactMatch) {
		matches.add(exactMatch);
		if (matches.size >= max) return Array.from(matches);
	}

	if (newQ.includes(' ')) {
		const keywords = newQ.split(' ');

		for (const emoji of emojis) {
			if (keywords.every((keyword) => emoji.name.toLowerCase().includes(keyword))) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const emoji of emojis) {
			const aliases = emoji.aliases ?? EMPTY_STRING_ARRAY;
			if (keywords.every((keyword) =>
				emoji.name.toLowerCase().includes(keyword)
				|| aliases.some((alias: string) => alias.toLowerCase().includes(keyword)),
			)) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}
	} else {
		const mapMatch = customEmojisMap.get(newQ);
		if (mapMatch) {
			matches.add(mapMatch);
			if (matches.size >= max) return Array.from(matches);
		}

		for (const emoji of emojis) {
			const aliases = emoji.aliases ?? EMPTY_STRING_ARRAY;
			if (aliases.some((alias: string) => alias.toLowerCase() === newQ)) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const emoji of emojis) {
			if (emoji.name.toLowerCase().startsWith(newQ)) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const emoji of emojis) {
			const aliases = emoji.aliases ?? EMPTY_STRING_ARRAY;
			if (aliases.some((alias: string) => alias.toLowerCase().startsWith(newQ))) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const emoji of emojis) {
			if (emoji.name.toLowerCase().includes(newQ)) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const emoji of emojis) {
			const aliases = emoji.aliases ?? EMPTY_STRING_ARRAY;
			if (aliases.some((alias: string) => alias.toLowerCase().includes(newQ))) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}
	}

	return Array.from(matches);
}

function searchUnicodeEmojis(
	newQ: string,
	additionalUnicodeEmojiIndexes: Record<string, Record<string, string[]>>,
	max: number,
): UnicodeEmojiDef[] {
	const emojis = emojilist;
	const matches = new Set<UnicodeEmojiDef>();

	const exactMatch = emojis.find((emoji) => emoji.name === newQ);
	if (exactMatch) {
		matches.add(exactMatch);
		if (matches.size >= max) return Array.from(matches);
	}

	const indexList = Object.values(additionalUnicodeEmojiIndexes);

	if (newQ.includes(' ')) {
		const keywords = newQ.split(' ');

		for (const emoji of emojis) {
			if (keywords.every((keyword) => emoji.name.includes(keyword))) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const index of indexList) {
			for (const emoji of emojis) {
				if (keywords.every((keyword) => index[emoji.char]?.some((k) => k.toLowerCase().includes(keyword)))) {
					matches.add(emoji);
					if (matches.size >= max) return Array.from(matches);
				}
			}
		}
	} else {
		for (const emoji of emojis) {
			if (emoji.name.startsWith(newQ)) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const index of indexList) {
			for (const emoji of emojis) {
				if (index[emoji.char]?.some((k) => k.toLowerCase().startsWith(newQ))) {
					matches.add(emoji);
					if (matches.size >= max) return Array.from(matches);
				}
			}
		}

		for (const emoji of emojis) {
			if (emoji.name.includes(newQ)) {
				matches.add(emoji);
				if (matches.size >= max) return Array.from(matches);
			}
		}

		for (const index of indexList) {
			for (const emoji of emojis) {
				if (index[emoji.char]?.some((k) => k.toLowerCase().includes(newQ))) {
					matches.add(emoji);
					if (matches.size >= max) return Array.from(matches);
				}
			}
		}
	}

	return Array.from(matches);
}

export function searchPakkiEmojis(
	query: string,
	opts: PakkiEmojiSearchOptions,
): PakkiEmojiSearchResult {
	if (!query || query.trim() === '') {
		return { custom: [], unicode: [] };
	}

	const max = opts.max ?? 100;
	if (max <= 0) {
		return { custom: [], unicode: [] };
	}

	const newQ = query.replace(/:/g, '').toLowerCase();
	if (newQ === '') {
		return { custom: [], unicode: [] };
	}

	const customMap = opts.customEmojisMap ?? buildPakkiCustomEmojiCatalog(opts.customEmojis).customEmojisMap;
	const additionalIndexes = opts.additionalUnicodeEmojiIndexes ?? {};

	return {
		custom: searchCustomEmojis(newQ, opts.customEmojis, customMap, max),
		unicode: searchUnicodeEmojis(newQ, additionalIndexes, max),
	};
}

export function resolvePakkiExactPick(
	query: string | null | undefined,
	customResults: readonly Misskey.entities.EmojiSimple[],
	unicodeResults: readonly UnicodeEmojiDef[],
	customEmojisMap: ReadonlyMap<string, Misskey.entities.EmojiSimple>,
): Misskey.entities.EmojiSimple | UnicodeEmojiDef | null {
	if (query == null || typeof query !== 'string') {
		return null;
	}

	const q2 = query.replace(/:/g, '');
	const exactMatchCustom = customEmojisMap.get(q2);
	if (exactMatchCustom) {
		return exactMatchCustom;
	}

	const exactMatchUnicode = emojilist.find((emoji) => emoji.char === q2 || emoji.name === q2);
	if (exactMatchUnicode) {
		return exactMatchUnicode;
	}

	if (customResults.length > 0) {
		return customResults[0]!;
	}

	if (unicodeResults.length > 0) {
		return unicodeResults[0]!;
	}

	return null;
}

export function checkPakkiReactionPermissions(
	me: PakkiEmojiPickerCurrentUser | null | undefined,
	note: Misskey.entities.Note,
	emoji: Misskey.entities.EmojiSimple | UnicodeEmojiDef | string,
): boolean {
	if (typeof emoji === 'string') return true;
	if ('char' in emoji) return true;

	const roleIdsThatCanBeUsedThisEmojiAsReaction = emoji.roleIdsThatCanBeUsedThisEmojiAsReaction ?? [];
	const meHost = me != null ? (me.host ?? null) : undefined;
	const noteHost = note.user.host ?? null;
	const renoteHost = note.renote?.user.host ?? null;
	const canUseLocalOnlyEmoji = me != null
		&& noteHost === meHost
		&& (note.renote?.user.host == null || renoteHost === meHost);
	const meRoles = me?.roles ?? [];

	return (!emoji.localOnly || canUseLocalOnlyEmoji)
		&& !(
			emoji.isSensitive
			&& (note.reactionAcceptance === 'nonSensitiveOnly' || note.reactionAcceptance === 'nonSensitiveOnlyForLocalLikeOnlyForRemote')
		)
		&& (
			roleIdsThatCanBeUsedThisEmojiAsReaction.length === 0
			|| meRoles.some((role) => roleIdsThatCanBeUsedThisEmojiAsReaction.includes(role.id))
		);
}

export function updatePakkiRecentlyUsedEmojis(
	current: readonly string[],
	key: string,
	pinned?: readonly string[] | null,
	max = 32,
): string[] {
	if (pinned?.includes(key)) {
		return [...current];
	}
	return [key, ...current.filter((item) => item !== key)].slice(0, Math.max(0, max));
}

export function getPakkiEmojiKey(
	emoji: string | Misskey.entities.EmojiSimple | UnicodeEmojiDef,
): string {
	return typeof emoji === 'string' ? emoji : 'char' in emoji ? emoji.char : `:${emoji.name}:`;
}

export function getPakkiEmojiDef(
	emoji: string,
	customEmojisMap: ReadonlyMap<string, Misskey.entities.EmojiSimple>,
): string | Misskey.entities.EmojiSimple | UnicodeEmojiDef {
	if (emoji.includes(':')) {
		const name = emoji.replaceAll(':', '');
		return customEmojisMap.get(name) ?? emoji;
	}
	return getUnicodeEmoji(emoji);
}

export type PakkiRandomPickerEmoji = Misskey.entities.EmojiSimple | UnicodeEmojiDef;

export type PakkiRandomEmojiEntry<T = PakkiRandomPickerEmoji> = {
	seq: number;
	emoji: T;
};

export type BuildPakkiRandomEmojiPoolOptions = {
	customEmojis: readonly Misskey.entities.EmojiSimple[];
	unicodeEmojis?: readonly UnicodeEmojiDef[];
	mutingEmojis?: readonly string[];
	canReact?: (emoji: PakkiRandomPickerEmoji) => boolean;
};

export function buildPakkiRandomEmojiPool({
	customEmojis,
	unicodeEmojis = emojilist,
	mutingEmojis = [],
	canReact,
}: BuildPakkiRandomEmojiPoolOptions): PakkiRandomPickerEmoji[] {
	const mutedSet = mutingEmojis.length > 0 ? new Set(mutingEmojis) : null;
	const customPool: PakkiRandomPickerEmoji[] = [];
	for (let i = 0; i < customEmojis.length; i++) {
		const emoji = customEmojis[i]!;
		if (emoji.isSensitive) continue;
		if (mutedSet?.has(`:${emoji.name}:`)) continue;
		if (canReact && !canReact(emoji)) continue;
		customPool.push(emoji);
	}
	if (customPool.length > 0) {
		return customPool;
	}
	const unicodePool: PakkiRandomPickerEmoji[] = [];
	for (let i = 0; i < unicodeEmojis.length; i++) {
		const emoji = unicodeEmojis[i]!;
		if (mutedSet?.has(emoji.char)) continue;
		if (canReact && !canReact(emoji)) continue;
		unicodePool.push(emoji);
	}
	return unicodePool;
}

export type PakkiRandomEmojiDeck<T = PakkiRandomPickerEmoji> = {
	draw: (count: number) => PakkiRandomEmojiEntry<T>[];
	reset: (nextPool?: readonly T[]) => void;
	getPoolSize: () => number;
};

export function createPakkiRandomEmojiDeck<T = PakkiRandomPickerEmoji>(
	initialPool: readonly T[] = [],
	randomFn: () => number = Math.random,
): PakkiRandomEmojiDeck<T> {
	let pool: readonly T[] = initialPool;
	let indices = new Int32Array(0);
	let remaining = 0;
	let seq = 0;
	let tailIndices: number[] = [];

	function refill() {
		const n = pool.length;
		if (indices.length !== n) {
			indices = new Int32Array(n);
		}
		for (let i = 0; i < n; i++) {
			indices[i] = i;
		}
		remaining = n;
	}

	function drawOne(): PakkiRandomEmojiEntry<T> | null {
		const n = pool.length;
		if (n === 0) return null;
		if (remaining === 0) {
			refill();
		}
		const tailLimit = Math.min(2, n - 1);
		const rawRand = randomFn();
		const clamped = rawRand >= 1 ? 0.99999999 : rawRand < 0 ? 0 : rawRand;
		let pickPos = Math.floor(clamped * remaining);
		if (tailLimit > 0 && tailIndices.includes(indices[pickPos]!)) {
			for (let attempt = 1; attempt < remaining; attempt++) {
				const candidatePos = (pickPos + attempt) % remaining;
				if (!tailIndices.includes(indices[candidatePos]!)) {
					pickPos = candidatePos;
					break;
				}
			}
		}
		const pickedIndex = indices[pickPos]!;
		remaining--;
		indices[pickPos] = indices[remaining]!;

		if (tailLimit > 0) {
			tailIndices.push(pickedIndex);
			if (tailIndices.length > tailLimit) {
				tailIndices.shift();
			}
		}

		return {
			seq: ++seq,
			emoji: pool[pickedIndex]!,
		};
	}

	return {
		draw(count: number): PakkiRandomEmojiEntry<T>[] {
			if (count <= 0 || pool.length === 0) return [];
			const batch: PakkiRandomEmojiEntry<T>[] = [];
			for (let i = 0; i < count; i++) {
				const next = drawOne();
				if (!next) break;
				batch.push(next);
			}
			return batch;
		},
		reset(nextPool?: readonly T[]) {
			if (nextPool !== undefined) {
				pool = nextPool;
			}
			remaining = 0;
			seq = 0;
			tailIndices = [];
		},
		getPoolSize() {
			return pool.length;
		},
	};
}

let runtimeSnapshot: PakkiEmojiPickerRuntime = {
	customEmojis: [],
};
const runtimeListeners = new Set<() => void>();

function notifyRuntime(): void {
	for (const listener of runtimeListeners) {
		listener();
	}
}

export function getPakkiEmojiPickerRuntime(): PakkiEmojiPickerRuntime {
	return runtimeSnapshot;
}

export function setPakkiEmojiPickerRuntime(
	next: Partial<PakkiEmojiPickerRuntime>,
	options?: { replace?: boolean },
): void {
	if (options?.replace) {
		runtimeSnapshot = {
			customEmojis: next.customEmojis ?? [],
			...next,
		};
	} else {
		runtimeSnapshot = {
			...runtimeSnapshot,
			...next,
		};
	}
	notifyRuntime();
}

export function subscribePakkiEmojiPickerRuntime(listener: () => void): () => void {
	runtimeListeners.add(listener);
	return () => {
		runtimeListeners.delete(listener);
	};
}

export function resetPakkiEmojiPickerRuntimeForTest(): void {
	runtimeSnapshot = {
		customEmojis: [],
	};
	notifyRuntime();
}

export function readPersistedPakkiRecentlyUsedEmojis(): string[] {
	const stored = pakkiStorage.getJson<unknown>(RECENTLY_USED_EMOJIS_STORAGE_KEY);
	if (!Array.isArray(stored)) return [];
	return stored.filter((item): item is string => typeof item === 'string');
}

export function recordPakkiRecentlyUsedEmoji(
	key: string,
	pinned?: readonly string[] | null,
	runtimeOverride?: PakkiEmojiPickerRuntime,
): string[] | null {
	if (pinned?.includes(key)) {
		return null;
	}

	const current = runtimeOverride?.recentlyUsedEmojis
		?? runtimeSnapshot.recentlyUsedEmojis
		?? readPersistedPakkiRecentlyUsedEmojis();

	const next = updatePakkiRecentlyUsedEmojis(current, key, pinned, 32);
	const handler = runtimeOverride?.onUpdateRecentlyUsedEmojis ?? runtimeSnapshot.onUpdateRecentlyUsedEmojis;

	if (handler) {
		handler(next);
	} else {
		pakkiStorage.setJson(RECENTLY_USED_EMOJIS_STORAGE_KEY, next);
		setPakkiEmojiPickerRuntime({ recentlyUsedEmojis: next });
	}

	return next;
}

export const PakkiEmojiPickerContext = createContext<Partial<PakkiEmojiPickerRuntime> | null>(null);

export function PakkiEmojiPickerProvider({
	value,
	children,
}: {
	value: Partial<PakkiEmojiPickerRuntime>;
	children?: ReactNode;
}) {
	return createElement(PakkiEmojiPickerContext.Provider, { value }, children);
}

export function usePakkiEmojiPickerRuntime(): PakkiEmojiPickerRuntime {
	const runtime = useSyncExternalStore(
		subscribePakkiEmojiPickerRuntime,
		getPakkiEmojiPickerRuntime,
		getPakkiEmojiPickerRuntime,
	);
	const contextValue = useContext(PakkiEmojiPickerContext);

	return useMemo(() => {
		if (!contextValue) return runtime;
		const merged: PakkiEmojiPickerRuntime = { ...runtime };
		for (const [k, v] of Object.entries(contextValue) as Array<[keyof PakkiEmojiPickerRuntime, unknown]>) {
			if (v !== undefined) {
				(merged as Record<string, unknown>)[k] = v;
			}
		}
		return merged;
	}, [contextValue, runtime]);
}

const noopEmojiSubscribe = () => () => {};
const customEmojiUrlMapCache = new WeakMap<readonly Misskey.entities.EmojiSimple[], Map<string, string>>();

function lookupCustomEmojiUrl(list: readonly Misskey.entities.EmojiSimple[], name: string): string | undefined {
	let map = customEmojiUrlMapCache.get(list);
	if (!map) {
		map = new Map<string, string>();
		for (const item of list) {
			map.set(item.name, item.url);
		}
		customEmojiUrlMapCache.set(list, map);
	}
	return map.get(name);
}

export function usePakkiFallbackCustomEmojiUrl(name: string | null): string | undefined {
	const contextValue = useContext(PakkiEmojiPickerContext);
	const contextList = contextValue?.customEmojis;
	const storeUrl = useSyncExternalStore(
		name != null && contextList === undefined ? subscribePakkiEmojiPickerRuntime : noopEmojiSubscribe,
		() => (name != null && contextList === undefined ? lookupCustomEmojiUrl(getPakkiEmojiPickerRuntime().customEmojis, name) : undefined),
		() => (name != null && contextList === undefined ? lookupCustomEmojiUrl(getPakkiEmojiPickerRuntime().customEmojis, name) : undefined),
	);
	if (name == null) return undefined;
	return contextList !== undefined ? lookupCustomEmojiUrl(contextList, name) : storeUrl;
}
