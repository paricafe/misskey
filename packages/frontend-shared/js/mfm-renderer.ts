/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { h } from 'vue';
import * as mfm from 'mfm-js';
import * as Misskey from 'misskey-js';
import { host } from './config.js';
import { hasHighlightMatch, sliceTextByHighlightRanges } from './antenna-keyword-highlight.js';
import type { CompiledHighlightKeyword } from './antenna-keyword-highlight.js';
import type { Component, VNode, SetupContext } from 'vue';

const VALID_TIME_RE = /^-?[0-9.]+s$/;
const VALID_COLOR_RE = /^[0-9a-f]{3,6}$/i;
const CR_RE = /(?:\r\n|\r)/g;
const LF_RE = /\n/g;
const WRAP_STYLE = 'white-space: pre-wrap;';
const NOWRAP_STYLE = 'white-space: pre; word-wrap: normal; overflow: hidden; text-overflow: ellipsis;';
const DEFAULT_MFM_OPTIONS: { advancedMfm: boolean; animatedMfm: boolean; emojiStyle?: string } = { advancedMfm: true, animatedMfm: true };
const BORDER_STYLES = new Set(['hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset']);
const FONT_FAMILIES: Record<string, string> = {
	serif: 'serif',
	monospace: 'monospace',
	cursive: 'cursive',
	fantasy: 'fantasy',
	emoji: 'emoji',
	math: 'math',
};

const MAX_MFM_AST_CACHE = 2048;
const MAX_MFM_SPECULATIVE_AST_CACHE = 512;
const MAX_MFM_AST_CACHE_TEXT_LEN = 8192;
const MFM_NODE_COST_WEIGHT = 48;
const MAX_MFM_FOREGROUND_COST = 1_500_000;
const MAX_MFM_SPECULATIVE_COST = 300_000;

type CostedMfmEntry = {
	ast: mfm.MfmNode[];
	cost: number;
};

const mfmAstCache = new Map<string, CostedMfmEntry>();
const mfmSimpleAstCache = new Map<string, CostedMfmEntry>();
const mfmSpeculativeAstCache = new Map<string, CostedMfmEntry>();
const mfmSpeculativeSimpleAstCache = new Map<string, CostedMfmEntry>();
let foregroundTotalCost = 0;
let speculativeTotalCost = 0;

function countMfmNodes(roots: readonly mfm.MfmNode[]): number {
	let count = 0;
	const stack: mfm.MfmNode[] = [...roots];
	while (stack.length > 0) {
		const node = stack.pop()!;
		count++;
		const children = (node as { children?: mfm.MfmNode[] }).children;
		if (Array.isArray(children)) {
			for (let i = 0; i < children.length; i++) {
				stack.push(children[i]!);
			}
		}
	}
	return count;
}

function computeMfmEntryCost(text: string, ast: readonly mfm.MfmNode[]): number {
	return text.length + countMfmNodes(ast) * MFM_NODE_COST_WEIGHT;
}

function deleteCosted(map: Map<string, CostedMfmEntry>, key: string, isSpeculative: boolean): void {
	const existing = map.get(key);
	if (!existing) return;
	map.delete(key);
	if (isSpeculative) {
		speculativeTotalCost = Math.max(0, speculativeTotalCost - existing.cost);
	} else {
		foregroundTotalCost = Math.max(0, foregroundTotalCost - existing.cost);
	}
}

function promoteOrInsertForeground(
	fgMap: Map<string, CostedMfmEntry>,
	ast: mfm.MfmNode[],
	text: string,
	knownCost?: number,
): void {
	const cost = knownCost ?? computeMfmEntryCost(text, ast);
	if (cost > MAX_MFM_FOREGROUND_COST / 4) return;
	if (fgMap.has(text)) {
		deleteCosted(fgMap, text, false);
	}
	const siblingMap = fgMap === mfmAstCache ? mfmSimpleAstCache : mfmAstCache;
	while (fgMap.size >= MAX_MFM_AST_CACHE || foregroundTotalCost + cost > MAX_MFM_FOREGROUND_COST) {
		if (fgMap.size > 0 && (fgMap.size >= MAX_MFM_AST_CACHE || fgMap.size >= siblingMap.size)) {
			const oldest = fgMap.keys().next().value;
			if (oldest !== undefined) deleteCosted(fgMap, oldest, false);
		} else if (siblingMap.size > 0) {
			const oldest = siblingMap.keys().next().value;
			if (oldest !== undefined) deleteCosted(siblingMap, oldest, false);
		} else {
			break;
		}
	}
	fgMap.set(text, { ast, cost });
	foregroundTotalCost += cost;
}

