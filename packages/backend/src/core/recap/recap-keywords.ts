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

export type CorpusNoteInput = KeywordNoteInput & {
	userId: string;
};

export type RecapSiteCorpus = {
	totalUsers: number;
	totalNotes: number;
	tokenUsers: Record<string, number>;
};

const ZH_STOP = new Set([
	// Pronouns, demonstratives & general nouns
	'我', '你', '他', '她', '它', '们', '大家', '我们', '你们', '他们', '她们', '它们', '自己', '别人', '人家', '对方',
	'有人', '没人', '每个人', '所有人', '各位', '彼此', '双方',
	'这个', '那个', '这些', '那些', '这里', '那里', '这边', '那边', '哪里', '哪儿', '哪个', '哪些', '这样', '那样', '这么', '那么',
	'这种', '那种', '每种', '某种', '各种', '什么', '怎么', '怎样', '怎么样', '为什么', '干什么', '做什么', '说什么', '干嘛', '干啥',
	'东西', '事情', '问题', '地方', '时候', '时间', '情况', '状态', '原因', '结果', '效果', '方式', '方法', '内容', '部分', '方面',
	'意思', '感觉', '印象', '想法', '心情', '情绪', '态度', '意见', '建议', '机会', '条件', '标准', '程度', '范围', '关系', '影响',
	// Time & frequency
	'今天', '明天', '昨天', '前天', '后天', '今晚', '昨晚', '明早', '明晚', '现在', '目前', '当前', '最近', '近期', '以前', '以后',
	'之前', '之后', '刚才', '刚刚', '马上', '立刻', '立即', '很快', '顺便', '随时', '平时', '日常', '每天', '天天', '每次', '每回',
	'今年', '去年', '明年', '年初', '年底', '年中', '月底', '月初', '周末', '周一', '周二', '周三', '周四', '周五', '周六', '周日',
	'星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日', '星期天', '礼拜', '早上', '上午', '中午', '下午', '傍晚',
	'晚上', '半夜', '深夜', '凌晨', '早安', '午安', '晚安', '早上好', '晚上好', '下午好', '你好', '您好', '再见', '拜拜',
	'小时', '分钟', '一会', '一会儿', '一下', '一下子', '一开始', '半天', '好久', '很久', '这么久', '那么久', '一天', '两天', '三天',
	'一直', '总是', '老是', '经常', '常常', '偶尔', '有时', '有时候', '突然', '忽然', '终于', '已经', '曾经', '早已', '依然', '仍然',
	// Conjunctions, adverbs & modal fillers
	'的', '了', '在', '是', '有', '和', '就', '不', '人', '都', '一', '上', '也', '很', '到', '说', '要', '去', '会', '着', '看', '好',
	'把', '被', '让', '给', '对', '从', '但', '但是', '可是', '然而', '不过', '虽然', '尽管', '即使', '哪怕', '如果', '要是', '假如',
	'只要', '只有', '除非', '否则', '不然', '因为', '所以', '于是', '因此', '因而', '而且', '并且', '以及', '或者', '还是', '还有',
	'另外', '此外', '同时', '比如', '例如', '特别是', '尤其是', '总之', '反正', '顺便', '干脆', '直接', '本来', '原本', '刚好', '正好',
	'恰好', '基本', '基本上', '大概', '大约', '可能', '应该', '估计', '肯定', '一定', '绝对', '完全', '彻底', '根本', '压根', '简直',
	'实在', '确实', '其实', '真的', '真是', '居然', '竟然', '原来', '果然', '怪不得', '难怪', '几乎', '差不多', '仿佛', '似乎', '好像',
	'反而', '甚至', '到底', '究竟', '稍微', '略微', '比较', '非常', '特别', '超级', '极其', '格外', '相当', '十分', '挺好', '蛮好',
	'还好', '还行', '还算', '不错', '挺好的', '蛮好的', '真不错', '还可以', '还行吧', '好吧', '行吧', '对吧', '是吧', '算了', '罢了',
	'而已', '得了', '拉倒', '的话', '之类的', '什么的', '多么', '无论', '不管', '不论', '免得', '省得', '不如', '不如说', '换句话说',
	'总而言之', '一方面', '一整个', '不得不', '无所谓', '没关系', '不要紧', '没办法', '好家伙', '离谱',
	// Common generic verbs & state phrases
	'觉得', '认为', '以为', '知道', '不知道', '发现', '看到', '看见', '听到', '听见', '想到', '想起', '没想到', '记得', '忘记', '忘了',
	'希望', '期待', '打算', '准备', '决定', '开始', '结束', '继续', '停止', '完成', '搞定', '解决', '处理', '进行', '出现', '发生',
	'存在', '变成', '成为', '得到', '拿到', '收到', '遇到', '碰到', '找到', '带来', '引起', '导致', '造成', '属于', '适合', '需要',
	'必须', '能够', '可以', '可不可以', '喜欢', '讨厌', '想要', '不想', '愿意', '不敢', '习惯', '尝试', '测试', '检查', '确认', '选择',
	'使用', '打开', '关闭', '出来', '进去', '回来', '过去', '起来', '下来', '上去', '下去', '过来', '看起来', '听起来', '说起来', '用起来',
	'没有', '不是', '就是', '也是', '也是的', '就是说', '不是吧', '是不是', '有没有', '能不能', '要不要', '不会', '不能', '不要', '不用',
	'不行', '不够', '不好', '不对', '不了', '不到', '不仅', '不只', '没啥', '没事', '没法', '没什么', '不算', '只能', '只好', '只是',
	'还没', '还要', '还得', '还能', '还会', '还在', '一样', '不同', '相同', '类似', '正常', '奇怪', '麻烦', '方便', '简单', '复杂',
	'容易', '困难', '厉害', '开心', '高兴', '快乐', '难过', '伤心', '无聊', '好累', '累了', '困了', '饿了', '笑死',
	'谢谢', '感谢', '恭喜', '加油', '抱歉', '不好意思', '对不起', '拜托', '请问', '随便', '推荐', '分享',
	// Quantifiers & generic counts
	'一个', '两个', '三个', '几个', '多少', '很多', '不少', '太多', '太少', '一点', '一些', '一切', '所有', '全部', '任何', '每个',
	'其他', '其它', '别的', '许多', '大量', '少数', '多数', '一半', '大部分', '一部分', '有点', '有些', '一下', '一起', '一般',
	// Exclamations & particles
	'哈哈', '哈哈哈', '哈哈哈哈', '呜呜', '呜呜呜', '啊啊', '啊啊啊', '嘿嘿', '嘻嘻', '草',
	'啊', '呀', '哦', '嗯', '吧', '呢', '嘛', '吗', '啦', '嘞', '诶', '唉', '喂', '嘿',
]);

