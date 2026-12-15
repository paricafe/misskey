/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type RecapKeyword = {
	word: string;
	df: number;
	kind: 'phrase' | 'word';
};

export type KeywordNoteInput = {
	text: string | null;
	tags?: string[] | null;
};

const ZH_STOP = new Set([
	'的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很', '到', '说', '要', '去',
	'你', '会', '着', '没有', '看', '好', '自己', '这', '那', '把', '被', '让', '给', '对', '从', '但', '但是', '不过', '还是',
	'或者', '因为', '所以', '如果', '虽然', '然后', '就是', '不是', '可以', '可能', '应该', '已经', '其实', '真的', '感觉', '觉得',
	'今天', '明天', '昨天', '现在', '时候', '什么', '怎么', '为什么', '哪里', '这里', '那里', '这样', '那样', '这么', '那么',
	'一下', '一点', '一些', '一样', '一直', '一起', '一般', '有点', '有些', '好像', '非常', '特别', '比较', '还是', '还有', '还是',
	'大家', '我们', '你们', '他们', '她们', '它们', '这个', '那个', '这些', '那些', '东西', '事情', '问题', '地方', '时间', '小时',
	'分钟', '知道', '看到', '发现', '开始', '结束', '继续', '出来', '进去', '回来', '过去', '起来', '下来', '的话', '而已', '罢了',
	'哈哈', '哈哈哈', '哈哈哈哈', '呜呜', '啊', '呀', '哦', '嗯', '吧', '呢', '嘛', '吗', '啦', '嘞', '诶', '唉', '喂', '嘿',
	'不会', '不能', '不要', '不用', '不行', '不错', '不如', '不仅', '不只', '不了', '不到', '不够', '不好', '不对', '没啥', '没事',
	'只能', '只有', '只要', '只是', '只好', '居然', '竟然', '确实', '实在', '原来', '果然', '几乎', '大概', '估计', '肯定', '一定',
	'准备', '打算', '希望', '喜欢', '想要', '需要', '必须', '还得', '得', '能', '会', '要', '想', '去', '来', '做', '用', '找',
	'买', '卖', '吃', '喝', '睡', '玩', '看', '听', '说', '写', '发', '打', '开', '关', '拿', '放', '给', '走', '跑', '坐',
	'好像', '似乎', '仿佛', '简直', '完全', '彻底', '根本', '压根', '居然', '竟然', '反而', '甚至', '而且', '并且', '以及', '或者',
	'于是', '因此', '因而', '总之', '反正', '顺便', '刚才', '刚刚', '马上', '立刻', '最近', '以前', '以后', '之后', '之前', '目前',
	'今年', '去年', '明年', '早上', '中午', '晚上', '深夜', '凌晨', '今天', '刚刚', '每天', '每次', '一直', '总是', '经常', '偶尔',
	'突然', '终于', '还是', '或者', '但是', '可是', '然而', '不过', '虽然', '尽管', '即使', '哪怕', '除非', '否则', '不然', '的话',
	'一个', '两个', '三个', '几个', '多少', '很多', '不少', '太多', '太少', '一点', '一些', '一切', '所有', '全部', '任何', '每个',
	'还有', '还没', '还是', '还要', '还得', '还能', '还会', '还在', '还算', '还行', '还好', '还不错', '有点', '有些', '有时', '有时候',
	'我的', '你的', '他的', '她的', '它的', '我的话', '也是', '也是的', '就是说', '不是吧', '是不是', '有没有', '能不能', '要不要',
	'可不可以', '怎么样', '为什么', '干什么', '做什么', '说什么', '没什么', '不算', '不如说', '换句话说', '总而言之', '一整个',
	'一下子', '一开始', '一会儿', '一下子', '一方面', '一会儿', '不知道', '没想到', '看起来', '听起来', '说起来', '用起来',
	'的话', '之类的', '什么的', '那样', '这样', '这么', '那么', '多么', '好吧', '行吧', '算了', '罢了', '得了', '拉倒', '难怪',
	'果然', '怪不得', '不得不', '差不多', '无所谓', '没关系', '不要紧', '真不错', '还可以', '还行吧', '挺好的', '蛮好的',
]);

