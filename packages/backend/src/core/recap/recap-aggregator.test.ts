/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { aggregateUserYearRecap, getYearChartQueryWindow, type RecapNoteRow } from './recap-aggregator.js';
import { buildRecapSiteCorpus, extractRecapKeywords } from './recap-keywords.js';

function makeNote(overrides: Partial<RecapNoteRow> & { id: string; createdAt: Date }): RecapNoteRow {
	return {
		text: 'hello pari cafe',
		cw: null,
		visibility: 'public',
		replyId: null,
		replyUserId: null,
		replyUserHost: null,
		renoteId: null,
		renoteUserId: null,
		renoteUserHost: null,
		mentions: [],
		tags: [],
		emojis: [],
		attachedFileTypes: [],
		reactions: {},
		renoteCount: 0,
		repliesCount: 0,
		clippedCount: 0,
		hasPoll: false,
		...overrides,
	};
}

describe('extractRecapKeywords', () => {
	test('extracts mixed collocation phrases and concise words while filtering stopwords', () => {
		const notes = [
			{ text: '今天继续 wish coding，感觉 google ai 和 codex 都很顺手' },
			{ text: '其实我每天都在 wish coding，晚上打开 google ai 写点东西' },
			{ text: '又用 wish coding 搞定了一个小工具，喇叭也换新的了' },
			{ text: '新买的喇叭音质真不错，还是推荐大家听听' },
			{ text: '推荐这个喇叭，codex 写脚本太快了' },
			{ text: 'test in the box with my codex' },
		];

		const kws = extractRecapKeywords(notes, 8);
		const words = kws.map((k) => k.word.toLowerCase());

		expect(words).toContain('wish coding');
		expect(words).toContain('google ai');
		expect(words).toContain('喇叭');
		expect(words).toContain('codex');
		expect(words).not.toContain('今天');
		expect(words).not.toContain('感觉');
		expect(words).not.toContain('test in');
		expect(kws.some((k) => k.kind === 'phrase')).toBe(true);
		expect(kws.some((k) => k.kind === 'word')).toBe(true);
	});

	test('demotes perennial everyday words while preserving current-year trending buzzwords and distinctive tags', () => {
		const prevYearNotes = [];
		const currYearNotes = [];
		// 20 site users talk about perennial daily words (上班 / 手机 / 电脑 / 天气) in BOTH years
		for (let i = 0; i < 20; i++) {
			prevYearNotes.push({
				userId: `u-${i}`,
				text: '每天上班看手机，电脑坏了，天气很热，回家休息，看看网友评论',
			});
			currYearNotes.push({
				userId: `u-${i}`,
				text: '每天上班看手机，电脑坏了，天气很热，回家休息，看看网友评论',
			});
			// Current-year trending buzzwords discussed by 14/20 users this year, absent last year (including ICU-fragmented neologisms & compound memes)
			if (i < 14) {
				currYearNotes.push({
					userId: `u-${i}`,
					text: '今年全站都在聊 DeepSeek、丝之歌、氛围编程和网友吕布，太火了',
				});
			}
		}
		// One spammy user repeats a niche word 10 times; corpus must deduplicate per userId
		for (let j = 0; j < 10; j++) {
			currYearNotes.push({ userId: 'u-0', text: '手冲咖啡和胶片相机真香' });
		}

		const prevCorpus = buildRecapSiteCorpus(prevYearNotes);
		const currCorpus = buildRecapSiteCorpus(currYearNotes);
		expect(currCorpus.totalUsers).toBe(20);
		expect(currCorpus.tokenUsers['上班']).toBe(20);
		expect(currCorpus.tokenUsers['网友']).toBe(20);
		expect(currCorpus.tokenUsers['deepseek']).toBe(14);
		expect(currCorpus.tokenUsers['丝之歌']).toBe(14);
		expect(currCorpus.tokenUsers['氛围编程']).toBe(14);
		expect(currCorpus.tokenUsers['网友吕布']).toBe(14);
		expect(prevCorpus.tokenUsers['deepseek']).toBeUndefined();
		expect(prevCorpus.tokenUsers['丝之歌']).toBeUndefined();
		expect(prevCorpus.tokenUsers['氛围编程']).toBeUndefined();
		expect(prevCorpus.tokenUsers['网友吕布']).toBeUndefined();
		expect(currCorpus.tokenUsers['胶片']).toBeUndefined(); // Only 1 distinct user

		const userNotes = [
			...Array.from({ length: 12 }, () => ({ text: '上班看手机，电脑卡顿，今天天气一般，算了吧，两个小时过去了哈哈哈' })),
			{ text: '今天又上班摸鱼了半小时' },
			{ text: '周末用胶片相机拍了几卷照片，手冲耶加雪菲真香', tags: ['胶片摄影', '2026Recap'] },
			{ text: '继续冲洗胶片，顺便磨了耶加雪菲豆子', tags: ['胶片摄影', 'PariEvent'] },
			{ text: '手冲耶加雪菲配新胶片卷', tags: ['胶片摄影'] },
			{ text: '终于玩上丝之歌了，顺手用 DeepSeek 和氛围编程写了个小工具' },
			{ text: '丝之歌地图设计太绝，继续用 DeepSeek 配合氛围编程做攻略' },
			{ text: '今天继续刷丝之歌，体验了一把氛围编程和 DeepSeek' },
			{ text: '丝之歌全成就打卡，DeepSeek 配合 TypeScript 写点记录' },
			{ text: '笑死，网友吕布今天又在评论区出没了' },
			{ text: '再次见识到网友吕布的战斗力，真离谱' },
			{ text: '今天热搜底下全都是网友吕布的名场面' },
			{ text: '刷时间线又碰到一位网友吕布' },
			{ text: '今年玩过艾尔登法环之后彻底上头了' },
			{ text: '朋友问我玩过艾尔登法环没，强烈安利' },
			{ text: '二周目玩过艾尔登法环 DLC 还是震撼' },
		];

		const kws = extractRecapKeywords(userNotes, 10, currCorpus, prevCorpus);
		const words = kws.map((k) => k.word.toLowerCase());

		// Both personal distinctive terms, ICU-fragmented neologisms, and tightly bonded compound memes are preserved intact
		expect(words).toContain('胶片摄影');
		expect(words).toContain('deepseek');
		expect(words).toContain('丝之歌');
		expect(words).toContain('氛围编程');
		expect(words).toContain('网友吕布');
		expect(words).toContain('艾尔登法环');
		expect(words).not.toContain('玩过艾尔');
		expect(words).not.toContain('艾尔登法');
		expect(words).not.toContain('网友');
		expect(words).not.toContain('吕布');
		expect(words).not.toContain('之歌');
		expect(words).not.toContain('丝之');
		// Perennial everyday words and artificial bigrams glued to them are demoted
		expect(words.slice(0, 5)).not.toContain('上班');
		expect(words.slice(0, 5)).not.toContain('上班摸鱼');
		expect(words.slice(0, 5)).not.toContain('电脑卡顿');
		expect(words.slice(0, 5)).not.toContain('手机');
		expect(words.slice(0, 5)).not.toContain('电脑');
		expect(words.slice(0, 5)).not.toContain('天气');
		// Noise patterns & recap meta hashtags should be filtered out
		expect(words).not.toContain('两个');
		expect(words).not.toContain('算了');
		expect(words).not.toContain('哈哈哈');
		expect(words).not.toContain('2026recap');
		expect(words).not.toContain('parievent');
	});

	test('supports up to 8-char rescued CJK neologisms and rejects truncated fragments from 9+ char strings', () => {
		const notes = [
			// 8-char fragmented neologism across 4 notes -> should be preserved intact
			{ text: '今天终于抽到阿尔托莉雅潘德拉了' },
			{ text: '再次安利阿尔托莉雅潘德拉，立绘太美' },
			{ text: '把阿尔托莉雅潘德拉练到满级了' },
			{ text: '周末继续刷阿尔托莉雅潘德拉素材' },
			// 9-char string exceeding 8-char cap across 5 notes -> boundary check must reject truncated 8-char fragments
			{ text: '一二三看格拉默铁骑萨姆降临吧' },
			{ text: '今天继续聊格拉默铁骑萨姆降临，真帅' },
			{ text: '又刷到格拉默铁骑萨姆降临的视频了' },
			{ text: '晚上打格拉默铁骑萨姆降临副本' },
			{ text: '安利大家看格拉默铁骑萨姆降临' },
		];

		const kws = extractRecapKeywords(notes, 8);
		const words = kws.map((k) => k.word);

		expect(words).toContain('阿尔托莉雅潘德拉');
		// None of the truncated 7-8 char slices of the 9-char span should leak through
		expect(words).not.toContain('格拉默铁骑萨姆降');
		expect(words).not.toContain('拉默铁骑萨姆降临');
		expect(words).not.toContain('格拉默铁骑萨姆');
	});

	test('unifies hashtag and rescued text df and protects evergreen hobbies against cross-year over-demotion', () => {
		// P0-2: Mixing hashtag and rescued text mentions of the same term must keep full union df = 6
		for (const tagged of [0, 1, 2, 3, 6]) {
			const notes = [
				...Array.from({ length: 6 - tagged }, (_, i) => ({ text: `今天继续打丝之歌 ${i}` })),
				...Array.from({ length: tagged }, (_, i) => ({ text: `打卡 #丝之歌 ${i}`, tags: ['丝之歌'] })),
				...Array.from({ length: 4 }, (_, i) => ({ text: `今天天气还行 ${i}` })),
			];
			const kw = extractRecapKeywords(notes, 8).find((k) => k.word === '丝之歌');
			expect(kw?.df).toBe(6);
		}

		// P0-1: 12-note evergreen works/hobbies must beat 2-note rare terms even under high two-year coverage
		const evergreen = ['艾尔登法环', '原神', 'TypeScript', '咖啡', '猫咪', 'Switch', '星穹铁道', '塞尔达'];
		const rare = ['Rust', 'Docker', 'Blender', 'Krita', 'Godot', 'Vim', 'Unity', 'Python'];
		const prefixes = ['今天聊聊', '周末折腾', '晚间继续', '顺手看看', '最近迷上', '一直很爱', '又在研究', '每天必看', '熬夜刷完', '终于搞定', '心情不错聊', '换个角度看'];
		const personal = [
			...Array.from({ length: 12 }, (_, i) => ({ text: `${prefixes[i]}：${evergreen.join('，')}` })),
			...Array.from({ length: 2 }, (_, i) => ({ text: `偶尔试试${i}：${rare.join('，')}` })),
		];
		const corpus53 = {
			totalUsers: 150,
			totalNotes: 6000,
			tokenUsers: Object.fromEntries(evergreen.map((w) => [w.toLowerCase(), 53])),
		};
		const top8 = extractRecapKeywords(personal, 8, corpus53, corpus53).map((k) => k.word.toLowerCase());
		for (const ev of evergreen) {
			expect(top8).toContain(ev.toLowerCase());
		}
	});

	test('protects titles, versioned names, tech terms, strips nested MFM/URLs cleanly, and deduplicates by true co-occurrence', () => {
		const mixed = [
			...Array.from({ length: 4 }, (_, i) => ({ text: `$[x2 $[fg.color=ff00aa $[bounce 好耶 ${i}]]]` })),
			{ text: 'https://example.com/p0，原神新地图真好看' },
			{ text: 'https://example.com/p1，原神深渊满星了' },
			{ text: 'https://example.com/p2，原神抽卡欧气满满' },
			{ text: 'https://example.com/p3，原神配乐真不错' },
			...Array.from({ length: 4 }, (_, i) => ({ text: `喝咖啡 @alice 撸猫咪 ${i}` })),
			...Array.from({ length: 4 }, () => ({ text: 'I want to go home and write Go with C++ and C#' })),
		];
		const mixedWords = extractRecapKeywords(mixed, 12).map((k) => k.word);
		expect(mixedWords).toContain('原神');
		expect(mixedWords).toContain('咖啡');
		expect(mixedWords).toContain('猫咪');
		expect(mixedWords).toContain('C++');
		expect(mixedWords).toContain('C#');
		expect(mixedWords).toContain('Go');
		expect(mixedWords).not.toContain('go');
		expect(mixedWords).not.toContain('fg.color');
		expect(mixedWords).not.toContain('ff00aa');
		expect(mixedWords).not.toContain('bounce');
		expect(mixedWords).not.toContain('咖啡猫咪');

		// Independent OpenAI and AI in separate notes must both survive deduplication
		const indep = [
			...Array.from({ length: 4 }, (_, i) => ({ text: `OpenAI 新模型发布 ${i}` })),
			...Array.from({ length: 4 }, (_, i) => ({ text: `AI 编程工具效率高 ${i}` })),
		];
		const indepWords = extractRecapKeywords(indep, 8).map((k) => k.word);
		expect(indepWords).toContain('OpenAI');
		expect(indepWords.some((w) => w === 'AI' || w.startsWith('AI '))).toBe(true);

		// 24 popular works/games/tech/memes must all hit Top 8 under both trending and two-year evergreen corpora
		const make4 = (t: string) => [
			{ text: `最近在聊 ${t}，体验真不错` },
			{ text: `周末继续看 ${t}，感觉挺有意思` },
			{ text: `关于 ${t} 今天又发现新东西` },
			{ text: `还是最喜欢 ${t} 啦` },
		];
		const suite24: { expected: string; notes: { text: string }[] }[] = [
			{ expected: '丝之歌', notes: [{ text: '今天继续打丝之歌' }, { text: '丝之歌地图设计绝了' }, { text: '买了丝之歌停不下来' }, { text: '丝之歌音乐真好听' }] },
			{ expected: '氛围编程', notes: [{ text: '用AI工具做氛围编程' }, { text: '氛围编程效率太高了' }, { text: '昨晚试了氛围编程写脚本' }, { text: '越来越喜欢氛围编程' }] },
			{ expected: '艾尔登法环', notes: [{ text: '玩过艾尔登法环手感回不去了' }, { text: '聊艾尔登法环剧情' }, { text: '艾尔登法环地图太宏大了' }, { text: '安利艾尔登法环给朋友' }] },
			{ expected: '明日方舟', notes: [{ text: '今天打明日方舟肉鸽' }, { text: '明日方舟新活动剧情不错' }, { text: '刷了一晚明日方舟' }, { text: '明日方舟美术一直在线' }] },
			{ expected: '黑神话悟空', notes: [{ text: '黑神话悟空第1章打完了' }, { text: '黑神话悟空第2章boss真难' }, { text: '通关黑神话悟空太爽了' }, { text: '黑神话悟空演出拉满' }] },
			{ expected: '崩坏星穹铁道', notes: [{ text: '崩坏星穹铁道新主线真催泪' }, { text: '在玩崩坏星穹铁道' }, { text: '崩坏星穹铁道抽卡欧了' }, { text: '崩坏星穹铁道配乐好听' }] },
			{ expected: '怪物猎人荒野', notes: [{ text: '联机打怪物猎人荒野' }, { text: '怪物猎人荒野太刀手感爽' }, { text: '怪物猎人荒野正式版冲了' }, { text: '昨晚刷怪物猎人荒野素材' }] },
			{ expected: '博德之门3', notes: [{ text: '玩博德之门3停不下来' }, { text: '博德之门3第三章内容好多' }, { text: '终于把博德之门3通关了' }, { text: '博德之门3自由度太高' }] },
			{ expected: '赛博朋克2077', notes: [{ text: '重玩赛博朋克2077' }, { text: '赛博朋克2077夜之城氛围无敌' }, { text: '赛博朋克2077往日之影绝了' }, { text: '逛赛博朋克2077街头' }] },
			{ expected: '最终幻想14', notes: [{ text: '最终幻想14开荒零式' }, { text: '今晚打最终幻想14绝本' }, { text: '最终幻想14剧情太感人' }, { text: '最终幻想14拍了好多截图' }] },
			{ expected: '葬送的芙莉莲', notes: [{ text: '追《葬送的芙莉莲》看哭了' }, { text: '二刷《葬送的芙莉莲》' }, { text: '《葬送的芙莉莲》配乐太顶' }, { text: '安利《葬送的芙莉莲》' }] },
			{ expected: '肖申克的救赎', notes: [{ text: '重温《肖申克的救赎》' }, { text: '《肖申克的救赎》依旧经典' }, { text: '昨晚看了《肖申克的救赎》' }, { text: '推荐《肖申克的救赎》' }] },
			{ expected: '原神', notes: [{ text: '原神新地图风景真好看' }, { text: '打原神深渊满星了' }, { text: '原神新角色挺可爱' }, { text: '今天逛原神须弥' }] },
			{ expected: '绝区零', notes: [{ text: '绝区零新角色手感丝滑' }, { text: '玩绝区零战斗好爽' }, { text: '绝区零美术风格很潮' }, { text: '绝区零抽卡歪了' }] },
			{ expected: 'Switch 2', notes: make4('Switch 2') },
			{ expected: 'Claude Code', notes: make4('Claude Code') },
			{ expected: 'GPT-5', notes: make4('GPT-5') },
			{ expected: 'DeepSeek', notes: make4('DeepSeek') },
			{ expected: 'TypeScript', notes: make4('TypeScript') },
			{ expected: 'C++', notes: make4('C++') },
			{ expected: 'C#', notes: make4('C#') },
			{ expected: 'Go', notes: make4('Go') },
			{ expected: '网友吕布', notes: [{ text: '网友吕布今天又发言了' }, { text: '笑死网友吕布太有梗' }, { text: '今天看到网友吕布新段子' }, { text: '网友吕布真是个传奇' }] },
			{ expected: '开源项目', notes: [{ text: '维护了一个小型开源项目' }, { text: '给开源项目提了PR' }, { text: '发现很棒的开源项目' }, { text: '整理今年喜欢的开源项目' }] },
		];
		const filler = Array.from({ length: 6 }, (_, i) => ({ text: `今天上班摸鱼吃午饭，天气不错，下班回家睡大觉 ${i}` }));
		for (const item of suite24) {
			const notes = [...item.notes, ...filler];
			const curOnly = { totalUsers: 150, totalNotes: 6000, tokenUsers: { [item.expected.toLowerCase()]: 60 } };
			const emptyPrev = { totalUsers: 150, totalNotes: 6000, tokenUsers: {} };
			const rNew = extractRecapKeywords(notes, 8, curOnly, emptyPrev);
			const rEvergreen = extractRecapKeywords(notes, 8, curOnly, curOnly);
			expect(rNew.some((k) => k.word.toLowerCase() === item.expected.toLowerCase())).toBe(true);
			expect(rEvergreen.some((k) => k.word.toLowerCase() === item.expected.toLowerCase())).toBe(true);
		}
	});
});

