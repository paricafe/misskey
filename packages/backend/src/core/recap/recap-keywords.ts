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

// Hard stopwords: pure function words, pronouns, adverbs, generic fillers, and pure exclamations.
const ZH_STOP = new Set([
	// Pronouns, demonstratives & abstract nouns
	'我', '你', '他', '她', '它', '们', '大家', '我们', '你们', '他们', '她们', '它们', '自己', '别人', '人家', '对方',
	'有人', '没人', '每个人', '所有人', '各位', '彼此', '双方', '我是', '我也', '也不', '我都', '我就', '我还', '我要', '我在',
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
	'一整天', '一整晚', '一整夜', '半个月', '一星期', '两星期', '当时', '然后', '最后',
	'一直', '总是', '老是', '经常', '常常', '偶尔', '有时', '有时候', '突然', '忽然', '终于', '已经', '曾经', '早已', '依然', '仍然', '依旧',
	// Conjunctions, prepositions, adverbs & modal fillers
	'的', '了', '在', '是', '有', '和', '就', '不', '人', '都', '一', '上', '也', '很', '到', '说', '要', '去', '会', '着', '看', '好',
	'把', '被', '让', '给', '对', '从', '关于', '对于', '为了', '通过', '按照', '根据', '由于', '作为',
	'但', '但是', '可是', '然而', '不过', '虽然', '尽管', '即使', '哪怕', '如果', '要是', '假如',
	'只要', '只有', '除非', '否则', '不然', '因为', '所以', '于是', '因此', '因而', '而且', '并且', '以及', '或者', '还是', '还有',
	'另外', '此外', '同时', '比如', '例如', '特别是', '尤其是', '总之', '反正', '干脆', '直接', '本来', '原本', '刚好', '正好',
	'恰好', '基本', '基本上', '大概', '大约', '可能', '应该', '估计', '肯定', '一定', '绝对', '完全', '彻底', '根本', '压根', '简直',
	'实在', '确实', '其实', '真的', '真是', '居然', '竟然', '原来', '果然', '怪不得', '难怪', '几乎', '差不多', '仿佛', '似乎', '好像',
	'反而', '甚至', '到底', '究竟', '稍微', '略微', '比较', '非常', '特别', '超级', '极其', '格外', '相当', '十分', '挺好', '蛮好',
	'还好', '还行', '还算', '不错', '挺好的', '蛮好的', '真不错', '还可以', '也可以', '还行吧', '好吧', '行吧', '对吧', '是吧', '算了', '罢了',
	'而已', '得了', '拉倒', '的话', '之类的', '什么的', '多么', '无论', '不管', '不论', '免得', '省得', '不如', '不如说', '换句话说',
	'总而言之', '一方面', '一整个', '不得不', '无所谓', '没关系', '不要紧', '没办法', '好家伙', '离谱', '离大谱',
	'怎么回事', '真的假的', '为什么不', '是不是', '有没有', '能不能', '要不要', '会不会', '好不好', '对不对', '行不行', '算不算', '值不值',
	// Generic verbs, complements & pure praise/exclamation fillers
	'觉得', '认为', '以为', '知道', '不知道', '发现', '看到', '看见', '听到', '听见', '想到', '想起', '没想到', '记得', '忘记', '忘了',
	'希望', '期待', '打算', '准备', '决定', '开始', '结束', '继续', '停止', '完成', '搞定', '解决', '处理', '进行', '出现', '发生',
	'存在', '变成', '成为', '得到', '拿到', '收到', '遇到', '碰到', '找到', '带来', '引起', '导致', '造成', '属于', '适合', '需要',
	'必须', '能够', '可以', '可不可以', '喜欢', '讨厌', '想要', '不想', '愿意', '不敢', '习惯', '尝试', '测试', '检查', '确认', '选择',
	'使用', '打开', '关闭', '出来', '进去', '回来', '过去', '起来', '下来', '上去', '下去', '过来', '看起来', '听起来', '说起来', '用起来',
	'没有', '不是', '就是', '也是', '也是的', '就是说', '不是吧', '不会', '不能', '不要', '不用',
	'不行', '不够', '不好', '不对', '不了', '不到', '不仅', '不只', '没啥', '没事', '没法', '没什么', '不算', '只能', '只好', '只是',
	'还没', '还要', '还得', '还能', '还会', '还在', '一样', '不同', '相同', '类似', '正常', '奇怪', '麻烦', '方便', '简单', '复杂',
	'容易', '困难', '厉害', '开心', '高兴', '快乐', '难过', '伤心', '无聊', '好累', '累了', '困了', '饿了', '笑死', '笑死我', '哭死', '气死', '馋死',
	'谢谢', '感谢', '恭喜', '加油', '抱歉', '不好意思', '对不起', '拜托', '请问', '随便', '欢迎', '点击', '查看', '点击查看',
	'卧槽', '我草', '草了', '绝了', '太强', '太强了', '真香', '好耶', '好棒', '真棒', '太棒', '太好了', '很好', '好玩', '好看', '好吃', '好喝', '好用',
	'难吃', '难看', '难玩', '无敌', '满分', '震撼', '重温', '上头', '自闭', '停不下来', '超棒', '真难', '很棒',
	'不住', '不起', '不下', '不出', '不上', '不得', '不完', '不动', '不着', '不来', '不去', '不掉', '不回', '不开', '不住了',
	// Quantifiers & generic counts
	'一个', '两个', '三个', '几个', '多少', '很多', '不少', '太多', '太少', '一点', '一些', '一切', '所有', '全部', '任何', '每个',
	'其他', '其它', '别的', '许多', '大量', '少数', '多数', '一半', '大部分', '一部分', '有点', '有些', '一起', '一般',
	// Exclamations & particles
	'哈哈', '哈哈哈', '哈哈哈哈', '呜呜', '呜呜呜', '啊啊', '啊啊啊', '嘿嘿', '嘻嘻', '草',
	'啊', '呀', '哦', '嗯', '吧', '呢', '嘛', '吗', '啦', '嘞', '诶', '唉', '喂', '嘿',
]);