const EN_STOP = new Set([
	'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not', 'on', 'with', 'he', 'as', 'you',
	'do', 'at', 'this', 'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my', 'one',
	'all', 'would', 'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get', 'which', 'go', 'me', 'when',
	'make', 'can', 'like', 'time', 'no', 'just', 'him', 'know', 'take', 'into', 'year', 'your', 'good', 'some', 'could',
	'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its', 'over', 'think', 'also', 'back', 'after',
	'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way', 'even', 'new', 'want', 'because', 'any', 'these', 'give',
	'day', 'most', 'us', 'is', 'are', 'was', 'were', 'been', 'has', 'had', 'did', 'does', 'doing', 'done', 'being', 'am',
	'very', 'much', 'more', 'really', 'still', 'too', 'here', 'where', 'why', 'yes', 'yeah', 'ok', 'okay', 'lol', 'lmao',
	'http', 'https', 'www', 'com', 'org', 'net', 'html', 'test', 'true', 'false', 'null', 'undefined',
]);

const EN_SHORT_ALLOW = new Set([
	'ai', 'ui', 'ux', 'os', 'pc', 'tv', 'vr', 'ar', 'ip', 'db', 'ci', 'cd', 'js', 'ts', 'go', 'py', 'rs', 'hk', 'jp', 'us', 'uk', 'cn', 'rn', 'pr', 'mr', 'qa', 'pm', '3d', '2d', '4k', '5g', '6g',
]);

const JA_STOP = new Set([
	'これ', 'それ', 'あれ', 'この', 'その', 'あの', 'ここ', 'そこ', 'あそこ', 'こと', 'もの', 'ため', 'よう', 'さん', 'ちゃん',
	'くん', 'です', 'ます', 'した', 'して', 'する', 'いる', 'ある', 'なる', 'れる', 'られる', 'ない', 'から', 'まで', 'より',
	'ので', 'のに', 'けど', 'けれど', 'でも', 'しかし', 'そして', 'また', 'あと', 'いま', '今日', '明日', '昨日', '本当', 'ちょっと',
]);

const zhSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });

function cleanNoteText(raw: string): string {
	return raw
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/`[^`]*`/g, ' ')
		.replace(/https?:\/\/\S+/gi, ' ')
		.replace(/@[a-zA-Z0-9_.-]+(?:@[a-zA-Z0-9_.-]+)?/g, ' ')
		.replace(/:[a-zA-Z0-9_+-]+(?:@[a-zA-Z0-9_.-]+)?:/g, ' ')
		.replace(/\$\[[a-zA-Z0-9_.=,-]+\s+([^\]]*)\]/g, '$1')
		.replace(/[#*_~>]/g, ' ');
}

function isPureCjk(s: string): boolean {
	return /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(s);
}

function isPureLatinNum(s: string): boolean {
	return /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/.test(s);
}

function isValidToken(raw: string): boolean {
	const t = raw.trim();
	if (!t) return false;
	const lower = t.toLowerCase();
	if (/^\d+$/.test(t)) return false;
	if (isPureLatinNum(t)) {
		if (lower.length < 2) return false;
		if (lower.length === 2 && !EN_SHORT_ALLOW.has(lower)) return false;
		if (EN_STOP.has(lower)) return false;
		return true;
	}
	if (isPureCjk(t)) {
		if (t.length < 2 || t.length > 8) return false;
		if (ZH_STOP.has(t) || JA_STOP.has(t)) return false;
		return true;
	}
	return t.length >= 2 && t.length <= 16;
}

function joinPair(a: string, b: string): string {
	if (isPureCjk(a) && isPureCjk(b)) return `${a}${b}`;
	return `${a} ${b}`;
}

export function extractRecapKeywords(notes: KeywordNoteInput[], limit = 8): RecapKeyword[] {
	const unigramDf = new Map<string, number>();
	const unigramCase = new Map<string, Map<string, number>>();
	const phraseDf = new Map<string, number>();
	const phraseParts = new Map<string, string[]>();
	const phraseCase = new Map<string, Map<string, number>>();

	const recordCase = (store: Map<string, Map<string, number>>, key: string, surface: string) => {
		let m = store.get(key);
		if (!m) {
			m = new Map();
			store.set(key, m);
		}
		m.set(surface, (m.get(surface) ?? 0) + 1);
	};

	const bestSurface = (store: Map<string, Map<string, number>>, key: string): string => {
		const m = store.get(key);
		if (!m) return key;
		let best = key;
		let max = -1;
		for (const [surface, count] of m.entries()) {
			if (count > max) {
				max = count;
				best = surface;
			}
		}
		return best;
	};

	for (const note of notes) {
		const noteUnigrams = new Set<string>();
		const notePhrases = new Set<string>();

		if (note.tags) {
			for (const rawTag of note.tags) {
				const tag = rawTag.trim();
				if (isValidToken(tag)) {
					const k = tag.toLowerCase();
					noteUnigrams.add(k);
					recordCase(unigramCase, k, tag);
				}
			}
		}

		if (note.text) {
			const cleaned = cleanNoteText(note.text);
			const clauses = cleaned.split(/[\n\r。！？!?,，、；;：:（）()【】[\]「」『』《》<>“”"']/);
			for (const clause of clauses) {
				const trimmed = clause.trim();
				if (!trimmed) continue;

				// Break runs at stopwords or non-word separators so collocations stay semantically tight
				const runs: string[][] = [];
				let currentRun: string[] = [];
				for (const seg of zhSegmenter.segment(trimmed)) {
					const piece = seg.segment.trim();
					if (!piece) continue;
					if (seg.isWordLike && isValidToken(piece)) {
						currentRun.push(piece);
					} else {
						if (currentRun.length > 0) {
							runs.push(currentRun);
							currentRun = [];
						}
					}
				}
				if (currentRun.length > 0) runs.push(currentRun);

				for (const run of runs) {
					for (let i = 0; i < run.length; i++) {
						const w = run[i]!;
						const k = w.toLowerCase();
						noteUnigrams.add(k);
						recordCase(unigramCase, k, w);

						if (i + 1 < run.length) {
							const w2 = run[i + 1]!;
							const k2 = w2.toLowerCase();
							if (k !== k2) {
								const joined = joinPair(w, w2);
								if (joined.length >= 4 && joined.length <= 20) {
									const pk = joined.toLowerCase();
									notePhrases.add(pk);
									phraseParts.set(pk, [k, k2]);
									recordCase(phraseCase, pk, joined);
								}
							}
						}
					}
				}
			}
		}

		for (const k of noteUnigrams) {
			unigramDf.set(k, (unigramDf.get(k) ?? 0) + 1);
		}
		for (const pk of notePhrases) {
			phraseDf.set(pk, (phraseDf.get(pk) ?? 0) + 1);
		}
	}

	const candidates: { key: string; word: string; df: number; kind: 'phrase' | 'word'; score: number; parts: string[] }[] = [];

	for (const [pk, df] of phraseDf.entries()) {
		if (df < 2) continue;
		const parts = phraseParts.get(pk) ?? [];
		const minPartDf = Math.max(1, Math.min(...parts.map((p) => unigramDf.get(p) ?? df)));
		const cohesion = df / minPartDf;
		if (df >= 3 || cohesion >= 0.42) {
			const word = bestSurface(phraseCase, pk);
			const lenBoost = Math.min(1.6, 1.2 + word.length * 0.04);
			candidates.push({
				key: pk,
				word,
				df,
				kind: 'phrase',
				score: df * 1.55 * lenBoost * (0.7 + cohesion * 0.5),
				parts,
			});
		}
	}

	for (const [k, df] of unigramDf.entries()) {
		if (df < 2 && notes.length >= 10) continue;
		const word = bestSurface(unigramCase, k);
		const lenBoost = isPureCjk(word) ? (word.length >= 3 ? 1.25 : 1.0) : (word.length >= 4 ? 1.15 : 0.95);
		candidates.push({
			key: k,
			word,
			df,
			kind: 'word',
			score: df * lenBoost,
			parts: [k],
		});
	}

	candidates.sort((a, b) => b.score - a.score || b.df - a.df);

	const phrases: RecapKeyword[] = [];
	const words: RecapKeyword[] = [];
	const usedKeys = new Set<string>();
	const absorbedParts = new Set<string>();

	for (const c of candidates) {
		if (c.kind === 'phrase' && phrases.length < Math.ceil(limit / 2)) {
			if (usedKeys.has(c.key)) continue;
			phrases.push({ word: c.word, df: c.df, kind: 'phrase' });
			usedKeys.add(c.key);
			for (const part of c.parts) absorbedParts.add(part);
		}
	}

	for (const c of candidates) {
		if (words.length + phrases.length >= limit * 2) break;
		if (c.kind !== 'word') continue;
		if (usedKeys.has(c.key) || absorbedParts.has(c.key)) continue;
		let redundant = false;
		for (const p of phrases) {
			if (p.word.toLowerCase().includes(c.key) && c.df <= p.df + 1) {
				redundant = true;
				break;
			}
		}
		if (redundant) continue;
		words.push({ word: c.word, df: c.df, kind: 'word' });
		usedKeys.add(c.key);
	}

	// Interleave phrases and concise words for balanced visual cadence
	const result: RecapKeyword[] = [];
	let pi = 0;
	let wi = 0;
	while (result.length < limit && (pi < phrases.length || wi < words.length)) {
		if (pi < phrases.length) result.push(phrases[pi++]!);
		if (result.length < limit && wi < words.length) result.push(words[wi++]!);
	}
	return result;
}