function insertSpeculative(
	specMap: Map<string, CostedMfmEntry>,
	ast: mfm.MfmNode[],
	text: string,
): void {
	const cost = computeMfmEntryCost(text, ast);
	if (cost > MAX_MFM_SPECULATIVE_COST / 4) return;
	if (specMap.has(text)) {
		deleteCosted(specMap, text, true);
	}
	const siblingMap = specMap === mfmSpeculativeAstCache ? mfmSpeculativeSimpleAstCache : mfmSpeculativeAstCache;
	while (specMap.size >= MAX_MFM_SPECULATIVE_AST_CACHE || speculativeTotalCost + cost > MAX_MFM_SPECULATIVE_COST) {
		if (specMap.size > 0 && (specMap.size >= MAX_MFM_SPECULATIVE_AST_CACHE || specMap.size >= siblingMap.size)) {
			const oldest = specMap.keys().next().value;
			if (oldest !== undefined) deleteCosted(specMap, oldest, true);
		} else if (siblingMap.size > 0) {
			const oldest = siblingMap.keys().next().value;
			if (oldest !== undefined) deleteCosted(siblingMap, oldest, true);
		} else {
			break;
		}
	}
	specMap.set(text, { ast, cost });
	speculativeTotalCost += cost;
}

export function parseMfmCached(text: string): mfm.MfmNode[] {
	if (text.length > MAX_MFM_AST_CACHE_TEXT_LEN) {
		return mfm.parse(text);
	}
	const hit = mfmAstCache.get(text);
	if (hit !== undefined) {
		mfmAstCache.delete(text);
		mfmAstCache.set(text, hit);
		return hit.ast;
	}
	const speculativeHit = mfmSpeculativeAstCache.get(text);
	if (speculativeHit !== undefined) {
		deleteCosted(mfmSpeculativeAstCache, text, true);
		promoteOrInsertForeground(mfmAstCache, speculativeHit.ast, text, speculativeHit.cost);
		return speculativeHit.ast;
	}
	const ast = mfm.parse(text);
	promoteOrInsertForeground(mfmAstCache, ast, text);
	return ast;
}

export function parseMfmSimpleCached(text: string): mfm.MfmNode[] {
	if (text.length > MAX_MFM_AST_CACHE_TEXT_LEN) {
		return mfm.parseSimple(text);
	}
	const hit = mfmSimpleAstCache.get(text);
	if (hit !== undefined) {
		mfmSimpleAstCache.delete(text);
		mfmSimpleAstCache.set(text, hit);
		return hit.ast;
	}
	const speculativeHit = mfmSpeculativeSimpleAstCache.get(text);
	if (speculativeHit !== undefined) {
		deleteCosted(mfmSpeculativeSimpleAstCache, text, true);
		promoteOrInsertForeground(mfmSimpleAstCache, speculativeHit.ast, text, speculativeHit.cost);
		return speculativeHit.ast;
	}
	const ast = mfm.parseSimple(text);
	promoteOrInsertForeground(mfmSimpleAstCache, ast, text);
	return ast;
}

export function hasMfmCached(text: string, plain = false): boolean {
	if (text.length === 0 || text.length > MAX_MFM_AST_CACHE_TEXT_LEN) return false;
	const fgMap = plain ? mfmSimpleAstCache : mfmAstCache;
	const specMap = plain ? mfmSpeculativeSimpleAstCache : mfmSpeculativeAstCache;
	return fgMap.has(text) || specMap.has(text);
}

export function warmMfmCached(text: string, plain = false): void {
	if (text.length === 0 || text.length > MAX_MFM_AST_CACHE_TEXT_LEN) return;
	const fgMap = plain ? mfmSimpleAstCache : mfmAstCache;
	const specMap = plain ? mfmSpeculativeSimpleAstCache : mfmSpeculativeAstCache;
	if (fgMap.has(text) || specMap.has(text)) return;
	const ast = plain ? mfm.parseSimple(text) : mfm.parse(text);
	insertSpeculative(specMap, ast, text);
}

export type CachedMfmAstEntry = {
	mode: 'full' | 'simple';
	text: string;
	ast: mfm.MfmNode[];
};