// Soft-demoted everyday chatter words: still allowed if user talks heavily about them or tags them,
// but gently downweighted so concrete topics/works/hobbies outrank daily filler.
const SOFT_COMMON_WORDS = new Set([
	'上班', '下班', '加班', '摸鱼', '打卡', '午饭', '晚饭', '早饭', '早餐', '午餐', '晚餐', '外卖',
	'睡觉', '睡大觉', '起床', '早起', '熬夜', '通宵', '回家', '出门', '散步', '天气', '工作', '打工人',
	'朋友', '同学', '同事', '家人', '老板', '公司', '学校', '放假', '休息', '生活', '手机', '电脑',
	'手感', '剧情', '活动', '版本', '时间线', '救命', '绷不住', '破防', '推荐', '分享', '安利', '吐槽', '记录',
	'网友', '大家', '明天见', '晚安啦',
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
	'write', 'wrote', 'written', 'writing', 'read', 'reading', 'play', 'played', 'playing', 'watch', 'watched', 'watching',
	'using', 'used', 'made', 'making', 'trying', 'tried', 'found', 'keep', 'start', 'stop', 'check', 'home',
	'fine', 'nice', 'great', 'cool', 'best', 'better', 'worst', 'bad', 'same', 'different', 'next', 'last', 'around', 'through',
	'before', 'since', 'while', 'though', 'although', 'without', 'within', 'between', 'during', 'under', 'again', 'once',
	'please', 'thanks', 'thank', 'sorry', 'hello', 'hey', 'bye', 'haha', 'hahaha', 'hahahaha', 'lol', 'lmao', 'lmfao', 'rofl',
	'wtf', 'omg', 'idk', 'imo', 'imho', 'tbh', 'btw', 'fyi', 'etc', 'bruh', 'literally', 'gosh', 'ngl',
	'http', 'https', 'www', 'com', 'org', 'net', 'html', 'test', 'true', 'false', 'null', 'undefined',
]);

const EN_SHORT_ALLOW = new Set([
	'ai', 'ui', 'ux', 'os', 'pc', 'tv', 'vr', 'ar', 'ip', 'db', 'ci', 'cd', 'js', 'ts', 'py', 'rs', 'hk', 'jp', 'us', 'uk', 'cn', 'rn', 'pr', 'mr', 'qa', 'pm', '3d', '2d', '4k', '5g', '6g',
]);

// Case-sensitive short tech names (so capitalized "Go" is kept while lowercase English verb "go" is filtered).
const EN_EXACT_CASE_ALLOW = new Set(['Go']);

const EN_GENERIC_SEQ_PREFIX = new Set([
	'day', 'week', 'month', 'year', 'part', 'step', 'top', 'no', 'vol', 'ep', 'episode',
	'chapter', 'season', 'page', 'line', 'item', 'level', 'stage', 'phase', 'round',
	'test', 'case', 'version', 'ver', 'v', 'act', 'num', 'number', 'room', 'floor',
]);

// Strictly kana-bearing Japanese stopwords so kanji words like 明日 (明日方舟) never break Chinese titles.
const JA_KANA_STOP = new Set([
	'これ', 'それ', 'あれ', 'この', 'その', 'あの', 'ここ', 'そこ', 'あそこ', 'こと', 'もの', 'ため', 'よう', 'さん', 'ちゃん',
	'くん', 'です', 'ます', 'した', 'して', 'する', 'いる', 'ある', 'なる', 'れる', 'られる', 'ない', 'から', 'まで', 'より',
	'ので', 'のに', 'けど', 'けれど', 'でも', 'しかし', 'そして', 'また', 'あと', 'いま', 'ちょっと', 'って', 'したら', 'できる', 'どう',
	'めっちゃ', 'すごく', 'すごい', 'やばい', 'やっぱり', 'やはり', 'たぶん', 'みたい', 'みたいな', 'ところ', 'とき', 'という', 'ている',
	'みんな', 'わたし', 'ぼく', 'おれ', 'あなた', 'おはよう', 'おやすみ', 'おやすみなさい', 'ありがとう', 'よろしく', 'お疲れ',
	'本当に', 'なるほど', 'わかる', 'こんにちは', 'こんばんは', 'かも', 'かな', 'だけ', 'ほど', 'まま', 'ながら',
]);

// Meta hashtags added automatically when sharing the recap itself
const RECAP_META_TAGS = new Set([
	'2026recap',
	'parievent',
	'recap2026',
	'misskeyrecap',
]);

const ZH_REPEAT_NOISE_RE = /^(?:([哈呵嘿嘻呜啊呀哦喔嗯唉诶草汗泪哇])\1+|([呜哈啊呵嘿嘻哇]{2})\2+)$/;
const EN_LAUGH_NOISE_RE = /^(?:(?:ha){2,}|h+a+|a+h+|o+h+|e+m+|w+|h+|x+d+|l+o+l+|233+|666+)$/i;
const ZH_PARTICLE_BOUNDARY_RE = /^(?:[的得地了着过嘛吗呢吧啊呀啦哦喔嗯].{1,2}|.{1,2}[的得地了着过吗呢吧嘛啊呀啦哦喔嗯])$/;
const ZH_QUANTIFIER_RE = /^[一二三四五六七八九十百千万两几半多第上中下前后左右大小老新][个只条张件次遍回位名段句篇页行步场轮届代款套盒瓶杯碗盘份顿天周月年岁点分秒元块毛钱部集话章卷首枚颗]$/;
const ZH_FILLER_PREFIX_RE = /^(?:不太|不能|不会|不要|不用|不想|不敢|不够|不好|不对|不是|没有|没法|没空|没事|没啥|还没|还不|还是|还有|还要|还得|还能|还会|还在|就会|就能|就要|就在|就是|也就|也是|也有|也能|也会|都在|都是|都有|都能|都会|只能|只有|只要|只是|只好|好想|好大|好小|好多|好少|好快|好慢|好贵|好累|好困|好饿|太难|太贵|太大|太小|太快|太慢|太好|太差|太多|太少|有点|有些|有时|挺好|蛮好|真好|在玩|在看|在做|在写|在用|在听|想玩|想看|想买|想吃|想去|爱玩|爱看|爱吃)/;

