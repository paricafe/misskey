/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	RECAP_MINI_RADAR_CORE_RATIO,
	RECAP_MINI_RADAR_RING_AVATAR_RATIOS,
	RECAP_ORBIT_RING_RADII,
	RECAP_ORBIT_SLOTS,
	RECAP_PERSONA_COPY,
	RECAP_POSTER_KEYWORD_LIMIT,
	RECAP_POSTER_QUOTE_MAX_CHARS,
} from './types.js';
import type { RecapData, RecapPosterModules, RecapQuoteChoice, RecapRatio, RecapSkin } from './types.js';

export type RenderPosterOptions = {
	ratio: RecapRatio;
	skin: RecapSkin;
	quoteChoice: RecapQuoteChoice;
	modules: RecapPosterModules;
	anonFriends?: boolean;
	logoImg?: HTMLImageElement | null;
	avatarImg?: HTMLImageElement | null;
	partnerAvatarImgs?: ReadonlyMap<string, HTMLImageElement | null>;
};

type PosterTheme = {
	bg1: string;
	bg2: string;
	fg: string;
	muted: string;
	accent: string;
	accentFg: string;
	card: string;
	pillBg: string;
	stroke: string;
	ringStroke: string;
	logoTint: string | null;
};

const POSTER_THEMES: Record<RecapSkin, PosterTheme> = {
	lavender: {
		bg1: '#2d1646',
		bg2: '#09070f',
		fg: '#f8f4fc',
		muted: 'rgba(248,244,252,0.72)',
		accent: '#e9c6fc',
		accentFg: '#180c24',
		card: 'rgba(255,255,255,0.075)',
		pillBg: 'rgba(233,198,252,0.14)',
		stroke: 'rgba(233,198,252,0.3)',
		ringStroke: 'rgba(233,198,252,0.28)',
		logoTint: null,
	},
	porcelain: {
		bg1: '#ffffff',
		bg2: '#f1eaf7',
		fg: '#141219',
		muted: 'rgba(20,18,25,0.68)',
		accent: '#7e3bad',
		accentFg: '#ffffff',
		card: 'rgba(20,18,25,0.045)',
		pillBg: 'rgba(126,59,173,0.1)',
		stroke: 'rgba(126,59,173,0.22)',
		ringStroke: 'rgba(126,59,173,0.24)',
		logoTint: '#7e3bad',
	},
	roast: {
		bg1: '#faf5ec',
		bg2: '#ece0cc',
		fg: '#211912',
		muted: 'rgba(33,25,18,0.68)',
		accent: '#7a4b1e',
		accentFg: '#ffffff',
		card: 'rgba(33,25,18,0.05)',
		pillBg: 'rgba(122,75,30,0.11)',
		stroke: 'rgba(122,75,30,0.24)',
		ringStroke: 'rgba(122,75,30,0.26)',
		logoTint: '#7a4b1e',
	},
};

export function loadCorsSafeImage(src: string | null | undefined): Promise<HTMLImageElement | null> {
	if (!src) return Promise.resolve(null);
	return new Promise((resolve) => {
		const img = new Image();
		img.crossOrigin = 'anonymous';
		img.onload = () => resolve(img);
		img.onerror = () => resolve(null);
		img.src = src;
	});
}

export function getRecapQuoteText(data: RecapData, choice: RecapQuoteChoice): string {
	if (choice === 'none') return '';
	const hl = data.highlights[choice];
	if (!hl) return '';
	return hl.text.replace(/:[a-zA-Z0-9_+-]+:/g, '').replace(/\s+/g, ' ').trim();
}