export function seedSpeculativeMfmAstBatch(entries: readonly CachedMfmAstEntry[]): void {
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i]!;
		if (!entry.text || entry.text.length > MAX_MFM_AST_CACHE_TEXT_LEN) continue;
		const fgMap = entry.mode === 'simple' ? mfmSimpleAstCache : mfmAstCache;
		const specMap = entry.mode === 'simple' ? mfmSpeculativeSimpleAstCache : mfmSpeculativeAstCache;
		if (fgMap.has(entry.text) || specMap.has(entry.text)) continue;
		insertSpeculative(specMap, entry.ast, entry.text);
	}
}

export function clearMfmAstCachesForTest(): void {
	mfmAstCache.clear();
	mfmSimpleAstCache.clear();
	mfmSpeculativeAstCache.clear();
	mfmSpeculativeSimpleAstCache.clear();
	foregroundTotalCost = 0;
	speculativeTotalCost = 0;
}

export function getMfmAstCacheStatsForTest(): {
	foregroundCount: number;
	foregroundCost: number;
	speculativeCount: number;
	speculativeCost: number;
} {
	return {
		foregroundCount: mfmAstCache.size + mfmSimpleAstCache.size,
		foregroundCost: foregroundTotalCost,
		speculativeCount: mfmSpeculativeAstCache.size + mfmSpeculativeSimpleAstCache.size,
		speculativeCost: speculativeTotalCost,
	};
}

function safeParseFloat(str: unknown): number | null {
	if (typeof str !== 'string' || str === '') return null;
	const num = parseFloat(str);
	if (isNaN(num)) return null;
	return num;
}

function validTime(t: string | boolean | null | undefined): string | null {
	if (t == null || typeof t === 'boolean') return null;
	return VALID_TIME_RE.test(t) ? t : null;
}

function validColor(c: unknown): string | null {
	if (typeof c !== 'string') return null;
	return VALID_COLOR_RE.test(c) ? c : null;
}

function encodeKeyPart(v: unknown): string {
	if (v === null) return 'n';
	if (v === undefined) return 'u';
	switch (typeof v) {
		case 'string':
			return `s${v.length}:${v}`;
		case 'number':
			return `d${Number.isFinite(v) ? v : 'n'}`;
		case 'boolean':
			return v ? 'b1' : 'b0';
		default:
			return `j${JSON.stringify(v)}`;
	}
}

function key1(nodePath: string, type: string, a: unknown): string {
	return `${nodePath}|${type}|${encodeKeyPart(a)}`;
}

function key2(nodePath: string, type: string, a: unknown, b: unknown): string {
	return `${nodePath}|${type}|${encodeKeyPart(a)}|${encodeKeyPart(b)}`;
}

function key3(nodePath: string, type: string, a: unknown, b: unknown, c: unknown): string {
	return `${nodePath}|${type}|${encodeKeyPart(a)}|${encodeKeyPart(b)}|${encodeKeyPart(c)}`;
}

const QUOTE_STYLE = `
display: block;
margin: 8px;
padding: 6px 0 6px 12px;
color: var(--MI_THEME-fg);
border-left: solid 3px var(--MI_THEME-fg);
opacity: 0.7;
`.split('\n').join(' ');

export type MfmBaseProps = {
	text: string;
	plain?: boolean;
	nowrap?: boolean;
	author?: Misskey.entities.UserLite;
	isNote?: boolean;
	emojiUrls?: Record<string, string>;
	rootScale?: number;
	nyaize?: boolean | 'respect';
	parsedNodes?: mfm.MfmNode[] | null;
	highlightKeywords?: readonly CompiledHighlightKeyword[] | null;
	highlightCaseSensitive?: boolean;
};

type MfmOptionalProps = {
	enableEmojiMenu?: boolean;
	enableEmojiMenuReaction?: boolean;
	linkNavigationBehavior?: unknown;
};

export type MfmEvents = {
	clickEv(id: string): void;
};

export type MfmRendererConfig = {
	components: () => {
		Url: Component;
		Link: Component;
		Mention: Component;
		A: Component;
		Time: Component;
		Emoji: Component;
		CustomEmoji: Component;
		Code?: Component;
		CodeInline?: Component;
		Search?: Component;
		Sparkle?: Component;
	};
	getOptions?: () => {
		advancedMfm: boolean;
		animatedMfm: boolean;
		emojiStyle?: string;
	};
	hasLocalEmoji?: (name: string) => boolean;
	supports?: {
		navigationBehavior?: boolean;
		emojiMenu?: boolean;
	};
};

