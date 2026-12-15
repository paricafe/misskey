/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { RECAP_PERSONA_COPY } from './types.js';
import type { RecapData, RecapQuoteChoice, RecapRatio, RecapSkin } from './types.js';

export type RenderPosterOptions = {
	ratio: RecapRatio;
	skin: RecapSkin;
	quoteChoice: RecapQuoteChoice;
	logoImg?: HTMLImageElement | null;
	avatarImg?: HTMLImageElement | null;
};

type PosterTheme = {
	bg1: string;
	bg2: string;
	fg: string;
	muted: string;
	accent: string;
	card: string;
	stroke: string;
	logoTint: string | null;
};

const POSTER_THEMES: Record<RecapSkin, PosterTheme> = {
	lavender: {
		bg1: '#2d1646',
		bg2: '#09070f',
		fg: '#f8f4fc',
		muted: 'rgba(248,244,252,0.72)',
		accent: '#e9c6fc',
		card: 'rgba(255,255,255,0.08)',
		stroke: 'rgba(233,198,252,0.34)',
		logoTint: null,
	},
	porcelain: {
		bg1: '#ffffff',
		bg2: '#f1eaf7',
		fg: '#141219',
		muted: 'rgba(20,18,25,0.68)',
		accent: '#7e3bad',
		card: 'rgba(20,18,25,0.045)',
		stroke: 'rgba(126,59,173,0.22)',
		logoTint: '#7e3bad',
	},
	roast: {
		bg1: '#faf5ec',
		bg2: '#ece0cc',
		fg: '#211912',
		muted: 'rgba(33,25,18,0.68)',
		accent: '#7a4b1e',
		card: 'rgba(33,25,18,0.05)',
		stroke: 'rgba(122,75,30,0.24)',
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
	ctx.beginPath();
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + w, y, x + w, y + h, r);
	ctx.arcTo(x + w, y + h, x, y + h, r);
	ctx.arcTo(x, y + h, x, y, r);
	ctx.arcTo(x, y, x + w, y, r);
	ctx.closePath();
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lineH: number, maxLines = 3): void {
	let line = '';
	let cy = y;
	let lineCount = 0;
	for (const ch of text) {
		const test = line + ch;
		if (ctx.measureText(test).width > maxW && line) {
			lineCount++;
			if (lineCount >= maxLines) {
				ctx.fillText(`${line.slice(0, -1)}…`, x, cy);
				return;
			}
			ctx.fillText(line, x, cy);
			line = ch;
			cy += lineH;
		} else {
			line = test;
		}
	}
	if (line) ctx.fillText(line, x, cy);
}

function drawTintedLogo(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null | undefined, x: number, y: number, size: number, tint: string | null): void {
	if (!img || !img.complete || !img.naturalWidth) return;
	if (!tint) {
		ctx.drawImage(img, x, y, size, size);
		return;
	}
	const off = window.document.createElement('canvas');
	off.width = size;
	off.height = size;
	const octx = off.getContext('2d');
	if (!octx) return;
	octx.drawImage(img, 0, 0, size, size);
	octx.globalCompositeOperation = 'source-in';
	octx.fillStyle = tint;
	octx.fillRect(0, 0, size, size);
	ctx.drawImage(off, x, y);
}

function drawCircleAvatar(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null | undefined, cx: number, cy: number, r: number, borderCol: string): void {
	if (!img || !img.complete || !img.naturalWidth) return;
	ctx.save();
	ctx.beginPath();
	ctx.arc(cx, cy, r, 0, Math.PI * 2);
	ctx.clip();
	ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
	ctx.restore();
	ctx.strokeStyle = borderCol;
	ctx.lineWidth = 4;
	ctx.beginPath();
	ctx.arc(cx, cy, r, 0, Math.PI * 2);
	ctx.stroke();
}

