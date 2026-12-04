/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { DEFAULT_EMOJIS } from '@@/js/const.js';
import {
	emojiCharByCategory,
	emojilist,
	unicodeEmojiCategories,
	type UnicodeEmojiDef,
} from '@@/js/emojilist.js';
import { lang } from '@@/js/config.js';
import { getStoreVal, setStoreVal } from '@/core/preferences.js';
import type { getCustomEmojis } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';

export type CustomEmojiEntry = ReturnType<typeof getCustomEmojis>[number];

export type UnicodeCategoryKey = typeof unicodeEmojiCategories[number];
export type EmojiPickerMode = 'index' | 'custom' | 'unicode';

export type EmojiCategoryMeta = {
	key: UnicodeCategoryKey;
	icon: string;
	preview: string;
	labels: { zh: string; zhTw: string; ja: string; en: string };
	keywords: string[];
};

export const UNICODE_CATEGORY_META: readonly EmojiCategoryMeta[] = [
	{
		key: 'face',
		icon: 'mood-happy',
		preview: '😀',
		labels: { zh: '表情与情感', zhTw: '表情與情感', ja: '顔文字と感情', en: 'Smileys & Emotion' },
		keywords: ['face', 'smile', 'emotion', '表情', '笑', '脸', '顔'],
	},
	{
		key: 'people',
		icon: 'users',
		preview: '👋',
		labels: { zh: '人物与手势', zhTw: '人物與手勢', ja: '人とジェスチャー', en: 'People & Body' },
		keywords: ['people', 'hand', 'person', '人物', '手势', '人'],
	},
	{
		key: 'animals_and_nature',
		icon: 'leaf',
		preview: '🐱',
		labels: { zh: '动物与自然', zhTw: '動物與自然', ja: '動物と自然', en: 'Animals & Nature' },
		keywords: ['animal', 'nature', 'plant', 'cat', 'dog', '动物', '自然', '植物', '猫', '動物'],
	},
	{
		key: 'food_and_drink',
		icon: 'coffee',
		preview: '🍔',
		labels: { zh: '美食与饮品', zhTw: '美食與飲品', ja: '食べ物と飲み物', en: 'Food & Drink' },
		keywords: ['food', 'drink', 'eat', '美食', '食物', '饮品', '食'],
	},
	{
		key: 'activity',
		icon: 'trophy',
		preview: '⚽',
		labels: { zh: '活动与运动', zhTw: '活動與運動', ja: 'アクティビティ', en: 'Activities' },
		keywords: ['activity', 'sport', 'game', '活动', '运动', '游戏'],
	},
	{
		key: 'travel_and_places',
		icon: 'map-pin',
		preview: '✈️',
		labels: { zh: '旅行与地点', zhTw: '旅行與地點', ja: '旅行と場所', en: 'Travel & Places' },
		keywords: ['travel', 'place', 'car', '旅行', '地点', '交通'],
	},
	{
		key: 'objects',
		icon: 'bulb',
		preview: '💡',
		labels: { zh: '物品', zhTw: '物品', ja: 'オブジェクト', en: 'Objects' },
		keywords: ['object', 'tool', 'tech', '物品', '工具'],
	},
	{
		key: 'symbols',
		icon: 'sparkles',
		preview: '✨',
		labels: { zh: '符号', zhTw: '符號', ja: '記号', en: 'Symbols' },
		keywords: ['symbol', 'heart', 'sign', '符号', '爱心', '記号'],
	},
	{
		key: 'flags',
		icon: 'flag',
		preview: '🚩',
		labels: { zh: '旗帜', zhTw: '旗幟', ja: '旗', en: 'Flags' },
		keywords: ['flag', 'country', '旗帜', '国旗', '旗'],
	},
];

const CATEGORY_META_MAP = new Map<UnicodeCategoryKey, EmojiCategoryMeta>(
	UNICODE_CATEGORY_META.map((item) => [item.key, item]),
);

function resolveBucket(): 'zh' | 'zhTw' | 'ja' | 'en' {
	const raw = (pakkiStorage.getItem('lang') || lang || 'en-US').toLowerCase();
	if (raw.startsWith('zh-tw') || raw.startsWith('zh-hk') || raw.startsWith('zh-hant')) return 'zhTw';
	if (raw.startsWith('zh')) return 'zh';
	if (raw.startsWith('ja')) return 'ja';
	return 'en';
}

export function getUnicodeCategoryLabel(key: UnicodeCategoryKey): string {
	const meta = CATEGORY_META_MAP.get(key);
	if (!meta) return key;
	return meta.labels[resolveBucket()];
}

export function getUnicodeCategoryChars(key: UnicodeCategoryKey): readonly string[] {
	return emojiCharByCategory.get(key) ?? [];
}

export const FALLBACK_PINNED_EMOJIS: readonly string[] = DEFAULT_EMOJIS;

export type CustomEmojiFolderNode = {
	id: string;
	label: string;
	emojis: CustomEmojiEntry[];
	children: CustomEmojiFolderNode[];
	totalCount: number;
	preview: CustomEmojiEntry | null;
};