// Ultra-common single CJK function/verb/measure chars that act as safe break boundaries when rescuing fragmented new words.
// Intentionally excludes characters like '开' that start common modern compounds (e.g. 开源项目).
const ZH_SINGLE_BOUNDARY = new Set([
	'的', '得', '地', '了', '在', '是', '我', '你', '他', '她', '它', '有', '和', '就', '不', '都', '很', '也', '还', '要', '去', '来',
	'到', '说', '看', '想', '做', '用', '买', '吃', '喝', '玩', '写', '刷', '发', '打', '关', '给', '把', '被', '让', '聊', '追', '补', '推', '晒',
	'对', '从', '但', '而', '或', '又', '再', '才', '只', '太', '更', '最', '真', '好', '这', '那', '哪', '啥', '吗', '呢',
	'吧', '啊', '呀', '啦', '哦', '喔', '嗯', '个', '上', '下', '里', '着', '过', '跟', '与', '及', '等', '款', '堆', '卷',
	'第', '部', '集', '话', '章', '篇', '首', '枚', '颗', '抽', '歪', '造', '撸', '逛', '冲', '氪', '肝', '蹲', '试', '装', '卖', '送',
]);

// Common action/modifier multi-char prefixes that frequently precede a proper noun (e.g. 安利艾尔登法环).
const ZH_ACTION_PREFIX = new Set([
	'安利', '重温', '二刷', '三刷', '通关', '试玩', '联机', '开荒', '入坑', '退坑', '评测', '体验', '分享', '推荐',
	'玩过', '买了', '看了', '吃了', '喝了', '打了', '用了', '刷了', '去了', '追了', '补了',
]);

const ZH_EDGE_LINKER_RE = /^[之与及等]|[之与及等新通]$/;
const HAN_ONLY_RE = /^[\p{Script=Han}]+$/u;
const ZH_NUM_UNIT_AFTER_RE = /^[年月日天号点分秒时个只条张件次遍集话章节页行元块钱岁级层倍折米斤克人位家台辆部篇句字万千百亿小周赛版]/;
const SPECIAL_TECH_TERM_RE = /(?<![a-zA-Z0-9_])(C\+\+|C#|F#|Objective-C|Node\.js|Vue\.js|Next\.js|Nuxt\.js|Three\.js|React\.js)(?![a-zA-Z0-9_])/gi;
const VERSIONED_LATIN_TERM_RE = /(?<![a-zA-Z0-9_])([A-Z][a-zA-Z0-9+.#-]{1,15}(?:[-\s](?:v?\d+(?:\.\d+)?[a-zA-Z]?|Pro|Max|Ultra|Mini|Air|Lite|Plus|Code|Desktop|Studio))+)(?![a-zA-Z0-9_])/g;
const BOOK_TITLE_RE = /《([^《》\n\r,，。！？!?;；]{2,14})》/g;
const URL_ASCII_RE = /https?:\/\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi;
const BARE_WWW_RE = /(?<![a-zA-Z0-9_.-])www\.[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]*)?/gi;

const CANONICAL_SPECIAL_TECH: Record<string, string> = {
	'c++': 'C++',
	'c#': 'C#',
	'f#': 'F#',
	'objective-c': 'Objective-C',
	'node.js': 'Node.js',
	'vue.js': 'Vue.js',
	'next.js': 'Next.js',
	'nuxt.js': 'Nuxt.js',
	'three.js': 'Three.js',
	'react.js': 'React.js',
};

const zhSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });

function stripNestedMfm(raw: string): string {
	let s = raw;
	for (let depth = 0; depth < 6; depth++) {
		const next = s.replace(/\$\[[a-zA-Z0-9_.=,-]+\s+([^\[\]]*)\]/g, ' $1 ');
		if (next === s) break;
		s = next;
	}
	return s
		.replace(/\$\[[a-zA-Z0-9_.=,-]+\s*/g, '\n')
		.replace(/\]/g, ' ');
}

