/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Jieba } from '@node-rs/jieba';
import { dict } from '@node-rs/jieba/dict.js';

export type RecapKeyword = {
	word: string;
	df: number;
	kind: 'phrase' | 'word';
};

export type KeywordNoteInput = {
	text: string | null;
	tags?: string[] | null;
};

export type CorpusNoteInput = KeywordNoteInput & {
	userId: string;
};

export type RecapSiteCorpus = {
	totalUsers: number;
	totalNotes: number;
	tokenUsers: Record<string, number>;
};

let cachedJieba: Jieba | null = null;

function getJieba(): Jieba {
	if (!cachedJieba) {
		cachedJieba = Jieba.withDict(dict);
	}
	return cachedJieba;
}

// Substantive POS tags kept as standalone words; jieba automatically filters verbs, adverbs,
// prepositions, conjunctions, pronouns, particles, modals, time words, and generic adjectives.
const STANDALONE_POS = new Set([
	'n', 'nr', 'ns', 'nt', 'nz', 'nrt', 'nrfg', 'ng', 'vn', 'an', 'eng', 'j', 'l',
]);
const PROPER_NOUN_POS = new Set(['nr', 'ns', 'nt', 'nz', 'nrt', 'nrfg']);
const BLOCKED_SPAN_START_POS = new Set(['r', 'p', 'c', 'u', 'uj', 'ul', 'ug', 'uz', 'ud', 'y', 'x']);

// Compact residual generic nouns/exclamations that jieba may tag as noun/idiom.
const ZH_GENERIC_STOP = new Set([
	'大家', '我们', '你们', '他们', '自己', '别人', '人家', '对方', '有人', '没人', '各位',
	'东西', '事情', '问题', '地方', '时候', '时间', '情况', '状态', '原因', '结果', '效果',
	'方式', '方法', '内容', '部分', '方面', '意思', '感觉', '印象', '想法', '心情', '情绪',
	'态度', '意见', '建议', '机会', '条件', '标准', '程度', '范围', '关系', '影响', '日常',
	'小时', '分钟', '半天', '一会', '一会儿', '一下', '今天', '明天', '昨天', '昨晚', '周末',
	'哈哈', '哈哈哈', '哈哈哈哈', '呜呜', '呜呜呜', '啊啊', '啊啊啊', '嘿嘿', '嘻嘻',
	'卧槽', '我草', '草了', '绝了', '笑死', '好耶', '真香', '真不错', '离谱', '停不下来',
	'算了', '两个', '一个', '几个', '很多', '不少', '一般', '稍微', '基本', '完全', '其实',
]);

// Everyday chatter words: softly demoted so concrete hobbies, works, and games outrank daily filler.
const SOFT_COMMON_WORDS = new Set([
	'上班', '下班', '加班', '摸鱼', '打卡', '午饭', '晚饭', '早饭', '早餐', '午餐', '晚餐', '外卖',
	'睡觉', '睡大觉', '起床', '早起', '熬夜', '通宵', '回家', '出门', '散步', '天气', '工作', '打工人',
	'朋友', '同学', '同事', '家人', '老板', '公司', '学校', '放假', '休息', '生活', '手机', '电脑',
	'手感', '剧情', '活动', '版本', '时间线', '救命', '绷不住', '破防', '推荐', '分享', '安利', '吐槽', '记录',
	'网友', '名场面', '评论区', '热搜', '段子', '传奇',
]);