export function buildPosterAltText(data: RecapData): string {
	const persona = RECAP_PERSONA_COPY[data.persona.code];
	const primaryStat = data.isLowActivity
		? `来访 ${data.overview.loggedInDays} 天`
		: `年度笔迹 ${data.overview.totalNotes} 条`;
	return `${data.user.name}（${data.user.handle}）的 Pari Cafe ${data.year} 年度特调海报：${primaryStat}，收获 ${data.reactions.receivedTotal} 次反应，年度称号「${persona.title}」。`;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
	const cr = Math.min(r, w / 2, h / 2);
	ctx.beginPath();
	ctx.moveTo(x + cr, y);
	ctx.arcTo(x + w, y, x + w, y + h, cr);
	ctx.arcTo(x + w, y + h, x, y + h, cr);
	ctx.arcTo(x, y + h, x, y, cr);
	ctx.arcTo(x, y, x + w, y, cr);
	ctx.closePath();
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number, maxLines = 3): number {
	let line = '';
	let cy = y;
	let lineCount = 0;
	for (const ch of text) {
		const test = line + ch;
		if (ctx.measureText(test).width > maxW && line) {
			lineCount++;
			if (lineCount >= maxLines) {
				ctx.fillText(`${line.slice(0, -1)}…`, x, cy);
				return cy + lineH;
			}
			ctx.fillText(line, x, cy);
			line = ch;
			cy += lineH;
		} else {
			line = test;
		}
	}
	if (line) {
		ctx.fillText(line, x, cy);
		cy += lineH;
	}
	return cy;
}

function drawTintedLogo(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null | undefined, x: number, y: number, size: number, tint: string | null): void {
	if (!img || !img.complete || !img.naturalWidth) return;
	if (!tint) {
		ctx.drawImage(img, x, y, size, size);
		return;
	}
	const off = window.document.createElement('canvas');
	off.width = Math.max(1, Math.round(size));
	off.height = Math.max(1, Math.round(size));
	const octx = off.getContext('2d');
	if (!octx) return;
	octx.drawImage(img, 0, 0, off.width, off.height);
	octx.globalCompositeOperation = 'source-in';
	octx.fillStyle = tint;
	octx.fillRect(0, 0, off.width, off.height);
	ctx.drawImage(off, x, y, size, size);
}

function drawCircleAvatar(
	ctx: CanvasRenderingContext2D,
	img: HTMLImageElement | null | undefined,
	cx: number,
	cy: number,
	r: number,
	borderCol: string,
	lineWidth = 4,
	fallbackBg?: string,
	fallbackLabel?: string,
	fallbackFg?: string,
): void {
	ctx.save();
	ctx.beginPath();
	ctx.arc(cx, cy, r, 0, Math.PI * 2);
	ctx.clip();
	if (img && img.complete && img.naturalWidth > 0) {
		ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
	} else {
		ctx.fillStyle = fallbackBg ?? borderCol;
		ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
		if (fallbackLabel) {
			ctx.fillStyle = fallbackFg ?? '#ffffff';
			ctx.font = `700 ${Math.max(10, Math.round(r * 0.95))}px Lexend, system-ui, sans-serif`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(fallbackLabel, cx, cy + 1);
			ctx.textAlign = 'left';
			ctx.textBaseline = 'alphabetic';
		}
	}
	ctx.restore();
	ctx.strokeStyle = borderCol;
	ctx.lineWidth = lineWidth;
	ctx.beginPath();
	ctx.arc(cx, cy, r, 0, Math.PI * 2);
	ctx.stroke();
}

function drawMiniRadarCanvas(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	outerR: number,
	data: RecapData,
	opts: RenderPosterOptions,
	theme: PosterTheme,
): void {
	// Soft center glow
	const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, outerR * 0.6);
	glow.addColorStop(0, theme.pillBg);
	glow.addColorStop(1, 'rgba(0,0,0,0)');
	ctx.fillStyle = glow;
	ctx.beginPath();
	ctx.arc(cx, cy, outerR * 0.6, 0, Math.PI * 2);
	ctx.fill();

	// 5 concentric dashed rings
	ctx.save();
	ctx.strokeStyle = theme.ringStroke;
	ctx.lineWidth = 1.6;
	ctx.setLineDash([4, 5]);
	for (const ratio of RECAP_ORBIT_RING_RADII) {
		ctx.beginPath();
		ctx.arc(cx, cy, outerR * ratio, 0, Math.PI * 2);
		ctx.stroke();
	}
	ctx.restore();

	// Center user avatar (compact core so ring-1 partner avatars have breathing room)
	const coreR = Math.max(8, outerR * RECAP_MINI_RADAR_CORE_RATIO);
	drawCircleAvatar(
		ctx,
		opts.avatarImg,
		cx,
		cy,
		coreR,
		theme.accent,
		2.2,
		theme.pillBg,
		data.user.name.slice(0, 1).toUpperCase() || '✦',
		theme.accent,
	);

	// 16 partner nodes across 5 rings (defensively exclude self)
	const partners = data.social.topPartners.filter((p) => p.id !== data.user.id).slice(0, RECAP_ORBIT_SLOTS.length);
	partners.forEach((partner, idx) => {
		const slot = RECAP_ORBIT_SLOTS[idx];
		if (!slot) return;
		const dist = outerR * slot.radiusRatio;
		const nx = cx + Math.cos(slot.angle) * dist;
		const ny = cy + Math.sin(slot.angle) * dist;
		const r = Math.max(7, outerR * (RECAP_MINI_RADAR_RING_AVATAR_RATIOS[slot.ring] ?? 0.069));
		const img = opts.anonFriends ? null : (opts.partnerAvatarImgs?.get(partner.id) ?? null);
		const label = opts.anonFriends ? '✦' : (partner.name.slice(0, 1).toUpperCase() || '✦');
		drawCircleAvatar(
			ctx,
			img,
			nx,
			ny,
			r,
			slot.ring <= 1 ? theme.accent : theme.stroke,
			slot.ring === 0 ? 3 : 2,
			theme.pillBg,
			label,
			theme.accent,
		);
	});
}