function cleanNoteText(raw: string): string {
	let s = raw
		.replace(/```[\s\S]*?```/g, '\n')
		.replace(/`[^`]*`/g, '\n')
		// Keep Markdown link anchor text while breaking at the removed URL
		.replace(/\[([^\]]+)\]\(\s*https?:\/\/[^)\s]+\s*\)/gi, ' $1\n')
		.replace(URL_ASCII_RE, '\n')
		.replace(BARE_WWW_RE, '\n')
		.replace(/@[a-zA-Z0-9_.-]+(?:@[a-zA-Z0-9_.-]+)?/g, '\n')
		.replace(/:[a-zA-Z0-9_+-]+(?:@[a-zA-Z0-9_.-]+)?:/g, '\n');

	s = stripNestedMfm(s);
	return s;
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

function isSoftCommonWord(key: string): boolean {
	return SOFT_COMMON_WORDS.has(key);
}

function isValidToken(raw: string): boolean {
	const t = raw.trim();
	if (!t) return false;
	const lower = t.toLowerCase();
	if (/^\d+$/.test(t)) return false;
	if (RECAP_META_TAGS.has(lower)) return false;
	if (EN_EXACT_CASE_ALLOW.has(t)) return true;
	if (CANONICAL_SPECIAL_TECH[lower]) return true;
	if (isPureLatinNum(t)) {
		if (lower.length < 2) return false;
		if (lower.length === 2 && !EN_SHORT_ALLOW.has(lower)) return false;
		if (EN_STOP.has(lower) || EN_LAUGH_NOISE_RE.test(lower)) return false;
		return true;
	}
	if (isPureCjk(t)) {
		if (t.length < 2 || t.length > 8) return false;
		if (ZH_STOP.has(t) || JA_KANA_STOP.has(t)) return false;
		if (ZH_REPEAT_NOISE_RE.test(t) || ZH_PARTICLE_BOUNDARY_RE.test(t) || ZH_QUANTIFIER_RE.test(t)) return false;
		if (t.length <= 3 && ZH_FILLER_PREFIX_RE.test(t)) return false;
		return true;
	}
	return t.length >= 2 && t.length <= 16;
}

function joinTokens(tokens: string[]): string {
	let out = tokens[0] ?? '';
	for (let i = 1; i < tokens.length; i++) {
		const prev = tokens[i - 1]!;
		const cur = tokens[i]!;
		if (isPureCjk(prev) && isPureCjk(cur)) {
			out += cur;
		} else {
			out += ` ${cur}`;
		}
	}
	return out;
}

type RescuedFragmentInfo = {
	leftChar: string | null;
	rightChar: string | null;
};

type ExtractedNoteTokens = {
	unigrams: Map<string, string>;
	tagKeys: Set<string>;
	protectedTerms: Map<string, string>;
	phrases: Map<string, { surface: string; parts: string[] }>;
	rescuedFragments: Map<string, RescuedFragmentInfo>;
};

function extractProtectedTerms(text: string, out: Map<string, string>): string {
	let s = text;

	// 1. Book / work titles enclosed in 《...》
	s = s.replace(BOOK_TITLE_RE, (_full, innerRaw: string) => {
		const inner = innerRaw.trim();
		if (inner.length >= 2 && inner.length <= 14 && !ZH_STOP.has(inner) && !EN_STOP.has(inner.toLowerCase())) {
			const k = inner.toLowerCase();
			if (!out.has(k)) out.set(k, inner);
			return '\n';
		}
		return '\n';
	});

	// 2. Special tech names with punctuation (C++, C#, F#, Node.js, etc.)
	s = s.replace(SPECIAL_TECH_TERM_RE, (matched) => {
		const canonical = CANONICAL_SPECIAL_TECH[matched.toLowerCase()] ?? matched;
		const k = canonical.toLowerCase();
		if (!out.has(k)) out.set(k, canonical);
		return '\n';
	});

	// 3. Versioned / model Latin names (Switch 2, GPT-5, GPT-6.3, iPhone 17 Pro, Claude Code)
	s = s.replace(VERSIONED_LATIN_TERM_RE, (matched) => {
		const normalized = matched.replace(/\s+/g, ' ').trim();
		const firstWord = normalized.split(/[-\s]/)[0]?.toLowerCase() ?? '';
		if (!firstWord || EN_STOP.has(firstWord) || EN_GENERIC_SEQ_PREFIX.has(firstWord)) {
			return matched;
		}
		if (normalized.length >= 4 && normalized.length <= 20) {
			const k = normalized.toLowerCase();
			if (!out.has(k)) out.set(k, normalized);
			return '\n';
		}
		return matched;
	});

	return s.replace(/[#*_~>]/g, ' ');
}

type ClausePiece = {
	text: string;
	isWordLike: boolean;
	start: number;
	end: number;
};

function collectRescuedCjkFragments(
	clausePieces: ClausePiece[],
	out: Map<string, RescuedFragmentInfo>,
	protectedOut: Map<string, string>,
): void {
	const flushChunk = (chunk: string[]) => {
		if (chunk.length < 2) return;
		for (let i = 0; i < chunk.length; i++) {
			let acc = chunk[i]!;
			let hasSingle = chunk[i]!.length === 1;
			const leftSeg = i > 0 ? chunk[i - 1]! : null;
			const leftChar = leftSeg ? leftSeg.slice(-1) : null;
			for (let j = i + 1; j < chunk.length; j++) {
				const seg = chunk[j]!;
				acc += seg;
				if (seg.length === 1) hasSingle = true;
				if (acc.length > 8) break;
				// Only rescue spans that include at least one ICU-fragmented single Han character
				if (hasSingle && acc.length >= 2 && !ZH_EDGE_LINKER_RE.test(acc) && isValidToken(acc)) {
					const rightSeg = j + 1 < chunk.length ? chunk[j + 1]! : null;
					const rightChar = rightSeg ? rightSeg[0]! : null;
					if (!out.has(acc)) {
						out.set(acc, { leftChar, rightChar });
					}
				}
			}
		}
	};

	let chunk: string[] = [];

	const tryAttachTrailingVersion = (endIdx: number) => {
		if (chunk.length < 2) return;
		const next = clausePieces[endIdx];
		const lastInChunk = clausePieces[endIdx - 1];
		if (!next || !next.isWordLike || !lastInChunk || next.start !== lastInChunk.end) return;
		if (!/^\d{1,4}$/.test(next.text)) return;
		const afterNum = clausePieces[endIdx + 1];
		const afterNumText = afterNum && afterNum.start === next.end ? afterNum.text : '';
		if (ZH_NUM_UNIT_AFTER_RE.test(afterNumText)) return;
		const full = chunk.join('');
		if (full.length >= 2 && full.length <= 7 && !ZH_EDGE_LINKER_RE.test(full) && isValidToken(full)) {
			const versioned = `${full}${next.text}`;
			const k = versioned.toLowerCase();
			if (!protectedOut.has(k)) protectedOut.set(k, versioned);
		}
	};

	for (let idx = 0; idx < clausePieces.length; idx++) {
		const piece = clausePieces[idx]!;
		const t = piece.text;
		const isHanSeg = piece.isWordLike && HAN_ONLY_RE.test(t);
		const isSafeSingle = isHanSeg && t.length === 1 && !ZH_SINGLE_BOUNDARY.has(t);
		const isSafeMulti = isHanSeg && t.length >= 2 && t.length <= 3 && !ZH_ACTION_PREFIX.has(t) && !isSoftCommonWord(t) && isValidToken(t);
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
			if (chunk.length > 0) {
				tryAttachTrailingVersion(idx);
				flushChunk(chunk);
				chunk = [];
			}
		}
	}
	if (chunk.length > 0) {
		flushChunk(chunk);
	}
}

function extractNoteTokens(note: KeywordNoteInput): ExtractedNoteTokens {
	const unigrams = new Map<string, string>();
	const tagKeys = new Set<string>();
	const protectedTerms = new Map<string, string>();
	const phrases = new Map<string, { surface: string; parts: string[] }>();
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
		const afterProtected = extractProtectedTerms(cleaned, protectedTerms);
		const clauses = afterProtected.split(/[\n\r。！？!?,，、；;：:（）()【】[\]「」『』《》<>“”"']/);
		for (const clause of clauses) {
			const trimmed = clause.trim();
			if (!trimmed) continue;

			const runs: string[][] = [];
			let currentRun: string[] = [];
			const clausePieces: ClausePiece[] = [];
			for (const seg of zhSegmenter.segment(trimmed)) {
				const rawSeg = seg.segment;
				const piece = rawSeg.trim();
				if (!piece) continue;
				const leadingWs = rawSeg.length - rawSeg.trimStart().length;
				const start = seg.index + leadingWs;
				clausePieces.push({ text: piece, isWordLike: Boolean(seg.isWordLike), start, end: start + piece.length });
				if (seg.isWordLike && isValidToken(piece)) {
					currentRun.push(piece);
				} else if (currentRun.length > 0) {
					runs.push(currentRun);
					currentRun = [];
				}
			}
			if (currentRun.length > 0) runs.push(currentRun);

			collectRescuedCjkFragments(clausePieces, rescuedFragments, protectedTerms);

			// Detect CJK entity + directly adjacent trailing version number (e.g. 最终幻想14, 文明7; never across spaces like "项目 0")
			for (let i = 1; i < clausePieces.length; i++) {
				const numPiece = clausePieces[i]!;
				if (!numPiece.isWordLike || !/^\d{1,4}$/.test(numPiece.text)) continue;
				const prev1 = clausePieces[i - 1];
				if (!prev1 || prev1.end !== numPiece.start) continue;
				const afterNum = clausePieces[i + 1];
				const afterNumText = afterNum && afterNum.start === numPiece.end ? afterNum.text : '';
				if (ZH_NUM_UNIT_AFTER_RE.test(afterNumText)) continue;

				if (!prev1.isWordLike || !HAN_ONLY_RE.test(prev1.text) || !isValidToken(prev1.text) || ZH_ACTION_PREFIX.has(prev1.text)) continue;
				const prev2 = i >= 2 ? clausePieces[i - 2] : null;
				if (
					prev2
					&& prev2.end === prev1.start
					&& prev2.isWordLike
					&& HAN_ONLY_RE.test(prev2.text)
					&& isValidToken(prev2.text)
					&& !ZH_ACTION_PREFIX.has(prev2.text)
					&& !isSoftCommonWord(prev2.text)
				) {
					const base = `${prev2.text}${prev1.text}`;
					if (base.length <= 6) {
						const versioned = `${base}${numPiece.text}`;
						const k = versioned.toLowerCase();
						if (!protectedTerms.has(k)) protectedTerms.set(k, versioned);
						continue;
					}
				}
				if (prev1.text.length >= 2 && prev1.text.length <= 6 && !isSoftCommonWord(prev1.text)) {
					const versioned = `${prev1.text}${numPiece.text}`;
					const k = versioned.toLowerCase();
					if (!protectedTerms.has(k)) protectedTerms.set(k, versioned);
				}
			}

			for (const run of runs) {
				for (let i = 0; i < run.length; i++) {
					const w = run[i]!;
					const k = w.toLowerCase();
					if (!unigrams.has(k)) unigrams.set(k, w);

					if (i + 1 < run.length) {
						const w2 = run[i + 1]!;
						const k2 = w2.toLowerCase();
						if (k !== k2 && !ZH_ACTION_PREFIX.has(w)) {
							const joined = joinTokens([w, w2]);
							const maxLen = isPureCjk(w) && isPureCjk(w2) ? 6 : 20;
							if (joined.length >= 4 && joined.length <= maxLen) {
								const pk = joined.toLowerCase();
								if (!phrases.has(pk)) {
									phrases.set(pk, { surface: joined, parts: [k, k2] });
								}
							}
						}
					}

					// 3-segment pure CJK entity (e.g. 怪物 + 猎人 + 荒野 -> 怪物猎人荒野)
					if (i + 2 < run.length) {
						const w2 = run[i + 1]!;
						const w3 = run[i + 2]!;
						if (
							isPureCjk(w) && isPureCjk(w2) && isPureCjk(w3)
							&& !ZH_ACTION_PREFIX.has(w)
							&& !isSoftCommonWord(w) && !isSoftCommonWord(w2) && !isSoftCommonWord(w3)
						) {
							const k2 = w2.toLowerCase();
							const k3 = w3.toLowerCase();
							if (k !== k2 && k2 !== k3) {
								const joined3 = `${w}${w2}${w3}`;
								if (joined3.length >= 5 && joined3.length <= 8) {
									const pk3 = joined3.toLowerCase();
									if (!phrases.has(pk3)) {
										phrases.set(pk3, { surface: joined3, parts: [k, k2, k3] });
									}
								}
							}
						}
					}
				}
			}
		}
	}

	return { unigrams, tagKeys, protectedTerms, phrases, rescuedFragments };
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
		for (const k of extracted.unigrams.keys()) seen.add(k);
		for (const k of extracted.protectedTerms.keys()) seen.add(k);
		for (const pk of extracted.phrases.keys()) seen.add(pk);
		for (const frag of extracted.rescuedFragments.keys()) seen.add(frag);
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
	isTrending: boolean;
	isSoftCommon: boolean;
};

function computeTokenSpecificity(
	key: string,
	tagRatio: number,
	siteCorpus?: RecapSiteCorpus | null,
	prevYearCorpus?: RecapSiteCorpus | null,
): TokenSpecificity {
	const softCommon = isSoftCommonWord(key);
	const softFallbackFactor = softCommon ? (tagRatio >= 0.5 ? 0.78 : 0.44) : 1;

	if (!siteCorpus || siteCorpus.totalUsers < 5) {
		return { specificity: softFallbackFactor, coverage: 0, isTrending: false, isSoftCommon: softCommon };
	}

	const totalUsers = siteCorpus.totalUsers;
	const siteUsers = siteCorpus.tokenUsers[key] ?? 0;
	const coverage = siteUsers / totalUsers;
	const curConf = Math.min(1, totalUsers / 25);
	const maxIuf = Math.log((totalUsers + 2) / 1.5) + 0.35;
	const rawIuf = Math.log((totalUsers + 2) / (siteUsers + 1.5)) + 0.35;

	const hasPrevBaseline = Boolean(prevYearCorpus && prevYearCorpus.totalUsers >= 5);
	if (hasPrevBaseline) {
		const prevTotal = prevYearCorpus!.totalUsers;
		const prevUsers = prevYearCorpus!.tokenUsers[key] ?? 0;
		const prevCoverage = prevUsers / prevTotal;
		const prevConf = Math.min(1, Math.min(totalUsers, prevTotal) / 30);

		// 1. Check current-year trending surge first so surging words (e.g. 22% -> 70%) are never mis-penalized
		const isTrending = siteUsers >= 3 && coverage >= 0.15 && (prevCoverage < 0.08 || coverage >= prevCoverage * 2.2);
		if (isTrending) {
			const trendSpec = Math.max(rawIuf * 1.2, maxIuf * 0.80);
			const blended = 1 + (trendSpec - 1) * curConf;
			return {
				specificity: blended * (softCommon ? 0.72 : 1),
				coverage,
				isTrending: true,
				isSoftCommon: softCommon,
			};
		}

		// 2. Soft-common everyday chatter that persists across both years gets smoothed demotion
		if (softCommon) {
			const perennial = prevUsers >= 2 && siteUsers >= 2 && prevCoverage >= 0.18 && coverage >= 0.18;
			const targetFactor = perennial
				? (tagRatio >= 0.5 ? 0.65 : 0.24)
				: (tagRatio >= 0.5 ? 0.78 : 0.44);
			const smoothed = softFallbackFactor + (targetFactor - softFallbackFactor) * prevConf;
			return {
				specificity: Math.max(0.18, rawIuf * smoothed),
				coverage,
				isTrending: false,
				isSoftCommon: true,
			};
		}

		// 3. Regular content words (including evergreen games/works/hobbies):
		// keep a continuous floor (~38% of maxIuf) so a user's core hobby (12 notes) still beats a 2-note rare word.
		const floor = maxIuf * 0.38;
		const continuous = Math.max(floor, rawIuf);
		const blended = 1 + (continuous - 1) * curConf;
		return {
			specificity: blended,
			coverage,
			isTrending: false,
			isSoftCommon: false,
		};
	}

	const gentleBase = Math.max(maxIuf * 0.38, rawIuf * 0.8 + 0.3);
	const blended = 1 + (gentleBase - 1) * curConf;
	return {
		specificity: blended * softFallbackFactor,
		coverage,
		isTrending: false,
		isSoftCommon: softCommon,
	};
}

export function extractRecapKeywords(
	notes: KeywordNoteInput[],
	limit = 8,
	siteCorpus?: RecapSiteCorpus | null,
	prevYearCorpus?: RecapSiteCorpus | null,
): RecapKeyword[] {
	// Unified per-note document membership so hashtags, text words, protected titles, phrases, and rescued fragments never cancel each other out.
	const tokenDocs = new Map<string, Set<number>>();
	const tagDocs = new Map<string, Set<number>>();
	const protectedDocs = new Map<string, Set<number>>();
	const unigramDocs = new Map<string, Set<number>>();
	const phraseDocs = new Map<string, Set<number>>();
	const rescuedDocs = new Map<string, Set<number>>();
	const tokenCase = new Map<string, Map<string, number>>();
	const phraseParts = new Map<string, string[]>();
	const rescuedLeftNeighbors = new Map<string, Map<string, number>>();
	const rescuedRightNeighbors = new Map<string, Map<string, number>>();

	const addDoc = (store: Map<string, Set<number>>, key: string, noteIdx: number) => {
		let set = store.get(key);
		if (!set) {
			set = new Set();
			store.set(key, set);
		}
		set.add(noteIdx);
	};

	const recordCase = (key: string, surface: string) => {
		let m = tokenCase.get(key);
		if (!m) {
			m = new Map();
			tokenCase.set(key, m);
		}
		m.set(surface, (m.get(surface) ?? 0) + 1);
	};

	const bestSurface = (key: string): string => {
		const m = tokenCase.get(key);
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

	for (let noteIdx = 0; noteIdx < notes.length; noteIdx++) {
		const note = notes[noteIdx]!;
		const { unigrams, tagKeys, protectedTerms, phrases, rescuedFragments } = extractNoteTokens(note);

		for (const [k, surface] of unigrams.entries()) {
			addDoc(tokenDocs, k, noteIdx);
			addDoc(unigramDocs, k, noteIdx);
			recordCase(k, surface);
		}
		for (const tk of tagKeys) {
			addDoc(tagDocs, tk, noteIdx);
		}
		for (const [k, surface] of protectedTerms.entries()) {
			addDoc(tokenDocs, k, noteIdx);
			addDoc(protectedDocs, k, noteIdx);
			recordCase(k, surface);
		}
		for (const [pk, info] of phrases.entries()) {
			addDoc(tokenDocs, pk, noteIdx);
			addDoc(phraseDocs, pk, noteIdx);
			if (!phraseParts.has(pk) || info.parts.length > phraseParts.get(pk)!.length) {
				phraseParts.set(pk, info.parts);
			}
			recordCase(pk, info.surface);
		}
		for (const [frag, info] of rescuedFragments.entries()) {
			addDoc(rescuedDocs, frag, noteIdx);
			if (!unigrams.has(frag) && !protectedTerms.has(frag)) {
				recordNeighbor(rescuedLeftNeighbors, frag, info.leftChar);
				recordNeighbor(rescuedRightNeighbors, frag, info.rightChar);
			}
		}
	}

	// Merge valid rescued CJK fragments into unified tokenDocs without wiping tag/unigram evidence.
	const promotedRescued = [...rescuedDocs.entries()]
		.map(([frag, rDocs]) => {
			const existingDocs = tokenDocs.get(frag);
			const hasDirectEvidence = Boolean(existingDocs && existingDocs.size > 0);
			const unionSize = hasDirectEvidence
				? new Set([...existingDocs!, ...rDocs]).size
				: rDocs.size;
			return { frag, rDocs, hasDirectEvidence, unionSize };
		})
		.filter(({ frag, rDocs, hasDirectEvidence, unionSize }) => {
			if (hasDirectEvidence) {
				// Direct tag/unigram/protected evidence confirms this term is real; merge rescued docs unconditionally
				return true;
			}
			const minDf = frag.length >= 7 ? 4 : 3;
			if (unionSize < minDf) return false;
			if (hasTruncatedBoundary(rescuedLeftNeighbors, frag, rDocs.size)) return false;
			if (hasTruncatedBoundary(rescuedRightNeighbors, frag, rDocs.size)) return false;
			return true;
		})
		.sort((a, b) => b.frag.length - a.frag.length || b.unionSize - a.unionSize);

	const coveredSubstrMaxDf = new Map<string, number>();
	for (const { frag, rDocs, hasDirectEvidence, unionSize } of promotedRescued) {
		if (!hasDirectEvidence) {
			const coveringDf = coveredSubstrMaxDf.get(frag);
			if (coveringDf !== undefined && unionSize <= coveringDf + 1) continue;
		}
		for (let i = 0; i < frag.length; i++) {
			for (let j = i + 2; j <= frag.length; j++) {
				const sub = frag.slice(i, j);
				const prev = coveredSubstrMaxDf.get(sub);
				if (prev === undefined || unionSize > prev) {
					coveredSubstrMaxDf.set(sub, unionSize);
				}
			}
		}
		for (const idx of rDocs) {
			addDoc(tokenDocs, frag, idx);
		}
		recordCase(frag, frag);
	}

	const tokenSpecCache = new Map<string, TokenSpecificity>();
	const getTokenSpec = (k: string) => {
		let cached = tokenSpecCache.get(k);
		if (!cached) {
			const df = tokenDocs.get(k)?.size ?? 1;
			const tagRatio = (tagDocs.get(k)?.size ?? 0) / Math.max(1, df);
			cached = computeTokenSpecificity(k, tagRatio, siteCorpus, prevYearCorpus);
			tokenSpecCache.set(k, cached);
		}
		return cached;
	};

	type Candidate = {
		key: string;
		word: string;
		df: number;
		kind: 'phrase' | 'word';
		score: number;
		parts: string[];
		docs: Set<number>;
	};

	const candidates: Candidate[] = [];
	const scoredPhraseKeys = new Set<string>();

	// 1. Score multi-token phrases (2-gram and 3-gram)
	for (const [pk, pDocs] of phraseDocs.entries()) {
		const docs = tokenDocs.get(pk) ?? pDocs;
		const df = docs.size;
		if (df < 2) continue;
		const parts = phraseParts.get(pk);
		if (!parts || parts.length < 2) continue;

		const word = bestSurface(pk);
		const pureCjkPhrase = isPureCjk(word);
		const partSpecs = parts.map((p) => getTokenSpec(p));
		const allSoftCommon = partSpecs.every((s) => s.isSoftCommon);
		if (allSoftCommon) continue;

		const partDfs = parts.map((p) => tokenDocs.get(p)?.size ?? df);
		const minPartDf = Math.max(1, Math.min(...partDfs));
		const cohesion = df / minPartDf;
		const wholeSpec = getTokenSpec(pk);
		const hasProtectedOrTag = (protectedDocs.get(pk)?.size ?? 0) > 0 || (tagDocs.get(pk)?.size ?? 0) > 0;

		if (!hasProtectedOrTag) {
			const qualifies = parts.length >= 3
				? (df >= 3 && cohesion >= 0.70)
				: pureCjkPhrase
					? (df >= 3 && cohesion >= 0.60)
					: (df >= 3 && cohesion >= 0.45) || (df >= 2 && cohesion >= 0.55);
			if (!qualifies) continue;
		}

		// High-cohesion or trending phrases (e.g. Claude Code, 网友吕布, 怪物猎人荒野) use their own whole-phrase specificity
		const geoMeanSpec = Math.pow(
			partSpecs.reduce((acc, s) => acc * Math.max(0.1, s.specificity), 1),
			1 / partSpecs.length,
		);
		const phraseSpec = (wholeSpec.isTrending || cohesion >= 0.68 || hasProtectedOrTag)
			? Math.max(wholeSpec.specificity, geoMeanSpec)
			: geoMeanSpec;

		const tagDf = tagDocs.get(pk)?.size ?? 0;
		const tagBoost = 1 + Math.min(0.65, (tagDf / Math.max(1, df)) * 0.65);
		const lenBoost = Math.min(1.28, 1.03 + word.length * 0.02);
		const tf = Math.pow(df, 0.78);

		scoredPhraseKeys.add(pk);
		candidates.push({
			key: pk,
			word,
			df,
			kind: 'phrase',
			score: tf * phraseSpec * tagBoost * 1.12 * lenBoost * (0.82 + cohesion * 0.25),
			parts,
			docs,
		});
	}

	// 2. Score single words, rescued CJK words, hashtags, and protected titles/versioned terms
	for (const [k, docs] of tokenDocs.entries()) {
		if (scoredPhraseKeys.has(k)) continue;
		// Skip raw unpromoted phrase-only entries
		if (phraseDocs.has(k) && !unigramDocs.has(k) && !protectedDocs.has(k) && !rescuedDocs.has(k)) continue;

		const df = docs.size;
		if (df < 2 && notes.length >= 10) continue;

		const word = bestSurface(k);
		const tagDf = tagDocs.get(k)?.size ?? 0;
		const protDf = protectedDocs.get(k)?.size ?? 0;
		const tagBoost = 1 + Math.min(0.65, (tagDf / Math.max(1, df)) * 0.65);
		const protectedBoost = protDf > 0 ? 1.32 : 1.0;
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
			score: tf * specificity * tagBoost * protectedBoost * surfaceBoost,
			parts: [k],
			docs,
		});
	}

	candidates.sort((a, b) => b.score - a.score || b.df - a.df);

	const isStructurallyRelated = (a: Candidate, b: Candidate): boolean => {
		if (a.parts.includes(b.key) || b.parts.includes(a.key)) return true;
		if (a.parts.length > 1 && b.parts.length > 1) {
			if (a.parts.every((p) => b.parts.includes(p)) || b.parts.every((p) => a.parts.includes(p))) return true;
			const overlap = a.parts.filter((p) => b.parts.includes(p)).length;
			if (overlap >= 1 && (a.key.includes(b.key) || b.key.includes(a.key))) return true;
		}
		if (isPureCjk(a.word) && isPureCjk(b.word) && (a.key.includes(b.key) || b.key.includes(a.key))) {
			return true;
		}
		// Base title vs versioned title (e.g. Switch vs Switch 2, 博德之门 vs 博德之门3, 最终幻想14 vs 最终/幻想)
		const stripVer = (s: string) => s.replace(/[-\s]?\d+(?:\.\d+)?[a-z]?$/i, '').trim();
		const sa = stripVer(a.key);
		const sb = stripVer(b.key);
		if (sa.length >= 2 && sa === sb) return true;
		if (sa.length >= 2 && sb.length >= 2 && isPureCjk(sa) && isPureCjk(sb) && (sa.includes(sb) || sb.includes(sa))) {
			return true;
		}
		return false;
	};

	const countIndependentDocs = (target: Set<number>, coveredBy: Candidate[]): number => {
		if (coveredBy.length === 0) return target.size;
		let independent = 0;
		for (const docId of target) {
			let covered = false;
			for (const p of coveredBy) {
				if (p.docs.has(docId)) {
					covered = true;
					break;
				}
			}
			if (!covered) independent++;
		}
		return independent;
	};

	const result: RecapKeyword[] = [];
	const pickedCandidates: Candidate[] = [];
	const usedKeys = new Set<string>();
	const maxPhrases = Math.ceil(limit / 2);
	let phraseCount = 0;

	for (const c of candidates) {
		if (usedKeys.has(c.key)) continue;

		// Only deduplicate against structurally related picked terms using true co-occurring document coverage.
		// Independent terms like OpenAI and AI in separate notes are never wrongly suppressed.
		const relatedPicked = pickedCandidates.filter((p) => isStructurallyRelated(c, p));
		if (relatedPicked.length > 0) {
			const minIndependent = notes.length >= 10 ? 2 : 1;
			// If a more complete term/title (e.g. 星穹铁道 or 博德之门3) strictly subsumes an already-picked shorter fragment
			// (e.g. 铁道 or 博德之门) whose independent docs without c are negligible, upgrade the fragment in place.
			const subsumedIndices: number[] = [];
			for (let idx = 0; idx < pickedCandidates.length; idx++) {
				const p = pickedCandidates[idx]!;
				if (!isStructurallyRelated(c, p)) continue;
				const isStrictLonger = c.key.length > p.key.length && (c.parts.includes(p.key) || c.key.includes(p.key));
				if (!isStrictLonger) continue;
				const pIndependent = countIndependentDocs(p.docs, [c]);
				if (pIndependent < minIndependent && c.df >= p.df - 1) {
					subsumedIndices.push(idx);
				}
			}

			if (subsumedIndices.length > 0 && subsumedIndices.length === relatedPicked.length) {
				const canSwapKind = c.kind !== 'phrase'
					|| phraseCount - subsumedIndices.filter((i) => pickedCandidates[i]!.kind === 'phrase').length < maxPhrases;
				if (canSwapKind) {
					const insertAt = subsumedIndices[0]!;
					for (let k = subsumedIndices.length - 1; k >= 0; k--) {
						const rmIdx = subsumedIndices[k]!;
						const removed = pickedCandidates[rmIdx]!;
						if (removed.kind === 'phrase') phraseCount--;
						usedKeys.delete(removed.key);
						pickedCandidates.splice(rmIdx, 1);
						result.splice(rmIdx, 1);
					}
					pickedCandidates.splice(insertAt, 0, c);
					result.splice(insertAt, 0, { word: c.word, df: c.df, kind: c.kind });
					usedKeys.add(c.key);
					if (c.kind === 'phrase') phraseCount++;
				}
				continue;
			}

			const independentDf = countIndependentDocs(c.docs, relatedPicked);
			if (independentDf < minIndependent) continue;
		}

		if (result.length >= limit) continue;
		if (c.kind === 'phrase' && phraseCount >= maxPhrases) continue;

		result.push({ word: c.word, df: c.df, kind: c.kind });
		pickedCandidates.push(c);
		usedKeys.add(c.key);
		if (c.kind === 'phrase') phraseCount++;
	}

	return result;
}