// Words/chars that must not anchor the start or end of a merged multi-token CJK span.
const SPAN_START_BLOCK = new Set([
	'今天', '明天', '昨天', '昨晚', '今晚', '最近', '今年', '去年', '周末', '平时', '每天', '日常', '晚上', '早上', '上午', '下午',
	'继续', '终于', '再次', '开始', '准备', '打算', '觉得', '感觉', '以为', '喜欢', '想要', '希望', '决定', '还是', '其实', '确实',
	'已经', '一直', '总是', '经常', '突然', '居然', '竟然', '真的', '真是', '非常', '特别', '超级', '有点', '有些', '顺手', '顺便',
	'强烈', '安利', '推荐', '分享', '重温', '体验', '二刷', '二周目', '通关', '联机', '维护', '发现', '整理', '刷完', '打完',
	'玩过', '看过', '听过', '吃过', '买过', '用过', '写过', '一二三', '笑死', '刷到', '碰到', '见识', '抽到',
]);
const SPAN_START_SINGLE_BLOCK = new Set([
	'玩', '打', '看', '聊', '买', '刷', '用', '做', '写', '吃', '喝', '逛', '拍', '画', '听', '追', '抽', '提', '给', '把', '被', '撸',
	'在', '是', '有', '和', '跟', '与', '到', '去', '来', '过', '了', '着', '的', '地', '得', '之', '不', '没', '很', '太', '真',
	'好', '又', '也', '都', '就', '还', '更', '最', '再', '只', '刚', '才', '想', '要', '能', '会', '可', '我', '你', '他', '她',
	'它', '这', '那', '啥', '谁', '哪', '每', '各', '某', '一', '两', '三', '几', '个', '第', '新', '老', '大', '小', '多', '少',
]);
const SPAN_END_SINGLE_BLOCK = new Set([
	'的', '了', '过', '着', '吧', '呢', '吗', '啊', '啦', '呀', '哦', '嘛', '哈', '没', '也', '都', '就', '还', '真', '太', '很',
	'是', '在', '有', '和', '与', '及', '中', '里', '上', '下', '后', '前', '时', '完', '掉', '到', '给', '去', '来', '说', '看',
	'第', '新', '老', '大', '小', '全', '每', '各', '某', '这', '那', '最', '更', '超', '半', '多', '少', '几', '一', '两', '三',
	'不', '无', '非', '个', '位', '款', '张', '把', '次', '种', '些', '点',
]);
const LEADING_ACTION_VERBS = new Set(['喝', '吃', '打', '看', '玩', '写', '买', '做', '刷', '聊', '画', '听', '逛', '拍', '撸']);
const FILLER_ADJACENT_CHARS = new Set([
	...SPAN_START_SINGLE_BLOCK,
	...SPAN_END_SINGLE_BLOCK,
	'，', '。', '！', '？', '；', '：', '、', ' ', '\t', '\n',
]);

const EN_STOP = new Set([
	'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not', 'on', 'with', 'he', 'as', 'you',
	'do', 'at', 'this', 'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my', 'one',
	'all', 'would', 'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get', 'which', 'go', 'me', 'when',
	'make', 'can', 'like', 'time', 'no', 'just', 'him', 'know', 'take', 'into', 'year', 'your', 'good', 'some', 'could',
	'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its', 'over', 'think', 'also', 'back', 'after',
	'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way', 'even', 'new', 'want', 'because', 'any', 'these', 'give',
	'day', 'most', 'us', 'is', 'are', 'was', 'were', 'been', 'has', 'had', 'did', 'does', 'doing', 'done', 'being', 'am',
	'very', 'much', 'more', 'really', 'still', 'too', 'here', 'where', 'why', 'yes', 'yeah', 'ok', 'okay', 'actually',
	'pretty', 'maybe', 'probably', 'already', 'always', 'never', 'today', 'tomorrow', 'yesterday', 'tonight', 'morning',
	'night', 'week', 'month', 'something', 'anything', 'nothing', 'everything', 'someone', 'everyone', 'people', 'thing',
	'things', 'stuff', 'need', 'feel', 'said', 'tell', 'going', 'gonna', 'wanna', 'kind', 'sort', 'lots', 'many', 'little',
	'right', 'left', 'sure', 'write', 'read', 'play', 'watch', 'using', 'used', 'made', 'trying', 'found', 'keep', 'start',
	'stop', 'check', 'home', 'fine', 'nice', 'great', 'cool', 'best', 'better', 'worst', 'bad', 'same', 'different', 'next',
	'last', 'around', 'through', 'before', 'since', 'while', 'though', 'without', 'between', 'during', 'under', 'again',
	'once', 'please', 'thanks', 'thank', 'sorry', 'hello', 'hey', 'bye', 'haha', 'hahaha', 'lol', 'lmao', 'wtf', 'omg',
	'tbh', 'btw', 'fyi', 'etc', 'http', 'https', 'www', 'com', 'org', 'net', 'html', 'test', 'true', 'false', 'null',
]);
const EN_SHORT_ALLOW = new Set([
	'ai', 'ui', 'ux', 'os', 'pc', 'tv', 'vr', 'ar', 'ip', 'db', 'ci', 'cd', 'js', 'ts', 'py', 'rs', 'hk', 'jp', 'us', 'uk', 'cn', 'rn', 'pr', 'mr', 'qa', 'pm', '3d', '2d', '4k', '5g', '6g',
]);
const EN_EXACT_CASE_ALLOW = new Set(['Go']);
const JA_KANA_STOP = new Set([
	'これ', 'それ', 'あれ', 'どれ', 'ここ', 'そこ', 'あそこ', 'この', 'その', 'あの', 'こと', 'もの', 'とき', 'ところ',
	'ため', 'よう', 'さん', 'ちゃん', 'くん', 'です', 'ます', 'した', 'して', 'いる', 'ある', 'なる', 'する', 'できる',
	'ない', 'いい', 'よい', 'すごい', 'やばい', 'とても', 'すごく', 'ちょっと', 'もう', 'まだ', 'また', 'でも', 'から',
	'まで', 'だけ', 'ほど', 'など', 'なんか', 'やっぱり', 'やはり', 'ほんと', 'まじ', 'おはよう', 'おやすみ', 'ありがとう',
]);
const RECAP_META_TAGS = new Set([
	'2026recap', '2025recap', 'recap2026', 'recap2025', 'parievent', 'paricafe', 'pari_cafe', '年度总结', '年终总结',
]);