function drawKeywordPillsCanvas(
	ctx: CanvasRenderingContext2D,
	keywords: { word: string; df: number }[],
	x: number,
	y: number,
	maxW: number,
	theme: PosterTheme,
	maxRows: number,
	fontSize: number,
	pillH: number,
): number {
	const padX = Math.round(fontSize * 0.82);
	const gapX = 14;
	const gapY = 14;
	let cx = x;
	let cy = y;
	let row = 0;

	ctx.font = `700 ${fontSize}px Lexend, system-ui, sans-serif`;
	for (let i = 0; i < keywords.length; i++) {
		const kw = keywords[i];
		if (!kw) continue;
		const label = `# ${kw.word}`;
		const textW = ctx.measureText(label).width;
		const pillW = Math.min(maxW, textW + padX * 2);
		if (cx > x && cx + pillW > x + maxW) {
			row++;
			if (row >= maxRows) break;
			cx = x;
			cy += pillH + gapY;
		}
		ctx.fillStyle = i === 0 ? theme.accent : theme.pillBg;
		ctx.strokeStyle = i === 0 ? theme.accent : theme.stroke;
		ctx.lineWidth = 1.5;
		roundRectPath(ctx, cx, cy, pillW, pillH, pillH / 2);
		ctx.fill();
		ctx.stroke();

		ctx.fillStyle = i === 0 ? theme.accentFg : theme.fg;
		ctx.textBaseline = 'middle';
		ctx.fillText(label, cx + padX, cy + pillH / 2 + 1, pillW - padX * 2);
		ctx.textBaseline = 'alphabetic';
		cx += pillW + gapX;
	}
	return cy + pillH;
}

function drawMetricHeart(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
	const s = size / 2;
	ctx.save();
	ctx.fillStyle = color;
	ctx.beginPath();
	ctx.moveTo(cx, cy + s * 0.82);
	ctx.bezierCurveTo(cx - s * 1.12, cy + s * 0.14, cx - s * 1.06, cy - s * 0.78, cx - s * 0.44, cy - s * 0.78);
	ctx.bezierCurveTo(cx - s * 0.12, cy - s * 0.78, cx, cy - s * 0.46, cx, cy - s * 0.32);
	ctx.bezierCurveTo(cx, cy - s * 0.46, cx + s * 0.12, cy - s * 0.78, cx + s * 0.44, cy - s * 0.78);
	ctx.bezierCurveTo(cx + s * 1.06, cy - s * 0.78, cx + s * 1.12, cy + s * 0.14, cx, cy + s * 0.82);
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}