const EN_STOP = new Set([
	'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not', 'on', 'with', 'he', 'as', 'you',
	'do', 'at', 'this', 'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my', 'one',
	'all', 'would', 'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get', 'which', 'go', 'me', 'when',
	'make', 'can', 'like', 'time', 'no', 'just', 'him', 'know', 'take', 'into', 'year', 'your', 'good', 'some', 'could',
	'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its', 'over', 'think', 'also', 'back', 'after',
	'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way', 'even', 'new', 'want', 'because', 'any', 'these', 'give',
	'day', 'most', 'us', 'is', 'are', 'was', 'were', 'been', 'has', 'had', 'did', 'does', 'doing', 'done', 'being', 'am',
	'very', 'much', 'more', 'really', 'still', 'too', 'here', 'where', 'why', 'yes', 'yeah', 'yep', 'nah', 'nope', 'ok', 'okay',
	'dont', 'cant', 'wont', 'didnt', 'doesnt', 'isnt', 'arent', 'wasnt', 'werent', 'ive', 'youre', 'theyre', 'thats', 'theres',
	'heres', 'whats', 'actually', 'pretty', 'maybe', 'probably', 'already', 'always', 'never', 'often', 'sometimes',
	'today', 'tomorrow', 'yesterday', 'tonight', 'morning', 'night', 'week', 'month', 'something', 'anything', 'nothing',
	'everything', 'someone', 'everyone', 'people', 'thing', 'things', 'stuff', 'need', 'feel', 'feels', 'felt', 'said', 'says',
	'told', 'tell', 'going', 'gonna', 'wanna', 'gotta', 'kind', 'sort', 'lots', 'many', 'little', 'right', 'left', 'sure',
	'fine', 'nice', 'great', 'cool', 'best', 'better', 'worst', 'bad', 'same', 'different', 'next', 'last', 'around', 'through',
	'before', 'since', 'while', 'though', 'although', 'without', 'within', 'between', 'during', 'under', 'again', 'once',
	'please', 'thanks', 'thank', 'sorry', 'hello', 'hey', 'bye', 'haha', 'hahaha', 'lol', 'lmao', 'lmfao', 'rofl', 'wtf', 'omg',
	'idk', 'imo', 'imho', 'tbh', 'btw', 'fyi', 'etc',
	'http', 'https', 'www', 'com', 'org', 'net', 'html', 'test', 'true', 'false', 'null', 'undefined',
]);

