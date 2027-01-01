/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	ANTENNA_KEYWORD_GROUPS_MAX,
	ANTENNA_KEYWORD_LENGTH_MAX,
	ANTENNA_KEYWORDS_PER_GROUP_MAX,
	compileAntennaHighlight,
	findMergedHighlightRanges,
	mergeAntennaHighlightRecordsLww,
	normalizeAntennaHighlightRecord,
	pruneAntennaHighlightRecord,
	removeAntennaHighlightFromRecord,
	resolveNoteMatchedKeywords,
	setAntennaHighlightInRecord,
	sliceTextByHighlightRanges,
	stripMentionsForAntenna,
	truncateByCodePoints,
} from '@@/js/antenna-keyword-highlight.js';

describe('antenna keyword highlight shared primitives', () => {
	test('stripMentionsForAntenna matches backend AntennaService mention stripping rules', () => {
		expect(stripMentionsForAntenna('contact@example.com first.last+1@sub.domain.org user_@mail.test'))
			.toBe('contact@example.com first.last+1@sub.domain.org user_@mail.test');
		expect(stripMentionsForAntenna('See https://misskey.io/@alice and `@Injectable()` cc @bob@xn--efvy67h.example.'))
			.toBe('See https://misskey.io/@alice and `@Injectable()` cc \n.');
		expect(stripMentionsForAntenna('回复@rustacean@misskey.example.com 今天天气不错 @local_friend'))
			.toBe('回复\n 今天天气不错 \n');
		expect(stripMentionsForAntenna('```ts\n@Component()\nclass Demo {}\n```\n$[tada @carol@remote-site.net] <plain>@literal_acct</plain>'))
			.toBe('```ts\n@Component()\nclass Demo {}\n```\n$[tada \n] <plain>@literal_acct</plain>');
		expect(stripMentionsForAntenna('<https://example.com/@dave> `a@b` @eve'))
			.toBe('<https://example.com/@dave> `a@b` \n');
	});

	test('truncateByCodePoints respects BMP and astral surrogate pairs at 128 code points', () => {
		const bmp = 'a'.repeat(140);
		expect(truncateByCodePoints(bmp, ANTENNA_KEYWORD_LENGTH_MAX)).toHaveLength(128);

		const emojis = '🎨'.repeat(135);
		const truncated = truncateByCodePoints(emojis, ANTENNA_KEYWORD_LENGTH_MAX);
		expect(Array.from(truncated)).toHaveLength(128);
		expect(truncated).toHaveLength(256);
	});

	test('compileAntennaHighlight enforces 100x16 quota limits and WeakMap cache invalidation', () => {
		const hugeGroups = Array.from({ length: 120 }, (_unused, g) => (
			Array.from({ length: 20 }, (_unused2, w) => `g${g}w${w}`)
		));
		const antenna = { keywords: hugeGroups, caseSensitive: false };
		const compiled1 = compileAntennaHighlight(antenna);
		const compiled2 = compileAntennaHighlight(antenna);
		expect(compiled1).toBe(compiled2);
		expect(compiled1.groups).toHaveLength(ANTENNA_KEYWORD_GROUPS_MAX);
		expect(compiled1.uniqueKeywords).toHaveLength(ANTENNA_KEYWORD_GROUPS_MAX * ANTENNA_KEYWORDS_PER_GROUP_MAX);
		expect(compiled1.prefilterRegex).not.toBeNull();

		antenna.keywords = [['Alpha']];
		const compiled3 = compileAntennaHighlight(antenna);
		expect(compiled3).not.toBe(compiled1);
		expect(compiled3.uniqueKeywords.map((item) => item.needle)).toEqual(['alpha']);

		antenna.caseSensitive = true;
		const compiled4 = compileAntennaHighlight(antenna);
		expect(compiled4).not.toBe(compiled3);
		expect(compiled4.uniqueKeywords.map((item) => item.needle)).toEqual(['Alpha']);
	});

	test('resolveNoteMatchedKeywords supports cross cw+text AND groups and skips incomplete groups, whitespace, mentions, and renotes', () => {
		const antenna = {
			keywords: [
				['剧透', '真凶'],
				['苹果', '手机'],
				['香蕉', '   '],
			],
			caseSensitive: false,
		};

		const jointHit = resolveNoteMatchedKeywords(antenna, {
			cw: '剧透警告',
			text: '真凶是管家，苹果真好吃',
		});
		expect(jointHit?.map((item) => item.raw)).toEqual(['剧透', '真凶']);

		const incompleteOnly = resolveNoteMatchedKeywords(antenna, {
			cw: null,
			text: '苹果真好吃',
		});
		expect(incompleteOnly).toBeNull();

		const whitespaceMatched = resolveNoteMatchedKeywords(antenna, {
			cw: null,
			text: '香蕉   不错',
		});
		expect(whitespaceMatched?.map((item) => item.raw)).toEqual(['香蕉']);

		const whitespaceMissing = resolveNoteMatchedKeywords(antenna, {
			cw: null,
			text: '香蕉不错',
		});
		expect(whitespaceMissing).toBeNull();

		const mentionOnly = resolveNoteMatchedKeywords(
			{ keywords: [['rustacean'], ['misskey']], caseSensitive: false },
			{ text: '回复@rustacean@misskey.example.com 今天天气不错' },
		);
		expect(mentionOnly).toBeNull();

		expect(resolveNoteMatchedKeywords(antenna, { cw: '剧透', text: '真凶' }, { isRenote: true })).toBeNull();
		expect(resolveNoteMatchedKeywords(antenna, { cw: '剧透', text: '真凶' }, { enabled: false })).toBeNull();
	});

	test('resolveNoteMatchedKeywords returns stable array references for repeated single- and multi-group matches', () => {
		const antenna = {
			keywords: [['alpha'], ['beta'], ['gamma']],
			caseSensitive: false,
		};
		const singleA = resolveNoteMatchedKeywords(antenna, { text: 'alpha one' });
		const singleB = resolveNoteMatchedKeywords(antenna, { text: 'alpha two' });
		expect(singleA).toBe(singleB);

		const multiA = resolveNoteMatchedKeywords(antenna, { text: 'alpha beta 1' });
		const multiB = resolveNoteMatchedKeywords(antenna, { text: 'alpha beta 2' });
		expect(multiA).toBe(multiB);
	});

	test('findMergedHighlightRanges handles U+0130 dotted capital I and surrogate-pair emoji safely', () => {
		const dotI = [{ raw: 'İ', needle: 'i\u0307' }];
		expect(findMergedHighlightRanges('İstanbul', dotI, false)).toEqual([[0, 1]]);

		const afterDotI = [{ raw: 'stan', needle: 'stan' }];
		expect(findMergedHighlightRanges('İstanbul', afterDotI, false)).toEqual([[1, 5]]);

		const plainI = [{ raw: 'i', needle: 'i' }];
		expect(findMergedHighlightRanges('İstanbul', plainI, false)).toEqual([[0, 1]]);

		const withEmoji = [{ raw: '😀', needle: '😀' }, { raw: 'b', needle: 'b' }];
		const source = 'Aİ😀 B';
		const ranges = findMergedHighlightRanges(source, withEmoji, false);
		expect(ranges).toEqual([[2, 4], [5, 6]]);
		expect(ranges.map(([start, end]) => source.slice(start, end))).toEqual(['😀', 'B']);
		expect(findMergedHighlightRanges('Aİ😀B', withEmoji, false)).toEqual([[2, 5]]);

		const halfSurrogate = '\uD83D';
		expect(findMergedHighlightRanges('A😀B', [{ raw: halfSurrogate, needle: halfSurrogate }], false)).toEqual([]);
	});

	test('coalesces self-overlapping and adjacent multi-word matches into minimal disjoint ranges', () => {
		expect(findMergedHighlightRanges('ababa', [{ raw: 'aba', needle: 'aba' }], false)).toEqual([[0, 5]]);
		expect(findMergedHighlightRanges('a'.repeat(3000), [{ raw: 'aa', needle: 'aa' }], false)).toEqual([[0, 3000]]);

		const multi = [
			{ raw: 'AI绘画', needle: 'ai绘画' },
			{ raw: 'AI', needle: 'ai' },
			{ raw: '工具', needle: '工具' },
		];
		expect(sliceTextByHighlightRanges('使用AI绘画工具测试', multi, false)).toEqual([
			{ text: '使用', highlighted: false },
			{ text: 'AI绘画工具', highlighted: true },
			{ text: '测试', highlighted: false },
		]);
		expect(sliceTextByHighlightRanges('完全不命中', multi, false)).toBeNull();
	});

	test('handles 100x16 keyword vocabulary quickly within interactive frame budget', () => {
		const keywords = Array.from({ length: 100 }, (_unused, g) => (
			Array.from({ length: 16 }, (_unused2, w) => `token_${g}_${w}`)
		));
		const antenna = { keywords, caseSensitive: false };
		const targetGroup = keywords[99]!.join(' ');
		const note = { text: `${'普通文字测试'.repeat(300)} ${targetGroup} ${'继续'.repeat(100)}` };
		const startedAt = performance.now();
		const matched = resolveNoteMatchedKeywords(antenna, note);
		const segments = sliceTextByHighlightRanges(note.text, matched, false);
		const elapsedMs = performance.now() - startedAt;
		expect(matched).toHaveLength(16);
		expect(matched?.map((item) => item.raw)).toContain('token_99_15');
		expect(segments?.some((seg) => seg.highlighted && seg.text === 'token_99_15')).toBe(true);
		expect(elapsedMs).toBeLessThan(150);
	});

	test('normalizes, updates, prunes, and merges antenna highlight sync records with LWW', () => {
		expect(normalizeAntennaHighlightRecord({ byId: { a1: true, a2: false }, updatedAt: 10 }))
			.toEqual({ byId: { a1: true }, updatedAt: 10 });
		expect(normalizeAntennaHighlightRecord({ byId: { a1: 'yes' }, updatedAt: 10 })).toBeNull();
		expect(normalizeAntennaHighlightRecord({ byId: {}, updatedAt: -1 })).toBeNull();

		const initial = { byId: {}, updatedAt: 0 };
		const enabled = setAntennaHighlightInRecord(initial, 'ant-1', true, 100)!;
		expect(enabled).toEqual({ byId: { 'ant-1': true }, updatedAt: 100 });
		expect(setAntennaHighlightInRecord(enabled, 'ant-1', true, 200)).toBeNull();

		const added = setAntennaHighlightInRecord(enabled, 'ant-2', true, 100)!;
		expect(added.updatedAt).toBe(101);

		const pruned = pruneAntennaHighlightRecord(added, ['ant-2'], 150)!;
		expect(pruned).toEqual({ byId: { 'ant-2': true }, updatedAt: 150 });
		expect(pruneAntennaHighlightRecord(pruned, ['ant-2'], 200)).toBeNull();

		const removed = removeAntennaHighlightFromRecord(pruned, 'ant-2', 160)!;
		expect(removed).toEqual({ byId: {}, updatedAt: 160 });

		expect(mergeAntennaHighlightRecordsLww(
			{ byId: { a: true }, updatedAt: 200 },
			{ byId: { b: true }, updatedAt: 150 },
			true,
		)).toEqual({
			record: { byId: { a: true }, updatedAt: 200 },
			shouldUploadLocal: true,
			changed: false,
		});

		expect(mergeAntennaHighlightRecordsLww(
			{ byId: { a: true }, updatedAt: 100 },
			{ byId: { b: true }, updatedAt: 150 },
			true,
		)).toEqual({
			record: { byId: { b: true }, updatedAt: 150 },
			shouldUploadLocal: false,
			changed: true,
		});

		expect(mergeAntennaHighlightRecordsLww(
			{ byId: { a: true }, updatedAt: 100 },
			undefined,
			false,
		)).toEqual({
			record: { byId: {}, updatedAt: 0 },
			shouldUploadLocal: false,
			changed: true,
		});

		expect(mergeAntennaHighlightRecordsLww(
			{ byId: { a: true }, updatedAt: 100 },
			undefined,
			true,
		)).toEqual({
			record: { byId: { a: true }, updatedAt: 100 },
			shouldUploadLocal: true,
			changed: false,
		});
	});
});