const URL_RE = /https?:\/\/[\x21-\x7e]+/gi;
const MENTION_RE = /@[a-zA-Z0-9_.-]+(?:@[a-zA-Z0-9_.-]+)?/g;
const CUSTOM_EMOJI_RE = /:[a-zA-Z0-9_+-]+:/g;
const INLINE_TAG_RE = /(?:^|[\s\u3000])#([^\s#\u3000.,!?;:()（）「」『』《》【】]+)/g;
const QUOTED_TITLE_RE = /(?:《([^《》\n]{2,16})》|「([^「」\n]{2,14})」|『([^『』\n]{2,14})』|【([^【】\n]{2,14})】)/g;
const SPECIAL_TECH_RE = /\b(?:C\+\+|C#)(?![A-Za-z0-9_])|\bGo\b/g;
const VERSIONED_LATIN_RE = /\b([A-Za-z][A-Za-z0-9]{1,15})([- ])(\d+(?:\.\d+)?)\b/g;
const CLAUSE_SPLIT_RE = /[，。！？；：、,.!?;:()（）[\]{}<>《》「」『』【】"'“”‘’/\\|·~～\n\r]+/;
const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const CJK_WITH_OPT_DIGITS_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+(?:\d{1,4})?$/u;
const PURE_KANA_RE = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const PURE_LATIN_RE = /^[A-Za-z][A-Za-z0-9+#._-]*$/;
const PURE_DIGITS_RE = /^\d+(?:\.\d+)?$/;

type CandidateAcc = {
	displayCounts: Map<string, number>;
	docIds: Set<number>;
	kind: 'phrase' | 'word';
	fromTagOrTitle: boolean;
	hasProperNoun: boolean;
};

type SpanAcc = {
	docIds: Set<number>;
	leftChars: Map<string, number>;
	rightChars: Map<string, number>;
	totalOcc: number;
	hasProperNoun: boolean;
	firstWord: string;
};

function stripNestedMfm(input: string): string {
	let s = input;
	for (let pass = 0; pass < 8; pass++) {
		const next = s.replace(/\$\[[a-zA-Z0-9_.=,+-]+(?:\s+([^\[\]]*))?\]/g, ' $1 ');
		if (next === s) break;
		s = next;
	}
	return s;
}

function addCandidate(
	map: Map<string, CandidateAcc>,
	rawWord: string,
	noteIdx: number,
	kind: 'phrase' | 'word',
	fromTagOrTitle = false,
	hasProperNoun = false,
): void {
	const word = rawWord.trim();
	if (!word) return;
	const key = word.toLowerCase();
	let acc = map.get(key);
	if (!acc) {
		acc = { displayCounts: new Map(), docIds: new Set(), kind, fromTagOrTitle, hasProperNoun };
		map.set(key, acc);
	}
	acc.docIds.add(noteIdx);
	acc.displayCounts.set(word, (acc.displayCounts.get(word) ?? 0) + 1);
	if (fromTagOrTitle) acc.fromTagOrTitle = true;
	if (hasProperNoun) acc.hasProperNoun = true;
	if (kind === 'phrase' && !acc.fromTagOrTitle) acc.kind = 'phrase';
}

function pickBestDisplay(acc: CandidateAcc): string {
	let best = '';
	let bestCnt = -1;
	for (const [w, c] of acc.displayCounts) {
		if (c > bestCnt || (c === bestCnt && /[A-Z]/.test(w) && !/[A-Z]/.test(best))) {
			best = w;
			bestCnt = c;
		}
	}
	return best;
}

function isValidSingleWord(word: string, tag: string): boolean {
	if (!word || PURE_DIGITS_RE.test(word)) return false;
	const lower = word.toLowerCase();

	if (PURE_LATIN_RE.test(word)) {
		if (EN_EXACT_CASE_ALLOW.has(word)) return true;
		if (EN_STOP.has(lower)) return false;
		if (word.length < 3 && !EN_SHORT_ALLOW.has(lower)) return false;
		return word.length <= 24;
	}

	if (!CJK_RE.test(word)) return false;
	if (word.length < 2 || word.length > 12) return false;
	if (ZH_GENERIC_STOP.has(word)) return false;
	if (PURE_KANA_RE.test(word) && JA_KANA_STOP.has(word)) return false;
	return STANDALONE_POS.has(tag);
}

function canStartSpan(word: string, tag: string): boolean {
	if (!word || PURE_DIGITS_RE.test(word)) return false;
	if (BLOCKED_SPAN_START_POS.has(tag)) return false;
	if (ZH_GENERIC_STOP.has(word) || SPAN_START_BLOCK.has(word)) return false;
	if (word.length === 1 && SPAN_START_SINGLE_BLOCK.has(word)) return false;
	return true;
}

function canEndSpan(word: string, tag: string): boolean {
	if (!word) return false;
	if (tag === 'x' || tag === 'u' || tag === 'uj' || tag === 'ul' || tag === 'ug' || tag === 'y') return false;
	if (ZH_GENERIC_STOP.has(word)) return false;
	if (word.length === 1 && SPAN_END_SINGLE_BLOCK.has(word)) return false;
	return true;
}

function normalizeClauseTokens(clause: string): { word: string; tag: string; start: number; end: number }[] {
	const jb = getJieba();
	const raw = jb.tag(clause);
	const out: { word: string; tag: string; start: number; end: number }[] = [];
	let cursor = 0;

	for (const item of raw) {
		const idx = clause.indexOf(item.word, cursor);
		const start = idx >= 0 ? idx : cursor;
		const end = start + item.word.length;
		cursor = end;

		const w = item.word.trim();
		if (!w) continue;

		// Split 3-char verb+noun compounds like 喝咖啡/nr -> 喝/v + 咖啡/n
		if (w.length === 3 && CJK_RE.test(w) && LEADING_ACTION_VERBS.has(w[0]!)) {
			const rest = w.slice(1);
			const restTags = jb.tag(rest);
			if (restTags.length === 1 && STANDALONE_POS.has(restTags[0]!.tag)) {
				out.push({ word: w[0]!, tag: 'v', start, end: start + 1 });
				out.push({ word: rest, tag: restTags[0]!.tag, start: start + 1, end });
				continue;
			}
		}

		out.push({ word: w, tag: item.tag, start, end });
	}
	return out;
}

function extractNoteSurface(
	note: KeywordNoteInput,
	noteIdx: number,
	candidates: Map<string, CandidateAcc>,
	cjkSpans: Map<string, SpanAcc>,
	enBigrams: Map<string, { displayCounts: Map<string, number>; docIds: Set<number> }>,
	includeSoftInCorpus = false,
): void {
	// 1. Explicit tags
	if (Array.isArray(note.tags)) {
		for (const rawTag of note.tags) {
			const clean = rawTag.replace(/^#/, '').trim();
			if (!clean || clean.length > 20 || RECAP_META_TAGS.has(clean.toLowerCase())) continue;
			addCandidate(candidates, clean, noteIdx, 'word', true, true);
		}
	}

	const rawText = note.text ?? '';
	if (!rawText.trim()) return;

	let text = stripNestedMfm(rawText);

	// 2. Inline hashtags
	text = text.replace(INLINE_TAG_RE, (full, tag: string) => {
		const clean = tag.trim();
		if (clean && clean.length <= 20 && !RECAP_META_TAGS.has(clean.toLowerCase())) {
			addCandidate(candidates, clean, noteIdx, 'word', true, true);
		}
		return ' \n ';
	});

	// 3. Strip URLs, @mentions, custom emojis with hard clause boundaries so neighbors never glue
	text = text
		.replace(URL_RE, ' \n ')
		.replace(MENTION_RE, ' \n ')
		.replace(CUSTOM_EMOJI_RE, ' \n ');

	// 4. Quoted work titles (《葬送的芙莉莲》 / 《肖申克的救赎》)
	for (const match of text.matchAll(QUOTED_TITLE_RE)) {
		const title = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').trim();
		if (title.length >= 2 && title.length <= 16 && !ZH_GENERIC_STOP.has(title)) {
			addCandidate(candidates, title, noteIdx, 'word', true, true);
		}
	}

	// 5. Special tech names (C++, C#, exact-case Go) & versioned Latin names (Switch 2, GPT-5)
	for (const match of text.matchAll(SPECIAL_TECH_RE)) {
		addCandidate(candidates, match[0], noteIdx, 'word', true, true);
	}
	for (const match of text.matchAll(VERSIONED_LATIN_RE)) {
		const base = match[1]!;
		if (EN_STOP.has(base.toLowerCase())) continue;
		const full = `${base}${match[2]}${match[3]}`;
		addCandidate(candidates, full, noteIdx, match[2] === ' ' ? 'phrase' : 'word', true, true);
	}

	// 6. Clause-level jieba POS tagging + bounded token-span discovery
	const clauses = text.split(CLAUSE_SPLIT_RE);
	for (const rawClause of clauses) {
		const clause = rawClause.trim();
		if (!clause) continue;
		const tokens = normalizeClauseTokens(clause);

		// Single substantive words + English bigrams
		let prevEn: string | null = null;
		for (let i = 0; i < tokens.length; i++) {
			const tk = tokens[i]!;
			const isSoftVerbInCorpus = includeSoftInCorpus && SOFT_COMMON_WORDS.has(tk.word);
			if (isSoftVerbInCorpus || isValidSingleWord(tk.word, tk.tag)) {
				addCandidate(candidates, tk.word, noteIdx, 'word', false, PROPER_NOUN_POS.has(tk.tag));
			}

			if (PURE_LATIN_RE.test(tk.word) && !EN_STOP.has(tk.word.toLowerCase()) && (tk.word.length >= 2 || EN_SHORT_ALLOW.has(tk.word.toLowerCase()))) {
				if (prevEn && !(prevEn.toLowerCase() === 'test' || tk.word.toLowerCase() === 'test')) {
					const bg = `${prevEn} ${tk.word}`;
					const key = bg.toLowerCase();
					let entry = enBigrams.get(key);
					if (!entry) {
						entry = { displayCounts: new Map(), docIds: new Set() };
						enBigrams.set(key, entry);
					}
					entry.docIds.add(noteIdx);
					entry.displayCounts.set(bg, (entry.displayCounts.get(bg) ?? 0) + 1);
				}
				prevEn = tk.word;
			} else {
				prevEn = null;
			}
		}

		// Contiguous CJK / CJK+digits token spans (2..6 tokens, 2..8 chars) to rescue neologisms & game titles
		for (let i = 0; i < tokens.length; i++) {
			const first = tokens[i]!;
			if (!canStartSpan(first.word, first.tag)) continue;
			let joined = first.word;
			let hasProper = PROPER_NOUN_POS.has(first.tag);

			for (let j = i + 1; j < Math.min(tokens.length, i + 6); j++) {
				const cur = tokens[j]!;
				// Require tight adjacency (no spaces between CJK tokens)
				if (cur.start > tokens[j - 1]!.end) break;
				joined += cur.word;
				if (joined.length > 8) break;
				if (!CJK_WITH_OPT_DIGITS_RE.test(joined)) break;
				if (PROPER_NOUN_POS.has(cur.tag)) hasProper = true;
				if (!canEndSpan(cur.word, cur.tag)) continue;
				if (ZH_GENERIC_STOP.has(joined) || SOFT_COMMON_WORDS.has(joined)) continue;

				const leftChar = first.start > 0 ? clause[first.start - 1]! : '';
				const rightChar = cur.end < clause.length ? clause[cur.end]! : '';
				let acc = cjkSpans.get(joined);
				if (!acc) {
					acc = {
						docIds: new Set(),
						leftChars: new Map(),
						rightChars: new Map(),
						totalOcc: 0,
						hasProperNoun: hasProper,
						firstWord: first.word,
					};
					cjkSpans.set(joined, acc);
				}
				acc.docIds.add(noteIdx);
				acc.totalOcc++;
				if (hasProper) acc.hasProperNoun = true;
				if (leftChar) acc.leftChars.set(leftChar, (acc.leftChars.get(leftChar) ?? 0) + 1);
				if (rightChar) acc.rightChars.set(rightChar, (acc.rightChars.get(rightChar) ?? 0) + 1);
			}
		}
	}
}

function isTruncatedFragment(word: string, acc: SpanAcc): boolean {
	if (word.length < 7 || acc.totalOcc < 3) return false;
	const checkSide = (sideMap: Map<string, number>): boolean => {
		for (const [ch, cnt] of sideMap) {
			if (cnt / acc.totalOcc >= 0.75 && CJK_RE.test(ch) && !FILLER_ADJACENT_CHARS.has(ch)) {
				return true;
			}
		}
		return false;
	};
	return checkSide(acc.leftChars) || checkSide(acc.rightChars);
}

function overlapCount(a: ReadonlySet<number>, b: ReadonlySet<number>): number {
	const [small, big] = a.size <= b.size ? [a, b] : [b, a];
	let hit = 0;
	for (const id of small) {
		if (big.has(id)) hit++;
	}
	return hit;
}

export function buildRecapSiteCorpus(notes: CorpusNoteInput[]): RecapSiteCorpus {
	const userTokens = new Map<string, Set<string>>();
	const users = new Set<string>();

	for (let idx = 0; idx < notes.length; idx++) {
		const note = notes[idx]!;
		users.add(note.userId);
		let set = userTokens.get(note.userId);
		if (!set) {
			set = new Set();
			userTokens.set(note.userId, set);
		}
		const localCandidates = new Map<string, CandidateAcc>();
		const localSpans = new Map<string, SpanAcc>();
		const localEnBigrams = new Map<string, { displayCounts: Map<string, number>; docIds: Set<number> }>();
		extractNoteSurface(note, idx, localCandidates, localSpans, localEnBigrams, true);

		for (const key of localCandidates.keys()) set.add(key);
		for (const span of localSpans.keys()) set.add(span.toLowerCase());
		for (const bg of localEnBigrams.keys()) set.add(bg);
	}

	const counts = new Map<string, number>();
	for (const set of userTokens.values()) {
		for (const key of set) {
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
	}

	const tokenUsers: Record<string, number> = {};
	for (const [key, cnt] of counts) {
		if (cnt >= 2) tokenUsers[key] = cnt;
	}

	return {
		totalUsers: users.size,
		totalNotes: notes.length,
		tokenUsers,
	};
}

export function extractRecapKeywords(
	notes: KeywordNoteInput[],
	limit = 10,
	siteCorpus?: RecapSiteCorpus | null,
	prevYearCorpus?: RecapSiteCorpus | null,
): RecapKeyword[] {
	if (notes.length === 0 || limit <= 0) return [];

	const candidates = new Map<string, CandidateAcc>();
	const cjkSpans = new Map<string, SpanAcc>();
	const enBigrams = new Map<string, { displayCounts: Map<string, number>; docIds: Set<number> }>();

	for (let i = 0; i < notes.length; i++) {
		extractNoteSurface(notes[i]!, i, candidates, cjkSpans, enBigrams, false);
	}

	// Promote recurring non-truncated CJK spans (game titles, neologisms, memes) by maximal length
	const validSpans = [...cjkSpans.entries()]
		.filter(([word, acc]) => acc.docIds.size >= 2 && !isTruncatedFragment(word, acc))
		.sort((a, b) => (b[0].length - a[0].length) || (b[1].docIds.size - a[1].docIds.size));

	const acceptedSpans: { word: string; acc: SpanAcc }[] = [];
	for (const [word, acc] of validSpans) {
		const subsumed = acceptedSpans.some((sup) =>
			sup.word.includes(word) && overlapCount(sup.acc.docIds, acc.docIds) >= Math.ceil(acc.docIds.size * 0.7),
		);
		if (subsumed) continue;

		// Demote/skip accidental glue starting with an everyday word (e.g. 电脑卡顿) unless it's a proper noun or rising site buzzword
		const firstIsEveryday = SOFT_COMMON_WORDS.has(acc.firstWord) || isPerennialSiteWord(acc.firstWord.toLowerCase(), siteCorpus, prevYearCorpus);
		const isSiteRising = isRisingSiteWord(word.toLowerCase(), siteCorpus, prevYearCorpus);
		if (firstIsEveryday && !acc.hasProperNoun && !isSiteRising) continue;

		acceptedSpans.push({ word, acc });
		addCandidate(candidates, word, -1, 'word', false, acc.hasProperNoun);
		const merged = candidates.get(word.toLowerCase())!;
		merged.docIds.delete(-1);
		for (const id of acc.docIds) merged.docIds.add(id);
	}

	// Absorb constituent sub-tokens covered by accepted spans before scoring so fragments never outscore full entities
	for (const { word, acc } of acceptedSpans) {
		const supKey = word.toLowerCase();
		for (const [key, cand] of candidates) {
			if (key === supKey || key.length >= supKey.length || !supKey.includes(key)) continue;
			if (overlapCount(acc.docIds, cand.docIds) >= Math.ceil(cand.docIds.size * 0.7)) {
				candidates.delete(key);
			}
		}
	}

	// Promote recurring English bigrams (wish coding, google ai, Claude Code)
	for (const [key, entry] of enBigrams) {
		if (entry.docIds.size < 2) continue;
		let bestDisplay = key;
		let bestCnt = -1;
		for (const [w, c] of entry.displayCounts) {
			if (c > bestCnt) {
				bestDisplay = w;
				bestCnt = c;
			}
		}
		addCandidate(candidates, bestDisplay, -1, 'phrase', false, false);
		const merged = candidates.get(key)!;
		merged.docIds.delete(-1);
		for (const id of entry.docIds) merged.docIds.add(id);
	}

	// Absorb constituent sub-tokens covered by longer phrases/entities (e.g. Switch 2 -> Switch, GPT-5 -> GPT, Claude Code -> Claude/Code)
	const compoundEntries = [...candidates.entries()]
		.filter(([k, acc]) => acc.docIds.size >= 2 && (acc.kind === 'phrase' || acc.fromTagOrTitle || k.includes('-') || k.includes(' ')))
		.sort((a, b) => b[0].length - a[0].length);
	for (const [supKey, supAcc] of compoundEntries) {
		for (const [subKey, subAcc] of candidates) {
			if (subKey === supKey || subKey.length >= supKey.length || !supKey.includes(subKey)) continue;
			if (overlapCount(supAcc.docIds, subAcc.docIds) >= Math.ceil(subAcc.docIds.size * 0.75)) {
				candidates.delete(subKey);
			}
		}
	}

	// Score all candidates using df + site-wide IUF (with evergreen content floor & rising buzzword protection)
	const currTotal = siteCorpus?.totalUsers ?? 0;
	const prevTotal = prevYearCorpus?.totalUsers ?? 0;
	const maxIuf = currTotal >= 5 ? Math.log((currTotal + 8) / 2) : 1;

	type Scored = {
		key: string;
		word: string;
		df: number;
		kind: 'phrase' | 'word';
		score: number;
		docIds: Set<number>;
	};
	const scored: Scored[] = [];
	const minDf = notes.length >= 4 ? 2 : 1;

	for (const [key, acc] of candidates) {
		const df = acc.docIds.size;
		if (df < minDf) continue;
		const word = pickBestDisplay(acc);
		if (!word) continue;

		const isSoftCommon = SOFT_COMMON_WORDS.has(word) || SOFT_COMMON_WORDS.has(key);
		let siteWeight = 1;
		if (currTotal >= 5) {
			const currUsers = siteCorpus?.tokenUsers[key] ?? 0;
			const prevUsers = prevYearCorpus?.tokenUsers[key] ?? 0;
			const currRate = (currUsers + 1) / (currTotal + 8);
			const prevRate = prevTotal >= 5 ? (prevUsers + 1) / (prevTotal + 8) : 0;
			const rising = prevTotal >= 5 && currUsers >= 2 && prevUsers <= 1 && currRate >= prevRate * 1.8;

			if (rising) {
				// Current-year trending buzzword (e.g. DeepSeek, 丝之歌, 氛围编程, 网友吕布): keep full strength
				siteWeight = maxIuf * 0.95;
			} else if (currUsers > 0) {
				const rawIuf = Math.log((currTotal + 8) / (currUsers + 1));
				const perennial = prevTotal >= 5 && prevUsers >= 2 && currRate >= 0.25 && prevRate >= 0.25;
				if (perennial && isSoftCommon) {
					siteWeight = Math.max(0.08, rawIuf * 0.12);
				} else if (perennial) {
					// Evergreen hobby/work protection floor so 12-note core topics still outrank 2-note rare words
					siteWeight = Math.max(maxIuf * 0.38, rawIuf);
				} else {
					siteWeight = Math.max(maxIuf * 0.45, rawIuf);
				}
			} else {
				siteWeight = maxIuf;
			}
		}

		const softFactor = isSoftCommon && !acc.fromTagOrTitle ? 0.28 : 1;
		const tagBoost = acc.fromTagOrTitle ? 1.32 : 1;
		const phraseBoost = acc.kind === 'phrase' ? 1.18 : 1;
		const lengthBoost = CJK_RE.test(word) ? Math.min(1.38, 0.9 + word.length * 0.08) : 1.05;
		const score = df * siteWeight * softFactor * tagBoost * phraseBoost * lengthBoost;

		scored.push({ key, word, df, kind: acc.kind, score, docIds: acc.docIds });
	}

	// Sort by score DESC, preferring longer complete entities on close ties
	scored.sort((a, b) => (b.score - a.score) || (b.word.length - a.word.length) || (b.df - a.df));

	// Deduplicate by true note co-occurrence so fragments of accepted entities drop while independent terms survive
	const selected: Scored[] = [];
	for (const item of scored) {
		if (selected.length >= limit) break;
		const absorbed = selected.some((chosen) => {
			if (chosen.key === item.key) return true;
			const contains = chosen.key.includes(item.key) || item.key.includes(chosen.key);
			if (!contains) return false;
			const shared = overlapCount(chosen.docIds, item.docIds);
			const minSize = Math.min(chosen.docIds.size, item.docIds.size);
			return shared >= Math.ceil(minSize * 0.7);
		});
		if (absorbed) continue;
		selected.push(item);
	}

	return selected.map(({ word, df, kind }) => ({ word, df, kind }));
}

function isPerennialSiteWord(
	key: string,
	siteCorpus?: RecapSiteCorpus | null,
	prevYearCorpus?: RecapSiteCorpus | null,
): boolean {
	if (!siteCorpus || !prevYearCorpus || siteCorpus.totalUsers < 5 || prevYearCorpus.totalUsers < 5) return false;
	const currRate = ((siteCorpus.tokenUsers[key] ?? 0) + 1) / (siteCorpus.totalUsers + 8);
	const prevRate = ((prevYearCorpus.tokenUsers[key] ?? 0) + 1) / (prevYearCorpus.totalUsers + 8);
	return currRate >= 0.3 && prevRate >= 0.3;
}

function isRisingSiteWord(
	key: string,
	siteCorpus?: RecapSiteCorpus | null,
	prevYearCorpus?: RecapSiteCorpus | null,
): boolean {
	if (!siteCorpus || !prevYearCorpus || siteCorpus.totalUsers < 5 || prevYearCorpus.totalUsers < 5) return false;
	const currUsers = siteCorpus.tokenUsers[key] ?? 0;
	const prevUsers = prevYearCorpus.tokenUsers[key] ?? 0;
	const currRate = (currUsers + 1) / (siteCorpus.totalUsers + 8);
	const prevRate = (prevUsers + 1) / (prevYearCorpus.totalUsers + 8);
	return currUsers >= 2 && prevUsers <= 1 && currRate >= prevRate * 1.8;
}