const EN_SHORT_ALLOW = new Set([
	'ai', 'ui', 'ux', 'os', 'pc', 'tv', 'vr', 'ar', 'ip', 'db', 'ci', 'cd', 'js', 'ts', 'go', 'py', 'rs', 'hk', 'jp', 'us', 'uk', 'cn', 'rn', 'pr', 'mr', 'qa', 'pm', '3d', '2d', '4k', '5g', '6g',
]);

const JA_STOP = new Set([
	'これ', 'それ', 'あれ', 'この', 'その', 'あの', 'ここ', 'そこ', 'あそこ', 'こと', 'もの', 'ため', 'よう', 'さん', 'ちゃん',
	'くん', 'です', 'ます', 'した', 'して', 'する', 'いる', 'ある', 'なる', 'れる', 'られる', 'ない', 'から', 'まで', 'より',
	'ので', 'のに', 'けど', 'けれど', 'でも', 'しかし', 'そして', 'また', 'あと', 'いま', '今日', '明日', '昨日', '本当', 'ちょっと',
	'めっちゃ', 'すごく', 'すごい', 'やばい', 'やっぱり', 'やはり', 'たぶん', '多分', 'みたい', 'みたいな', '感じ', 'ところ', 'とき',
	'みんな', 'わたし', 'ぼく', 'おれ', 'あなた', 'おはよう', 'おやすみ', 'ありがとう', 'よろしく', 'お疲れ',
]);

// Meta hashtags added automatically when sharing the recap itself
const RECAP_META_TAGS = new Set([
	'2026recap',
	'parievent',
	'recap2026',
	'misskeyrecap',
]);

const ZH_REPEAT_NOISE_RE = /^([哈呵嘿嘻呜啊呀哦喔嗯唉诶草汗泪])\1+$/;
const EN_LAUGH_NOISE_RE = /^(?:h+a+|a+h+|o+h+|e+m+|w+|h+|x+d+|l+o+l+|233+|666+)$/i;
const ZH_PARTICLE_BOUNDARY_RE = /^(?:[的了嘛吗呢吧啊呀啦哦喔嗯].|.[的了着过吗呢吧嘛啊呀啦哦喔嗯])$/;
const ZH_QUANTIFIER_RE = /^[一二三四五六七八九十百千万两几半多第上中下前后左右大小老新][个只条张件次遍回位名段句篇页行步场轮届代款套盒瓶杯碗盘份顿天周月年岁点分秒元块毛钱]$/;
const ZH_FILLER_PREFIX_RE = /^(?:不太|不能|不会|不要|不用|不想|不敢|不够|不好|不对|不是|没有|没法|没空|没事|没啥|还没|还不|还是|还有|还要|还得|还能|还会|还在|就会|就能|就要|就在|就是|也就|也是|也有|也能|也会|都在|都是|都有|都能|都会|只能|只有|只要|只是|只好|好想|好大|好小|好多|好少|好快|好慢|好贵|好累|好困|好饿|太难|太贵|太大|太小|太快|太慢|太好|太差|太多|太少|有点|有些|有时|挺好|蛮好|真好|在玩|在看|在做|在写|在用|在听|想玩|想看|想买|想吃|想去|爱玩|爱看|爱吃)/;

