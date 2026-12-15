/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	buildPosterAltText,
	canvasToPngBlob,
	canvasToShareBlob,
	getRecapQuoteText,
	loadCorsSafeImage,
	renderRecapPosterCanvas,
} from './recap-poster-canvas.js';
import {
	formatAchievementLabel,
	formatRecapShareText,
	RECAP_CHRONOTYPE_HEADING,
	RECAP_MINI_RADAR_CORE_RATIO,
	RECAP_MINI_RADAR_RING_AVATAR_RATIOS,
	RECAP_ORBIT_RING_RADII,
	RECAP_ORBIT_SLOTS,
	RECAP_PERSONA_COPY,
	RECAP_POSTER_KEYWORD_LIMIT,
	RECAP_POSTER_QUOTE_MAX_CHARS,
} from './types.js';
import type {
	RecapData,
	RecapPosterModules,
	RecapQuoteChoice,
	RecapRatio,
	RecapSkin,
	RecapStageHandle,
	RecapStageMountOptions,
} from './types.js';

type Vec3 = [number, number, number];
type ColorKey = {
	p: number;
	bg: Vec3;
	fg: Vec3;
	accent: Vec3;
	accentFg: Vec3;
	light: number;
	orbs: [Vec3, Vec3, Vec3];
	label: string;
};

type LogoFrame = { p: number; x: number; y: number; s: number; r: number; o: number; ring: number };

const DEFAULT_LOGO_URL = '/static-assets/icons/512.png';
const RING_DEG_PER_MS = 360 / 28000;

const COLOR_KEYS: ColorKey[] = [
	{ p: 0.00, bg: [11, 9, 17], fg: [247, 244, 250], accent: [229, 191, 250], accentFg: [24, 12, 36], light: 0, orbs: [[229, 191, 250], [139, 73, 184], [62, 42, 92]], label: 'Pari Cafe' },
	{ p: 0.14, bg: [250, 248, 252], fg: [20, 18, 25], accent: [126, 59, 173], accentFg: [255, 255, 255], light: 1, orbs: [[229, 191, 250], [216, 180, 254], [244, 226, 255]], label: '年度笔迹' },
	{ p: 0.28, bg: [250, 248, 252], fg: [20, 18, 25], accent: [126, 59, 173], accentFg: [255, 255, 255], light: 1, orbs: [[229, 191, 250], [216, 180, 254], [244, 226, 255]], label: '年度笔迹' },
	{ p: 0.34, bg: [16, 12, 28], fg: [247, 244, 250], accent: [223, 180, 250], accentFg: [24, 12, 36], light: 0, orbs: [[168, 85, 247], [129, 140, 248], [238, 212, 252]], label: '出没星盘' },
	{ p: 0.45, bg: [16, 12, 28], fg: [247, 244, 250], accent: [223, 180, 250], accentFg: [24, 12, 36], light: 0, orbs: [[168, 85, 247], [129, 140, 248], [238, 212, 252]], label: '出没星盘' },
	{ p: 0.50, bg: [245, 237, 251], fg: [20, 18, 25], accent: [139, 73, 184], accentFg: [255, 255, 255], light: 1, orbs: [[238, 212, 252], [251, 182, 206], [253, 224, 171]], label: '表情回响' },
	{ p: 0.58, bg: [16, 14, 23], fg: [247, 244, 250], accent: [229, 191, 250], accentFg: [24, 12, 36], light: 0, orbs: [[192, 132, 252], [99, 102, 241], [139, 73, 184]], label: '高光票据' },
	{ p: 0.72, bg: [28, 15, 25], fg: [247, 244, 250], accent: [249, 168, 212], accentFg: [40, 10, 25], light: 0, orbs: [[244, 114, 182], [229, 191, 250], [168, 85, 247]], label: '馆内星轨' },
	{ p: 0.83, bg: [248, 245, 240], fg: [26, 21, 16], accent: [122, 75, 30], accentFg: [255, 255, 255], light: 1, orbs: [[235, 214, 182], [229, 191, 250], [214, 186, 152]], label: '年度关键词' },
	{ p: 0.92, bg: [19, 16, 13], fg: [247, 244, 250], accent: [243, 212, 140], accentFg: [31, 21, 5], light: 0, orbs: [[243, 212, 140], [229, 191, 250], [168, 85, 247]], label: '称号与成就' },
	{ p: 1.00, bg: [13, 10, 22], fg: [247, 244, 250], accent: [229, 191, 250], accentFg: [24, 12, 36], light: 0, orbs: [[229, 191, 250], [139, 73, 184], [76, 48, 120]], label: '纪念海报' },
];

const ORB_CONFIGS = [
	{ x: 16, y: 17, size: 118, speed: 1.35, drift: -24 },
	{ x: 80, y: 15, size: 108, speed: 1.1, drift: 26 },
	{ x: 18, y: 72, size: 102, speed: 1.5, drift: -18 },
	{ x: 78, y: 70, size: 92, speed: 1.25, drift: 22 },
	{ x: 50, y: 84, size: 86, speed: 1.65, drift: 0 },
] as const;

const ORBIT_RING_BORDER_MIX = [96, 84, 72, 60, 48] as const;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (t: number): number => t * t * (3 - 2 * t);
const range = (p: number, a: number, b: number): number => smoothstep(clamp01((p - a) / Math.max(0.0001, b - a)));
const rangeLin = (p: number, a: number, b: number): number => clamp01((p - a) / Math.max(0.0001, b - a));
const band = (p: number, inA: number, inB: number, outA: number, outB: number): number =>
	Math.min(range(p, inA, inB), outA >= 1 ? 1 : 1 - range(p, outA, outB));
const lerpVec = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getSafeEmojiUrl(emojiUrls: Record<string, string>, name: string): string | null {
	if (!Object.hasOwn(emojiUrls, name)) return null;
	const src = emojiUrls[name];
	return typeof src === 'string' && src.length > 0 ? src : null;
}

function renderTextWithCustomEmojis(raw: string, emojiUrls: Record<string, string>): string {
	const escaped = escapeHtml(raw).replace(/\n/g, '<br/>');
	return escaped.replace(/:([a-zA-Z0-9_+-]+):/g, (full, name: string) => {
		const src = getSafeEmojiUrl(emojiUrls, name);
		if (src) return `<img src="${escapeHtml(src)}" alt=":${escapeHtml(name)}:" class="rc-inline-emoji" />`;
		return full;
	});
}

function formatReactionVisual(reaction: string, emojiUrls: Record<string, string>, imgClass: string): string {
	const customMatch = reaction.match(/^:([a-zA-Z0-9_+-]+)(?:@(\.))?:$/);
	if (customMatch?.[1]) {
		const url = getSafeEmojiUrl(emojiUrls, customMatch[1]);
		if (url) return `<img src="${escapeHtml(url)}" alt="${escapeHtml(reaction)}" class="${imgClass}" />`;
	}
	const glyph = reaction === '❤' ? '❤️' : reaction;
	return `<span class="rc-f-orb-glyph">${escapeHtml(glyph)}</span>`;
}

function formatMonthStamp(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
}

function formatIsoDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDateKey(dk: string | null): string {
	if (!dk) return '—';
	const parts = dk.split('-');
	if (parts.length !== 3) return dk;
	return `${Number(parts[1])} 月 ${Number(parts[2])} 日`;
}

function sampleColorState(p: number): ColorKey {
	for (let i = 0; i < COLOR_KEYS.length - 1; i++) {
		const k0 = COLOR_KEYS[i]!;
		const k1 = COLOR_KEYS[i + 1]!;
		if (p >= k0.p && p <= k1.p) {
			const t = smoothstep((p - k0.p) / Math.max(0.0001, k1.p - k0.p));
			return {
				p,
				bg: lerpVec(k0.bg, k1.bg, t),
				fg: lerpVec(k0.fg, k1.fg, t),
				accent: lerpVec(k0.accent, k1.accent, t),
				accentFg: lerpVec(k0.accentFg, k1.accentFg, t),
				light: lerp(k0.light, k1.light, t),
				orbs: [lerpVec(k0.orbs[0], k1.orbs[0], t), lerpVec(k0.orbs[1], k1.orbs[1], t), lerpVec(k0.orbs[2], k1.orbs[2], t)],
				label: t < 0.5 ? k0.label : k1.label,
			};
		}
	}
	return COLOR_KEYS[COLOR_KEYS.length - 1]!;
}

function sampleTrack(p: number, frames: LogoFrame[]): LogoFrame {
	if (p <= frames[0]!.p) return frames[0]!;
	for (let i = 0; i < frames.length - 1; i++) {
		const a = frames[i]!;
		const b = frames[i + 1]!;
		if (p >= a.p && p <= b.p) {
			const t = smoothstep((p - a.p) / Math.max(0.0001, b.p - a.p));
			return {
				p,
				x: lerp(a.x, b.x, t),
				y: lerp(a.y, b.y, t),
				s: lerp(a.s, b.s, t),
				r: lerp(a.r, b.r, t),
				o: lerp(a.o, b.o, t),
				ring: lerp(a.ring, b.ring, t),
			};
		}
	}
	return frames[frames.length - 1]!;
}

export function mountRecapStage(mountEl: HTMLElement, options: RecapStageMountOptions): RecapStageHandle {
	const overlay = window.document.createElement('div');
	try {
		return mountRecapStageIntoOverlay(mountEl, overlay, options);
	} catch (err) {
		overlay.remove();
		throw err;
	}
}

