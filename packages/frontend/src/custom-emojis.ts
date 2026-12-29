/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowRef, shallowReactive, computed, markRaw, watch } from 'vue';
import * as Misskey from 'misskey-js';
import type { CustomEmojiFolderTree } from '@@/js/emojilist.js';
import { misskeyApi, misskeyApiGetConditional } from '@/utility/misskey-api.js';
import { del, get, set } from '@/utility/idb-proxy.js';

const CUSTOM_EMOJIS_REFRESH_INTERVAL_MS = 1000 * 60 * 60 * 6;
const CUSTOM_EMOJIS_FULL_RECONCILE_INTERVAL_MS = 1000 * 60 * 60 * 24;

export const customEmojis = shallowRef<Misskey.entities.EmojiSimple[]>([]);
export const customEmojiCategories = computed<[ ...string[], null ]>(() => {
	const categories = new Set<string>();
	for (const emoji of customEmojis.value) {
		if (emoji.category && emoji.category !== 'null') {
			categories.add(emoji.category);
		}
	}
	const list = Array.from(categories) as [...string[], null];
	list.push(null);
	return markRaw(list);
});

export const customEmojiNamesByCategory = computed<Map<string, string[]>>(() => {
	const map = new Map<string, string[]>();
	for (const emoji of customEmojis.value) {
		const key = (!emoji.category || emoji.category === 'null') ? '' : emoji.category;
		let list = map.get(key);
		if (list == null) {
			list = [];
			map.set(key, list);
		}
		list.push(`:${emoji.name}:`);
	}
	return markRaw(map);
});

export const customEmojiFolderRoot = computed<CustomEmojiFolderTree>(() => {
	const root: CustomEmojiFolderTree = { value: '', category: '', children: [] };
	const childIndexByNode = new Map<CustomEmojiFolderTree, Map<string, CustomEmojiFolderTree>>();
	const merge = (input: string) => {
		const parts = input.split('/');
		let currentNode: CustomEmojiFolderTree = root;
		for (let i = 0; i < parts.length; i++) {
			const part = parts[i].trim();
			let childMap = childIndexByNode.get(currentNode);
			if (childMap == null) {
				childMap = new Map();
				childIndexByNode.set(currentNode, childMap);
			}
			let existingNode = childMap.get(part);
			if (!existingNode) {
				existingNode = { value: part, category: input, children: [] };
				currentNode.children.push(existingNode);
				childMap.set(part, existingNode);
			}
			currentNode = existingNode;
		}
	};
	for (const ec of customEmojiCategories.value) {
		if (ec !== null) merge(ec);
	}
	merge('');
	return markRaw(root);
});

let cachedTags: string[] | null = null;