function drawMetricRenote(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
	const s = size / 2;
	ctx.save();
	ctx.strokeStyle = color;
	ctx.lineWidth = Math.max(1.8, size * 0.115);
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';

	// Top path going right
	ctx.beginPath();
	ctx.moveTo(cx - s * 0.82, cy - s * 0.08);
	ctx.lineTo(cx - s * 0.82, cy - s * 0.42);
	ctx.quadraticCurveTo(cx - s * 0.82, cy - s * 0.68, cx - s * 0.54, cy - s * 0.68);
	ctx.lineTo(cx + s * 0.68, cy - s * 0.68);
	ctx.stroke();

	ctx.beginPath();
	ctx.moveTo(cx + s * 0.40, cy - s * 0.96);
	ctx.lineTo(cx + s * 0.72, cy - s * 0.68);
	ctx.lineTo(cx + s * 0.40, cy - s * 0.40);
	ctx.stroke();

	// Bottom path going left
	ctx.beginPath();
	ctx.moveTo(cx + s * 0.82, cy + s * 0.08);
	ctx.lineTo(cx + s * 0.82, cy + s * 0.42);
	ctx.quadraticCurveTo(cx + s * 0.82, cy + s * 0.68, cx + s * 0.54, cy + s * 0.68);
	ctx.lineTo(cx - s * 0.68, cy + s * 0.68);
	ctx.stroke();

	ctx.beginPath();
	ctx.moveTo(cx - s * 0.40, cy + s * 0.40);
	ctx.lineTo(cx - s * 0.72, cy + s * 0.68);
	ctx.lineTo(cx - s * 0.40, cy + s * 0.96);
	ctx.stroke();
	ctx.restore();
}

function drawMetricReply(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
	const s = size / 2;
	ctx.save();
	ctx.strokeStyle = color;
	ctx.lineWidth = Math.max(1.8, size * 0.115);
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';

	ctx.beginPath();
	ctx.moveTo(cx - s * 0.68, cy + s * 0.78);
	ctx.lineTo(cx - s * 0.56, cy + s * 0.34);
	ctx.bezierCurveTo(cx - s * 0.98, cy + s * 0.12, cx - s * 0.94, cy - s * 0.74, cx, cy - s * 0.74);
	ctx.bezierCurveTo(cx + s * 0.94, cy - s * 0.74, cx + s * 0.98, cy + s * 0.48, cx, cy + s * 0.48);
	ctx.quadraticCurveTo(cx - s * 0.22, cy + s * 0.48, cx - s * 0.36, cy + s * 0.44);
	ctx.closePath();
	ctx.stroke();
	ctx.restore();
}

