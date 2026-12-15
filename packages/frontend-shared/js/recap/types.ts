/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const RECAP_TAB_KEY = 'recap' as const;

export const RECAP_FOUR_POINT_STAR_PATH =
	'M12 3.75c.71 4.98 3.27 7.54 8.25 8.25-4.98.71-7.54 3.27-8.25 8.25-.71-4.98-3.27-7.54-8.25-8.25 4.98-.71 7.54-3.27 8.25-8.25Z';

export const RECAP_FOUR_POINT_STAR_SVG =
	`<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="${RECAP_FOUR_POINT_STAR_PATH}"/></svg>`;

export function formatRecapShareText(year: number): string {
	return `我的 Pari Cafe ${year} 年度特调 ☕✨\n#PariCafe #${year}Recap #PariEvent`;
}

export type RecapRatio = 'portrait' | 'square';
export type RecapSkin = 'lavender' | 'porcelain' | 'roast';
export type RecapQuoteChoice = 0 | 1 | 2 | 'none';

export type RecapAvailability = {
	enabled: boolean;
	defaultYear: number | null;
	years: number[];
	readyYears: number[];
};

export type RecapHighlightItem = {
	id: string;
	createdAt: string;
	text: string;
	cw: string | null;
	url: string;
	reactionsCount: number;
	renoteCount: number;
	repliesCount: number;
};

export type RecapPartnerItem = {
	id: string;
	name: string;
	username: string;
	host: string | null;
	handle: string;
	avatarUrl: string | null;
	score: number;
};

export type RecapData = {
	year: number;
	isLowActivity: boolean;
	companionDays: number;
	user: {
		id: string;
		name: string;
		username: string;
		handle: string;
		avatarUrl: string | null;
		followersCount: number;
		followingCount: number;
		notesCount: number;
	};
	instance: {
		name: string;
		host: string;
		iconUrl: string | null;
		localNotes: number;
		sharePercent: number;
	};
	overview: {
		totalNotes: number;
		normalNotes: number;
		replyNotes: number;
		renoteNotes: number;
		notesWithFiles: number;
		totalChars: number;
		longestNoteChars: number;
		activeDays: number;
		loggedInDays: number;
		monthlyNotes: number[];
		monthlyActivity: number[];
		mediaBreakdown: {
			image: number;
			video: number;
			audio: number;
			other: number;
		};
		clippedTotal: number;
		pollsCount: number;
		federatedHostsCount: number;
		instanceLocalNotes: number;
		instanceSharePercent: number;
	};
	rhythm: {
		hourlyActivity: number[];
		peakHour: number;
		secondaryPeakHour: number;
		longestStreakDays: number;
		busiestDay: { dateKey: string; count: number } | null;
		source: 'notes' | 'activity';
		chronotypeCode: 'nightOwl' | 'eveningGlow' | 'dayWalker' | 'earlyBird';
	};
	reactions: {
		receivedTotal: number;
		sentTotal: number;
		topReceived: { reaction: string; count: number }[];
		topSent: { reaction: string; count: number }[];
		topTextEmojis: { name: string; count: number }[];
	};
	emojiUrls: Record<string, string>;
	highlights: RecapHighlightItem[];
	social: {
		topPartners: RecapPartnerItem[];
		followersDelta: number;
		followingDelta: number;
		source: 'notes' | 'reactions';
	};
	keywords: { word: string; df: number; kind: 'phrase' | 'word' }[];
	achievements: {
		inYear: { name: string; unlockedAt: number }[];
		totalCount: number;
	};
	persona: {
		code: 'nightCreator' | 'originalRoaster' | 'socialSpark' | 'quietObserver' | 'steadySipper';
	};
};

export type RecapShowResponse = {
	status: 'pending' | 'ready' | 'failed';
	year: number;
	generatedAt: string | null;
	cutoffAt: string | null;
	canRefresh: boolean;
	recap: RecapData | null;
};

export const RECAP_PERSONA_COPY: Record<RecapData['persona']['code'], { title: string; desc: string }> = {
	nightCreator: {
		title: '午夜薰衣草手冲师',
		desc: '在深夜时段依然灵感涌动，用源源不断的原创与分享点亮 Pari Cafe 的夜色。',
	},
	originalRoaster: {
		title: '高产灵感烘焙师',
		desc: '超过半数笔记都是独立原创，在 Pari Cafe 源源不断端出新鲜的日常风味。',
	},
	socialSpark: {
		title: '咖啡馆暖场社交家',
		desc: '最擅长在时间线里接住每一句对话，让整间 Pari Cafe 始终充满温暖回响。',
	},
	quietObserver: {
		title: '窗边静谧品鉴家',
		desc: '偏爱安静地靠窗啜饮与点亮反应，每一次停留都是 Pari Cafe 温柔的微光。',
	},
	steadySipper: {
		title: '四季常驻品饮客',
		desc: '以从容稳定的节奏陪伴时间线流转，把日常点滴酿成属于自己的年度风味。',
	},
};

export const RECAP_CHRONOTYPE_HEADING: Record<RecapData['rhythm']['chronotypeCode'], string> = {
	nightOwl: '深夜微光与零点余韵',
	eveningGlow: '傍晚微醺与零点余韵',
	dayWalker: '日光午后的轻盈节拍',
	earlyBird: '清晨第一杯的苏醒时刻',
};