function mountRecapStageIntoOverlay(
	mountEl: HTMLElement,
	overlay: HTMLDivElement,
	options: RecapStageMountOptions,
): RecapStageHandle {
	const data: RecapData = options.data;
	const logoUrl = options.logoUrl || data.instance.iconUrl || DEFAULT_LOGO_URL;
	const year = data.year;
	const ov = data.overview;
	const rh = data.rhythm;
	const persona = RECAP_PERSONA_COPY[data.persona.code];

	const monthlySeries = data.isLowActivity ? ov.monthlyActivity : ov.monthlyNotes;
	let peakMonthIdx = 0;
	monthlySeries.forEach((v, idx) => {
		if (v > (monthlySeries[peakMonthIdx] ?? 0)) peakMonthIdx = idx;
	});

	const state: {
		selectedMonth: number;
		highlightIdx: number;
		cwOpen: boolean;
		anonFriends: boolean;
		ratio: RecapRatio;
		skin: RecapSkin;
		posterQuote: RecapQuoteChoice;
		posterModules: RecapPosterModules;
		sharing: boolean;
	} = {
		selectedMonth: peakMonthIdx,
		highlightIdx: 0,
		cwOpen: false,
		anonFriends: false,
		ratio: 'portrait',
		skin: 'lavender',
		posterQuote: data.highlights.length > 0 ? 0 : 'none',
		posterModules: {
			keywords: data.keywords.length > 0,
			radar: data.social.topPartners.length > 0,
		},
		sharing: false,
	};

	const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
	let isReducedMotion = reducedMotionQuery.matches;
	const hasFlipOrigin = Boolean(
		!isReducedMotion
		&& options.transitionOrigin
		&& (options.transitionOrigin.logoRect || options.transitionOrigin.titleRect || options.transitionOrigin.userRect),
	);

	overlay.className = hasFlipOrigin ? 'pari-recap-overlay pari-recap-overlay--flip' : 'pari-recap-overlay';
	overlay.setAttribute('role', 'dialog');
	overlay.setAttribute('aria-modal', 'true');
	overlay.setAttribute('aria-label', `Pari Cafe ${year} 年度特调`);

	const avatarMarkup = data.user.avatarUrl
		? `<img src="${escapeHtml(data.user.avatarUrl)}" alt="${escapeHtml(data.user.name)}" class="rc-hero-avatar" />`
		: '';

	const quoteButtonsHtml = [
		...data.highlights.map((_, i) => `<button type="button" class="rc-seg-btn ${state.posterQuote === i ? 'active' : ''}" data-quote="${i}">高光 ${i + 1}</button>`),
		`<button type="button" class="rc-seg-btn ${state.posterQuote === 'none' ? 'active' : ''}" data-quote="none">无</button>`,
	].join('');

	const ringId = `rc-ring-circle-${Math.random().toString(36).slice(2, 8)}`;

	overlay.innerHTML = `
		<canvas class="rc-ambient-canvas" aria-hidden="true"></canvas>
		<canvas class="rc-confetti-canvas" aria-hidden="true"></canvas>
		<div class="rc-scroll-progress" aria-hidden="true"></div>

		<nav class="rc-timeline-rail" aria-label="年度回顾导航">
			<div class="rc-rail-track"><div class="rc-rail-fill"></div></div>
			<button type="button" class="rc-rail-stop active" data-p="0.00"><span>Pari Cafe</span></button>
			<button type="button" class="rc-rail-stop" data-p="0.235"><span>年度笔迹</span></button>
			<button type="button" class="rc-rail-stop" data-p="0.425"><span>出没星盘</span></button>
			<button type="button" class="rc-rail-stop" data-p="0.535"><span>表情回响</span></button>
			<button type="button" class="rc-rail-stop" data-p="0.635"><span>高光票据</span></button>
			<button type="button" class="rc-rail-stop" data-p="0.74"><span>馆内星轨</span></button>
			<button type="button" class="rc-rail-stop" data-p="0.842"><span>年度关键词</span></button>
			<button type="button" class="rc-rail-stop" data-p="0.97"><span>称号成就</span></button>
			<button type="button" class="rc-rail-stop" data-p="1.05"><span>纪念海报</span></button>
		</nav>

		<div class="rc-scroll-track">
			<div class="rc-pinned-stage">
				<div class="rc-logo-actor" aria-hidden="true">
					<svg class="rc-logo-ring-svg" viewBox="0 0 280 280">
						<defs><path id="${ringId}" d="M 140,140 m -116,0 a 116,116 0 1,1 232,0 a 116,116 0 1,1 -232,0" /></defs>
						<text class="rc-logo-ring-text">
							<textPath href="#${ringId}" startOffset="0%">PARI CAFE ${year} ANNUAL ROAST ✦ PARI CAFE ${year} YEAR IN REVIEW ✦ </textPath>
						</text>
					</svg>
					<div class="rc-logo-halo"></div>
					<img src="${escapeHtml(logoUrl)}" alt="" class="rc-logo-actor-img" />
				</div>

				<!-- ACT 1: Hero -->
				<div class="rc-stage-layer rc-act-hero" data-act="hero">
					<h1 class="rc-hero-wordmark">
						<span>Pari Cafe</span>
						<span class="rc-hero-serif">${year}</span>
					</h1>
					<div class="rc-hero-user-row">
						${avatarMarkup}
						<span><strong>${escapeHtml(data.user.name)}</strong> <span style="opacity:0.72;">${escapeHtml(data.user.handle)}</span></span>
					</div>
					<div class="rc-hero-actions">
						<button type="button" class="rc-cta-primary" data-rc-glide>向下滑动开启你的 ${year} ↓</button>
						<button type="button" class="rc-exit-btn" data-rc-exit="hero">退出</button>
					</div>
				</div>

				<!-- ACT 2: Overview -->
				<div class="rc-stage-layer rc-act-split" data-act="overview">
					<div class="rc-col">
						<h2 class="rc-heading">${data.isLowActivity ? `这一年在 Pari Cafe 的静谧陪伴` : `这一年在 Pari Cafe 落下的笔迹`}</h2>
						<div class="rc-giant-num tabular" data-ov-count>0</div>
						<p class="rc-prose" data-ov-desc></p>
						<div class="rc-breakdown-strip">
							<div class="rc-breakdown-seg" data-seg="0" style="background:#8b49b8"></div>
							<div class="rc-breakdown-seg" data-seg="1" style="background:#3b82f6"></div>
							<div class="rc-breakdown-seg" data-seg="2" style="background:#18181b"></div>
						</div>
						<div class="rc-legend-inline" data-ov-legend></div>
					</div>
					<div class="rc-col">
						<div class="rc-month-head">
							<span class="rc-prose">12 个月活跃节拍</span>
							<strong class="rc-accent tabular" data-month-focus></strong>
						</div>
						<div class="rc-month-bars" data-month-bars></div>
						<div class="rc-pct-row">
							<svg class="rc-ring-gauge" viewBox="0 0 76 76" aria-hidden="true">
								<circle class="rc-ring-track" cx="38" cy="38" r="30" />
								<circle class="rc-ring-arc" data-ov-ring cx="38" cy="38" r="30" />
							</svg>
							<div>
								<strong class="rc-sub-strong" data-ov-pct-title></strong>
								<p class="rc-prose" data-ov-pct-desc></p>
							</div>
						</div>
					</div>
				</div>

				<!-- ACT 3: 24h Polar Clock -->
				<div class="rc-stage-layer rc-act-split" data-act="rhythm">
					<div class="rc-col rc-polar-col">
						<svg class="rc-polar-svg" data-polar-svg viewBox="0 0 360 360" role="img" aria-label="${year} 年 24 小时活跃星盘">
							<circle cx="180" cy="180" r="76" fill="none" stroke="rgba(238,212,252,0.22)" stroke-width="1.5" />
							<circle cx="180" cy="180" r="126" fill="none" stroke="rgba(238,212,252,0.1)" stroke-dasharray="4 6" />
							<g data-polar-rays></g>
							<text x="180" y="16" text-anchor="middle" fill="currentColor" opacity="0.68" font-size="13">00:00</text>
							<text x="342" y="185" text-anchor="middle" fill="currentColor" opacity="0.68" font-size="13">06:00</text>
							<text x="180" y="352" text-anchor="middle" fill="currentColor" opacity="0.68" font-size="13">12:00</text>
							<text x="18" y="185" text-anchor="middle" fill="currentColor" opacity="0.68" font-size="13">18:00</text>
						</svg>
					</div>
					<div class="rc-col">
						<h2 class="rc-heading">${escapeHtml(RECAP_CHRONOTYPE_HEADING[rh.chronotypeCode])}</h2>
						<p class="rc-prose" style="margin-top:12px;" data-rhythm-desc></p>
						<div class="rc-streak-matrix" data-streak-matrix></div>
						<div class="rc-metric-pair">
							<div>
								<strong class="rc-pair-val tabular" data-streak-num>0 天</strong>
								<span class="rc-prose">${rh.source === 'activity' ? '最长连续来访' : '最长连续冒泡'}</span>
							</div>
							<div>
								<strong class="rc-pair-val tabular">${escapeHtml(formatDateKey(rh.busiestDay?.dateKey ?? null))}</strong>
								<span class="rc-prose">${rh.busiestDay ? `单日活跃 ${rh.busiestDay.count} 次，全年最燃` : '从容留白的每一天'}</span>
							</div>
						</div>
					</div>
				</div>

				<!-- ACT 4A: Reactions -->
				<div class="rc-stage-layer rc-act-reactions" data-act="reactions">
					<div class="rc-react-copy" data-react-copy>
						<h2 class="rc-heading">这一年收获的表情回响</h2>
						<p class="rc-prose" style="margin:12px auto 0;" data-react-summary></p>
						<div class="rc-text-emoji-strip" data-text-emoji-strip></div>
					</div>
					<div class="rc-floating-orbs" data-floating-orbs></div>
				</div>

				<!-- ACT 4B: Highlight Notes -->
				<div class="rc-stage-layer rc-act-highlight" data-act="highlight">
					<div class="rc-highlight-wrap" data-highlight-wrap>
						<h2 class="rc-heading">${year} 被大家点亮的高光</h2>
						<p class="rc-prose" style="margin:8px auto 20px;">这一年最受大家喜爱的瞬间，可自由切换并收入纪念海报。</p>
						<article class="rc-receipt-card" data-highlight-slot></article>
						<div class="rc-segmented" data-highlight-switcher role="tablist" aria-label="切换候选高光笔记"></div>
					</div>
				</div>

				<!-- ACT 5A: Social Orbit (5-axis radar) -->
				<div class="rc-stage-layer rc-act-split" data-act="social">
					<div class="rc-col rc-orbit-col">
						<div class="rc-orbit-stage" data-orbit-stage>
							${RECAP_ORBIT_RING_RADII.map((r) => `<div class="rc-orbit-ring" style="--inset:${((1 - r) * 50).toFixed(1)}%"></div>`).join('')}
							<div data-orbit-nodes></div>
						</div>
					</div>
					<div class="rc-col">
						<h2 class="rc-heading">同一张咖啡桌旁的熟悉微光</h2>
						<p class="rc-prose" style="margin-top:10px;" data-social-desc></p>
						<div class="rc-partner-list" data-partner-list></div>
						<label class="rc-switch-label">
							<input type="checkbox" data-anon-toggle />
							<span>隐藏好友昵称与头像</span>
						</label>
					</div>
				</div>

				<!-- ACT 5B: Keywords + Footprint -->
				<div class="rc-stage-layer rc-act-tags" data-act="tags">
					<div style="text-align:center;">
						<h2 class="rc-heading">${year} 年度关键词</h2>
						<p class="rc-prose" style="margin:8px auto 0;">这一年里，那些反复出现在你笔下的词。</p>
					</div>
					<div class="rc-kinetic-marquee">
						<div class="rc-kinetic-row" data-k-row="1"></div>
						<div class="rc-kinetic-row" data-k-row="2"></div>
					</div>
					<div class="rc-footprint-strip" data-footprint-strip></div>
				</div>

				<!-- ACT 6: Persona & Achievements -->
				<div class="rc-stage-layer rc-act-split" data-act="persona">
					<div class="rc-col">
						<div class="rc-holo-card" data-persona-card>
							<div class="rc-holo-sheen" aria-hidden="true"></div>
							<div class="rc-holo-brand-row">
								<img src="${escapeHtml(logoUrl)}" alt="" width="44" height="44" />
								<span>Pari Cafe ${year} 专属风味签</span>
							</div>
							<h2 class="rc-persona-title">${escapeHtml(persona.title)}</h2>
							<p class="rc-prose">${escapeHtml(persona.desc)}</p>
						</div>
					</div>
					<div class="rc-col">
						<h2 class="rc-heading">${year} 解锁的社区成就</h2>
						<div class="rc-ach-list" data-ach-list></div>
						<p class="rc-prose" style="margin-top:18px;">继续向下滑动，带走你的 ${year} 纪念海报 ↓</p>
					</div>
				</div>

				<div class="rc-stage-readout" aria-hidden="true">
					<span data-readout-label>Pari Cafe ${year}</span>
					<span class="tabular" data-readout-pct>0%</span>
				</div>
			</div>
		</div>

		<!-- FINALE: Poster Studio -->
		<section class="rc-finale-poster" data-poster-section data-poster-skin="lavender">
			<div class="rc-studio-grid">
				<div class="rc-poster-stage" data-poster-slot></div>
				<div class="rc-studio-controls">
					<div>
						<h2 class="rc-heading">带走你的 Pari Cafe 纪念海报</h2>
						<p class="rc-prose" style="margin-top:10px;">选择喜欢的比例与主题皮肤，保存高清纪念海报或直接分享到时间线。</p>
					</div>

					<div class="rc-studio-row">
						<strong>导出比例</strong>
						<div class="rc-segmented" role="tablist" aria-label="选择海报比例">
							<button type="button" class="rc-seg-btn active" data-ratio="portrait">9:16 竖屏故事</button>
							<button type="button" class="rc-seg-btn" data-ratio="square">1:1 方形纪念卡</button>
						</div>
					</div>

					<div class="rc-studio-row">
						<strong>咖啡馆皮肤</strong>
						<div class="rc-segmented" role="tablist" aria-label="选择海报皮肤">
							<button type="button" class="rc-seg-btn active" data-skin="lavender">薰衣草夜</button>
							<button type="button" class="rc-seg-btn" data-skin="porcelain">极简白瓷</button>
							<button type="button" class="rc-seg-btn" data-skin="roast">暖烘纸笺</button>
						</div>
					</div>

					<div class="rc-studio-row">
						<strong>高光金句</strong>
						<div class="rc-segmented" role="tablist" aria-label="选择海报高光金句">
							${quoteButtonsHtml}
						</div>
					</div>

					<div class="rc-studio-row">
						<strong>卡片模块</strong>
						<div class="rc-module-toggles" role="group" aria-label="选择海报附加模块">
							<button
								type="button"
								class="rc-toggle-pill ${state.posterModules.keywords ? 'active' : ''}"
								data-poster-mod="keywords"
								aria-pressed="${state.posterModules.keywords ? 'true' : 'false'}"
								${data.keywords.length === 0 ? 'disabled' : ''}
							>✦ 年度关键词</button>
							<button
								type="button"
								class="rc-toggle-pill ${state.posterModules.radar ? 'active' : ''}"
								data-poster-mod="radar"
								aria-pressed="${state.posterModules.radar ? 'true' : 'false'}"
								${data.social.topPartners.length === 0 ? 'disabled' : ''}
							>◎ 好友星轨</button>
						</div>
					</div>

					<div class="rc-studio-actions">
						<button type="button" class="rc-cta-primary" data-rc-share>一键发帖分享</button>
						<button type="button" class="rc-text-action" data-rc-download>下载高清 PNG</button>
						<button type="button" class="rc-exit-btn" data-rc-exit="poster">退出</button>
					</div>
				</div>
			</div>

			<footer class="rc-colophon">
				<img src="${escapeHtml(logoUrl)}" alt="" width="24" height="24" />
				<span>Pari Cafe ${year} 年度特调</span>
			</footer>
		</section>

		<div class="rc-toast" role="status" aria-live="polite" data-toast></div>
	`;

	mountEl.appendChild(overlay);

	const q = <T extends Element>(sel: string): T => overlay.querySelector(sel) as T;
	const qAll = <T extends Element>(sel: string): T[] => [...overlay.querySelectorAll(sel)] as T[];

	const ambientCanvas = q<HTMLCanvasElement>('.rc-ambient-canvas');
	const ambientCtx = ambientCanvas.getContext('2d');
	const confettiCanvas = q<HTMLCanvasElement>('.rc-confetti-canvas');
	const confettiCtx = confettiCanvas.getContext('2d');
	const scrollTrack = q<HTMLElement>('.rc-scroll-track');
	const pinnedStage = q<HTMLElement>('.rc-pinned-stage');
	const progressBar = q<HTMLElement>('.rc-scroll-progress');
	const railFill = q<HTMLElement>('.rc-rail-fill');
	const railStops = qAll<HTMLButtonElement>('.rc-rail-stop');
	const readoutLabel = q<HTMLElement>('[data-readout-label]');
	const readoutPct = q<HTMLElement>('[data-readout-pct]');
	const logoActor = q<HTMLElement>('.rc-logo-actor');
	const logoRing = q<SVGElement>('.rc-logo-ring-svg');
	const logoHalo = q<HTMLElement>('.rc-logo-halo');

	const actHero = q<HTMLElement>('[data-act="hero"]');
	const heroWordmark = q<HTMLElement>('.rc-hero-wordmark');
	const heroUserRow = q<HTMLElement>('.rc-hero-user-row');
	const actOverview = q<HTMLElement>('[data-act="overview"]');
	const ovCountEl = q<HTMLElement>('[data-ov-count]');
	const ovRingArc = q<SVGCircleElement>('[data-ov-ring]');
	const segEls = [0, 1, 2].map((i) => q<HTMLElement>(`[data-seg="${i}"]`));
	const actRhythm = q<HTMLElement>('[data-act="rhythm"]');
	const polarSvg = q<SVGSVGElement>('[data-polar-svg]');
	const streakNumEl = q<HTMLElement>('[data-streak-num]');
	const actReactions = q<HTMLElement>('[data-act="reactions"]');
	const reactCopyEl = q<HTMLElement>('[data-react-copy]');
	const actHighlight = q<HTMLElement>('[data-act="highlight"]');
	const highlightWrap = q<HTMLElement>('[data-highlight-wrap]');
	const actSocial = q<HTMLElement>('[data-act="social"]');
	const actTags = q<HTMLElement>('[data-act="tags"]');
	const kRow1 = q<HTMLElement>('[data-k-row="1"]');
	const kRow2 = q<HTMLElement>('[data-k-row="2"]');
	const actPersona = q<HTMLElement>('[data-act="persona"]');
	const personaCard = q<HTMLElement>('[data-persona-card]');
	const posterSection = q<HTMLElement>('[data-poster-section]');
	const toastEl = q<HTMLElement>('[data-toast]');

	let logoImgLoaded: HTMLImageElement | null = null;
	let avatarImgLoaded: HTMLImageElement | null = null;
	const partnerAvatarImgs = new Map<string, HTMLImageElement | null>();
	const assetLoadPromises: Promise<unknown>[] = [
		loadCorsSafeImage(logoUrl).then((img) => { logoImgLoaded = img; }),
		loadCorsSafeImage(data.user.avatarUrl).then((img) => { avatarImgLoaded = img; }),
	];
	for (const partner of data.social.topPartners.filter((p) => p.id !== data.user.id).slice(0, RECAP_ORBIT_SLOTS.length)) {
		if (partner.avatarUrl) {
			assetLoadPromises.push(
				loadCorsSafeImage(partner.avatarUrl).then((img) => {
					partnerAvatarImgs.set(partner.id, img);
				}),
			);
		}
	}
	const assetsReadyPromise = Promise.allSettled(assetLoadPromises);
	const waitPosterAssets = (timeoutMs = 2000): Promise<void> => Promise.race([
		assetsReadyPromise.then(() => undefined),
		new Promise<void>((resolve) => { window.setTimeout(resolve, timeoutMs); }),
	]);

	let toastTimer = 0;
	const showToast = (msg: string) => {
		toastEl.textContent = msg;
		toastEl.classList.add('show');
		window.clearTimeout(toastTimer);
		toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2800);
	};

	// Hydrate Overview
	const totalOverviewTarget = data.isLowActivity ? Math.max(ov.loggedInDays, ov.activeDays) : ov.totalNotes;
	const breakdownCounts = [ov.normalNotes, ov.replyNotes, ov.renoteNotes];
	const breakdownTotal = breakdownCounts.reduce((acc, v) => acc + v, 0);
	segEls.forEach((seg, idx) => {
		const count = breakdownCounts[idx] ?? 0;
		if (breakdownTotal <= 0 || count <= 0) {
			seg.style.width = '0%';
			seg.style.display = 'none';
		} else {
			seg.style.width = `${((count / breakdownTotal) * 100).toFixed(2)}%`;
			seg.style.display = '';
		}
	});

	q<HTMLElement>('[data-ov-desc]').textContent = data.isLowActivity
		? `${year} 年共来访 ${ov.loggedInDays} 天，写下 ${ov.totalNotes} 条笔记，送出 ${data.reactions.sentTotal} 次反应。`
		: `${year} 年在 ${ov.activeDays} 个活跃日里写下 ${ov.totalChars.toLocaleString()} 字。`;

	q<HTMLElement>('[data-ov-legend]').innerHTML = [
		{ c: '#8b49b8', t: `原创 ${ov.normalNotes}` },
		{ c: '#3b82f6', t: `回复 ${ov.replyNotes}` },
		{ c: '#18181b', t: `转发 ${ov.renoteNotes}` },
		{ c: '#c98a3a', t: `含媒体 ${ov.notesWithFiles}` },
	].map((x) => `<span><i class="rc-dot" style="background:${x.c}"></i>${x.t}</span>`).join('');

	const maxMonthVal = Math.max(...monthlySeries, 1);
	const monthBarsHost = q<HTMLElement>('[data-month-bars]');
	const monthUnit = data.isLowActivity ? '次活跃' : '条';
	monthBarsHost.innerHTML = monthlySeries.map((v, i) => `
		<button type="button" class="rc-month-col ${i === state.selectedMonth ? 'active' : ''}" data-month="${i}">
			<span class="rc-month-pillar" style="height:${Math.max(12, Math.round((v / maxMonthVal) * 100))}%"></span>
			<span>${i + 1}月</span>
		</button>
	`).join('');
	const monthPillars = qAll<HTMLElement>('.rc-month-pillar');
	const monthFocusEl = q<HTMLElement>('[data-month-focus]');
	const updateMonthFocus = () => {
		monthFocusEl.textContent = `${state.selectedMonth + 1} 月 ${monthlySeries[state.selectedMonth] ?? 0} ${monthUnit}`;
	};
	updateMonthFocus();
	monthBarsHost.querySelectorAll<HTMLButtonElement>('.rc-month-col').forEach((btn) => {
		const pick = () => {
			state.selectedMonth = Number(btn.dataset.month);
			monthBarsHost.querySelectorAll('.rc-month-col').forEach((el) => el.classList.toggle('active', el === btn));
			updateMonthFocus();
		};
		btn.addEventListener('click', pick);
		btn.addEventListener('mouseenter', pick);
	});

	const hasMonthlyData = monthlySeries.some((v) => v > 0);
	q<HTMLElement>('[data-ov-pct-title]').textContent = data.instance.localNotes > 0
		? `Pari Cafe ${year} 全站共诞生 ${data.instance.localNotes.toLocaleString()} 条笔记`
		: `Pari Cafe ${year} 年度陪伴`;
	q<HTMLElement>('[data-ov-pct-desc]').textContent = data.instance.localNotes > 0 && ov.totalNotes > 0
		? `你的笔迹点亮了其中 ${data.instance.sharePercent}% 的时光，${peakMonthIdx + 1} 月迎来全年最热节拍。`
		: hasMonthlyData
			? `你在 ${peakMonthIdx + 1} 月与大家相遇得最为频繁。`
			: `这一年在 Pari Cafe 留下了安静的足迹，随时欢迎回来坐坐。`;

	// Hydrate Polar Clock
	const hasHourlyData = rh.hourlyActivity.some((v) => v > 0);
	const hasSecondaryPeak = rh.secondaryPeakHour !== rh.peakHour && (rh.hourlyActivity[rh.secondaryPeakHour] ?? 0) > 0;
	q<HTMLElement>('[data-rhythm-desc]').innerHTML = !hasHourlyData
		? '这一年静静旁观时间线流转，随时欢迎来喝一杯。'
		: hasSecondaryPeak
			? `你最常在 <strong>${rh.peakHour}:00</strong>（${rh.hourlyActivity[rh.peakHour] ?? 0} 次）与 <strong>${rh.secondaryPeakHour}:00</strong>（${rh.hourlyActivity[rh.secondaryPeakHour] ?? 0} 次）现身时间线。`
			: `你最常在 <strong>${rh.peakHour}:00</strong>（${rh.hourlyActivity[rh.peakHour] ?? 0} 次）现身时间线。`;
	const maxHour = Math.max(...rh.hourlyActivity, 1);
	const raysGroup = q<SVGGElement>('[data-polar-rays]');
	raysGroup.innerHTML = rh.hourlyActivity.map((v, h) => {
		const ang = ((h / 24) * Math.PI * 2) - Math.PI / 2;
		const fullLen = v === 0 ? 4 : 12 + (v / maxHour) * 84;
		const x1 = 180 + Math.cos(ang) * 76;
		const y1 = 180 + Math.sin(ang) * 76;
		const isPeak = v >= maxHour * 0.78 && v > 0;
		return `<line data-ang="${ang}" data-len="${fullLen}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${isPeak ? '#eed4fc' : 'rgba(229,191,250,0.42)'}" stroke-width="${isPeak ? 8 : 5}" stroke-linecap="round"><title>${h}:00 (${v})</title></line>`;
	}).join('');
	const polarRays = [...raysGroup.querySelectorAll('line')];
	const streakMatrix = q<HTMLElement>('[data-streak-matrix]');
	streakMatrix.innerHTML = Array.from({ length: 12 }, () => '<span class="rc-streak-cell"></span>').join('');
	const streakCells = [...streakMatrix.querySelectorAll<HTMLElement>('.rc-streak-cell')];

	// Hydrate Reactions
	const useReceived = data.reactions.receivedTotal > 0 || data.reactions.topReceived.length > 0;
	const topReactList = (useReceived ? data.reactions.topReceived : data.reactions.topSent).slice(0, 5);
	const reactTotalTarget = useReceived ? data.reactions.receivedTotal : data.reactions.sentTotal;
	const topInlinePreview = topReactList.slice(0, 3).map((r) => formatReactionVisual(r.reaction, data.emojiUrls, 'rc-inline-emoji')).join('、');
	q<HTMLElement>('[data-react-summary]').innerHTML = useReceived
		? `${year} 年共收获了 <strong class="tabular rc-accent" data-react-num>0</strong> 次反应${topInlinePreview ? `，大家最爱用 ${topInlinePreview} 回应你。` : '。'}`
		: `${year} 年共送出了 <strong class="tabular rc-accent" data-react-num>0</strong> 次反应${topInlinePreview ? `，你最爱用 ${topInlinePreview} 点亮大家。` : '。'}`;
	const reactNumEl = q<HTMLElement>('[data-react-num]');

	const orbHost = q<HTMLElement>('[data-floating-orbs]');
	orbHost.innerHTML = topReactList.map((item, idx) => {
		const cfg = ORB_CONFIGS[idx] ?? ORB_CONFIGS[0];
		return `
			<div class="rc-f-orb" data-idx="${idx}" style="left:${cfg.x}%;top:${cfg.y}%;width:${cfg.size}px;height:${cfg.size}px;margin-left:${-cfg.size / 2}px;margin-top:${-cfg.size / 2}px;--g:${cfg.size > 100 ? '2.5rem' : '2rem'}">
				${formatReactionVisual(item.reaction, data.emojiUrls, 'rc-f-orb-img')}
				<span class="rc-f-orb-num">${item.count}</span>
			</div>
		`;
	}).join('');
	const floatingOrbEls = [...orbHost.querySelectorAll<HTMLElement>('.rc-f-orb')];

	const textEmojiStrip = q<HTMLElement>('[data-text-emoji-strip]');
	const topTextEmojis = data.reactions.topTextEmojis.slice(0, 3);
	if (topTextEmojis.length > 0) {
		textEmojiStrip.innerHTML = '<span>最常用的自定义表情：</span>' + topTextEmojis.map((emojiItem) => {
			const src = getSafeEmojiUrl(data.emojiUrls, emojiItem.name);
			return `<span class="rc-text-emoji-chip">${src ? `<img src="${escapeHtml(src)}" alt=":${escapeHtml(emojiItem.name)}:" />` : `:${escapeHtml(emojiItem.name)}:`}<span>×${emojiItem.count}</span></span>`;
		}).join('');
	} else {
		textEmojiStrip.style.display = 'none';
	}

	// Hydrate Highlights
	const syncQuoteButtons = () => {
		const activeVal = state.posterQuote === 'none' ? 'none' : String(state.posterQuote);
		overlay.querySelectorAll<HTMLButtonElement>('[data-quote]').forEach((b) => {
			b.classList.toggle('active', b.dataset.quote === activeVal);
		});
	};

	const renderHighlights = () => {
		const slot = q<HTMLElement>('[data-highlight-slot]');
		const switcher = q<HTMLElement>('[data-highlight-switcher]');
		const hl = data.highlights[state.highlightIdx];
		if (!hl) {
			slot.innerHTML = `<blockquote class="rc-highlight-quote">今年把更多温柔留在了安静阅读与点赞里，期待下一年在时间线里听见你的声音。</blockquote>`;
			switcher.style.display = 'none';
			return;
		}
		const bodyHtml = hl.cw
			? `<div class="rc-cw-box">
				<div class="rc-cw-head">
					<span>${escapeHtml(hl.cw)}</span>
					<button type="button" class="rc-exit-btn" data-cw-toggle>${state.cwOpen ? '收起内容' : '展开查看'}</button>
				</div>
				<div class="rc-cw-body ${state.cwOpen ? 'open' : ''}">
					<div class="rc-cw-inner"><p>${renderTextWithCustomEmojis(hl.text, data.emojiUrls)}</p></div>
				</div>
			</div>`
			: `<blockquote class="rc-highlight-quote">${renderTextWithCustomEmojis(hl.text, data.emojiUrls)}</blockquote>`;

		slot.innerHTML = `
			<div class="rc-receipt-head">
				<span class="rc-receipt-brand">
					<img src="${escapeHtml(logoUrl)}" alt="" width="20" height="20" />
					<span>Pari Cafe</span>
				</span>
				<span>${escapeHtml(formatIsoDate(hl.createdAt))} <a class="rc-note-link" style="margin-left:8px;" href="${escapeHtml(hl.url)}" target="_blank" rel="noreferrer">查看原帖 ↗</a></span>
			</div>
			${bodyHtml}
			<div class="rc-highlight-counts">
				<span>❤️ ${hl.reactionsCount} 反应</span>
				<span>🔁 ${hl.renoteCount} 转发</span>
				<span>💬 ${hl.repliesCount} 回复</span>
			</div>
		`;
		slot.querySelector<HTMLButtonElement>('[data-cw-toggle]')?.addEventListener('click', () => {
			state.cwOpen = !state.cwOpen;
			renderHighlights();
		});

		if (data.highlights.length > 1) {
			switcher.style.display = 'inline-flex';
			switcher.innerHTML = data.highlights.map((_, i) =>
				`<button type="button" class="rc-seg-btn ${i === state.highlightIdx ? 'active' : ''}" data-hl="${i}">高光 #${i + 1}</button>`,
			).join('');
			switcher.querySelectorAll<HTMLButtonElement>('[data-hl]').forEach((btn) => {
				btn.addEventListener('click', () => {
					state.highlightIdx = Number(btn.dataset.hl);
					state.cwOpen = false;
					if (state.posterQuote !== 'none') {
						state.posterQuote = state.highlightIdx as 0 | 1 | 2;
						syncQuoteButtons();
					}
					renderHighlights();
					renderPosterStage();
				});
			});
		} else {
			switcher.style.display = 'none';
		}
	};

	// Hydrate Social
	const followersSigned = data.social.followersDelta >= 0 ? `+${data.social.followersDelta}` : String(data.social.followersDelta);
	const followingSigned = data.social.followingDelta >= 0 ? `+${data.social.followingDelta}` : String(data.social.followingDelta);
	q<HTMLElement>('[data-social-desc]').innerHTML =
		`这一年在时间线里最常相遇的伙伴。今年粉丝变化 <strong>${followersSigned}</strong>（现 ${data.user.followersCount} 位）、关注变化 <strong>${followingSigned}</strong>。`;

	let orbitNodes: HTMLElement[] = [];
	const layoutOrbitNodes = (spinBase: number) => {
		const stageEl = q<HTMLElement>('[data-orbit-stage]');
		const stageWidth = stageEl.clientWidth || 410;
		const stageHalf = stageWidth / 2;
		const isCompactOrbit = stageWidth < 360;
		orbitNodes.forEach((node) => {
			const slot = RECAP_ORBIT_SLOTS[Number(node.dataset.slot)] ?? RECAP_ORBIT_SLOTS[0]!;
			const theta = slot.angle + spinBase * slot.speed;
			const r = slot.radiusRatio * stageHalf;
			const sz = isCompactOrbit ? slot.sizeMobile : slot.sizeDesktop;
			node.style.setProperty('--orb-sz', `${sz}px`);
			node.style.transform = `translate(calc(-50% + ${(Math.cos(theta) * r).toFixed(1)}px), calc(-50% + ${(Math.sin(theta) * r).toFixed(1)}px))`;
		});
	};
	const renderSocial = () => {
		const radarPartners = data.social.topPartners.filter((p) => p.id !== data.user.id).slice(0, RECAP_ORBIT_SLOTS.length);
		q<HTMLElement>('[data-orbit-nodes]').innerHTML = radarPartners.map((p, i) => {
			const slot = RECAP_ORBIT_SLOTS[i]!;
			const borderMix = ORBIT_RING_BORDER_MIX[slot.ring] ?? 52;
			const displayName = state.anonFriends ? `常客 ${i + 1}` : p.name;
			const showTag = slot.ring === 0;
			return `
				<div class="rc-orbit-node" data-slot="${i}" title="${escapeHtml(displayName)}" style="--orb-sz:${slot.sizeDesktop}px;--orb-border-mix:${borderMix}%">
					<div class="rc-orbit-avatar">
						${p.avatarUrl ? `<img src="${escapeHtml(p.avatarUrl)}" alt="${escapeHtml(displayName)}" class="${state.anonFriends ? 'rc-anon-blur' : ''}" />` : escapeHtml(p.name.slice(0, 1))}
					</div>
					${showTag ? `<span class="rc-orbit-label ${state.anonFriends ? 'rc-anon-blur' : ''}">${escapeHtml(displayName)}</span>` : ''}
				</div>
			`;
		}).join('');
		orbitNodes = [...overlay.querySelectorAll<HTMLElement>('[data-orbit-nodes] .rc-orbit-node')];
		if (isReducedMotion) {
			layoutOrbitNodes(0);
		}

		const listHost = q<HTMLElement>('[data-partner-list]');
		if (radarPartners.length === 0) {
			listHost.innerHTML = `<p class="rc-prose" style="padding:14px 0;">这一年独自漫步在星海里，静候更多熟悉微光相遇。</p>`;
			return;
		}
		const listPartners = radarPartners.slice(0, 4);
		listHost.innerHTML = listPartners.map((p, i) => `
			<div class="rc-partner-row">
				<div class="rc-partner-row-left">
					<div class="rc-partner-mini-av">
						${p.avatarUrl ? `<img src="${escapeHtml(p.avatarUrl)}" alt="" class="${state.anonFriends ? 'rc-anon-blur' : ''}" />` : escapeHtml(p.name.slice(0, 1))}
					</div>
					<div style="min-width:0;">
						<strong class="${state.anonFriends ? 'rc-anon-blur' : ''}" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${state.anonFriends ? `神秘常客 ${i + 1}` : escapeHtml(p.name)}</strong>
						<span class="rc-prose ${state.anonFriends ? 'rc-anon-blur' : ''}" style="display:block;font-size:var(--rc-fs-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${state.anonFriends ? '@******' : escapeHtml(p.handle)}</span>
					</div>
				</div>
				<strong class="tabular rc-accent" style="flex-shrink:0;">互动 ${p.score}</strong>
			</div>
		`).join('');
	};

	// Hydrate Keywords & Footprint
	const kws = data.keywords.slice(0, 8);
	const fallbackKws = kws.length > 0 ? kws : [
		{ word: 'Pari Cafe', df: Math.max(1, ov.loggedInDays), kind: 'phrase' as const },
		{ word: `${year}`, df: Math.max(1, ov.activeDays), kind: 'word' as const },
	];
	const half = Math.ceil(fallbackKws.length / 2);
	const row1 = fallbackKws.slice(0, half);
	const row2 = fallbackKws.slice(half);
	const styles1 = ['accent', '', 'muted', ''];
	const styles2 = ['muted', '', 'accent', 'muted'];
	kRow1.innerHTML = row1.map((k, i) => `<span class="rc-k-tag ${styles1[i % styles1.length]}">${escapeHtml(k.word)}<sup>${k.df}</sup></span>`).join('');
	kRow2.innerHTML = (row2.length > 0 ? row2 : row1).map((k, i) => `<span class="rc-k-tag ${styles2[i % styles2.length]}">${escapeHtml(k.word)}<sup>${k.df}</sup></span>`).join('');

	const mediaTotal = ov.mediaBreakdown.image + ov.mediaBreakdown.video + ov.mediaBreakdown.audio;
	q<HTMLElement>('[data-footprint-strip]').innerHTML = [
		{ val: `${ov.longestNoteChars} 字`, lbl: '最长单条笔记' },
		{ val: `${mediaTotal} 份`, lbl: `${ov.mediaBreakdown.image} 图 / ${ov.mediaBreakdown.video} 视频` },
		{ val: `${ov.federatedHostsCount} 座`, lbl: '相遇的联邦实例' },
		{ val: `${data.achievements.totalCount} 枚`, lbl: '累计社区成就' },
	].map((f) => `<div class="rc-fp-cell"><strong>${f.val}</strong><span>${f.lbl}</span></div>`).join('');

	// Hydrate Achievements
	const achList = q<HTMLElement>('[data-ach-list]');
	const showAchs = data.achievements.inYear.slice(0, 5);
	if (showAchs.length > 0) {
		achList.innerHTML = showAchs.map((a) => {
			const meta = formatAchievementLabel(a.name);
			return `<div class="rc-ach-item"><span>${meta.icon} ${escapeHtml(meta.title)}</span><span class="rc-muted-sm">${escapeHtml(formatMonthStamp(a.unlockedAt))}</span></div>`;
		}).join('');
	} else {
		achList.innerHTML = `<div class="rc-ach-item"><span>🏆 累计已解锁 ${data.achievements.totalCount} 枚社区成就</span><span class="rc-muted-sm">${year}</span></div>`;
	}
	const achEls = [...achList.querySelectorAll<HTMLElement>('.rc-ach-item')];

	// Poster Stage Preview
	const bind3DTilt = (el: HTMLElement | null) => {
		if (!el || isReducedMotion) return;
		el.addEventListener('pointermove', (ev) => {
			const r = el.getBoundingClientRect();
			const px = (ev.clientX - r.left) / Math.max(1, r.width);
			const py = (ev.clientY - r.top) / Math.max(1, r.height);
			el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
			el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
			if (!el.hasAttribute('data-persona-card')) {
				el.style.transform = `perspective(1000px) rotateX(${((0.5 - py) * 10).toFixed(2)}deg) rotateY(${((px - 0.5) * 12).toFixed(2)}deg)`;
			}
		});
		el.addEventListener('pointerleave', () => {
			if (!el.hasAttribute('data-persona-card')) {
				el.style.transform = 'perspective(1000px) rotateX(0deg) rotateY(0deg)';
			}
		});
	};

	const renderMiniRadarMarkup = (): string => {
		const partners = data.social.topPartners.filter((p) => p.id !== data.user.id).slice(0, RECAP_ORBIT_SLOTS.length);
		const ringsHtml = RECAP_ORBIT_RING_RADII
			.map((r) => `<div class="rc-mini-radar-ring" style="--inset:${((1 - r) * 50).toFixed(1)}%"></div>`)
			.join('');
		const dotsHtml = partners.map((p, i) => {
			const slot = RECAP_ORBIT_SLOTS[i]!;
			const leftPct = 50 + Math.cos(slot.angle) * slot.radiusRatio * 50;
			const topPct = 50 + Math.sin(slot.angle) * slot.radiusRatio * 50;
			const dotPct = (RECAP_MINI_RADAR_RING_AVATAR_RATIOS[slot.ring] ?? 0.069) * 100;
			const inner = !state.anonFriends && p.avatarUrl
				? `<img src="${escapeHtml(p.avatarUrl)}" alt="" />`
				: (state.anonFriends ? '✦' : escapeHtml(p.name.slice(0, 1)));
			return `<div class="rc-mini-radar-dot" style="left:${leftPct.toFixed(2)}%;top:${topPct.toFixed(2)}%;--dot-sz:${dotPct.toFixed(2)}%">${inner}</div>`;
		}).join('');
		const corePct = (RECAP_MINI_RADAR_CORE_RATIO * 100).toFixed(2);
		const coreInner = data.user.avatarUrl
			? `<img src="${escapeHtml(data.user.avatarUrl)}" alt="" />`
			: escapeHtml(data.user.name.slice(0, 1).toUpperCase() || '✦');
		return `
			<div class="rc-mini-radar" aria-hidden="true">
				${ringsHtml}
				<div class="rc-mini-radar-avatar" style="--core-sz:${corePct}%">${coreInner}</div>
				${dotsHtml}
			</div>
		`;
	};

	const renderPosterStage = () => {
		const isPortrait = state.ratio === 'portrait';
		const ratioClass = isPortrait ? 'ratio-portrait' : 'ratio-square';
		const skinClass = `skin-${state.skin}`;
		const selectedHl = state.posterQuote === 'none' ? null : (data.highlights[state.posterQuote] ?? null);
		const cleanQuote = getRecapQuoteText(data, state.posterQuote);
		const maxLen = RECAP_POSTER_QUOTE_MAX_CHARS[state.ratio];
		const quoteLine = cleanQuote && selectedHl
			? `
				<div class="rc-poster-quote-card">
					<span class="rc-poster-quote-mark open" aria-hidden="true">“</span>
					<span class="rc-poster-quote-mark close" aria-hidden="true">”</span>
					<p class="rc-poster-quote-text">${escapeHtml(cleanQuote.slice(0, maxLen))}${cleanQuote.length > maxLen ? '…' : ''}</p>
					<div class="rc-poster-quote-meta">
						<span><i class="ti ti-heart-filled"></i>${selectedHl.reactionsCount.toLocaleString()}</span>
						<span><i class="ti ti-repeat"></i>${selectedHl.renoteCount.toLocaleString()}</span>
						<span><i class="ti ti-message-circle"></i>${selectedHl.repliesCount.toLocaleString()}</span>
					</div>
				</div>
			`
			: '';

		const showKeywords = state.posterModules.keywords && data.keywords.length > 0;
		const filteredPartners = data.social.topPartners.filter((p) => p.id !== data.user.id);
		const showRadar = state.posterModules.radar && filteredPartners.length > 0;
		const kwItems = data.keywords.slice(0, RECAP_POSTER_KEYWORD_LIMIT[state.ratio]);
		const keywordsHtml = showKeywords
			? `<div class="rc-poster-kw-wrap">${kwItems.map((k, idx) => `<span class="rc-poster-kw-pill ${idx === 0 ? 'primary' : ''}"># ${escapeHtml(k.word)}</span>`).join('')}</div>`
			: '';

		const firstVal = data.isLowActivity ? `${ov.loggedInDays} 天` : String(ov.totalNotes);
		const firstLbl = data.isLowActivity ? `${year} 来访陪伴` : `${year} 年度笔迹`;
		const secondVal = data.reactions.receivedTotal > 0 ? data.reactions.receivedTotal.toLocaleString() : data.reactions.sentTotal.toLocaleString();
		const secondLbl = data.reactions.receivedTotal > 0 ? '收获暖心反应' : '送出暖心反应';
		const posterAvatar = data.user.avatarUrl
			? `<img src="${escapeHtml(data.user.avatarUrl)}" alt="" class="rc-poster-user-avatar" />`
			: '';

		const topNamesHtml = state.anonFriends
			? '<span class="rc-poster-radar-name-item">已开启好友隐私隐藏</span>'
			: filteredPartners.slice(0, 3).map((p, idx) =>
				`<span class="rc-poster-radar-name-item ${idx === 0 ? 'top' : ''}">${idx + 1}. ${escapeHtml(p.name)}</span>`,
			).join('');

		const bodyHtml = isPortrait
			? `
				<div>
					<div class="rc-poster-top">
						<span class="rc-poster-brand-lock">
							<img src="${escapeHtml(logoUrl)}" alt="" class="rc-poster-logo-mini" width="24" height="24" />
							<span>Pari Cafe ${year}</span>
						</span>
					</div>
					<div class="rc-poster-user-row">
						${posterAvatar}
						<div style="min-width:0;">
							<div style="font-size:0.82rem;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(data.user.name)}</div>
							<div style="font-size:0.72rem;color:var(--p-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(data.user.handle)}</div>
						</div>
					</div>
					<h3 class="rc-poster-headline">${escapeHtml(persona.title)}</h3>
				</div>

				<div class="rc-poster-metrics">
					<div><div class="rc-poster-stat-val">${firstVal}</div><div class="rc-poster-stat-lbl">${firstLbl}</div></div>
					<div><div class="rc-poster-stat-val">${secondVal}</div><div class="rc-poster-stat-lbl">${secondLbl}</div></div>
					<div><div class="rc-poster-stat-val">${followersSigned}</div><div class="rc-poster-stat-lbl">年度粉丝变化</div></div>
					<div><div class="rc-poster-stat-val">${data.companionDays} 天</div><div class="rc-poster-stat-lbl">与 Pari Cafe 相伴</div></div>
				</div>

				${showRadar ? `
					<div class="rc-poster-radar-card">
						${renderMiniRadarMarkup()}
						<div class="rc-poster-radar-meta">
							<span class="rc-poster-radar-eyebrow">馆内星轨（${filteredPartners.length} 位伙伴）</span>
							<div class="rc-poster-radar-names">${topNamesHtml}</div>
						</div>
					</div>
				` : ''}

				${keywordsHtml}
				${quoteLine}
			`
			: `
				<div>
					<div class="rc-poster-top">
						<span class="rc-poster-brand-lock">
							<img src="${escapeHtml(logoUrl)}" alt="" class="rc-poster-logo-mini" width="24" height="24" />
							<span>Pari Cafe ${year}</span>
						</span>
						<span class="rc-poster-user-compact">
							${posterAvatar}
							<span>${escapeHtml(data.user.name)}</span>
						</span>
					</div>
					<h3 class="rc-poster-headline">${escapeHtml(persona.title)}</h3>
				</div>

				${showRadar ? `
					<div class="rc-poster-sq-body">
						<div class="rc-poster-metrics">
							<div class="rc-poster-sq-stat-card"><div class="rc-poster-stat-val">${firstVal}</div><div class="rc-poster-stat-lbl">${firstLbl}</div></div>
							<div class="rc-poster-sq-stat-card"><div class="rc-poster-stat-val">${secondVal}</div><div class="rc-poster-stat-lbl">${secondLbl}</div></div>
							<div class="rc-poster-sq-stat-card"><div class="rc-poster-stat-val">${followersSigned}</div><div class="rc-poster-stat-lbl">粉丝变化</div></div>
							<div class="rc-poster-sq-stat-card"><div class="rc-poster-stat-val">${data.companionDays} 天</div><div class="rc-poster-stat-lbl">相伴天数</div></div>
						</div>
						<div class="rc-poster-radar-card rc-poster-radar-card--sq">
							${renderMiniRadarMarkup()}
							<span class="rc-poster-radar-eyebrow">馆内星轨</span>
						</div>
					</div>
				` : `
					<div class="rc-poster-metrics">
						<div><div class="rc-poster-stat-val">${firstVal}</div><div class="rc-poster-stat-lbl">${firstLbl}</div></div>
						<div><div class="rc-poster-stat-val">${secondVal}</div><div class="rc-poster-stat-lbl">${secondLbl}</div></div>
						<div><div class="rc-poster-stat-val">${followersSigned}</div><div class="rc-poster-stat-lbl">年度粉丝变化</div></div>
						<div><div class="rc-poster-stat-val">${data.companionDays} 天</div><div class="rc-poster-stat-lbl">与 Pari Cafe 相伴</div></div>
					</div>
				`}

				${keywordsHtml}
				${quoteLine}
			`;

		q<HTMLElement>('[data-poster-slot]').innerHTML = `
			<div class="rc-poster-surface ${ratioClass} ${skinClass}" data-poster-card>
				<div class="rc-holo-sheen" aria-hidden="true"></div>
				${bodyHtml}
				<div class="rc-poster-foot">
					<span>${escapeHtml(data.instance.host)}</span>
					<span>#PariCafe #${year}Recap #PariEvent</span>
				</div>
			</div>
		`;
		bind3DTilt(overlay.querySelector<HTMLElement>('[data-poster-card]'));
	};

	renderHighlights();
	renderSocial();
	renderPosterStage();
	bind3DTilt(personaCard);

	// Ambient & Confetti + Anchor Measurement
	const pointer = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
	let activeOrbs: [Vec3, Vec3, Vec3] = [[229, 191, 250], [139, 73, 184], [62, 42, 92]];
	let activeLightMix = 0;
	const dust = Array.from({ length: 24 }, (_, i) => ({
		x: Math.random(),
		y: Math.random(),
		r: 1 + (i % 3) * 0.85,
		vx: (Math.random() - 0.5) * 0.00015,
		vy: -0.00012 - Math.random() * 0.00018,
		alpha: 0.14 + Math.random() * 0.26,
	}));

	type ConfettiBit = { x: number; y: number; vx: number; vy: number; size: number; rot: number; vrot: number; life: number; color: string };
	let confettiBits: ConfettiBit[] = [];
	const burstConfetti = (ox = overlay.clientWidth / 2, oy = overlay.clientHeight * 0.45) => {
		if (isReducedMotion) return;
		const colors = ['#eed4fc', '#c48ee8', '#f3d48c', '#f9a8d4', '#ffffff'];
		for (let i = 0; i < 56; i++) {
			const a = (Math.PI * 2 * i) / 56 + (Math.random() - 0.5) * 0.32;
			const sp = 3.5 + Math.random() * 8.2;
			confettiBits.push({ x: ox, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 3.2, size: 5 + Math.random() * 6, rot: Math.random() * Math.PI * 2, vrot: (Math.random() - 0.5) * 0.24, life: 1, color: colors[i % colors.length]! });
		}
	};

	const anchors = { polarX: -240, polarY: 0, polarScale: 0.42, orbitX: -240, orbitY: 0, orbitScale: 0.44 };
	const measureCenterAnchors = () => {
		const prevR = actRhythm.style.transform;
		const prevP = polarSvg.style.transform;
		const prevS = actSocial.style.transform;
		actRhythm.style.transform = 'none';
		polarSvg.style.transform = 'none';
		actSocial.style.transform = 'none';

		const sr = pinnedStage.getBoundingClientRect();
		const scx = sr.left + sr.width / 2;
		const scy = sr.top + sr.height / 2;
		const baseImgSize = Math.max(80, logoActor.offsetWidth * 0.64);

		const pr = polarSvg.getBoundingClientRect();
		if (pr.width > 0) {
			anchors.polarX = (pr.left + pr.width / 2) - scx;
			anchors.polarY = (pr.top + pr.height / 2) - scy;
			anchors.polarScale = (pr.width * (152 / 360) * 0.68) / baseImgSize;
		}
		const orbitStage = q<HTMLElement>('[data-orbit-stage]');
		const or = orbitStage.getBoundingClientRect();
		if (or.width > 0) {
			anchors.orbitX = (or.left + or.width / 2) - scx;
			anchors.orbitY = (or.top + or.height / 2) - scy;
			anchors.orbitScale = (or.width * 0.145) / baseImgSize;
		}

		actRhythm.style.transform = prevR;
		polarSvg.style.transform = prevP;
		actSocial.style.transform = prevS;
	};

	const resizeCanvases = () => {
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const w = Math.max(1, overlay.clientWidth);
		const h = Math.max(1, overlay.clientHeight);
		for (const c of [ambientCanvas, confettiCanvas]) {
			c.width = Math.floor(w * dpr);
			c.height = Math.floor(h * dpr);
			c.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0);
		}
		measureCenterAnchors();
	};

	const drawAmbient = (now: number, p: number) => {
		if (!ambientCtx) return;
		const w = overlay.clientWidth;
		const h = overlay.clientHeight;
		ambientCtx.clearRect(0, 0, w, h);
		pointer.x += (pointer.tx - pointer.x) * 0.05;
		pointer.y += (pointer.ty - pointer.y) * 0.05;
		const t = isReducedMotion ? 1.0 : now * 0.00025 + p * 4.5;
		const alphaMain = lerp(0.32, 0.24, activeLightMix);
		const spots: [number, number, number][] = [
			[w * (0.22 + Math.sin(t) * 0.16) + (pointer.x - 0.5) * 60, h * (0.22 + Math.cos(t * 0.8) * 0.14), Math.max(w, h) * 0.54],
			[w * (0.78 + Math.cos(t * 0.9) * 0.14) - (pointer.x - 0.5) * 55, h * (0.76 + Math.sin(t * 0.7) * 0.14), Math.max(w, h) * 0.54],
			[w * (0.5 + Math.sin(t * 1.1) * 0.18), h * (0.5 + Math.cos(t * 0.65) * 0.15), Math.max(w, h) * 0.44],
		];
		spots.forEach(([x, y, r], i) => {
			const [rc, gc, bc] = activeOrbs[i]!.map(Math.round);
			const grad = ambientCtx.createRadialGradient(x, y, 0, x, y, r);
			grad.addColorStop(0, `rgba(${rc}, ${gc}, ${bc}, ${alphaMain})`);
			grad.addColorStop(0.55, `rgba(${rc}, ${gc}, ${bc}, ${alphaMain * 0.26})`);
			grad.addColorStop(1, `rgba(${rc}, ${gc}, ${bc}, 0)`);
			ambientCtx.fillStyle = grad;
			ambientCtx.fillRect(0, 0, w, h);
		});
		if (!isReducedMotion) {
			for (const d of dust) {
				d.x = (d.x + d.vx + 1) % 1;
				d.y = (d.y + d.vy + 1) % 1;
				ambientCtx.beginPath();
				ambientCtx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
				ambientCtx.fillStyle = activeLightMix > 0.5 ? `rgba(126, 59, 173, ${d.alpha * 0.34})` : `rgba(238, 212, 252, ${d.alpha})`;
				ambientCtx.fill();
			}
		}
	};

	const drawConfetti = () => {
		if (!confettiCtx || confettiBits.length === 0) return;
		confettiCtx.clearRect(0, 0, overlay.clientWidth, overlay.clientHeight);
		confettiBits = confettiBits.filter((b) => b.life > 0.02);
		for (const b of confettiBits) {
			b.x += b.vx;
			b.y += b.vy;
			b.vy += 0.2;
			b.vx *= 0.985;
			b.rot += b.vrot;
			b.life *= 0.972;
			confettiCtx.save();
			confettiCtx.translate(b.x, b.y);
			confettiCtx.rotate(b.rot);
			confettiCtx.globalAlpha = Math.min(1, b.life * 1.4);
			confettiCtx.fillStyle = b.color;
			confettiCtx.fillRect(-b.size / 2, -b.size * 0.35, b.size, b.size * 0.7);
			confettiCtx.restore();
		}
		if (confettiBits.length === 0) confettiCtx.clearRect(0, 0, overlay.clientWidth, overlay.clientHeight);
	};

	const getRawProgress = (): number => {
		const maxTrack = Math.max(1, scrollTrack.offsetHeight - overlay.clientHeight);
		return clamp01(overlay.scrollTop / maxTrack);
	};

	const setLayerVis = (el: HTMLElement, opacity: number, yOffset = 0, scale = 1) => {
		el.style.opacity = opacity.toFixed(3);
		el.style.transform = `translate3d(0, ${yOffset.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
		el.classList.toggle('interactive', opacity > 0.35);
	};

	let smoothP = 0;
	let personaPopped = false;
	const ringBaseDeg = options.transitionOrigin?.logoRingDeg ?? 0;
	let ringEpochMs = performance.now();

	type FlipIntroState = {
		startMs: number;
		durationMs: number;
		logoDx: number;
		logoDy: number;
		logoScaleFrom: number;
		titleDx: number;
		titleDy: number;
		titleScaleFrom: number;
		userDx: number;
		userDy: number;
		userScaleFrom: number;
	};
	let flipIntro: FlipIntroState | null = null;
	const heroSecondaryEls = [
		q<HTMLElement>('.rc-hero-actions'),
		q<HTMLElement>('.rc-stage-readout'),
		q<HTMLElement>('.rc-timeline-rail'),
	];

	const clearFlipIntroStyles = () => {
		heroWordmark.style.transform = '';
		heroUserRow.style.transform = '';
		for (const el of heroSecondaryEls) {
			el.style.opacity = '';
			el.style.transform = '';
		}
	};

	const applyTimeline = (p: number, now: number) => {
		const col = sampleColorState(p);
		activeOrbs = col.orbs;
		activeLightMix = col.light;
		const [br, bg, bb] = col.bg.map(Math.round);
		const [fr, fg, fb] = col.fg.map(Math.round);
		const [ar, ag, ab] = col.accent.map(Math.round);
		const [afr, afg, afb] = col.accentFg.map(Math.round);

		overlay.style.setProperty('--rc-bg-base', `rgb(${br}, ${bg}, ${bb})`);
		overlay.style.setProperty('--rc-fg-primary', `rgb(${fr}, ${fg}, ${fb})`);
		overlay.style.setProperty('--rc-fg-muted', `rgba(${fr}, ${fg}, ${fb}, 0.74)`);
		overlay.style.setProperty('--rc-surface', col.light > 0.5 ? `rgba(${fr}, ${fg}, ${fb}, 0.055)` : 'rgba(238, 212, 252, 0.085)');
		overlay.style.setProperty('--rc-surface-strong', col.light > 0.5 ? `rgba(${fr}, ${fg}, ${fb}, 0.11)` : 'rgba(238, 212, 252, 0.15)');
		overlay.style.setProperty('--rc-hairline', col.light > 0.5 ? `rgba(${fr}, ${fg}, ${fb}, 0.14)` : 'rgba(238, 212, 252, 0.18)');
		overlay.style.setProperty('--rc-accent', `rgb(${ar}, ${ag}, ${ab})`);
		overlay.style.setProperty('--rc-accent-fg', `rgb(${afr}, ${afg}, ${afb})`);
		overlay.style.setProperty('--rc-logo-filter', `brightness(${lerp(1, 0.32, col.light).toFixed(2)}) saturate(${lerp(1, 1.45, col.light).toFixed(2)})`);

		railFill.style.transform = `scaleY(${clamp01(p).toFixed(4)})`;
		readoutLabel.textContent = p < 0.08 ? `Pari Cafe ${year}` : col.label;
		readoutPct.textContent = `${Math.round(p * 100)}%`;

		const totalScrollable = Math.max(1, overlay.scrollHeight - overlay.clientHeight);
		progressBar.style.transform = `scaleX(${clamp01(overlay.scrollTop / totalScrollable).toFixed(4)})`;

		let bestStop = railStops[0];
		let bestDiff = 999;
		for (const stop of railStops) {
			const d = Math.abs(Number(stop.dataset.p) - p);
			if (d < bestDiff) {
				bestDiff = d;
				bestStop = stop;
			}
		}
		railStops.forEach((s) => s.classList.toggle('active', s === bestStop));

		const a3 = band(p, 0.315, 0.36, 0.435, 0.475);
		const a3In = range(p, 0.315, 0.365);
		const a3Out = range(p, 0.435, 0.475);
		const a3Y = (1 - a3In) * 44 - a3Out * 44;

		const a5a = band(p, 0.69, 0.72, 0.76, 0.79);
		const a5aIn = range(p, 0.69, 0.725);
		const a5aOut = range(p, 0.76, 0.79);
		const a5aY = (1 - a5aIn) * 40 - a5aOut * 40;

		const w = overlay.clientWidth;
		const h = overlay.clientHeight;
		const logoFrames: LogoFrame[] = [
			{ p: 0.00, x: 0, y: -h * 0.24, s: 0.98, r: 0, o: 1, ring: 1 },
			{ p: 0.10, x: 0, y: -h * 0.26, s: 1.08, r: 42, o: 0.85, ring: 0.2 },
			{ p: 0.18, x: w * 0.34, y: h * 0.24, s: 2.35, r: 120, o: 0.1, ring: 0 },
			{ p: 0.29, x: w * 0.32, y: h * 0.2, s: 2.2, r: 165, o: 0.1, ring: 0 },
			{ p: 0.34, x: anchors.polarX, y: anchors.polarY + a3Y, s: anchors.polarScale, r: 220, o: 0.96, ring: 0 },
			{ p: 0.45, x: anchors.polarX, y: anchors.polarY + a3Y, s: anchors.polarScale, r: 295, o: 0.96, ring: 0 },
			{ p: 0.52, x: w * 0.3, y: -h * 0.22, s: 1.85, r: 340, o: 0.11, ring: 0 },
			{ p: 0.64, x: -w * 0.32, y: h * 0.22, s: 1.9, r: 380, o: 0.1, ring: 0 },
			{ p: 0.71, x: anchors.orbitX, y: anchors.orbitY + a5aY, s: anchors.orbitScale, r: 420, o: 0.96, ring: 0 },
			{ p: 0.78, x: anchors.orbitX, y: anchors.orbitY + a5aY, s: anchors.orbitScale, r: 475, o: 0.96, ring: 0 },
			{ p: 0.85, x: 0, y: 0, s: 2.5, r: 530, o: 0.08, ring: 0 },
			{ p: 1.00, x: 0, y: -h * 0.04, s: 2.8, r: 590, o: 0.09, ring: 0 },
		];
		const lf = sampleTrack(p, logoFrames);
		const idleSpin = isReducedMotion ? 0 : (ringBaseDeg + (now - ringEpochMs) * RING_DEG_PER_MS) % 360;
		let logoX = lf.x;
		let logoY = lf.y;
		let logoS = lf.s;
		let heroWordmarkFlipTransform = '';
		let heroUserFlipTransform = '';

		if (flipIntro) {
			const introRaw = clamp01((now - flipIntro.startMs) / flipIntro.durationMs);
			if (introRaw >= 1) {
				flipIntro = null;
				clearFlipIntroStyles();
			} else {
				const ease = 1 - Math.pow(1 - introRaw, 4.2);
				const rem = 1 - ease;
				logoX += flipIntro.logoDx * rem;
				logoY += flipIntro.logoDy * rem;
				logoS *= lerp(flipIntro.logoScaleFrom, 1, ease);
				const tScale = lerp(flipIntro.titleScaleFrom, 1, ease);
				heroWordmarkFlipTransform = `translate3d(${(flipIntro.titleDx * rem).toFixed(1)}px, ${(flipIntro.titleDy * rem).toFixed(1)}px, 0) scale(${tScale.toFixed(4)})`;
				const uScale = lerp(flipIntro.userScaleFrom, 1, ease);
				heroUserFlipTransform = `translate3d(${(flipIntro.userDx * rem).toFixed(1)}px, ${(flipIntro.userDy * rem).toFixed(1)}px, 0) scale(${uScale.toFixed(4)})`;
				const secAlpha = smoothstep(clamp01((introRaw - 0.24) / 0.76));
				const secY = (1 - secAlpha) * 16;
				for (const el of heroSecondaryEls) {
					el.style.opacity = secAlpha.toFixed(3);
					el.style.transform = `translate3d(0, ${secY.toFixed(1)}px, 0)`;
				}
			}
		}

		logoActor.style.opacity = lf.o.toFixed(3);
		logoActor.style.transform = `translate3d(${logoX.toFixed(1)}px, ${logoY.toFixed(1)}px, 0) scale(${logoS.toFixed(3)}) rotate(${lf.r.toFixed(1)}deg)`;
		logoRing.style.opacity = lf.ring.toFixed(3);
		logoRing.style.transform = `rotate(${idleSpin.toFixed(1)}deg)`;
		logoHalo.style.opacity = lf.o > 0.5 ? '0.9' : '0.2';

		// Act 1
		const a1 = 1 - range(p, 0.04, 0.125);
		const a1Push = range(p, 0.00, 0.125);
		setLayerVis(actHero, a1, -a1Push * 65, 1 + a1Push * 0.14);
		heroWordmark.style.letterSpacing = `${(-0.045 + a1Push * 0.06).toFixed(4)}em`;
		if (heroWordmarkFlipTransform) {
			heroWordmark.style.transform = heroWordmarkFlipTransform;
		}
		if (heroUserFlipTransform) {
			heroUserRow.style.transform = heroUserFlipTransform;
		}

		// Act 2
		const a2 = band(p, 0.13, 0.175, 0.265, 0.305);
		const a2In = range(p, 0.13, 0.18);
		const a2Out = range(p, 0.265, 0.305);
		setLayerVis(actOverview, a2, (1 - a2In) * 46 - a2Out * 46, 0.96 + a2In * 0.04 - a2Out * 0.04);
		if (a2 > 0.01) {
			ovCountEl.textContent = Math.round(totalOverviewTarget * range(p, 0.14, 0.235)).toLocaleString();
			monthPillars.forEach((pillar, idx) => {
				pillar.style.transform = `scaleY(${range(p, 0.145 + idx * 0.005, 0.20 + idx * 0.005).toFixed(3)})`;
			});
			segEls.forEach((seg, idx) => {
				seg.style.transform = `scaleX(${range(p, 0.15 + idx * 0.012, 0.22 + idx * 0.012).toFixed(3)})`;
			});
			ovRingArc.style.strokeDashoffset = (188.5 - 150 * range(p, 0.16, 0.24)).toFixed(1);
		}

		// Act 3
		setLayerVis(actRhythm, a3, a3Y, 1);
		if (a3 > 0.01) {
			polarSvg.style.transform = `rotate(${lerp(-22, 16, rangeLin(p, 0.32, 0.47)).toFixed(1)}deg)`;
			polarRays.forEach((line, hr) => {
				const rayP = range(p, 0.32 + hr * 0.0026, 0.365 + hr * 0.0026);
				const ang = Number(line.dataset.ang);
				const len = Number(line.dataset.len) * rayP;
				const x1 = 180 + Math.cos(ang) * 76;
				const y1 = 180 + Math.sin(ang) * 76;
				line.setAttribute('x2', (x1 + Math.cos(ang) * len).toFixed(1));
				line.setAttribute('y2', (y1 + Math.sin(ang) * len).toFixed(1));
			});
			const litCount = Math.round(rh.longestStreakDays * range(p, 0.33, 0.425));
			streakNumEl.textContent = `${litCount} 天`;
			streakCells.forEach((cell, i) => cell.classList.toggle('lit', i < Math.min(12, litCount)));
		}

		// Act 4A
		const a4a = band(p, 0.48, 0.51, 0.55, 0.58);
		setLayerVis(actReactions, a4a, 0, 1);
		if (a4a > 0.01) {
			const travel = rangeLin(p, 0.48, 0.58);
			reactNumEl.textContent = Math.round(reactTotalTarget * range(p, 0.485, 0.53)).toLocaleString();
			reactCopyEl.style.transform = `translate3d(0, ${lerp(24, -24, travel).toFixed(1)}px, 0)`;
			floatingOrbEls.forEach((orb, idx) => {
				const cfg = ORB_CONFIGS[idx] ?? ORB_CONFIGS[0];
				const yMove = lerp(135 * cfg.speed, -145 * cfg.speed, travel);
				const xMove = cfg.drift * (travel - 0.5) * 2;
				const sc = 0.72 + Math.sin(travel * Math.PI) * 0.36;
				orb.style.transform = `translate3d(${xMove.toFixed(1)}px, ${yMove.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;
			});
		}

		// Act 4B
		const a4b = band(p, 0.585, 0.615, 0.655, 0.685);
		setLayerVis(actHighlight, a4b, 0, 1);
		if (a4b > 0.01) {
			const enter = range(p, 0.585, 0.62);
			const exit = range(p, 0.655, 0.685);
			highlightWrap.style.transform = `rotateX(${(lerp(24, 0, enter) - exit * 16).toFixed(1)}deg) translate3d(0, ${(lerp(70, 0, enter) - exit * 60).toFixed(1)}px, 0) scale(${(lerp(0.86, 1, enter) - exit * 0.06).toFixed(3)})`;
		}

		// Act 5A (5-axis social orbit)
		setLayerVis(actSocial, a5a, a5aY, 1);
		if (a5a > 0.01) {
			const spinBase = p * 12 + (isReducedMotion ? 0 : now * 0.00018);
			layoutOrbitNodes(spinBase);
		}

		// Act 5B
		const a5b = band(p, 0.80, 0.825, 0.86, 0.885);
		setLayerVis(actTags, a5b, 0, 1);
		if (a5b > 0.01) {
			const shift = lerp(14, -14, rangeLin(p, 0.80, 0.89));
			kRow1.style.transform = `translate3d(${shift.toFixed(2)}vw, 0, 0)`;
			kRow2.style.transform = `translate3d(${(-shift).toFixed(2)}vw, 0, 0)`;
		}

		// Act 6
		const a6 = range(p, 0.895, 0.935);
		setLayerVis(actPersona, a6, (1 - a6) * 40, 1);
		if (a6 > 0.01) {
			const flip = range(p, 0.895, 0.945);
			personaCard.style.transform = `perspective(1100px) rotateY(${lerp(-28, 0, flip).toFixed(1)}deg) scale(${lerp(0.84, 1, flip).toFixed(3)})`;
			achEls.forEach((ach, idx) => {
				const ap = range(p, 0.90 + idx * 0.01, 0.928 + idx * 0.01);
				ach.style.opacity = ap.toFixed(3);
				ach.style.transform = `translate3d(${((1 - ap) * 28).toFixed(1)}px, 0, 0)`;
			});
			if (p > 0.93 && !personaPopped) {
				personaPopped = true;
				burstConfetti(overlay.clientWidth * 0.36, overlay.clientHeight * 0.44);
			}
		}
	};

	let glideRafId = 0;
	const cancelGlide = () => {
		if (glideRafId) {
			window.cancelAnimationFrame(glideRafId);
			glideRafId = 0;
		}
	};

	const smoothGlideToProgress = (targetP: number, durationMs = 1350) => {
		cancelGlide();
		const maxTrack = Math.max(1, scrollTrack.offsetHeight - overlay.clientHeight);
		const targetTop = Math.round(targetP * maxTrack);
		if (isReducedMotion) {
			overlay.scrollTop = targetTop;
			return;
		}
		const startTop = overlay.scrollTop;
		const distance = targetTop - startTop;
		if (Math.abs(distance) < 2) return;

		const startMs = performance.now();
		const step = (now: number) => {
			if (disposed || glideRafId === 0) return;
			const t = clamp01((now - startMs) / durationMs);
			const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
			overlay.scrollTop = startTop + distance * ease;
			if (t < 1) {
				glideRafId = window.requestAnimationFrame(step);
			} else {
				glideRafId = 0;
				overlay.scrollTop = targetTop;
			}
		};
		glideRafId = window.requestAnimationFrame(step);
	};

	const scrollToProgress = (targetP: number) => {
		cancelGlide();
		if (targetP > 1) {
			posterSection.scrollIntoView({ behavior: isReducedMotion ? 'auto' : 'smooth' });
			return;
		}
		const maxTrack = Math.max(1, scrollTrack.offsetHeight - overlay.clientHeight);
		overlay.scrollTo({ top: Math.round(targetP * maxTrack), behavior: isReducedMotion ? 'auto' : 'smooth' });
	};

	// Bind Interactions
	q<HTMLButtonElement>('[data-rc-glide]').addEventListener('click', (ev) => {
		const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
		burstConfetti(r.left + r.width / 2, r.top + r.height / 2);
		smoothGlideToProgress(0.235, 1350);
	});

	railStops.forEach((btn) => {
		btn.addEventListener('click', () => scrollToProgress(Number(btn.dataset.p)));
	});

	let exiting = false;
	let exitTimer = 0;
	const animateOut = (done: () => void) => {
		if (exiting) return;
		exiting = true;
		if (isReducedMotion) {
			done();
			return;
		}
		overlay.classList.add('pari-recap-overlay--leaving');
		exitTimer = window.setTimeout(() => {
			done();
		}, 220);
	};

	const triggerExit = () => {
		animateOut(() => options.onExit());
	};

	qAll<HTMLButtonElement>('[data-rc-exit]').forEach((btn) => {
		btn.addEventListener('click', () => triggerExit());
	});

	q<HTMLInputElement>('[data-anon-toggle]').addEventListener('change', (ev) => {
		state.anonFriends = (ev.target as HTMLInputElement).checked;
		renderSocial();
		renderPosterStage();
	});

	qAll<HTMLButtonElement>('[data-poster-mod]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const mod = btn.dataset.posterMod as keyof RecapPosterModules | undefined;
			if (!mod) return;
			state.posterModules[mod] = !state.posterModules[mod];
			btn.classList.toggle('active', state.posterModules[mod]);
			btn.setAttribute('aria-pressed', state.posterModules[mod] ? 'true' : 'false');
			renderPosterStage();
		});
	});

	qAll<HTMLButtonElement>('[data-ratio]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.ratio = (btn.dataset.ratio as RecapRatio) || 'portrait';
			qAll<HTMLButtonElement>('[data-ratio]').forEach((b) => b.classList.toggle('active', b === btn));
			renderPosterStage();
		});
	});

	qAll<HTMLButtonElement>('[data-skin]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.skin = (btn.dataset.skin as RecapSkin) || 'lavender';
			qAll<HTMLButtonElement>('[data-skin]').forEach((b) => b.classList.toggle('active', b === btn));
			posterSection.dataset.posterSkin = state.skin;
			renderPosterStage();
		});
	});

	qAll<HTMLButtonElement>('[data-quote]').forEach((btn) => {
		btn.addEventListener('click', () => {
			state.posterQuote = btn.dataset.quote === 'none' ? 'none' : (Number(btn.dataset.quote) as 0 | 1 | 2);
			syncQuoteButtons();
			renderPosterStage();
		});
	});

	const downloadBtn = q<HTMLButtonElement>('[data-rc-download]');
	let downloading = false;
	downloadBtn.addEventListener('click', async () => {
		if (downloading) return;
		downloading = true;
		downloadBtn.disabled = true;
		try {
			await waitPosterAssets();
			const canvas = renderRecapPosterCanvas(data, {
				ratio: state.ratio,
				skin: state.skin,
				quoteChoice: state.posterQuote,
				modules: state.posterModules,
				anonFriends: state.anonFriends,
				logoImg: logoImgLoaded,
				avatarImg: avatarImgLoaded,
				partnerAvatarImgs,
			});
			const blob = await canvasToPngBlob(canvas);
			const url = URL.createObjectURL(blob);
			const a = window.document.createElement('a');
			a.download = `pari-cafe-${year}-${state.ratio}-${state.skin}.png`;
			a.href = url;
			a.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
			showToast(`已保存 ${canvas.width} × ${canvas.height} 高清纪念海报`);
		} catch {
			showToast('海报生成失败，请重试');
		} finally {
			downloading = false;
			downloadBtn.disabled = false;
		}
	});

	const shareBtn = q<HTMLButtonElement>('[data-rc-share]');
	shareBtn.addEventListener('click', async () => {
		if (state.sharing) return;
		state.sharing = true;
		shareBtn.disabled = true;
		const origLabel = shareBtn.textContent;
		shareBtn.textContent = '正在上传海报…';
		try {
			// Yield one frame so the button loading state paints immediately before canvas encoding
			await new Promise<void>((resolve) => { window.requestAnimationFrame(() => resolve()); });
			await waitPosterAssets();
			const cacheKey = [
				year,
				state.ratio,
				state.skin,
				String(state.posterQuote),
				state.posterModules.keywords ? 'k1' : 'k0',
				state.posterModules.radar ? 'r1' : 'r0',
				state.anonFriends ? 'a1' : 'a0',
			].join('|');
			const canvas = renderRecapPosterCanvas(data, {
				ratio: state.ratio,
				skin: state.skin,
				quoteChoice: state.posterQuote,
				modules: state.posterModules,
				anonFriends: state.anonFriends,
				logoImg: logoImgLoaded,
				avatarImg: avatarImgLoaded,
				partnerAvatarImgs,
			});
			const { blob, ext } = await canvasToShareBlob(canvas);
			await options.onShare({
				blob,
				filename: `pari-cafe-${year}-${state.ratio}.${ext}`,
				altText: buildPosterAltText(data),
				text: formatRecapShareText(year),
				cacheKey,
			});
		} catch {
			showToast('海报准备失败，请重试');
		} finally {
			state.sharing = false;
			shareBtn.disabled = false;
			shareBtn.textContent = origLabel;
		}
	});

	const onScroll = () => {
		if (isReducedMotion) return;
		smoothP = getRawProgress();
		applyTimeline(smoothP, performance.now());
	};
	overlay.addEventListener('scroll', onScroll, { passive: true });
	overlay.addEventListener('wheel', cancelGlide, { passive: true });
	overlay.addEventListener('touchstart', cancelGlide, { passive: true });

	const onPointerMove = (ev: PointerEvent) => {
		pointer.tx = ev.clientX / Math.max(1, overlay.clientWidth);
		pointer.ty = ev.clientY / Math.max(1, overlay.clientHeight);
	};
	overlay.addEventListener('pointermove', onPointerMove, { passive: true });

	const onKeyDown = (ev: KeyboardEvent) => {
		if (ev.key === 'Escape') {
			ev.preventDefault();
			triggerExit();
		}
	};
	window.addEventListener('keydown', onKeyDown);

	const applyStaticFinalState = () => {
		ovCountEl.textContent = totalOverviewTarget.toLocaleString();
		monthPillars.forEach((pillar) => { pillar.style.transform = 'scaleY(1)'; });
		segEls.forEach((seg) => { seg.style.transform = 'scaleX(1)'; });
		ovRingArc.style.strokeDashoffset = '38.5';

		polarSvg.style.transform = 'none';
		polarRays.forEach((line) => {
			const ang = Number(line.dataset.ang);
			const len = Number(line.dataset.len);
			const x1 = 180 + Math.cos(ang) * 76;
			const y1 = 180 + Math.sin(ang) * 76;
			line.setAttribute('x2', (x1 + Math.cos(ang) * len).toFixed(1));
			line.setAttribute('y2', (y1 + Math.sin(ang) * len).toFixed(1));
		});
		streakNumEl.textContent = `${rh.longestStreakDays} 天`;
		streakCells.forEach((cell, i) => cell.classList.toggle('lit', i < Math.min(12, rh.longestStreakDays)));

		reactNumEl.textContent = reactTotalTarget.toLocaleString();
		layoutOrbitNodes(0);
	};

	const onMotionChange = (ev: MediaQueryListEvent) => {
		isReducedMotion = ev.matches;
		if (isReducedMotion) {
			cancelGlide();
			applyStaticFinalState();
		}
	};
	reducedMotionQuery.addEventListener('change', onMotionChange);

	const ro = new ResizeObserver(() => {
		resizeCanvases();
		if (isReducedMotion) layoutOrbitNodes(0);
	});
	ro.observe(overlay);

	// Initial measurement, optional FLIP entrance from cover, & loop
	resizeCanvases();
	if (!isReducedMotion) {
		const now0 = performance.now();
		ringEpochMs = now0;
		applyTimeline(0, now0);
		if (hasFlipOrigin && options.transitionOrigin) {
			const originLogo = options.transitionOrigin.logoRect;
			const originTitle = options.transitionOrigin.titleRect;
			const originUser = options.transitionOrigin.userRect;
			const targetLogo = logoActor.getBoundingClientRect();
			const targetTitle = heroWordmark.getBoundingClientRect();
			const targetUser = heroUserRow.getBoundingClientRect();

			const logoDx = originLogo && targetLogo.width > 0
				? (originLogo.left + originLogo.width / 2) - (targetLogo.left + targetLogo.width / 2)
				: 0;
			const logoDy = originLogo && targetLogo.height > 0
				? (originLogo.top + originLogo.height / 2) - (targetLogo.top + targetLogo.height / 2)
				: 0;
			const logoScaleFrom = originLogo && targetLogo.width > 0
				? Math.max(0.45, Math.min(1.35, originLogo.width / targetLogo.width))
				: 0.82;

			const titleDx = originTitle && targetTitle.width > 0
				? (originTitle.left + originTitle.width / 2) - (targetTitle.left + targetTitle.width / 2)
				: 0;
			const titleDy = originTitle && targetTitle.height > 0
				? (originTitle.top + originTitle.height / 2) - (targetTitle.top + targetTitle.height / 2)
				: 0;
			const titleScaleFrom = originTitle && targetTitle.width > 0 && targetTitle.height > 0
				? Math.max(0.42, Math.min(1.2, Math.min(originTitle.width / targetTitle.width, originTitle.height / targetTitle.height)))
				: 0.72;

			const userDx = originUser && targetUser.width > 0
				? (originUser.left + originUser.width / 2) - (targetUser.left + targetUser.width / 2)
				: 0;
			const userDy = originUser && targetUser.height > 0
				? (originUser.top + originUser.height / 2) - (targetUser.top + targetUser.height / 2)
				: 0;
			const userScaleFrom = originUser && targetUser.width > 0 && targetUser.height > 0
				? Math.max(0.65, Math.min(1.15, Math.min(originUser.width / targetUser.width, originUser.height / targetUser.height)))
				: 0.9;

			flipIntro = {
				startMs: now0,
				durationMs: 680,
				logoDx,
				logoDy,
				logoScaleFrom,
				titleDx,
				titleDy,
				titleScaleFrom,
				userDx,
				userDy,
				userScaleFrom,
			};
			applyTimeline(0, now0);
		}
	} else {
		applyStaticFinalState();
	}

	let rafId = 0;
	let disposed = false;
	const tick = (now: number) => {
		if (disposed) return;
		if (!isReducedMotion) {
			smoothP = getRawProgress();
			applyTimeline(smoothP, now);
		}
		drawAmbient(now, smoothP);
		drawConfetti();
		rafId = window.requestAnimationFrame(tick);
	};
	rafId = window.requestAnimationFrame(tick);

	return {
		animateOut,
		destroy() {
			disposed = true;
			cancelGlide();
			window.cancelAnimationFrame(rafId);
			window.clearTimeout(toastTimer);
			window.clearTimeout(exitTimer);
			ro.disconnect();
			overlay.removeEventListener('scroll', onScroll);
			overlay.removeEventListener('wheel', cancelGlide);
			overlay.removeEventListener('touchstart', cancelGlide);
			overlay.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('keydown', onKeyDown);
			reducedMotionQuery.removeEventListener('change', onMotionChange);
			overlay.remove();
		},
	};
}