export function buildCustomEmojiFolderTree(
	customEmojis: readonly CustomEmojiEntry[],
	otherLabel: string,
): CustomEmojiFolderNode[] {
	const rootChildren: CustomEmojiFolderNode[] = [];
	const uncategorized: CustomEmojiEntry[] = [];

	const findOrCreate = (siblings: CustomEmojiFolderNode[], id: string, label: string): CustomEmojiFolderNode => {
		let node = siblings.find((item) => item.id === id);
		if (!node) {
			node = { id, label, emojis: [], children: [], totalCount: 0, preview: null };
			siblings.push(node);
		}
		return node;
	};

	for (const emoji of customEmojis) {
		const rawCat = emoji.category?.trim();
		if (!rawCat || rawCat === 'null') {
			uncategorized.push(emoji);
			continue;
		}
		const parts = rawCat.split('/').map((p) => p.trim()).filter(Boolean);
		if (parts.length === 0) {
			uncategorized.push(emoji);
			continue;
		}
		let siblings = rootChildren;
		let target: CustomEmojiFolderNode | null = null;
		let prefix = '';
		for (const part of parts) {
			prefix = prefix ? `${prefix}/${part}` : part;
			target = findOrCreate(siblings, prefix, part);
			siblings = target.children;
		}
		target?.emojis.push(emoji);
	}

	const finalize = (nodes: CustomEmojiFolderNode[]): void => {
		nodes.sort((a, b) => a.label.localeCompare(b.label));
		for (const node of nodes) {
			finalize(node.children);
			let total = node.emojis.length;
			let preview: CustomEmojiEntry | null = node.emojis[0] ?? null;
			for (const child of node.children) {
				total += child.totalCount;
				if (!preview && child.preview) {
					preview = child.preview;
				}
			}
			node.totalCount = total;
			node.preview = preview;
		}
	};

	finalize(rootChildren);
	if (uncategorized.length > 0) {
		rootChildren.push({
			id: '__other__',
			label: otherLabel,
			emojis: uncategorized,
			children: [],
			totalCount: uncategorized.length,
			preview: uncategorized[0] ?? null,
		});
	}
	return rootChildren;
}

export function recordRecentlyUsedEmoji(emoji: string, pinnedList: readonly string[]): void {
	if (pinnedList.includes(emoji)) return;
	const current = getStoreVal('recentlyUsedEmojis');
	const next = [emoji, ...current.filter((item) => item !== emoji)].slice(0, 32);
	setStoreVal('recentlyUsedEmojis', next);
}

export function searchEmojiCatalog(
	rawQuery: string,
	customEmojis: readonly CustomEmojiEntry[],
	limit = 120,
): { custom: CustomEmojiEntry[]; unicode: UnicodeEmojiDef[] } {
	const q = rawQuery.trim().replace(/^:+|:+$/g, '').toLowerCase();
	if (!q) return { custom: [], unicode: [] };
	const terms = q.split(/\s+/).filter(Boolean);

	const customScored: Array<{ score: number; emoji: CustomEmojiEntry }> = [];
	for (const emoji of customEmojis) {
		const name = emoji.name.toLowerCase();
		const aliases = (emoji.aliases ?? []).map((a) => a.toLowerCase());
		const cat = (emoji.category ?? '').toLowerCase();
		let score = 0;
		if (terms.length === 1) {
			const t = terms[0];
			if (name === t) score = 100;
			else if (aliases.includes(t)) score = 90;
			else if (name.startsWith(t)) score = 80;
			else if (aliases.some((a) => a.startsWith(t))) score = 70;
			else if (name.includes(t)) score = 60;
			else if (aliases.some((a) => a.includes(t))) score = 50;
			else if (cat.includes(t)) score = 35;
		} else {
			const haystack = `${name} ${aliases.join(' ')} ${cat}`;
			if (terms.every((t) => haystack.includes(t))) {
				score = terms.every((t) => name.includes(t)) ? 75 : 55;
			}
		}
		if (score > 0) customScored.push({ score, emoji });
	}
	customScored.sort((a, b) => b.score - a.score || a.emoji.name.localeCompare(b.emoji.name));

	const unicodeScored: Array<{ score: number; emoji: UnicodeEmojiDef }> = [];
	for (const emoji of emojilist) {
		const name = emoji.name.toLowerCase();
		const meta = CATEGORY_META_MAP.get(emoji.category);
		let score = 0;
		if (emoji.char === rawQuery.trim()) {
			score = 110;
		} else if (terms.length === 1) {
			const t = terms[0];
			if (name === t) score = 100;
			else if (name.startsWith(t)) score = 80;
			else if (name.includes(`_${t}`) || name.includes(` ${t}`)) score = 72;
			else if (name.includes(t)) score = 60;
			else if (meta && (meta.keywords.some((k) => k.includes(t)) || Object.values(meta.labels).some((l) => l.toLowerCase().includes(t)))) {
				score = 35;
			}
		} else {
			const catText = meta ? `${meta.keywords.join(' ')} ${Object.values(meta.labels).join(' ')}`.toLowerCase() : '';
			const haystack = `${name} ${catText}`;
			if (terms.every((t) => haystack.includes(t))) {
				score = terms.every((t) => name.includes(t)) ? 75 : 45;
			}
		}
		if (score > 0) unicodeScored.push({ score, emoji });
	}
	unicodeScored.sort((a, b) => b.score - a.score);

	return {
		custom: customScored.slice(0, limit).map((x) => x.emoji),
		unicode: unicodeScored.slice(0, limit).map((x) => x.emoji),
	};
}

export { emojilist, unicodeEmojiCategories };