describe('aggregateUserYearRecap', () => {
	test('counts followers notes, strictly excludes specified DMs, and restricts highlights to public/home', () => {
		const result = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-me',
			userCreatedAt: new Date('2024-10-02T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [
				makeNote({
					id: 'n-pub',
					createdAt: new Date('2026-03-06T11:00:00Z'),
					visibility: 'public',
					text: '公开高光笔记',
					reactions: { '❤': 10 },
					renoteCount: 3,
					repliesCount: 2,
					replyUserId: 'u-friend',
					replyUserHost: 'remote.example',
				}),
				makeNote({
					id: 'n-followers',
					createdAt: new Date('2026-03-07T11:00:00Z'),
					visibility: 'followers',
					text: '仅粉丝可见的吐槽，反应超高但不能进高光',
					reactions: { '❤': 999 },
					renoteCount: 50,
				}),
				makeNote({
					id: 'n-dm',
					createdAt: new Date('2026-03-08T11:00:00Z'),
					visibility: 'specified',
					text: '私信内容必须彻底排除',
					reactions: { '❤': 500 },
					replyUserId: 'u-secret',
					mentions: ['u-secret'],
				}),
				makeNote({
					id: 'n-tz-boundary',
					createdAt: new Date('2025-12-31T17:00:00Z'), // 2026-01-01 01:00 in UTC+8
					visibility: 'home',
					text: '跨年零点后的首页笔记',
					reactions: { '🎉': 5 },
				}),
				makeNote({
					id: 'n-prev-year',
					createdAt: new Date('2025-12-31T15:00:00Z'), // 2025-12-31 23:00 in UTC+8
					visibility: 'public',
					text: '去年的笔记不计入',
				}),
				makeNote({
					id: 'n-extra1',
					createdAt: new Date('2026-03-08T12:00:00Z'),
					visibility: 'public',
					text: '连续第三天冒泡',
				}),
				makeNote({
					id: 'n-extra2',
					createdAt: new Date('2026-03-09T12:00:00Z'),
					visibility: 'public',
					text: '连续第四天冒泡',
				}),
			],
			reactionsSent: [],
			loggedInDates: ['2026/3/6', '2026/3/7'],
			achievements: [{ name: 'iLoveMisskey', unlockedAt: Date.parse('2026-11-01T00:00:00Z') }],
			followersDelta: 12,
			followingDelta: 3,
			instanceLocalNotes: 1000,
		});

		expect(result.isLowActivity).toBe(false);
		// 5 notes in 2026 UTC+8 (n-pub, n-followers, n-tz-boundary, n-extra1, n-extra2); n-dm & n-prev-year excluded
		expect(result.overview.totalNotes).toBe(5);
		expect(result.overview.federatedHostsCount).toBe(1);
		expect(result.rhythm.longestStreakDays).toBe(4);
		expect(result.highlights.topNoteIds).toContain('n-pub');
		expect(result.highlights.topNoteIds).toContain('n-tz-boundary');
		expect(result.highlights.topNoteIds).not.toContain('n-followers');
		expect(result.highlights.topNoteIds).not.toContain('n-dm');
		expect(result.social.topPartners.map((p) => p.userId)).not.toContain('u-secret');
		expect(result.social.topPartners[0]?.userId).toBe('u-friend');
		expect(result.achievements.inYear).toHaveLength(1);
	});

	test('keeps unified payload structure and backfills low-activity users from loggedInDates and reactionsSent', () => {
		const result = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-quiet',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [],
			reactionsSent: [
				{ id: 'r1', createdAt: new Date('2026-05-01T14:00:00Z'), reaction: '❤️', targetUserId: 'u-alpha' },
				{ id: 'r2', createdAt: new Date('2026-05-02T14:30:00Z'), reaction: '❤️', targetUserId: 'u-alpha' },
			],
			loggedInDates: ['2026/5/1', '2026/5/2', '2026/5/3'],
			achievements: [],
			followersDelta: 1,
			followingDelta: 2,
			instanceLocalNotes: 5000,
		});

		expect(result.isLowActivity).toBe(true);
		expect(result.persona.code).toBe('quietObserver');
		expect(result.overview.loggedInDays).toBe(3);
		expect(result.rhythm.source).toBe('activity');
		expect(result.rhythm.longestStreakDays).toBe(3);
		expect(result.rhythm.peakHour).toBe(22); // 14:00 UTC + 8h
		expect(result.social.source).toBe('reactions');
		expect(result.social.topPartners[0]).toEqual({ userId: 'u-alpha', score: 2 });
	});

	test('combines note and reaction partner scores and preserves up to 32 candidates for 5-axis radar', () => {
		const reactionsSent = Array.from({ length: 20 }, (_, i) => ({
			id: `r-${i}`,
			createdAt: new Date('2026-06-10T10:00:00Z'),
			reaction: '❤️',
			targetUserId: `u-p${i + 1}`,
		}));
		const result = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-me',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [
				makeNote({
					id: 'n-1',
					createdAt: new Date('2026-06-01T10:00:00Z'),
					replyUserId: 'u-p1',
				}),
				makeNote({
					id: 'n-self',
					createdAt: new Date('2026-06-02T10:00:00Z'),
					replyUserId: 'u-me',
					renoteUserId: 'u-me',
					mentions: ['u-me'],
				}),
			],
			reactionsSent: [
				{ id: 'r-self', createdAt: new Date('2026-06-03T10:00:00Z'), reaction: '❤️', targetUserId: 'u-me' },
				...reactionsSent,
			],
			loggedInDates: ['2026/6/1'],
			achievements: [],
			followersDelta: 0,
			followingDelta: 0,
			instanceLocalNotes: 100,
		});

		expect(result.schemaVersion).toBe(8);
		expect(result.social.topPartners.some((p) => p.userId === 'u-me')).toBe(false);
		expect(result.social.topPartners.length).toBe(20);
		expect(result.social.topPartners[0]).toEqual({ userId: 'u-p1', score: 4 });
	});

	test('assigns expanded chronotypes and personas accurately', () => {
		const mediaNotes = Array.from({ length: 12 }, (_, i) => makeNote({
			id: `m-${i}`,
			createdAt: new Date(`2026-04-${String(i + 1).padStart(2, '0')}T18:30:00Z`), // 02:30 in UTC+8
			attachedFileTypes: ['image/png'],
		}));
		const visualResult = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-vis',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: mediaNotes,
			reactionsSent: [],
			loggedInDates: [],
			achievements: [],
			followersDelta: 0,
			followingDelta: 0,
			instanceLocalNotes: 100,
		});
		expect(visualResult.rhythm.chronotypeCode).toBe('midnightDrifter');
		expect(visualResult.persona.code).toBe('visualCurator');

		const cheerResult = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-cheer',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes: [],
			reactionsSent: Array.from({ length: 35 }, (_, i) => ({
				id: `c-${i}`,
				createdAt: new Date('2026-05-01T22:30:00Z'), // 06:30 in UTC+8
				reaction: '❤️',
				targetUserId: `u-t${i % 5}`,
			})),
			loggedInDates: [],
			achievements: [],
			followersDelta: 0,
			followingDelta: 0,
			instanceLocalNotes: 100,
		});
		expect(cheerResult.rhythm.chronotypeCode).toBe('dawnBrew');
		expect(cheerResult.persona.code).toBe('silentCheerleader');
	});

	test('excludes followers-only note vocabulary from keywords so poster sharing never leaks private terms', () => {
		const notes: RecapNoteRow[] = [
			...Array.from({ length: 6 }, (_, i) => makeNote({
				id: `f-${i}`,
				createdAt: new Date(`2026-07-0${i + 1}T10:00:00Z`),
				visibility: 'followers',
				text: '仅关注者可见的秘密代号 ProjectNebula',
			})),
			...Array.from({ length: 4 }, (_, i) => makeNote({
				id: `p-${i}`,
				createdAt: new Date(`2026-07-1${i + 1}T10:00:00Z`),
				visibility: 'public',
				text: '公开分享一下手冲耶加雪菲',
			})),
		];
		const result = aggregateUserYearRecap({
			year: 2026,
			tzOffsetMinutes: 480,
			userId: 'u-priv',
			userCreatedAt: new Date('2025-01-01T00:00:00Z'),
			now: new Date('2026-12-15T00:00:00Z'),
			notes,
			reactionsSent: [],
			loggedInDates: [],
			achievements: [],
			followersDelta: 0,
			followingDelta: 0,
			instanceLocalNotes: 100,
		});
		const words = result.keywords.map((k) => k.word);
		expect(words).not.toContain('ProjectNebula');
		expect(words.some((w) => w.includes('耶加雪菲'))).toBe(true);
	});

	test('computes exact UTC chart query windows without leaking into next year or missing Jan 1', () => {
		const midYear = getYearChartQueryWindow(2026, new Date('2026-12-15T15:00:00Z'));
		expect(midYear.cursor.toISOString()).toBe('2026-12-15T00:00:00.000Z');
		expect(midYear.exactDays).toBe(349);
		expect(midYear.amount).toBe(350);

		const newYear = getYearChartQueryWindow(2026, new Date('2026-01-01T00:00:00Z'));
		expect(newYear.cursor.toISOString()).toBe('2026-01-01T00:00:00.000Z');
		expect(newYear.exactDays).toBe(1);
		expect(newYear.amount).toBe(2);

		const recomputeIn2027 = getYearChartQueryWindow(2026, new Date('2027-01-03T12:00:00Z'));
		expect(recomputeIn2027.cursor.toISOString()).toBe('2026-12-31T00:00:00.000Z');
		expect(recomputeIn2027.exactDays).toBe(365);
		expect(recomputeIn2027.amount).toBe(366);

		const leapYear = getYearChartQueryWindow(2024, new Date('2025-01-10T00:00:00Z'));
		expect(leapYear.cursor.toISOString()).toBe('2024-12-31T00:00:00.000Z');
		expect(leapYear.exactDays).toBe(366);
		expect(leapYear.amount).toBe(367);
	});
});