export const RECAP_ACHIEVEMENT_LABELS: Record<string, { icon: string; title: string }> = {
	iLoveMisskey: { icon: '❤️', title: '我爱 Misskey' },
	passedSinceAccountCreated1: { icon: '🎂', title: '与 Pari Cafe 相伴一周年' },
	passedSinceAccountCreated2: { icon: '🎂', title: '与 Pari Cafe 相伴两周年' },
	passedSinceAccountCreated3: { icon: '🎂', title: '与 Pari Cafe 相伴三周年' },
	passedSinceAccountCreated4: { icon: '🎂', title: '与 Pari Cafe 相伴四周年' },
	passedSinceAccountCreated5: { icon: '🎂', title: '与 Pari Cafe 相伴五周年' },
	login3: { icon: '📅', title: '累计登录 3 天' },
	login7: { icon: '📅', title: '累计登录 7 天' },
	login15: { icon: '📅', title: '累计登录 15 天' },
	login30: { icon: '📅', title: '累计登录 30 天' },
	login60: { icon: '📅', title: '累计登录 60 天' },
	login100: { icon: '📅', title: '累计登录 100 天' },
	login200: { icon: '📅', title: '累计登录 200 天' },
	login300: { icon: '📅', title: '累计登录 300 天' },
	login400: { icon: '📅', title: '累计登录 400 天' },
	login500: { icon: '📅', title: '累计登录 500 天' },
	login600: { icon: '📅', title: '累计登录 600 天' },
	login700: { icon: '📅', title: '累计登录 700 天' },
	login800: { icon: '📅', title: '累计登录 800 天' },
	login900: { icon: '📅', title: '累计登录 900 天' },
	login1000: { icon: '📅', title: '累计登录 1000 天' },
	cookieClicked: { icon: '🍪', title: '发现隐藏饼干' },
	notes1: { icon: '📝', title: '写下第一条笔记' },
	notes10: { icon: '📝', title: '累计 10 条笔记' },
	notes100: { icon: '📝', title: '累计 100 条笔记' },
	notes500: { icon: '📝', title: '累计 500 条笔记' },
	notes1000: { icon: '📝', title: '累计 1000 条笔记' },
	notes5000: { icon: '📝', title: '累计 5000 条笔记' },
	notes10000: { icon: '📝', title: '累计 10000 条笔记' },
	clickedThemeColorWinner: { icon: '🎨', title: '捕获主题色彩蛋' },
};

export function formatAchievementLabel(name: string): { icon: string; title: string } {
	return RECAP_ACHIEVEMENT_LABELS[name] ?? { icon: '🏆', title: name };
}

export type RecapTransitionRect = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type RecapTransitionOrigin = {
	logoRect?: RecapTransitionRect | null;
	logoRingDeg?: number | null;
	titleRect?: RecapTransitionRect | null;
	userRect?: RecapTransitionRect | null;
};

export function readElementRotationDeg(el: Element | null | undefined): number | null {
	if (!el || typeof window === 'undefined') return null;
	const tr = window.getComputedStyle(el).transform;
	if (!tr || tr === 'none') return 0;
	const match = tr.match(/^matrix(?:3d)?\(([^)]+)\)$/);
	if (!match?.[1]) return 0;
	const parts = match[1].split(',').map((s) => Number(s.trim()));
	const a = parts[0] ?? 1;
	const b = parts[1] ?? 0;
	const deg = (Math.atan2(b, a) * 180) / Math.PI;
	return ((deg % 360) + 360) % 360;
}

export type RecapPosterModules = {
	keywords: boolean;
	radar: boolean;
};

export type RecapOrbitSlot = {
	ring: number;
	radiusRatio: number;
	angle: number;
	speed: number;
	sizeDesktop: number;
	sizeMobile: number;
};

export const RECAP_ORBIT_RING_RADII = [0.27, 0.43, 0.59, 0.75, 0.91] as const;

export const RECAP_ORBIT_SLOTS: readonly RecapOrbitSlot[] = (() => {
	const ringDefs: readonly { count: number; radiusRatio: number; speed: number; phaseOffset: number; sizeDesktop: number; sizeMobile: number }[] = [
		{ count: 1, radiusRatio: 0.27, speed: 0.9, phaseOffset: -0.65, sizeDesktop: 38, sizeMobile: 31 },
		{ count: 2, radiusRatio: 0.43, speed: -0.7, phaseOffset: 0.55, sizeDesktop: 35, sizeMobile: 29 },
		{ count: 3, radiusRatio: 0.59, speed: 0.54, phaseOffset: 2.05, sizeDesktop: 32, sizeMobile: 27 },
		{ count: 4, radiusRatio: 0.75, speed: -0.42, phaseOffset: 0.35, sizeDesktop: 29, sizeMobile: 25 },
		{ count: 6, radiusRatio: 0.91, speed: 0.32, phaseOffset: 0.92, sizeDesktop: 26, sizeMobile: 23 },
	];
	const slots: RecapOrbitSlot[] = [];
	ringDefs.forEach((def, ring) => {
		for (let i = 0; i < def.count; i++) {
			slots.push({
				ring,
				radiusRatio: def.radiusRatio,
				angle: def.phaseOffset + (i / def.count) * Math.PI * 2,
				speed: def.speed,
				sizeDesktop: def.sizeDesktop,
				sizeMobile: def.sizeMobile,
			});
		}
	});
	return slots;
})();

export type RecapStageHandle = {
	destroy: () => void;
	animateOut: (done: () => void) => void;
};

export type RecapStageMountOptions = {
	data: RecapData;
	logoUrl?: string;
	transitionOrigin?: RecapTransitionOrigin;
	onShare: (payload: {
		blob: Blob;
		filename: string;
		altText: string;
		text: string;
		cacheKey: string;
	}) => Promise<void>;
	onExit: () => void;
};
