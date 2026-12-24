/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const EMOJI_SPRITE_CELL_SIZE = 64;
export const EMOJI_SPRITE_MAX_COLS = 8;
export const EMOJI_SPRITE_MAX_ROWS = 8;
export const EMOJI_SPRITE_PAGE_SIZE = EMOJI_SPRITE_MAX_COLS * EMOJI_SPRITE_MAX_ROWS;

export type EmojiSpriteSourceItem = {
	readonly name: string;
	readonly category?: string | null;
	readonly url: string;
};

export type EmojiSpriteSheetCell = {
	readonly name: string;
	readonly sourceUrl: string;
	readonly col: number;
	readonly row: number;
};

export type EmojiSpriteSheetSpec = {
	readonly hash: string;
	readonly url: string;
	readonly category: string;
	readonly pageIndex: number;
	readonly cols: number;
	readonly rows: number;
	readonly width: number;
	readonly height: number;
	readonly cells: readonly EmojiSpriteSheetCell[];
};

export type EmojiSpriteCellEntry = {
	readonly name: string;
	readonly sourceUrl: string;
	readonly category: string;
	readonly sheetHash: string;
	readonly sheetUrl: string;
	readonly col: number;
	readonly row: number;
	readonly cols: number;
	readonly rows: number;
};

export type EmojiSpriteLayout = {
	readonly sheetsByHash: Map<string, EmojiSpriteSheetSpec>;
	readonly entriesByName: Map<string, EmojiSpriteCellEntry>;
	readonly sheetsByCategory: Map<string, EmojiSpriteSheetSpec[]>;
};

export function normalizeEmojiSpriteCategory(rawCategory: string | null | undefined): string {
	if (!rawCategory || rawCategory === 'null') return '';
	return rawCategory
		.split('/')
		.map((part) => part.trim())
		.filter((part) => part.length > 0)
		.join('/');
}

function fmix32(value: number): number {
	let h = value >>> 0;
	h ^= h >>> 16;
	h = Math.imul(h, 0x85ebca6b) >>> 0;
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35) >>> 0;
	h ^= h >>> 16;
	return h >>> 0;
}

function toHex8(value: number): string {
	return (value >>> 0).toString(16).padStart(8, '0');
}

export function computeEmojiSpriteHash128(payload: string): string {
	let h0 = 0x811c9dc5;
	let h1 = 0x9e3779b1;
	let h2 = 0x85ebca77;
	let h3 = 0xc2b2ae3d;

	for (let i = 0; i < payload.length; i++) {
		const code = payload.charCodeAt(i);
		h0 = Math.imul(h0 ^ code, 0x01000193) >>> 0;
		h1 = Math.imul(h1 ^ (code + i + 1), 0x85ebca6b) >>> 0;
		h2 = Math.imul(h2 ^ ((code << 7) | (code >>> 9)), 0xc2b2ae35) >>> 0;
		h3 = Math.imul(h3 ^ (code ^ (i * 0x9e37)), 0x27d4eb2f) >>> 0;
	}

	const len = payload.length >>> 0;
	h0 = fmix32(h0 ^ len ^ Math.imul(h1, 0x9e3779b1));
	h1 = fmix32(h1 ^ len ^ Math.imul(h2, 0x85ebca77));
	h2 = fmix32(h2 ^ len ^ Math.imul(h3, 0xc2b2ae3d));
	h3 = fmix32(h3 ^ len ^ Math.imul(h0, 0x165667b1));

	return `${toHex8(h0)}${toHex8(h1)}${toHex8(h2)}${toHex8(h3)}`;
}

function compareByNameCodeUnits(a: { name: string }, b: { name: string }): number {
	return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

export function buildEmojiSpriteLayout(
	emojis: readonly EmojiSpriteSourceItem[],
): EmojiSpriteLayout {
	const sheetsByHash = new Map<string, EmojiSpriteSheetSpec>();
	const entriesByName = new Map<string, EmojiSpriteCellEntry>();
	const sheetsByCategory = new Map<string, EmojiSpriteSheetSpec[]>();
	const byCategory = new Map<string, EmojiSpriteSourceItem[]>();
	const seenNames = new Set<string>();

	for (let i = 0; i < emojis.length; i++) {
		const item = emojis[i]!;
		if (!item.name || !item.url || seenNames.has(item.name)) continue;
		seenNames.add(item.name);
		const category = normalizeEmojiSpriteCategory(item.category);
		let list = byCategory.get(category);
		if (!list) {
			list = [];
			byCategory.set(category, list);
		}
		list.push(item);
	}

	for (const [category, items] of byCategory) {
		items.sort(compareByNameCodeUnits);
		const categorySheets: EmojiSpriteSheetSpec[] = [];
		const pageCount = Math.ceil(items.length / EMOJI_SPRITE_PAGE_SIZE);
		for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
			const start = pageIndex * EMOJI_SPRITE_PAGE_SIZE;
			const pageItems = items.slice(start, start + EMOJI_SPRITE_PAGE_SIZE);
			const cols = Math.min(EMOJI_SPRITE_MAX_COLS, pageItems.length);
			const rows = Math.ceil(pageItems.length / EMOJI_SPRITE_MAX_COLS);
			const width = cols * EMOJI_SPRITE_CELL_SIZE;
			const height = rows * EMOJI_SPRITE_CELL_SIZE;
			const cells: EmojiSpriteSheetCell[] = new Array(pageItems.length);
			let hashPayload = `pari-emoji-sprite-v1\n${category}\n${pageIndex}\n${cols}x${rows}x${EMOJI_SPRITE_CELL_SIZE}\n`;

			for (let idx = 0; idx < pageItems.length; idx++) {
				const item = pageItems[idx]!;
				const col = idx % EMOJI_SPRITE_MAX_COLS;
				const row = Math.floor(idx / EMOJI_SPRITE_MAX_COLS);
				cells[idx] = {
					name: item.name,
					sourceUrl: item.url,
					col,
					row,
				};
				hashPayload += `${item.name}\0${item.url}\n`;
			}

			const hash = computeEmojiSpriteHash128(hashPayload);
			const url = `/emoji-sprites/${hash}.webp`;
			const spec: EmojiSpriteSheetSpec = {
				hash,
				url,
				category,
				pageIndex,
				cols,
				rows,
				width,
				height,
				cells,
			};
			sheetsByHash.set(hash, spec);
			categorySheets.push(spec);

			for (let idx = 0; idx < cells.length; idx++) {
				const cell = cells[idx]!;
				entriesByName.set(cell.name, {
					name: cell.name,
					sourceUrl: cell.sourceUrl,
					category,
					sheetHash: hash,
					sheetUrl: url,
					col: cell.col,
					row: cell.row,
					cols,
					rows,
				});
			}
		}
		sheetsByCategory.set(category, categorySheets);
	}

	return {
		sheetsByHash,
		entriesByName,
		sheetsByCategory,
	};
}

export function getEmojiSpriteCssPosition(
	entry: Pick<EmojiSpriteCellEntry, 'col' | 'row' | 'cols' | 'rows'>,
): { backgroundSize: string; backgroundPosition: string } {
	const xPct = entry.cols <= 1 ? 0 : (entry.col / (entry.cols - 1)) * 100;
	const yPct = entry.rows <= 1 ? 0 : (entry.row / (entry.rows - 1)) * 100;
	return {
		backgroundSize: `${entry.cols * 100}% ${entry.rows * 100}%`,
		backgroundPosition: `${xPct}% ${yPct}%`,
	};
}