function isSameStringList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
	if (a === b) return true;
	if (a == null || b == null || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function isSameCustomEmoji(a: Misskey.entities.EmojiSimple, b: Misskey.entities.EmojiSimple): boolean {
	if (a === b) return true;
	if (
		a.name !== b.name ||
		a.url !== b.url ||
		a.category !== b.category ||
		a.localOnly !== b.localOnly ||
		a.isSensitive !== b.isSensitive ||
		!isSameStringList(a.aliases, b.aliases) ||
		!isSameStringList(a.roleIdsThatCanBeUsedThisEmojiAsReaction, b.roleIdsThatCanBeUsedThisEmojiAsReaction)
	) {
		return false;
	}
	let countA = 0;
	for (const k in a) {
		if (!Object.prototype.hasOwnProperty.call(a, k)) continue;
		countA++;
		if (
			k === 'name' ||
			k === 'url' ||
			k === 'category' ||
			k === 'localOnly' ||
			k === 'isSensitive' ||
			k === 'aliases' ||
			k === 'roleIdsThatCanBeUsedThisEmojiAsReaction'
		) {
			continue;
		}
		if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
		const va = (a as Record<string, unknown>)[k];
		const vb = (b as Record<string, unknown>)[k];
		if (va !== vb) {
			if (Array.isArray(va) && Array.isArray(vb)) {
				if (!isSameStringList(va as string[], vb as string[])) return false;
			} else {
				return false;
			}
		}
	}
	let countB = 0;
	for (const k in b) {
		if (Object.prototype.hasOwnProperty.call(b, k)) countB++;
	}
	return countA === countB;
}

export const customEmojisMap = shallowReactive(new Map<string, Misskey.entities.EmojiSimple>());
watch(customEmojis, emojis => {
	cachedTags = null;
	const prevSize = customEmojisMap.size;
	if (prevSize === 0) {
		for (let i = 0; i < emojis.length; i++) {
			const emoji = emojis[i];
			customEmojisMap.set(emoji.name, emoji);
		}
		return;
	}
	const names = new Set<string>();
	let matchedExisting = 0;
	for (let i = 0; i < emojis.length; i++) {
		const emoji = emojis[i];
		names.add(emoji.name);
		const current = customEmojisMap.get(emoji.name);
		if (current !== undefined) {
			matchedExisting++;
			if (!isSameCustomEmoji(current, emoji)) {
				customEmojisMap.set(emoji.name, emoji);
			}
		} else {
			customEmojisMap.set(emoji.name, emoji);
		}
	}
	if (matchedExisting !== prevSize) {
		for (const name of customEmojisMap.keys()) {
			if (!names.has(name)) customEmojisMap.delete(name);
		}
	}
}, { immediate: true });

type EmojiMutation =
	| { type: 'add'; emoji: Misskey.entities.EmojiSimple }
	| { type: 'update'; emojis: Misskey.entities.EmojiSimple[] }
	| { type: 'remove'; emojis: Misskey.entities.EmojiSimple[] };

const activeFetchMutations = new Set<EmojiMutation[]>();
const preHydrationMutations: EmojiMutation[] = [];
let hydrated = false;
let hasAuthoritativeCatalog = false;
let lastAuthoritativeFetchAt = 0;
let lastFullFetchAt = 0;
let emojisEtagDirty = false;
let cachedEmojisEtag: string | null = null;
let inFlightCatalogFetch: Promise<void> | null = null;
let cancelScheduledBootWarmup: (() => void) | null = null;

function applyEmojiMutation(list: Misskey.entities.EmojiSimple[], mutation: EmojiMutation): Misskey.entities.EmojiSimple[] {
	switch (mutation.type) {
		case 'add': {
			const targetName = mutation.emoji.name;
			const next: Misskey.entities.EmojiSimple[] = [mutation.emoji];
			for (let i = 0; i < list.length; i++) {
				const item = list[i];
				if (item.name !== targetName) next.push(item);
			}
			return next;
		}
		case 'update': {
			const byName = new Map<string, Misskey.entities.EmojiSimple>();
			for (let i = 0; i < mutation.emojis.length; i++) {
				byName.set(mutation.emojis[i].name, mutation.emojis[i]);
			}
			return list.map(item => byName.get(item.name) ?? item);
		}
		case 'remove': {
			const toRemove = new Set<string>();
			for (let i = 0; i < mutation.emojis.length; i++) {
				toRemove.add(mutation.emojis[i].name);
			}
			return list.filter(item => !toRemove.has(item.name));
		}
	}
}

function recordEmojiMutation(mutation: EmojiMutation) {
	if (!hydrated) {
		preHydrationMutations.push(mutation);
	}
	emojisEtagDirty = true;
	for (const queue of activeFetchMutations) {
		queue.push(mutation);
	}
}

function persistMutatedCustomEmojis(next: Misskey.entities.EmojiSimple[]) {
	customEmojis.value = next;
	if (next.length === 0) {
		cachedEmojisEtag = null;
		emojisEtagDirty = false;
		void Promise.resolve(set('emojis', next)).catch(() => {});
		void Promise.resolve(del('emojisEtag')).catch(() => {});
		return;
	}
	void Promise.resolve(set('emojis', next)).catch(() => {
		cachedEmojisEtag = null;
		emojisEtagDirty = false;
		void Promise.resolve(del('emojisEtag')).catch(() => {});
	});
}

export const customEmojisReady: Promise<void> = Promise.resolve()
	.then(() => Promise.all([get('emojis'), get('emojisEtag')]))
	.then(([storageCache, storedEtag]) => {
		hydrated = true;
		const hadPreHydrationMutations = preHydrationMutations.length > 0;
		if (hasAuthoritativeCatalog) {
			preHydrationMutations.length = 0;
			return;
		}
		if (!Array.isArray(storageCache)) {
			preHydrationMutations.length = 0;
			return;
		}
		const hasNonEmptyStorageCache = storageCache.length > 0;
		let nextEmojis = storageCache as Misskey.entities.EmojiSimple[];
		for (const mutation of preHydrationMutations) {
			nextEmojis = applyEmojiMutation(nextEmojis, mutation);
		}
		preHydrationMutations.length = 0;
		if (typeof storedEtag === 'string' && storedEtag.trim().length > 0 && hasNonEmptyStorageCache && nextEmojis.length > 0 && cachedEmojisEtag == null) {
			cachedEmojisEtag = storedEtag.trim();
		}
		hasAuthoritativeCatalog = hasNonEmptyStorageCache;
		customEmojis.value = nextEmojis;
		if (hadPreHydrationMutations) {
			persistMutatedCustomEmojis(nextEmojis);
		}
	})
	.catch(error => {
		hydrated = true;
		preHydrationMutations.length = 0;
		console.error('Failed to restore cached custom emojis:', error);
	});

export function addCustomEmoji(emoji: Misskey.entities.EmojiSimple) {
	recordEmojiMutation({ type: 'add', emoji });
	persistMutatedCustomEmojis(applyEmojiMutation(customEmojis.value, { type: 'add', emoji }));
}

export function updateCustomEmojis(emojis: Misskey.entities.EmojiSimple[]) {
	const mutation: EmojiMutation = { type: 'update', emojis };
	recordEmojiMutation(mutation);
	persistMutatedCustomEmojis(applyEmojiMutation(customEmojis.value, mutation));
}

export function removeCustomEmojis(emojis: Misskey.entities.EmojiSimple[]) {
	const mutation: EmojiMutation = { type: 'remove', emojis };
	recordEmojiMutation(mutation);
	persistMutatedCustomEmojis(applyEmojiMutation(customEmojis.value, mutation));
}

async function performFetchCustomEmojis(force: boolean, foreground: boolean): Promise<void> {
	const now = Date.now();
	const mutations: EmojiMutation[] = [];
	activeFetchMutations.add(mutations);

	let nextEmojis: Misskey.entities.EmojiSimple[] | null = null;
	let nextEtag: string | null | undefined;
	try {
		if (force) {
			const res = foreground
				? await misskeyApi('emojis', {}, undefined, undefined, { priority: 'auto' })
				: await misskeyApi('emojis', {});
			nextEmojis = res.emojis;
			nextEtag = null;
		} else {
			if (!hydrated) await customEmojisReady;
			const lastFetchedAt = await get('lastEmojisFetchedAt');
			const hasCachedCatalog = hasAuthoritativeCatalog && customEmojis.value.length > 0;
			if (
				hasAuthoritativeCatalog
				&& (
					(customEmojis.value.length > 0 && typeof lastFetchedAt === 'number' && (now - lastFetchedAt) < CUSTOM_EMOJIS_REFRESH_INTERVAL_MS)
					|| (lastAuthoritativeFetchAt > 0 && (now - lastAuthoritativeFetchAt) < CUSTOM_EMOJIS_REFRESH_INTERVAL_MS)
				)
			) {
				return;
			}
			const baselineFullAt = lastFullFetchAt > 0
				? lastFullFetchAt
				: (typeof lastFetchedAt === 'number' ? lastFetchedAt : now);
			const needsFullReconcile = emojisEtagDirty && (now - baselineFullAt) >= CUSTOM_EMOJIS_FULL_RECONCILE_INTERVAL_MS;
			const sendEtag = hasCachedCatalog && !needsFullReconcile ? cachedEmojisEtag : null;
			const res = foreground
				? await misskeyApiGetConditional('emojis', {}, sendEtag, { priority: 'auto' })
				: await misskeyApiGetConditional('emojis', {}, sendEtag);
			if (res.notModified && hasCachedCatalog) {
				hasAuthoritativeCatalog = true;
				lastAuthoritativeFetchAt = now;
				if (res.etag) cachedEmojisEtag = res.etag;
				await Promise.all([
					set('lastEmojisFetchedAt', now),
					...(res.etag && res.etag !== sendEtag ? [set('emojisEtag', res.etag)] : []),
				]);
				return;
			}
			if (res.notModified) {
				const fullRes = foreground
					? await misskeyApiGetConditional('emojis', {}, null, { priority: 'auto' })
					: await misskeyApiGetConditional('emojis', {}, null);
				if (fullRes.notModified) return;
				nextEmojis = fullRes.data.emojis;
				nextEtag = fullRes.etag;
			} else {
				nextEmojis = res.data.emojis;
				nextEtag = res.etag;
			}
		}
	} finally {
		activeFetchMutations.delete(mutations);
	}

	if (!nextEmojis) return;
	for (const mutation of mutations) {
		nextEmojis = applyEmojiMutation(nextEmojis, mutation);
	}
	if (nextEmojis.length === 0) {
		nextEtag = null;
	}

	hasAuthoritativeCatalog = true;
	lastAuthoritativeFetchAt = now;
	lastFullFetchAt = now;
	emojisEtagDirty = mutations.length > 0;
	cachedEmojisEtag = nextEtag ?? null;
	customEmojis.value = nextEmojis;
	try {
		await set('emojis', nextEmojis);
	} catch (err) {
		cachedEmojisEtag = null;
		await Promise.all([
			Promise.resolve(del('lastEmojisFetchedAt')).catch(() => {}),
			Promise.resolve(del('emojisEtag')).catch(() => {}),
		]);
		throw err;
	}
	await Promise.all([
		set('lastEmojisFetchedAt', now),
		nextEtag ? set('emojisEtag', nextEtag) : Promise.resolve(del('emojisEtag')).catch(() => {}),
	]);
}

export async function fetchCustomEmojis(force = false, options?: { foreground?: boolean }): Promise<void> {
	if (force) {
		return performFetchCustomEmojis(true, options?.foreground ?? true);
	}
	if (inFlightCatalogFetch != null) {
		return inFlightCatalogFetch;
	}
	const run = performFetchCustomEmojis(false, Boolean(options?.foreground)).finally(() => {
		if (inFlightCatalogFetch === run) {
			inFlightCatalogFetch = null;
		}
	});
	inFlightCatalogFetch = run;
	return run;
}

export async function ensureCustomEmojisCatalog(): Promise<void> {
	if (!hydrated) await customEmojisReady;
	if (
		hasAuthoritativeCatalog
		&& (customEmojis.value.length > 0 || (lastAuthoritativeFetchAt > 0 && (Date.now() - lastAuthoritativeFetchAt) < CUSTOM_EMOJIS_REFRESH_INTERVAL_MS))
	) {
		return;
	}
	if (inFlightCatalogFetch == null && cancelScheduledBootWarmup != null) {
		const cancel = cancelScheduledBootWarmup;
		cancelScheduledBootWarmup = null;
		cancel();
	}
	await fetchCustomEmojis(false, { foreground: true });
}

export async function fetchCustomEmojisForBoot(
	scheduleWarmup?: (run: () => Promise<void>, options: { hasCachedCatalog: boolean }) => (() => void) | void,
): Promise<void> {
	if (!hydrated) {
		void customEmojisReady.then(() => fetchCustomEmojisForBoot(scheduleWarmup));
		return;
	}
	const hasCachedCatalog = hasAuthoritativeCatalog && customEmojis.value.length > 0;
	if (!scheduleWarmup) {
		void fetchCustomEmojis().catch(error => console.error('Failed to refresh emojis:', error));
		return;
	}
	const cancel = scheduleWarmup(async () => {
		cancelScheduledBootWarmup = null;
		if (!hasCachedCatalog && hasAuthoritativeCatalog && customEmojis.value.length > 0) {
			return;
		}
		try {
			await fetchCustomEmojis();
		} catch (error) {
			console.error('Failed to refresh emojis:', error);
		}
	}, { hasCachedCatalog });
	if (typeof cancel === 'function') {
		cancelScheduledBootWarmup = cancel;
	}
}

export function getCustomEmojiTags() {
	if (cachedTags) return cachedTags;

	const tags = new Set<string>();
	for (const emoji of customEmojis.value) {
		for (const tag of emoji.aliases) {
			tags.add(tag);
		}
	}
	const res = Array.from(tags);
	cachedTags = res;
	return res;
}