function drawHighlightQuoteCard(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	cleanQ: string,
	metrics: { reactionsCount: number; renoteCount: number; repliesCount: number },
	theme: PosterTheme,
	isPortrait: boolean,
): void {
	const radius = isPortrait ? 28 : 24;
	const footerH = isPortrait ? 58 : 50;
	const showTitle = isPortrait || h >= 202;

	ctx.save();
	ctx.fillStyle = theme.card;
	ctx.strokeStyle = theme.stroke;
	ctx.lineWidth = isPortrait ? 2 : 1.8;
	roundRectPath(ctx, x, y, w, h, radius);
	ctx.fill();
	ctx.stroke();
	ctx.clip();

	// Large decorative serif double quotation marks
	const openQuoteSize = isPortrait ? 140 : 116;
	const closeQuoteSize = isPortrait ? 116 : 94;
	ctx.save();
	ctx.fillStyle = theme.accent;
	ctx.globalAlpha = 0.24;
	ctx.font = `700 ${openQuoteSize}px Georgia, "Songti SC", "Noto Serif SC", "Times New Roman", serif`;
	ctx.fillText('“', x + (isPortrait ? 16 : 14), y + (isPortrait ? 142 : 118));

	ctx.globalAlpha = 0.16;
	ctx.textAlign = 'right';
	ctx.font = `700 ${closeQuoteSize}px Georgia, "Songti SC", "Noto Serif SC", "Times New Roman", serif`;
	ctx.fillText('”', x + w - (isPortrait ? 18 : 16), y + h - footerH + (isPortrait ? 44 : 36));
	ctx.textAlign = 'left';
	ctx.restore();

	const textX = x + (isPortrait ? 92 : 76);
	const textMaxW = w - (isPortrait ? 92 + 56 : 76 + 48);

	if (showTitle) {
		ctx.fillStyle = theme.accent;
		ctx.font = `700 ${isPortrait ? 21 : 19}px Lexend, system-ui, sans-serif`;
		ctx.fillText('年度高光瞬间', textX, y + (isPortrait ? 44 : 38));
	}

	const maxChars = RECAP_POSTER_QUOTE_MAX_CHARS[isPortrait ? 'portrait' : 'square'];
	const bodyText = cleanQ.length > maxChars ? `${cleanQ.slice(0, maxChars)}…` : cleanQ;
	const bodyFontSize = isPortrait ? 29 : 26;
	const bodyLineH = isPortrait ? 44 : 38;
	const bodyY = showTitle ? y + (isPortrait ? 90 : 76) : y + 52;
	const availBodyH = (y + h - footerH - 12) - (bodyY - bodyFontSize);
	const maxLines = Math.max(2, Math.min(3, Math.floor(availBodyH / bodyLineH)));

	ctx.fillStyle = theme.fg;
	ctx.font = `500 ${bodyFontSize}px Lexend, system-ui, sans-serif`;
	wrapCanvasText(ctx, bodyText, textX, bodyY, textMaxW, bodyLineH, maxLines);

	// Subtle divider above engagement metrics
	const divY = y + h - footerH;
	ctx.save();
	ctx.strokeStyle = theme.stroke;
	ctx.globalAlpha = 0.55;
	ctx.lineWidth = 1.2;
	ctx.beginPath();
	ctx.moveTo(x + (isPortrait ? 32 : 28), divY);
	ctx.lineTo(x + w - (isPortrait ? 32 : 28), divY);
	ctx.stroke();
	ctx.restore();

	// Engagement metrics row: reactions (likes), renotes, replies
	const metricCy = divY + footerH / 2;
	const iconSize = isPortrait ? 19 : 17;
	const metricFontSize = isPortrait ? 22 : 20;
	const iconGap = isPortrait ? 10 : 8;
	const itemGap = isPortrait ? 34 : 28;
	let mx = x + (isPortrait ? 36 : 30);

	const items: {
		drawIcon: (c: CanvasRenderingContext2D, cx: number, cy: number, s: number, col: string) => void;
		color: string;
		value: string;
	}[] = [
		{ drawIcon: drawMetricHeart, color: theme.accent, value: metrics.reactionsCount.toLocaleString() },
		{ drawIcon: drawMetricRenote, color: theme.muted, value: metrics.renoteCount.toLocaleString() },
		{ drawIcon: drawMetricReply, color: theme.muted, value: metrics.repliesCount.toLocaleString() },
	];

	ctx.font = `600 ${metricFontSize}px Lexend, system-ui, sans-serif`;
	ctx.textBaseline = 'middle';
	for (const item of items) {
		item.drawIcon(ctx, mx + iconSize / 2, metricCy, iconSize, item.color);
		mx += iconSize + iconGap;
		ctx.fillStyle = theme.muted;
		ctx.fillText(item.value, mx, metricCy + 1);
		mx += ctx.measureText(item.value).width + itemGap;
	}
	ctx.textBaseline = 'alphabetic';

	ctx.restore();
}