export function createMfmRenderer<P extends MfmBaseProps = MfmBaseProps>(config: MfmRendererConfig) {
	const supportsNavigationBehavior = config.supports?.navigationBehavior ?? false;
	const supportsEmojiMenu = config.supports?.emojiMenu ?? false;
	let cachedComponents: ReturnType<MfmRendererConfig['components']> | null = null;

	return function (_props: P, { emit }: { emit: SetupContext<MfmEvents>['emit'] }) {
		const props = _props as P & MfmOptionalProps;
		const components = (cachedComponents ??= config.components());
		const { Url, Link, Mention, A, Time, Emoji, CustomEmoji, Code, CodeInline, Search, Sparkle } = components;

		const isNote = props.isNote ?? true;
		const shouldNyaize = props.nyaize ? (props.nyaize === 'respect' ? props.author?.isCat : false) : false;

		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		if (props.text == null || props.text === '') return;

		const rootAst = props.parsedNodes ?? (props.plain ? parseMfmSimpleCached : parseMfmCached)(props.text);

		const { advancedMfm, animatedMfm, emojiStyle } = config.getOptions?.() ?? DEFAULT_MFM_OPTIONS;
		const useAnim = advancedMfm && animatedMfm;

		const linkProps = supportsNavigationBehavior ? { navigationBehavior: props.linkNavigationBehavior } : null;
		const hashtagProps = supportsNavigationBehavior ? { behavior: props.linkNavigationBehavior } : null;
		const emojiMenuProps = supportsEmojiMenu ? { menu: props.enableEmojiMenu, menuReaction: props.enableEmojiMenuReaction } : null;
		const activeHighlight = !props.plain && props.highlightKeywords != null && props.highlightKeywords.length > 0
			? props.highlightKeywords
			: null;
		const highlightCase = props.highlightCaseSensitive ?? false;

		const renderHighlightedInline = (rawText: string, applyNyaize: boolean): (VNode | string)[] | null => {
			if (!activeHighlight || rawText === '') return null;
			const segments = sliceTextByHighlightRanges(rawText, activeHighlight, highlightCase);
			if (segments === null) return null;
			const nodes: (VNode | string)[] = [];
			for (let i = 0; i < segments.length; i++) {
				const seg = segments[i]!;
				const segText = applyNyaize ? Misskey.nyaize(seg.text) : seg.text;
				if (segText === '') continue;
				if (seg.highlighted) {
					nodes.push(h('mark', { class: '_antennaHighlight' }, segText));
				} else {
					nodes.push(segText);
				}
			}
			return nodes;
		};

		const pushHighlightedText = (rawInput: string, applyNyaize: boolean, out: (VNode | string)[]): boolean => {
			if (!activeHighlight || rawInput === '') return false;
			const normalized = rawInput.includes('\r') ? rawInput.replace(CR_RE, '\n') : rawInput;
			const segments = sliceTextByHighlightRanges(normalized, activeHighlight, highlightCase);
			if (segments === null) return false;
			for (let i = 0; i < segments.length; i++) {
				const seg = segments[i]!;
				const segText = applyNyaize ? Misskey.nyaize(seg.text) : seg.text;
				const nlIdx = segText.indexOf('\n');
				if (nlIdx === -1) {
					if (segText !== '') {
						out.push(seg.highlighted ? h('mark', { class: '_antennaHighlight' }, segText) : segText);
					}
					continue;
				}
				const firstPart = segText.slice(0, nlIdx);
				if (firstPart !== '') {
					out.push(seg.highlighted ? h('mark', { class: '_antennaHighlight' }, firstPart) : firstPart);
				}
				let start = nlIdx + 1;
				while (true) {
					out.push(h('br'));
					const nextNl = segText.indexOf('\n', start);
					if (nextNl === -1) {
						const tail = segText.slice(start);
						if (tail !== '') {
							out.push(seg.highlighted ? h('mark', { class: '_antennaHighlight' }, tail) : tail);
						}
						break;
					}
					const part = segText.slice(start, nextNl);
					if (part !== '') {
						out.push(seg.highlighted ? h('mark', { class: '_antennaHighlight' }, part) : part);
					}
					start = nextNl + 1;
				}
			}
			return true;
		};

		const genEl = (ast: mfm.MfmNode[], scale: number, disableNyaize = false, path = ''): (VNode | string)[] => {
			const out: (VNode | string)[] = [];
			genElInto(ast, scale, disableNyaize, path, out);
			return out;
		};

		const genElInto = (ast: mfm.MfmNode[], scale: number, disableNyaize: boolean, path: string, out: (VNode | string)[]): void => {
			for (let index = 0; index < ast.length; index++) {
				const token = ast[index];
				const nodePath = `${path}/${index}`;
				switch (token.type) {
					case 'text': {
						if (activeHighlight && pushHighlightedText(token.props.text, !disableNyaize && Boolean(shouldNyaize), out)) {
							break;
						}
						let text = token.props.text;
						if (text.includes('\r')) {
							text = text.replace(CR_RE, '\n');
						}
						if (!disableNyaize && shouldNyaize) {
							text = Misskey.nyaize(text);
						}

						if (!props.plain) {
							const nlIdx = text.indexOf('\n');
							if (nlIdx === -1) {
								out.push(text);
							} else {
								out.push(text.slice(0, nlIdx));
								let start = nlIdx + 1;
								while (true) {
									out.push(h('br'));
									const nextNl = text.indexOf('\n', start);
									if (nextNl === -1) {
										out.push(text.slice(start));
										break;
									}
									out.push(text.slice(start, nextNl));
									start = nextNl + 1;
								}
							}
						} else {
							out.push(text.includes('\n') ? text.replace(LF_RE, ' ') : text);
						}
						break;
					}

					case 'bold': {
						out.push(h('b', genEl(token.children, scale, false, nodePath)));
						break;
					}

					case 'strike': {
						out.push(h('del', genEl(token.children, scale, false, nodePath)));
						break;
					}

					case 'italic': {
						out.push(h('i', {
							style: 'font-style: oblique;',
						}, genEl(token.children, scale, false, nodePath)));
						break;
					}

					case 'fn': {
						let style: string | undefined;
						let fnHandled = true;
						let nextScale = scale;
						switch (token.props.name) {
							case 'tada': {
								const speed = validTime(token.props.args.speed) ?? '1s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = 'font-size: 150%;' + (useAnim ? `animation: global-tada ${speed} linear infinite both; animation-delay: ${delay};` : '');
								break;
							}
							case 'jelly': {
								const speed = validTime(token.props.args.speed) ?? '1s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = (useAnim ? `animation: mfm-rubberBand ${speed} linear infinite both; animation-delay: ${delay};` : '');
								break;
							}
							case 'twitch': {
								const speed = validTime(token.props.args.speed) ?? '0.5s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = useAnim ? `animation: mfm-twitch ${speed} ease infinite; animation-delay: ${delay};` : '';
								break;
							}
							case 'shake': {
								const speed = validTime(token.props.args.speed) ?? '0.5s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = useAnim ? `animation: mfm-shake ${speed} ease infinite; animation-delay: ${delay};` : '';
								break;
							}
							case 'spin': {
								const direction =
									token.props.args.left ? 'reverse' :
									token.props.args.alternate ? 'alternate' :
									'normal';
								const anime =
									token.props.args.x ? 'mfm-spinX' :
									token.props.args.y ? 'mfm-spinY' :
									'mfm-spin';
								const speed = validTime(token.props.args.speed) ?? '1.5s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = useAnim ? `animation: ${anime} ${speed} linear infinite; animation-direction: ${direction}; animation-delay: ${delay};` : '';
								break;
							}
							case 'jump': {
								const speed = validTime(token.props.args.speed) ?? '0.75s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = useAnim ? `animation: mfm-jump ${speed} linear infinite; animation-delay: ${delay};` : '';
								break;
							}
							case 'bounce': {
								const speed = validTime(token.props.args.speed) ?? '0.75s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = useAnim ? `animation: mfm-bounce ${speed} linear infinite; transform-origin: center bottom; animation-delay: ${delay};` : '';
								break;
							}
							case 'flip': {
								const transform =
									(token.props.args.h && token.props.args.v) ? 'scale(-1, -1)' :
									token.props.args.v ? 'scaleY(-1)' :
									'scaleX(-1)';
								style = `transform: ${transform};`;
								break;
							}
							case 'x2': {
								fnHandled = false;
								out.push(h('span', {
									class: advancedMfm ? 'mfm-x2' : '',
								}, genEl(token.children, scale * 2, false, nodePath)));
								break;
							}
							case 'x3': {
								fnHandled = false;
								out.push(h('span', {
									class: advancedMfm ? 'mfm-x3' : '',
								}, genEl(token.children, scale * 3, false, nodePath)));
								break;
							}
							case 'x4': {
								fnHandled = false;
								out.push(h('span', {
									class: advancedMfm ? 'mfm-x4' : '',
								}, genEl(token.children, scale * 4, false, nodePath)));
								break;
							}
							case 'font': {
								const args = token.props.args;
								for (const keyName in FONT_FAMILIES) {
									if (args[keyName]) {
										style = `font-family: ${FONT_FAMILIES[keyName]};`;
										break;
									}
								}
								break;
							}
							case 'blur': {
								fnHandled = false;
								out.push(h('span', {
									class: '_mfm_blur_',
								}, genEl(token.children, scale, false, nodePath)));
								break;
							}
							case 'rainbow': {
								if (!useAnim) {
									fnHandled = false;
									out.push(h('span', {
										class: '_mfm_rainbow_fallback_',
									}, genEl(token.children, scale, false, nodePath)));
									break;
								}
								const speed = validTime(token.props.args.speed) ?? '1s';
								const delay = validTime(token.props.args.delay) ?? '0s';
								style = `animation: mfm-rainbow ${speed} linear infinite; animation-delay: ${delay};`;
								break;
							}
							case 'sparkle': {
								fnHandled = false;
								if (!useAnim || Sparkle == null) {
									genElInto(token.children, scale, false, nodePath, out);
									break;
								}
								const sparkleChildren = genEl(token.children, scale, false, nodePath);
								out.push(h(Sparkle, {}, { default: () => sparkleChildren }));
								break;
							}
							case 'rotate': {
								const degrees = safeParseFloat(token.props.args.deg) ?? 90;
								style = `transform: rotate(${degrees}deg); transform-origin: center center;`;
								break;
							}
							case 'position': {
								if (!advancedMfm) {
									style = '';
									break;
								}
								const x = safeParseFloat(token.props.args.x) ?? 0;
								const y = safeParseFloat(token.props.args.y) ?? 0;
								style = `transform: translateX(${x}em) translateY(${y}em);`;
								break;
							}
							case 'scale': {
								if (!advancedMfm) {
									style = '';
									break;
								}
								const x = Math.min(safeParseFloat(token.props.args.x) ?? 1, 5);
								const y = Math.min(safeParseFloat(token.props.args.y) ?? 1, 5);
								style = `transform: scale(${x}, ${y});`;
								nextScale = scale * Math.max(x, y);
								break;
							}
							case 'fg': {
								const color = validColor(token.props.args.color) ?? 'f00';
								style = `color: #${color}; overflow-wrap: anywhere;`;
								break;
							}
							case 'bg': {
								const color = validColor(token.props.args.color) ?? 'f00';
								style = `background-color: #${color}; overflow-wrap: anywhere;`;
								break;
							}
							case 'border': {
								const parsedColor = validColor(token.props.args.color);
								const color = parsedColor ? `#${parsedColor}` : 'var(--MI_THEME-accent)';
								let b_style = token.props.args.style;
								if (typeof b_style !== 'string' || !BORDER_STYLES.has(b_style)) {
									b_style = 'solid';
								}
								const width = safeParseFloat(token.props.args.width) ?? 1;
								const radius = safeParseFloat(token.props.args.radius) ?? 0;
								style = `border: ${width}px ${b_style} ${color}; border-radius: ${radius}px;${token.props.args.noclip ? '' : ' overflow: clip;'}`;
								break;
							}
							case 'ruby': {
								fnHandled = false;
								const applyNyaize = !disableNyaize && Boolean(shouldNyaize);
								if (token.children.length === 1) {
									const child = token.children[0];
									const rawText = child.type === 'text' ? child.props.text : '';
									const separator = rawText.includes('|') ? '|' : ' ';
									const separatorIndex = rawText.indexOf(separator);
									const rawBase = separatorIndex === -1 ? rawText : rawText.slice(0, separatorIndex);
									const rawRt = separatorIndex === -1 ? '' : rawText.slice(separatorIndex + 1);
									if (activeHighlight) {
										const baseNodes = renderHighlightedInline(rawBase, applyNyaize) ?? (applyNyaize ? Misskey.nyaize(rawBase) : rawBase);
										const rtNodes = renderHighlightedInline(rawRt, applyNyaize) ?? (applyNyaize ? Misskey.nyaize(rawRt) : rawRt);
										out.push(h('ruby', {}, [
											...(Array.isArray(baseNodes) ? baseNodes : [baseNodes]),
											h('rt', rtNodes),
										]));
									} else {
										const text = applyNyaize ? Misskey.nyaize(rawText) : rawText;
										const sep = text.includes('|') ? '|' : ' ';
										const sepIdx = text.indexOf(sep);
										const base = sepIdx === -1 ? text : text.slice(0, sepIdx);
										const rt = sepIdx === -1 ? '' : text.slice(sepIdx + 1);
										out.push(h('ruby', {}, [base, h('rt', rt)]));
									}
								} else {
									const lastIdx = token.children.length - 1;
									const rt = token.children[lastIdx];
									const rawRt = (rt.type === 'text' ? rt.props.text : '').trim();
									const rubyChildren = genEl(token.children.slice(0, lastIdx), scale, false, nodePath);
									const rtNodes = activeHighlight ? renderHighlightedInline(rawRt, applyNyaize) : null;
									rubyChildren.push(h('rt', rtNodes ?? (applyNyaize ? Misskey.nyaize(rawRt) : rawRt)));
									out.push(h('ruby', {}, rubyChildren));
								}
								break;
							}
							case 'unixtime': {
								fnHandled = false;
								const child = token.children[0];
								const unixtime = parseInt(child.type === 'text' ? child.props.text : '');
								out.push(h('span', {
									style: 'display: inline-block; font-size: 90%; border: solid 1px var(--MI_THEME-divider); border-radius: 999px; padding: 4px 10px 4px 6px;',
								}, [
									h('i', {
										class: 'ti ti-clock',
										style: 'margin-right: 0.25em;',
									}),
									h(Time, {
										key: key1(nodePath, token.type, unixtime),
										time: unixtime * 1000,
										mode: 'detail',
									}),
								]));
								break;
							}
							case 'clickable': {
								fnHandled = false;
								out.push(h('span', {
									style: 'user-select: none;',
									onClick(ev: PointerEvent): void {
										ev.stopPropagation();
										ev.preventDefault();
										const clickEv = typeof token.props.args.ev === 'string' ? token.props.args.ev : '';
										emit('clickEv', clickEv);
									},
								}, genEl(token.children, scale, false, nodePath)));
								break;
							}
						}
						if (fnHandled) {
							if (style === undefined) {
								out.push(h('span', {}, ['$[', token.props.name, ' ', ...genEl(token.children, nextScale, false, nodePath), ']']));
							} else {
								out.push(h('span', {
									style: 'display: inline-block; ' + style,
								}, genEl(token.children, nextScale, false, nodePath)));
							}
						}
						break;
					}

					case 'small': {
						out.push(h('small', {
							style: 'opacity: 0.7;',
						}, genEl(token.children, scale, false, nodePath)));
						break;
					}

					case 'center': {
						out.push(h('div', {
							style: 'text-align:center;',
						}, genEl(token.children, scale, false, nodePath)));
						break;
					}

					case 'url': {
						const urlVNode = h(Url, {
							key: key1(nodePath, token.type, token.props.url),
							url: token.props.url,
							rel: 'nofollow noopener',
							...linkProps,
						});
						if (activeHighlight && hasHighlightMatch(token.props.url, activeHighlight, highlightCase)) {
							out.push(h('mark', {
								key: key1(nodePath, 'url-hl', token.props.url),
								class: '_antennaHighlight',
							}, [urlVNode]));
						} else {
							out.push(urlVNode);
						}
						break;
					}

					case 'link': {
						const linkChildren = genEl(token.children, scale, true, nodePath);
						out.push(h(Link, {
							key: key1(nodePath, token.type, token.props.url),
							url: token.props.url,
							rel: 'nofollow noopener',
							...linkProps,
						}, { default: () => linkChildren }));
						break;
					}

					case 'mention': {
						const mentionHost = (token.props.host == null && props.author && props.author.host != null ? props.author.host : token.props.host) ?? host;
						out.push(h(Mention, {
							key: key2(nodePath, token.type, token.props.username, mentionHost),
							host: mentionHost,
							username: token.props.username,
							...linkProps,
						}));
						break;
					}

					case 'hashtag': {
						const display = `#${token.props.hashtag}`;
						const segments = activeHighlight ? sliceTextByHighlightRanges(display, activeHighlight, highlightCase) : null;
						out.push(h(A, {
							key: key2(nodePath, token.type, isNote, token.props.hashtag),
							to: isNote ? `/tags/${encodeURIComponent(token.props.hashtag)}` : `/user-tags/${encodeURIComponent(token.props.hashtag)}`,
							style: 'color:var(--MI_THEME-hashtag);',
							...hashtagProps,
						}, {
							default: () => segments === null
								? display
								: segments.map((seg) => seg.highlighted ? h('mark', { class: '_antennaHighlight' }, seg.text) : seg.text),
						}));
						break;
					}

					case 'blockCode': {
						if (Code == null) {
							out.push(h('code', {
								key: key2(nodePath, token.type, token.props.code, token.props.lang),
								lang: token.props.lang ?? undefined,
							}, token.props.code));
						} else {
							out.push(h(Code, {
								key: key2(nodePath, token.type, token.props.code, token.props.lang),
								code: token.props.code,
								lang: token.props.lang ?? undefined,
							}));
						}
						break;
					}

					case 'inlineCode': {
						if (CodeInline == null) {
							out.push(h('code', {
								key: key1(nodePath, token.type, token.props.code),
							}, token.props.code));
						} else {
							out.push(h(CodeInline, {
								key: key1(nodePath, token.type, token.props.code),
								code: token.props.code,
							}));
						}
						break;
					}

					case 'quote': {
						out.push(h(!props.nowrap ? 'div' : 'span', {
							style: QUOTE_STYLE,
						}, genEl(token.children, scale, true, nodePath)));
						break;
					}

					case 'emojiCode': {
						let emojiVNode: VNode;
						if (props.author?.host == null || config.hasLocalEmoji?.(token.props.name)) {
							emojiVNode = h(CustomEmoji, {
								key: key2(nodePath, token.type, token.props.name, null),
								name: token.props.name,
								normal: props.plain,
								host: null,
								useOriginalSize: scale >= 2.5,
								...emojiMenuProps,
								fallbackToImage: false,
							});
						} else {
							// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
							if (props.emojiUrls && (props.emojiUrls[token.props.name] == null)) {
								emojiVNode = h('span', `:${token.props.name}:`);
							} else {
								emojiVNode = h(CustomEmoji, {
									key: key3(nodePath, token.type, token.props.name, props.author.host, props.emojiUrls?.[token.props.name]),
									name: token.props.name,
									url: props.emojiUrls && props.emojiUrls[token.props.name],
									normal: props.plain,
									host: props.author.host,
									useOriginalSize: scale >= 2.5,
									...(supportsEmojiMenu ? { menu: props.enableEmojiMenu, menuReaction: false } : {}),
								});
							}
						}
						if (activeHighlight && hasHighlightMatch(`:${token.props.name}:`, activeHighlight, highlightCase)) {
							out.push(h('mark', {
								key: key1(nodePath, 'emojiCode-hl', token.props.name),
								class: '_antennaHighlight _antennaHighlightMedia',
							}, [emojiVNode]));
						} else {
							out.push(emojiVNode);
						}
						break;
					}

					case 'unicodeEmoji': {
						const emojiVNode = h(Emoji, {
							key: key2(nodePath, token.type, token.props.emoji, emojiStyle),
							emoji: token.props.emoji,
							...emojiMenuProps,
						});
						if (activeHighlight && hasHighlightMatch(token.props.emoji, activeHighlight, highlightCase)) {
							out.push(h('mark', {
								key: key2(nodePath, 'unicodeEmoji-hl', token.props.emoji, emojiStyle),
								class: '_antennaHighlight _antennaHighlightMedia',
							}, [emojiVNode]));
						} else {
							out.push(emojiVNode);
						}
						break;
					}

					case 'mathInline': {
						out.push(h('code', token.props.formula));
						break;
					}

					case 'mathBlock': {
						out.push(h('code', token.props.formula));
						break;
					}

					case 'search': {
						if (Search == null) {
							out.push(h('div', {
								key: key1(nodePath, token.type, token.props.query),
							}, token.props.query));
						} else {
							out.push(h(Search, {
								key: key1(nodePath, token.type, token.props.query),
								q: token.props.query,
							}));
						}
						break;
					}

					case 'plain': {
						out.push(h('span', genEl(token.children, scale, true, nodePath)));
						break;
					}

					default: {
						// @ts-expect-error 存在しないASTタイプ
						console.error('unrecognized ast type:', token.type);
						break;
					}
				}
			}
		};

		return h('span', {
			style: props.nowrap ? NOWRAP_STYLE : WRAP_STYLE,
		}, genEl(rootAst, props.rootScale ?? 1));
	};
}