export function renderRecapPosterCanvas(data: RecapData, opts: RenderPosterOptions): HTMLCanvasElement {
	const isPortrait = opts.ratio === 'portrait';
	const W = isPortrait ? 1080 : 1200;
	const H = isPortrait ? 1920 : 1200;
	const canvas = window.document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d');
	if (!ctx) return canvas;

	const t = POSTER_THEMES[opts.skin];
	const grad = ctx.createLinearGradient(0, 0, W, H);
	grad.addColorStop(0, t.bg1);
	grad.addColorStop(1, t.bg2);
	ctx.fillStyle = grad;
	ctx.fillRect(0, 0, W, H);

	ctx.save();
	ctx.globalAlpha = 0.08;
	drawTintedLogo(ctx, opts.logoImg, W - 460, H - 460, 520, t.logoTint);
	ctx.restore();

	const pad = 88;
	drawTintedLogo(ctx, opts.logoImg, pad, pad - 10, 72, t.logoTint);
	ctx.fillStyle = t.accent;
	ctx.font = '800 38px Lexend, system-ui, sans-serif';
	ctx.fillText(`Pari Cafe · ${data.year}`, pad + 90, pad + 38);

	drawCircleAvatar(ctx, opts.avatarImg, pad + 42, pad + 148, 42, t.accent);
	const userTextX = opts.avatarImg ? pad + 104 : pad;
	ctx.fillStyle = t.fg;
	ctx.font = '700 34px Lexend, system-ui, sans-serif';
	ctx.fillText(data.user.name.slice(0, 26), userTextX, pad + 142);
	ctx.fillStyle = t.muted;
	ctx.font = '500 26px Lexend, system-ui, sans-serif';
	ctx.fillText(data.user.handle, userTextX, pad + 180);

	const persona = RECAP_PERSONA_COPY[data.persona.code];
	ctx.fillStyle = t.fg;
	ctx.font = '800 72px Lexend, system-ui, sans-serif';
	ctx.fillText(persona.title, pad, pad + 296);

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

	const cleanQ = getRecapQuoteText(data, opts.quoteChoice);
	const hasQuote = Boolean(cleanQ);
	const gridY = isPortrait ? 470 : (hasQuote ? 404 : 430);
	const gap = 28;
	const cw = (W - pad * 2 - gap) / 2;
	const ch = isPortrait ? 236 : (hasQuote ? 174 : 194);

	stats.forEach(([val, lbl], i) => {
		const x = pad + (i % 2) * (cw + gap);
		const y = gridY + Math.floor(i / 2) * (ch + gap);
		ctx.fillStyle = t.card;
		ctx.strokeStyle = t.stroke;
		ctx.lineWidth = 2;
		roundRectPath(ctx, x, y, cw, ch, 28);
		ctx.fill();
		ctx.stroke();
		ctx.fillStyle = i === 0 ? t.accent : t.fg;
		ctx.font = '800 60px Lexend, system-ui, sans-serif';
		ctx.fillText(val, x + 36, y + (isPortrait ? 104 : 92));
		ctx.fillStyle = t.muted;
		ctx.font = '500 26px Lexend, system-ui, sans-serif';
		ctx.fillText(lbl, x + 36, y + (isPortrait ? 158 : 142));
	});

	if (isPortrait) {
		const afterGridY = gridY + (ch + gap) * 2 + 28;
		if (hasQuote) {
			ctx.fillStyle = t.card;
			roundRectPath(ctx, pad, afterGridY, W - pad * 2, 276, 28);
			ctx.fill();
			ctx.fillStyle = t.accent;
			ctx.font = '700 28px Lexend, system-ui, sans-serif';
			ctx.fillText('年度高光瞬间', pad + 38, afterGridY + 64);
			const qt = `“${cleanQ.slice(0, 44)}${cleanQ.length > 44 ? '…' : ''}”`;
			ctx.fillStyle = t.fg;
			ctx.font = '500 32px Lexend, system-ui, sans-serif';
			wrapCanvasText(ctx, qt, pad + 38, afterGridY + 132, W - pad * 2 - 76, 50, 3);
		}
		if (data.keywords.length > 0) {
			ctx.fillStyle = t.muted;
			ctx.font = '600 28px Lexend, system-ui, sans-serif';
			const kwLine = `${data.year} 年度关键词：` + data.keywords.slice(0, 5).map((k) => k.word).join(' · ');
			ctx.fillText(kwLine, pad, hasQuote ? afterGridY + 356 : afterGridY + 72);
		}
	} else if (hasQuote) {
		const qY = gridY + (ch + gap) * 2 + 12;
		const qt = `“${cleanQ.slice(0, 34)}${cleanQ.length > 34 ? '…' : ''}”`;
		ctx.fillStyle = t.muted;
		ctx.font = '500 28px Lexend, system-ui, sans-serif';
		wrapCanvasText(ctx, qt, pad, qY + 42, W - pad * 2, 42, 2);
	}

	const fy = H - pad;
	ctx.strokeStyle = t.stroke;
	ctx.beginPath();
	ctx.moveTo(pad, fy - 76);
	ctx.lineTo(W - pad, fy - 76);
	ctx.stroke();
	ctx.fillStyle = t.muted;
	ctx.font = '500 26px Lexend, system-ui, sans-serif';
	ctx.fillText(`${data.instance.host} · Pari Cafe`, pad, fy - 18);
	ctx.fillStyle = t.accent;
	ctx.font = '700 28px Lexend, system-ui, sans-serif';
	ctx.textAlign = 'right';
	ctx.fillText(`#PariCafe #${data.year}Recap`, W - pad, fy - 18);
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