export function renderRecapPosterCanvas(data: RecapData, opts: RenderPosterOptions): HTMLCanvasElement {
	const isPortrait = opts.ratio === 'portrait';
	const W = isPortrait ? 1080 : 1200;
	const H = isPortrait ? 1920 : 1200;
	const canvas = window.document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Failed to acquire 2D canvas context');

	const t = POSTER_THEMES[opts.skin];
	const grad = ctx.createLinearGradient(0, 0, W, H);
	grad.addColorStop(0, t.bg1);
	grad.addColorStop(1, t.bg2);
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, W, H);

	ctx.save();
	ctx.globalAlpha = 0.075;
	drawTintedLogo(ctx, opts.logoImg, W - 440, H - 440, 500, t.logoTint);
	ctx.restore();

	const persona = RECAP_PERSONA_COPY[data.persona.code];
	const firstStat: [string, string] = data.isLowActivity
		? [`${data.overview.loggedInDays} 天`, `${data.year} 来访陪伴`]
		: [String(data.overview.totalNotes), `${data.year} 年度笔迹`];
	const secondStat: [string, string] = data.reactions.receivedTotal > 0
		? [data.reactions.receivedTotal.toLocaleString(), '收获暖心反应']
		: [data.reactions.sentTotal.toLocaleString(), '送出暖心反应'];
	const followersLabel = data.social.followersDelta >= 0 ? `+${data.social.followersDelta}` : String(data.social.followersDelta);
	const stats: [string, string][] = [
		firstStat,
		secondStat,
		[followersLabel, '年度粉丝变化'],
		[`${data.companionDays} 天`, '与 Pari Cafe 相伴'],
	];

	const selectedHighlight = opts.quoteChoice === 'none' ? null : (data.highlights[opts.quoteChoice] ?? null);
	const cleanQ = getRecapQuoteText(data, opts.quoteChoice);
	const hasQuote = Boolean(cleanQ && selectedHighlight);
	const showKeywords = opts.modules.keywords && data.keywords.length > 0;
	const filteredPartners = data.social.topPartners.filter((p) => p.id !== data.user.id);
	const showRadar = opts.modules.radar && filteredPartners.length > 0;
	const extrasCount = (hasQuote ? 1 : 0) + (showKeywords ? 1 : 0) + (showRadar ? 1 : 0);

	const pad = isPortrait ? 84 : 72;
	const footerLineY = H - pad - 72;

	if (isPortrait) {
		drawTintedLogo(ctx, opts.logoImg, pad, pad - 10, 68, t.logoTint);
		ctx.fillStyle = t.accent;
		ctx.font = '800 36px Lexend, system-ui, sans-serif';
		ctx.fillText(`Pari Cafe ${data.year}`, pad + 84, pad + 36);

		drawCircleAvatar(ctx, opts.avatarImg, pad + 40, pad + 138, 40, t.accent, 3.5, t.pillBg, data.user.name.slice(0, 1), t.accent);
		const userTextX = pad + 98;
		ctx.fillStyle = t.fg;
		ctx.font = '700 32px Lexend, system-ui, sans-serif';
		ctx.fillText(data.user.name.slice(0, 24), userTextX, pad + 132);
		ctx.fillStyle = t.muted;
		ctx.font = '500 24px Lexend, system-ui, sans-serif';
		ctx.fillText(data.user.handle, userTextX, pad + 168);

		ctx.fillStyle = t.fg;
		ctx.font = '800 66px Lexend, system-ui, sans-serif';
		ctx.fillText(persona.title, pad, pad + 272);

		const gridY = 412;
		const gap = 24;
		const cw = (W - pad * 2 - gap) / 2;
		const ch = extrasCount >= 3 ? 176 : extrasCount === 2 ? 196 : 228;

		stats.forEach(([val, lbl], i) => {
			const x = pad + (i % 2) * (cw + gap);
			const y = gridY + Math.floor(i / 2) * (ch + gap);
			ctx.fillStyle = t.card;
			ctx.strokeStyle = t.stroke;
			ctx.lineWidth = 2;
			roundRectPath(ctx, x, y, cw, ch, 26);
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = i === 0 ? t.accent : t.fg;
			ctx.font = `800 ${extrasCount >= 3 ? 52 : 58}px Lexend, system-ui, sans-serif`;
			ctx.fillText(val, x + 32, y + Math.round(ch * 0.48));
			ctx.fillStyle = t.muted;
			ctx.font = '500 24px Lexend, system-ui, sans-serif';
			ctx.fillText(lbl, x + 32, y + Math.round(ch * 0.76));
		});

		let curY = gridY + (ch + gap) * 2 + 12;

		if (showRadar) {
			const radarCardH = extrasCount >= 3 ? 344 : 390;
			ctx.fillStyle = t.card;
			ctx.strokeStyle = t.stroke;
			ctx.lineWidth = 2;
			roundRectPath(ctx, pad, curY, W - pad * 2, radarCardH, 28);
			ctx.fill();
			ctx.stroke();

			const radarR = Math.round((radarCardH - 44) / 2);
			const radarCx = pad + radarR + 34;
			const radarCy = curY + radarCardH / 2;
			drawMiniRadarCanvas(ctx, radarCx, radarCy, radarR, data, opts, t);

			const infoX = radarCx + radarR + 40;
			const infoMaxW = W - pad - infoX - 28;
			ctx.fillStyle = t.accent;
			ctx.font = '700 24px Lexend, system-ui, sans-serif';
			ctx.fillText('馆内星轨', infoX, curY + 74);

			ctx.fillStyle = t.fg;
			ctx.font = '800 34px Lexend, system-ui, sans-serif';
			ctx.fillText(`${filteredPartners.length} 位同频微光`, infoX, curY + 124);

			ctx.fillStyle = t.muted;
			ctx.font = '500 24px Lexend, system-ui, sans-serif';
			if (opts.anonFriends) {
				ctx.fillText('已开启好友隐私隐藏', infoX, curY + 178);
			} else {
				const topThree = filteredPartners.slice(0, 3);
				topThree.forEach((p, idx) => {
					ctx.fillStyle = idx === 0 ? t.fg : t.muted;
					ctx.font = `${idx === 0 ? 700 : 500} 24px Lexend, system-ui, sans-serif`;
					ctx.fillText(`${idx + 1}. ${p.name}`, infoX, curY + 178 + idx * 44, infoMaxW);
				});
			}

			curY += radarCardH + 26;
		}

		if (showKeywords) {
			ctx.fillStyle = t.accent;
			ctx.font = '700 24px Lexend, system-ui, sans-serif';
			ctx.fillText(`${data.year} 年度关键词`, pad, curY + 26);
			const endY = drawKeywordPillsCanvas(
				ctx,
				data.keywords.slice(0, RECAP_POSTER_KEYWORD_LIMIT.portrait),
				pad,
				curY + 46,
				W - pad * 2,
				t,
				2,
				26,
				52,
			);
			curY = endY + 26;
		}

		if (hasQuote && selectedHighlight && curY + 190 < footerLineY) {
			const availH = Math.min(278, Math.max(204, footerLineY - curY - 22));
			drawHighlightQuoteCard(
				ctx,
				pad,
				curY,
				W - pad * 2,
				availH,
				cleanQ,
				{
					reactionsCount: selectedHighlight.reactionsCount,
					renoteCount: selectedHighlight.renoteCount,
					repliesCount: selectedHighlight.repliesCount,
				},
				t,
				true,
			);
		}
	} else {
		// 1:1 Square Collector Card (1200 x 1200)
		drawTintedLogo(ctx, opts.logoImg, pad, pad - 6, 56, t.logoTint);
		ctx.fillStyle = t.accent;
		ctx.font = '800 32px Lexend, system-ui, sans-serif';
		ctx.fillText(`Pari Cafe ${data.year}`, pad + 70, pad + 32);

		// User pill on top-right
		ctx.textAlign = 'right';
		ctx.fillStyle = t.fg;
		ctx.font = '700 28px Lexend, system-ui, sans-serif';
		ctx.fillText(data.user.name.slice(0, 18), W - pad - 76, pad + 20);
		ctx.fillStyle = t.muted;
		ctx.font = '500 22px Lexend, system-ui, sans-serif';
		ctx.fillText(data.user.handle, W - pad - 76, pad + 50);
		ctx.textAlign = 'left';
		drawCircleAvatar(ctx, opts.avatarImg, W - pad - 30, pad + 24, 30, t.accent, 3, t.pillBg, data.user.name.slice(0, 1), t.accent);

		ctx.fillStyle = t.fg;
		ctx.font = '800 58px Lexend, system-ui, sans-serif';
		ctx.fillText(persona.title, pad, pad + 136);

		const bodyY = 248;
		const gap = 22;
		let bodyBottom = bodyY;

		if (showRadar) {
			const leftW = 516;
			const rightX = pad + leftW + 26;
			const rightW = W - pad - rightX;
			const ch = 176;
			const cw = (leftW - gap) / 2;
			const totalH = ch * 2 + gap;

			stats.forEach(([val, lbl], i) => {
				const x = pad + (i % 2) * (cw + gap);
				const y = bodyY + Math.floor(i / 2) * (ch + gap);
				ctx.fillStyle = t.card;
				ctx.strokeStyle = t.stroke;
				ctx.lineWidth = 2;
				roundRectPath(ctx, x, y, cw, ch, 24);
				ctx.fill();
				ctx.stroke();
				ctx.fillStyle = i === 0 ? t.accent : t.fg;
				ctx.font = '800 46px Lexend, system-ui, sans-serif';
				ctx.fillText(val, x + 26, y + 84, cw - 42);
				ctx.fillStyle = t.muted;
				ctx.font = '500 22px Lexend, system-ui, sans-serif';
				ctx.fillText(lbl, x + 26, y + 134, cw - 42);
			});

			ctx.fillStyle = t.card;
			ctx.strokeStyle = t.stroke;
			ctx.lineWidth = 2;
			roundRectPath(ctx, rightX, bodyY, rightW, totalH, 26);
			ctx.fill();
			ctx.stroke();

			ctx.fillStyle = t.accent;
			ctx.font = '700 20px Lexend, system-ui, sans-serif';
			ctx.fillText('馆内星轨', rightX + 24, bodyY + 36);

			const radarR = Math.min(rightW / 2 - 24, totalH / 2 - 26);
			drawMiniRadarCanvas(ctx, rightX + rightW / 2, bodyY + totalH / 2 + 8, radarR, data, opts, t);
			bodyBottom = bodyY + totalH;
		} else {
			const cw = (W - pad * 2 - gap) / 2;
			const ch = (hasQuote && showKeywords) ? 168 : 196;
			stats.forEach(([val, lbl], i) => {
				const x = pad + (i % 2) * (cw + gap);
				const y = bodyY + Math.floor(i / 2) * (ch + gap);
				ctx.fillStyle = t.card;
				ctx.strokeStyle = t.stroke;
				ctx.lineWidth = 2;
				roundRectPath(ctx, x, y, cw, ch, 26);
				ctx.fill();
				ctx.stroke();
				ctx.fillStyle = i === 0 ? t.accent : t.fg;
				ctx.font = '800 56px Lexend, system-ui, sans-serif';
				ctx.fillText(val, x + 34, y + Math.round(ch * 0.48));
				ctx.fillStyle = t.muted;
				ctx.font = '500 24px Lexend, system-ui, sans-serif';
				ctx.fillText(lbl, x + 34, y + Math.round(ch * 0.76));
			});
			bodyBottom = bodyY + ch * 2 + gap;
		}

		let curY = bodyBottom + 28;
		if (showKeywords) {
			const endY = drawKeywordPillsCanvas(
				ctx,
				data.keywords.slice(0, RECAP_POSTER_KEYWORD_LIMIT.square),
				pad,
				curY,
				W - pad * 2,
				t,
				hasQuote ? 1 : 2,
				24,
				48,
			);
			curY = endY + 24;
		}

		if (hasQuote && selectedHighlight && curY + 150 < footerLineY) {
			const availH = Math.min(238, footerLineY - curY - 18);
			drawHighlightQuoteCard(
				ctx,
				pad,
				curY,
				W - pad * 2,
				availH,
				cleanQ,
				{
					reactionsCount: selectedHighlight.reactionsCount,
					renoteCount: selectedHighlight.renoteCount,
					repliesCount: selectedHighlight.repliesCount,
				},
				t,
				false,
			);
		}
	}

	const fy = H - pad;
	ctx.strokeStyle = t.stroke;
	ctx.lineWidth = 1.5;
	ctx.beginPath();
	ctx.moveTo(pad, footerLineY);
	ctx.lineTo(W - pad, footerLineY);
	ctx.stroke();
	ctx.fillStyle = t.muted;
	ctx.font = '500 25px Lexend, system-ui, sans-serif';
	ctx.fillText(data.instance.host, pad, fy - 14);
	ctx.fillStyle = t.accent;
	ctx.font = '700 25px Lexend, system-ui, sans-serif';
	ctx.textAlign = 'right';
	ctx.fillText(`#PariCafe #${data.year}Recap #PariEvent`, W - pad, fy - 14, W - pad * 2 - 200);
	ctx.textAlign = 'left';

	return canvas;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob) resolve(blob);
			else reject(new Error('Failed to export poster PNG blob'));
		}, 'image/png');
	});
}

export function canvasToShareBlob(canvas: HTMLCanvasElement): Promise<{ blob: Blob; ext: string }> {
	return new Promise((resolve, reject) => {
		canvas.toBlob((webpBlob) => {
			if (webpBlob && webpBlob.type === 'image/webp') {
				resolve({ blob: webpBlob, ext: 'webp' });
				return;
			}
			canvas.toBlob((jpegBlob) => {
				if (jpegBlob && jpegBlob.type === 'image/jpeg') {
					resolve({ blob: jpegBlob, ext: 'jpg' });
					return;
				}
				canvas.toBlob((pngBlob) => {
					if (pngBlob) resolve({ blob: pngBlob, ext: 'png' });
					else reject(new Error('Failed to export poster share blob'));
				}, 'image/png');
			}, 'image/jpeg', 0.92);
		}, 'image/webp', 0.92);
	});
}