// Ultra-common single CJK function chars that act as safe break boundaries when rescuing fragmented new words
const ZH_SINGLE_BOUNDARY = new Set([
	'的', '了', '在', '是', '我', '你', '他', '她', '它', '有', '和', '就', '不', '都', '很', '也', '还', '要', '去', '来',
	'到', '说', '看', '想', '做', '用', '买', '吃', '喝', '玩', '写', '刷', '发', '打', '开', '关', '给', '把', '被', '让',
	'对', '从', '但', '而', '或', '又', '再', '才', '只', '太', '更', '最', '真', '好', '这', '那', '哪', '啥', '吗', '呢',
	'吧', '啊', '呀', '啦', '哦', '喔', '嗯', '个', '上', '下', '里', '着', '过', '跟', '与', '及', '等', '款', '堆', '卷',
]);
const ZH_EDGE_LINKER_RE = /^[之与及等]|[之与及等]$/;
const HAN_ONLY_RE = /^[\p{Script=Han}]+$/u;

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

function isDistinctiveLatinSurface(s: string): boolean {
	if (!isPureLatinNum(s)) return false;
	return /[A-Z]/.test(s) || (/[a-zA-Z]/.test(s) && /\d/.test(s));
}

function isValidToken(raw: string): boolean {
	const t = raw.trim();
	if (!t) return false;
	const lower = t.toLowerCase();
	if (/^\d+$/.test(t)) return false;
	if (RECAP_META_TAGS.has(lower)) return false;
	if (isPureLatinNum(t)) {
		if (lower.length < 2) return false;
		if (lower.length === 2 && !EN_SHORT_ALLOW.has(lower)) return false;
		if (EN_STOP.has(lower) || EN_LAUGH_NOISE_RE.test(lower)) return false;
		return true;
	}
	if (isPureCjk(t)) {
		if (t.length < 2 || t.length > 8) return false;
		if (ZH_STOP.has(t) || JA_STOP.has(t)) return false;
		if (ZH_REPEAT_NOISE_RE.test(t) || ZH_PARTICLE_BOUNDARY_RE.test(t) || ZH_QUANTIFIER_RE.test(t)) return false;
		if (t.length <= 3 && ZH_FILLER_PREFIX_RE.test(t)) return false;
		return true;
	}
	return t.length >= 2 && t.length <= 16;
}

function joinPair(a: string, b: string): string {
	if (isPureCjk(a) && isPureCjk(b)) return `${a}${b}`;
	return `${a} ${b}`;
}

type RescuedFragmentInfo = {
	multiParts: string[];
	leftChar: string | null;
	rightChar: string | null;
};

type ExtractedNoteTokens = {
	unigrams: Map<string, string>;
	tagKeys: Set<string>;
	phrases: Map<string, { surface: string; parts: [string, string] }>;
	rescuedFragments: Map<string, RescuedFragmentInfo>;
};

function collectRescuedCjkFragments(
	clausePieces: { text: string; isWordLike: boolean }[],
	out: Map<string, RescuedFragmentInfo>,
): void {
	const flushChunk = (chunk: string[]) => {
		if (chunk.length < 2) return;
		for (let i = 0; i < chunk.length; i++) {
			let acc = chunk[i]!;
			let hasSingle = chunk[i]!.length === 1;
			const multiParts: string[] = chunk[i]!.length >= 2 ? [chunk[i]!] : [];
			const leftSeg = i > 0 ? chunk[i - 1]! : null;
			const leftChar = leftSeg ? leftSeg.slice(-1) : null;
			for (let j = i + 1; j < chunk.length; j++) {
				const seg = chunk[j]!;
				acc += seg;
				if (seg.length === 1) hasSingle = true;
				else multiParts.push(seg);
				if (acc.length > 8) break;
				// Only rescue spans that include at least one ICU-fragmented single Han character
				if (hasSingle && acc.length >= 2 && !ZH_EDGE_LINKER_RE.test(acc) && isValidToken(acc)) {
					const rightSeg = j + 1 < chunk.length ? chunk[j + 1]! : null;
					const rightChar = rightSeg ? rightSeg[0]! : null;
					if (!out.has(acc)) {
						out.set(acc, { multiParts: [...multiParts], leftChar, rightChar });
					}
				}
			}
		}
	};

	let chunk: string[] = [];
	for (const piece of clausePieces) {
		const t = piece.text;
		const isHanSeg = piece.isWordLike && HAN_ONLY_RE.test(t);
		const isSafeSingle = isHanSeg && t.length === 1 && !ZH_SINGLE_BOUNDARY.has(t);
		const isSafeMulti = isHanSeg && t.length >= 2 && t.length <= 3 && isValidToken(t);
		if (isSafeSingle || isSafeMulti) {
			chunk.push(t);
		} else if (
			chunk.length > 0
			&& isHanSeg
			&& t.length === 2
			&& /[了的吧呢吗呀啊]$/.test(t)
			&& !ZH_SINGLE_BOUNDARY.has(t[0]!)
		) {
			// Rescue a trailing neologism character accidentally merged with a sentence-final particle (e.g. 潘德拉了 -> 潘德拉 + 了)
			chunk.push(t[0]!);
			flushChunk(chunk);
			chunk = [];
		} else {
			flushChunk(chunk);
			chunk = [];
		}
	}
	flushChunk(chunk);
}

function extractNoteTokens(note: KeywordNoteInput): ExtractedNoteTokens {
	const unigrams = new Map<string, string>();
	const tagKeys = new Set<string>();
	const phrases = new Map<string, { surface: string; parts: [string, string] }>();
	const rescuedFragments = new Map<string, RescuedFragmentInfo>();

	if (note.tags) {
		for (const rawTag of note.tags) {
			const tag = rawTag.trim();
			if (isValidToken(tag)) {
				const k = tag.toLowerCase();
				if (!unigrams.has(k)) unigrams.set(k, tag);
				tagKeys.add(k);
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
			const clausePieces: { text: string; isWordLike: boolean }[] = [];
			for (const seg of zhSegmenter.segment(trimmed)) {
				const piece = seg.segment.trim();
				if (!piece) continue;
				clausePieces.push({ text: piece, isWordLike: Boolean(seg.isWordLike) });
				if (seg.isWordLike && isValidToken(piece)) {
					currentRun.push(piece);
				} else if (currentRun.length > 0) {
					runs.push(currentRun);
					currentRun = [];
				}
			}
			if (currentRun.length > 0) runs.push(currentRun);
			collectRescuedCjkFragments(clausePieces, rescuedFragments);

			for (const run of runs) {
				for (let i = 0; i < run.length; i++) {
					const w = run[i]!;
					const k = w.toLowerCase();
					if (!unigrams.has(k)) unigrams.set(k, w);

					if (i + 1 < run.length) {
						const w2 = run[i + 1]!;
						const k2 = w2.toLowerCase();
						if (k !== k2) {
							const joined = joinPair(w, w2);
							const maxLen = isPureCjk(w) && isPureCjk(w2) ? 6 : 20;
							if (joined.length >= 4 && joined.length <= maxLen) {
								const pk = joined.toLowerCase();
								if (!phrases.has(pk)) {
									phrases.set(pk, { surface: joined, parts: [k, k2] });
								}
							}
						}
					}
				}
			}
		}
	}

	return { unigrams, tagKeys, phrases, rescuedFragments };
}

export function buildRecapSiteCorpus(notes: CorpusNoteInput[]): RecapSiteCorpus {
	const userTokens = new Map<string, Set<string>>();
	let totalNotes = 0;

	for (const note of notes) {
		if (!note.userId) continue;
		totalNotes++;
		let seen = userTokens.get(note.userId);
		if (!seen) {
			seen = new Set<string>();
			userTokens.set(note.userId, seen);
		}
		const extracted = extractNoteTokens(note);
		for (const k of extracted.unigrams.keys()) {
			seen.add(k);
		}
		for (const pk of extracted.phrases.keys()) {
			seen.add(pk);
		}
		for (const frag of extracted.rescuedFragments.keys()) {
			seen.add(frag);
		}
	}

	const counts = new Map<string, number>();
	for (const tokens of userTokens.values()) {
		for (const k of tokens) {
			counts.set(k, (counts.get(k) ?? 0) + 1);
		}
	}

	const tokenUsers: Record<string, number> = {};
	for (const [k, c] of counts.entries()) {
		if (c >= 2) tokenUsers[k] = c;
	}

	return {
		totalUsers: userTokens.size,
		totalNotes,
		tokenUsers,
	};
}

type TokenSpecificity = {
	specificity: number;
	coverage: number;
	isPerennialCommon: boolean;
};

function computeTokenSpecificity(
	key: string,
	tagRatio: number,
	siteCorpus?: RecapSiteCorpus | null,
	prevYearCorpus?: RecapSiteCorpus | null,
): TokenSpecificity {
	if (!siteCorpus || siteCorpus.totalUsers < 5) {
		return { specificity: 1, coverage: 0, isPerennialCommon: false };
	}

	const totalUsers = siteCorpus.totalUsers;
	const siteUsers = siteCorpus.tokenUsers[key] ?? 0;
	const coverage = siteUsers / totalUsers;
	const maxIuf = Math.log((totalUsers + 2) / 1.5) + 0.35;
	const rawIuf = Math.log((totalUsers + 2) / (siteUsers + 1.5)) + 0.35;

	const hasPrevBaseline = Boolean(prevYearCorpus && prevYearCorpus.totalUsers >= 5);
	if (hasPrevBaseline) {
		const prevTotal = prevYearCorpus!.totalUsers;
		const prevUsers = prevYearCorpus!.tokenUsers[key] ?? 0;
		const prevCoverage = prevUsers / prevTotal;

		// Perennial everyday words appear broadly in BOTH last year and this year
		const isPerennialCommon = prevUsers >= 3 && siteUsers >= 3 && prevCoverage >= 0.22 && coverage >= 0.22;
		if (isPerennialCommon) {
			const heavy = prevCoverage >= 0.35 && coverage >= 0.35;
			const penalty = heavy
				? (tagRatio >= 0.5 ? 0.55 : 0.15)
				: (tagRatio >= 0.5 ? 0.75 : 0.32);
			return {
				specificity: Math.max(0.08, rawIuf * penalty),
				coverage,
				isPerennialCommon: true,
			};
		}

		// Trending this-year buzzwords: widely discussed this year, rare last year -> scale with maxIuf so they stay competitive at any site size
		const isTrendingThisYear = siteUsers >= 3 && coverage >= 0.18 && (prevCoverage < 0.08 || coverage >= prevCoverage * 2.5);
		if (isTrendingThisYear) {
			return {
				specificity: Math.max(rawIuf * 1.2, maxIuf * 0.78),
				coverage,
				isPerennialCommon: false,
			};
		}

		return {
			specificity: Math.max(0.85, rawIuf),
			coverage,
			isPerennialCommon: false,
		};
	}

	// Without a previous-year baseline, use a gentle IUF curve so current trending words are not suppressed
	const gentleIuf = Math.max(0.65, rawIuf * 0.75 + 0.35);
	return {
		specificity: gentleIuf,
		coverage,
		isPerennialCommon: false,
	};
}

export function extractRecapKeywords(
	notes: KeywordNoteInput[],
	limit = 8,
	siteCorpus?: RecapSiteCorpus | null,
	prevYearCorpus?: RecapSiteCorpus | null,
): RecapKeyword[] {
	const unigramDf = new Map<string, number>();
	const unigramTagDf = new Map<string, number>();
	const unigramCase = new Map<string, Map<string, number>>();
	const phraseDf = new Map<string, number>();
	const phraseParts = new Map<string, [string, string]>();
	const phraseCase = new Map<string, Map<string, number>>();
	const rescuedDf = new Map<string, number>();
	const rescuedMultiParts = new Map<string, string[]>();
	const rescuedLeftNeighbors = new Map<string, Map<string, number>>();
	const rescuedRightNeighbors = new Map<string, Map<string, number>>();

	const recordNeighbor = (store: Map<string, Map<string, number>>, key: string, ch: string | null) => {
		if (!ch) return;
		let m = store.get(key);
		if (!m) {
			m = new Map();
			store.set(key, m);
		}
		m.set(ch, (m.get(ch) ?? 0) + 1);
	};

	const hasTruncatedBoundary = (store: Map<string, Map<string, number>>, key: string, totalDf: number): boolean => {
		const m = store.get(key);
		if (!m || totalDf < 3) return false;
		let maxCount = 0;
		for (const c of m.values()) {
			if (c > maxCount) maxCount = c;
		}
		return maxCount / totalDf >= 0.8;
	};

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
		const { unigrams, tagKeys, phrases, rescuedFragments } = extractNoteTokens(note);
		for (const [k, surface] of unigrams.entries()) {
			unigramDf.set(k, (unigramDf.get(k) ?? 0) + 1);
			recordCase(unigramCase, k, surface);
		}
		for (const tk of tagKeys) {
			unigramTagDf.set(tk, (unigramTagDf.get(tk) ?? 0) + 1);
		}
		for (const [pk, info] of phrases.entries()) {
			phraseDf.set(pk, (phraseDf.get(pk) ?? 0) + 1);
			phraseParts.set(pk, info.parts);
			recordCase(phraseCase, pk, info.surface);
		}
		for (const [frag, info] of rescuedFragments.entries()) {
			if (!unigrams.has(frag)) {
				rescuedDf.set(frag, (rescuedDf.get(frag) ?? 0) + 1);
				if (!rescuedMultiParts.has(frag)) rescuedMultiParts.set(frag, info.multiParts);
				recordNeighbor(rescuedLeftNeighbors, frag, info.leftChar);
				recordNeighbor(rescuedRightNeighbors, frag, info.rightChar);
			}
		}
	}

	const tokenSpecCache = new Map<string, TokenSpecificity>();
	const getTokenSpec = (k: string) => {
		let cached = tokenSpecCache.get(k);
		if (!cached) {
			const df = unigramDf.get(k) ?? phraseDf.get(k) ?? 1;
			const tagRatio = (unigramTagDf.get(k) ?? 0) / Math.max(1, df);
			cached = computeTokenSpecificity(k, tagRatio, siteCorpus, prevYearCorpus);
			tokenSpecCache.set(k, cached);
		}
		return cached;
	};

	// Promote recurring ICU-fragmented CJK neologisms (2-8 chars) while rejecting truncated boundary fragments and perennial-word glues
	const promotedRescued = [...rescuedDf.entries()]
		.filter(([frag, df]) => {
			const minDf = frag.length >= 7 ? 4 : 3;
			if (df < minDf || unigramDf.has(frag) || phraseDf.has(frag)) return false;
			if (hasTruncatedBoundary(rescuedLeftNeighbors, frag, df)) return false;
			if (hasTruncatedBoundary(rescuedRightNeighbors, frag, df)) return false;
			const parts = rescuedMultiParts.get(frag) ?? [];
			if (parts.some((p) => getTokenSpec(p.toLowerCase()).isPerennialCommon)) return false;
			return true;
		})
		.sort((a, b) => b[0].length - a[0].length || b[1] - a[1]);

	const coveredSubstrMaxDf = new Map<string, number>();
	for (const [frag, df] of promotedRescued) {
		const coveringDf = coveredSubstrMaxDf.get(frag);
		if (coveringDf !== undefined && df <= coveringDf + 1) continue;
		for (let i = 0; i < frag.length; i++) {
			for (let j = i + 2; j <= frag.length; j++) {
				const sub = frag.slice(i, j);
				const prev = coveredSubstrMaxDf.get(sub);
				if (prev === undefined || df > prev) {
					coveredSubstrMaxDf.set(sub, df);
				}
			}
		}
		unigramDf.set(frag, df);
		recordCase(unigramCase, frag, frag);
	}

	type Candidate = {
		key: string;
		word: string;
		df: number;
		kind: 'phrase' | 'word';
		score: number;
		parts: string[];
	};

	const candidates: Candidate[] = [];

	for (const [pk, df] of phraseDf.entries()) {
		if (df < 2) continue;
		const parts = phraseParts.get(pk);
		if (!parts) continue;
		const [p1, p2] = parts;
		const spec1 = getTokenSpec(p1);
		const spec2 = getTokenSpec(p2);

		const word = bestSurface(phraseCase, pk);
		const pureCjkPhrase = isPureCjk(word);
		const minPartDf = Math.max(1, Math.min(unigramDf.get(p1) ?? df, unigramDf.get(p2) ?? df));
		const cohesion = df / minPartDf;
		const wholeSpec = getTokenSpec(pk);

		// Never glue two perennial everyday words together, and skip whole phrases that are perennial boilerplate
		if (wholeSpec.isPerennialCommon) continue;
		if (spec1.isPerennialCommon && spec2.isPerennialCommon) continue;

		// If one part of a CJK phrase is a perennial word (e.g. 网友 + 吕布), allow it only as a tightly bonded meme/compound
		const onePartPerennial = spec1.isPerennialCommon || spec2.isPerennialCommon;
		let isTightMemeCompound = false;
		if (pureCjkPhrase && onePartPerennial) {
			const otherSpec = spec1.isPerennialCommon ? spec2 : spec1;
			const df1 = unigramDf.get(p1) ?? df;
			const df2 = unigramDf.get(p2) ?? df;
			const maxPartDf = Math.max(df1, df2);
			// Both sides tightly bound to each other (e.g. 网友吕布) and the anchor word is not a heavy generic word
			const mutualBond = df / maxPartDf;
			if (!otherSpec.isPerennialCommon && df >= 3 && cohesion >= 0.75 && mutualBond >= 0.5) {
				isTightMemeCompound = true;
			} else {
				continue;
			}
		}

		// Require stronger bonding for CJK+CJK bigrams than mixed/English collocations
		const qualifies = pureCjkPhrase
			? (df >= 3 && cohesion >= 0.60)
			: (df >= 3 && cohesion >= 0.45) || (df >= 2 && cohesion >= 0.55);

		if (!qualifies) continue;

		const phraseSpec = isTightMemeCompound
			? wholeSpec.specificity
			: Math.sqrt(spec1.specificity * spec2.specificity);
		const lenBoost = Math.min(1.35, 1.05 + word.length * 0.025);
		const tf = Math.pow(df, 0.78);

		candidates.push({
			key: pk,
			word,
			df,
			kind: 'phrase',
			score: tf * phraseSpec * 1.18 * lenBoost * (0.75 + cohesion * 0.35),
			parts: [p1, p2],
		});
	}

	for (const [k, df] of unigramDf.entries()) {
		if (df < 2 && notes.length >= 10) continue;
		const word = bestSurface(unigramCase, k);
		const tagDf = unigramTagDf.get(k) ?? 0;
		const tagBoost = 1 + Math.min(0.65, (tagDf / Math.max(1, df)) * 0.65);
		const { specificity } = getTokenSpec(k);

		let surfaceBoost = 1.0;
		if (isPureCjk(word)) {
			surfaceBoost = word.length >= 3 ? 1.22 : 0.96;
		} else if (isDistinctiveLatinSurface(word)) {
			surfaceBoost = 1.18;
		} else if (isPureLatinNum(word)) {
			surfaceBoost = word.length >= 4 ? 1.08 : 0.95;
		}

		const tf = Math.pow(df, 0.78);
		candidates.push({
			key: k,
			word,
			df,
			kind: 'word',
			score: tf * specificity * tagBoost * surfaceBoost,
			parts: [k],
		});
	}

	candidates.sort((a, b) => b.score - a.score || b.df - a.df);

	const result: RecapKeyword[] = [];
	const usedKeys = new Set<string>();
	const absorbedParts = new Set<string>();
	const maxPhrases = Math.ceil(limit / 2);
	let phraseCount = 0;

	for (const c of candidates) {
		if (result.length >= limit) break;
		if (usedKeys.has(c.key)) continue;

		if (c.kind === 'phrase') {
			if (phraseCount >= maxPhrases) continue;
			// Skip if a constituent word was already picked with a higher score and almost identical df
			if (c.parts.some((part) => usedKeys.has(part) && (unigramDf.get(part) ?? 0) <= c.df + 1)) continue;
			result.push({ word: c.word, df: c.df, kind: 'phrase' });
			usedKeys.add(c.key);
			for (const part of c.parts) absorbedParts.add(part);
			phraseCount++;
			continue;
		}

		if (absorbedParts.has(c.key)) {
			// Only keep the standalone word if it independently appears well beyond the chosen phrase(s)
			const maxPhraseDf = result
				.filter((r) => r.kind === 'phrase' && r.word.toLowerCase().includes(c.key))
				.reduce((m, r) => Math.max(m, r.df), 0);
			if (c.df <= maxPhraseDf + 1) continue;
		}

		let redundant = false;
		for (const picked of result) {
			const pickedLower = picked.word.toLowerCase();
			if (pickedLower.includes(c.key) && c.df <= picked.df + 1) {
				redundant = true;
				break;
			}
			// Also skip if a newly rescued longer CJK word already contains this shorter picked/fragmented piece
			if (c.key.includes(pickedLower) && picked.df <= c.df + 1 && isPureCjk(c.word) && isPureCjk(picked.word)) {
				redundant = true;
				break;
			}
		}
		if (redundant) continue;

		result.push({ word: c.word, df: c.df, kind: 'word' });
		usedKeys.add(c.key);
	}

	return result;
}
