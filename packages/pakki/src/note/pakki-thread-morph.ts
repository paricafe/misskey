/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { clamp, easeOutCubic, lerp, remapProgress } from '../core/pakki-motion.js';
import type * as Misskey from 'misskey-js';
import type { PakkiNoteContextValue } from './note-context.js';

export const PAKKI_THREAD_MORPH_MAX_AVATARS = 3;
export const PAKKI_THREAD_MORPH_SLOTS = [0, 1, 2] as const;
export const PAKKI_THREAD_EXPAND_MS = 380;
export const PAKKI_THREAD_COLLAPSE_MS = 300;
export const PAKKI_THREAD_FOLD_EXPAND_MS = 480;
const ROOT_END_T = 0.20;
export const PAKKI_THREAD_IMPACT_T = 0.26;
const CONTACT_STEP = 0.055;
const SCATTER_T = PAKKI_THREAD_IMPACT_T + 2 * CONTACT_STEP;

export type PakkiMorphAvatarItem = {
	kind: 'avatar';
	index: number;
	centerX: number;
	currentCenterY: number;
	targetSize: number;
	scale: number;
	borderRadius: string;
	dotOpacity: number;
	imgOpacity: number;
	avatarUrl: string | null;
};

export type PakkiMorphLineItem = {
	kind: 'line';
	index: number;
	centerX: number;
	top: number;
	width: number;
	height: number;
	opacity: number;
};

export type PakkiMorphItem = PakkiMorphAvatarItem | PakkiMorphLineItem;

export type PakkiMeasuredDotsPlan = {
	foldRowHeight: number;
	totalHeight: number;
	dotCenters: Array<{ x: number; y: number }>;
	targets: Array<{
		x: number;
		centerY: number;
		size: number;
		avatarUrl: string | null;
	}>;
	lineTargets: Array<{ top: number; height: number }>;
};

export type PakkiThreadFoldTimelineState = {
	timelineT: number;
	breakT: number;
	curH: number;
	rootLineScale: number;
	foldSpineScale: number;
	foldSpineOpacity: number;
	items: PakkiMorphItem[];
};

export function resolvePakkiMorphAvatarUrl(
	note: Misskey.entities.Note,
	noteCtx: PakkiNoteContextValue | null,
): string | null {
	const raw = note.user.avatarUrl ?? null;
	if (!raw) return null;
	if (noteCtx && (noteCtx.disableShowingAnimatedImages || noteCtx.dataSaverAvatar) && noteCtx.resolveStaticImageUrl) {
		return noteCtx.resolveStaticImageUrl(raw);
	}
	return raw;
}

export function measurePakkiFoldPlan(params: {
	stageEl: HTMLElement | null;
	foldRowEl: HTMLElement | null;
	spineEl: HTMLElement | null;
	dotsEl: HTMLElement | null;
	innerEl: HTMLElement | null;
	displayNotes: readonly Misskey.entities.Note[];
	noteCtx: PakkiNoteContextValue | null;
}): PakkiMeasuredDotsPlan | null {
	const { stageEl, foldRowEl, spineEl, dotsEl, innerEl, displayNotes, noteCtx } = params;
	if (!stageEl || !innerEl) return null;

	const stageRect = stageEl.getBoundingClientRect();
	const foldRowRect = foldRowEl?.getBoundingClientRect();
	const innerRect = innerEl.getBoundingClientRect();
	const foldRowHeight = foldRowRect ? Math.max(20, foldRowRect.height) : 24;
	const foldRowCenterY = foldRowRect
		? (foldRowRect.top - stageRect.top + foldRowRect.height / 2)
		: foldRowHeight / 2;

	const totalHeight = Math.max(0, innerEl.scrollHeight);
	const rowEls = Array.from(innerEl.querySelectorAll<HTMLElement>('[data-pakki-morph-mask="true"]'));
	const targets: PakkiMeasuredDotsPlan['targets'] = [];

	const maxRows = Math.min(PAKKI_THREAD_MORPH_MAX_AVATARS, displayNotes.length, rowEls.length);
	for (let i = 0; i < maxRows; i++) {
		const avatarEl = rowEls[i]?.querySelector<HTMLElement>('[data-pakki-thread-avatar="true"]');
		if (!avatarEl) continue;
		const rect = avatarEl.getBoundingClientRect();
		const note = displayNotes[i];
		const size = rect.width > 0 ? rect.width : 40;
		const relTop = rect.top - innerRect.top;
		targets.push({
			x: rect.left - stageRect.left + size / 2,
			centerY: foldRowHeight + relTop + size / 2,
			size,
			avatarUrl: resolvePakkiMorphAvatarUrl(note, noteCtx),
		});
	}

	const spineRect = spineEl?.getBoundingClientRect();
	const fallbackCenterX = targets[0]?.x
		?? (spineRect && spineRect.width > 0 ? (spineRect.left - stageRect.left + spineRect.width / 2) : 42);

	const dotSpans = Array.from(dotsEl?.querySelectorAll('span') ?? []);
	const dotCenters = [0, 1, 2].map((idx) => {
		const span = dotSpans[idx];
		if (span) {
			const r = span.getBoundingClientRect();
			if (r.width > 0 || r.height > 0) {
				return {
					x: r.left - stageRect.left + r.width / 2,
					y: r.top - stageRect.top + r.height / 2,
				};
			}
		}
		return {
			x: fallbackCenterX,
			y: foldRowCenterY + (idx - 1) * 6.5,
		};
	});

	const extraDotCount = Math.max(0, 3 - targets.length);
	const lineTargets: PakkiMeasuredDotsPlan['lineTargets'] = [];
	if (extraDotCount > 0) {
		const lastAvatar = targets[targets.length - 1];
		const baseStartTop = lastAvatar ? lastAvatar.centerY + lastAvatar.size / 2 + 4 : foldRowHeight;
		const fullEnd = Math.max(baseStartTop + 14, foldRowHeight + totalHeight);
		const segSpan = (fullEnd - baseStartTop) / extraDotCount;
		for (let j = 0; j < extraDotCount; j++) {
			lineTargets.push({
				top: baseStartTop + segSpan * j,
				height: Math.max(12, segSpan + 2),
			});
		}
	}

	return {
		foldRowHeight,
		totalHeight,
		dotCenters,
		targets,
		lineTargets,
	};
}

export function buildPakkiMorphFrame(plan: PakkiMeasuredDotsPlan, breakTInput: number, curH: number, timelineT = 1): PakkiMorphItem[] {
	const items: PakkiMorphItem[] = [];
	const breakT = clamp(breakTInput, 0, 1);
	const avatarCount = plan.targets.length;
	const maxBottom = Math.max(plan.foldRowHeight, plan.foldRowHeight + curH);
	const last = plan.targets.at(-1);
	const reach = last ? Math.max(1, last.centerY + last.size / 2 - plan.foldRowHeight) : 1;
	const flight = Math.min(easeOutCubic(breakT / 0.68), curH / reach);
	const lineCenterX = last?.x ?? plan.dotCenters[0]?.x ?? 42;

	for (let i = 0; i < 3; i++) {
		const dot = plan.dotCenters[i] ?? { x: lineCenterX, y: 12 };
		const contact = PAKKI_THREAD_IMPACT_T + i * CONTACT_STEP;
		const age = (timelineT - contact) / CONTACT_STEP;
		const pulse = age > 0 && age < 2 ? Math.sin(age * Math.PI / 2) : 0;
		const diameter = 3.5 + 1.6 * pulse;
		const dotY = dot.y + 2.6 * pulse;
		if (i < avatarCount) {
			const tgt = plan.targets[i];
			const delay = i * 0.06;
			const localRaw = remapProgress(breakT, delay, 0.56 + delay);
			const localP = Math.min(easeOutCubic(localRaw), flight);
			const curScale = lerp(diameter / Math.max(1, tgt.size), 1, localP);
			const curY = lerp(dotY, tgt.centerY, flight);
			const dotFadeOut = clamp(1 - localP / 0.52, 0, 1);
			const dotOpacity = (0.72 + 0.28 * pulse) * dotFadeOut;
			const imgOpacity = clamp((localP - 0.14) / 0.62, 0, 1);
			items.push({
				kind: 'avatar',
				index: i,
				centerX: lerp(dot.x, tgt.x, localP),
				currentCenterY: curY,
				targetSize: tgt.size,
				scale: curScale,
				borderRadius: localP < 0.2 ? '999px' : 'var(--pakki-radius-avatar, 26%)',
				dotOpacity,
				imgOpacity,
				avatarUrl: tgt.avatarUrl,
			});
		} else {
			const lineIdx = i - avatarCount;
			const lineTgt = plan.lineTargets[lineIdx] ?? { top: dot.y, height: 18 };
			const lineDelay = i * 0.06;
			const localRaw = clamp((breakT - lineDelay) / (0.85 - lineDelay), 0, 1);
			const localP = evaluatePakkiThreadRevealHeight(localRaw);
			const rawTop = lerp(dotY - diameter / 2, lineTgt.top, localP);
			const clampedTop = Math.min(rawTop, Math.max(0, maxBottom - 3.5));
			const rawHeight = lerp(diameter, lineTgt.height, localP);
			const clampedHeight = clamp(rawHeight, 2, Math.max(2, maxBottom - clampedTop));
			items.push({
				kind: 'line',
				index: i,
				centerX: lerp(dot.x, lineCenterX, localP),
				top: clampedTop,
				width: lerp(diameter, 2, localP),
				height: clampedHeight,
				opacity: lerp(0.72 + 0.28 * pulse, 1, localP) * (1 - remapProgress(localRaw, 0.6, 1)),
			});
		}
	}

	return items;
}

export function evaluatePakkiThreadRevealHeight(progress: number): number {
	const t = clamp(progress, 0, 1);
	const ramp = t * (2 - t);
	return ramp * ramp;
}

export function evaluatePakkiThreadFoldRowOffset(breakT: number, idx: number): { opacity: number; translateY: number } {
	const raw = remapProgress(breakT - Math.min(5, idx) * 0.08, 0.18, 0.60);
	const eased = easeOutCubic(raw);
	return {
		opacity: eased,
		translateY: (1 - eased) * -8,
	};
}

export function evaluatePakkiThreadFoldTimeline(
	rawTimelineT: number,
	plan: PakkiMeasuredDotsPlan,
): PakkiThreadFoldTimelineState {
	const timelineT = clamp(rawTimelineT, 0, 1);
	const shot = remapProgress(timelineT, 0, ROOT_END_T);
	const rootLineScale = shot * (0.65 + 0.35 * shot);
	const breakT = remapProgress(timelineT, SCATTER_T, 1);
	const curH = plan.totalHeight * evaluatePakkiThreadRevealHeight(breakT);

	// Follow the measured centers, including when the fold label wraps to another line.
	let tip = 0;
	for (const i of PAKKI_THREAD_MORPH_SLOTS) {
		const end = PAKKI_THREAD_IMPACT_T + i * CONTACT_STEP;
		const start = i === 0 ? ROOT_END_T : end - CONTACT_STEP;
		tip = lerp(tip, plan.dotCenters[i]?.y ?? tip, remapProgress(timelineT, start, end));
	}
	const foldSpineScale = lerp(clamp(tip / plan.foldRowHeight, 0, 1), 1, remapProgress(breakT, 0, 0.42));
	return {
		timelineT,
		breakT,
		curH,
		rootLineScale,
		foldSpineScale,
		foldSpineOpacity: foldSpineScale > 0 ? 1 : 0,
		items: buildPakkiMorphFrame(plan, breakT, curH, timelineT),
	};
}

export function writePakkiMorphSlotsToDom(params: {
	morphLayerEl: HTMLElement | null;
	morphAvEls: ReadonlyArray<HTMLDivElement | null>;
	morphDotEls: ReadonlyArray<HTMLSpanElement | null>;
	morphImgEls: ReadonlyArray<HTMLImageElement | null>;
	morphLnEls: ReadonlyArray<HTMLDivElement | null>;
	plan: PakkiMeasuredDotsPlan;
	curP: number;
	curH: number;
	precomputedItems?: PakkiMorphItem[];
}): void {
	const { morphLayerEl, morphAvEls, morphDotEls, morphImgEls, morphLnEls, plan, curP, curH, precomputedItems } = params;
	const frames = precomputedItems ?? buildPakkiMorphFrame(plan, curP, curH);
	if (morphLayerEl) {
		morphLayerEl.style.display = 'block';
	}
	for (const i of PAKKI_THREAD_MORPH_SLOTS) {
		const av = morphAvEls[i];
		const ln = morphLnEls[i];
		if (av) av.style.display = frames.some(item => item.index === i && item.kind === 'avatar') ? 'block' : 'none';
		if (ln) ln.style.display = frames.some(item => item.index === i && item.kind === 'line') ? 'block' : 'none';
	}
	for (const item of frames) {
		if (item.kind === 'avatar') {
			const av = morphAvEls[item.index];
			const dot = morphDotEls[item.index];
			const img = morphImgEls[item.index];
			if (!av) continue;
			av.style.width = `${item.targetSize}px`;
			av.style.height = `${item.targetSize}px`;
			if (av.style.left) av.style.left = '';
			av.style.borderRadius = item.borderRadius;
			const tx = (item.centerX - item.targetSize / 2).toFixed(2);
			const ty = (item.currentCenterY - item.targetSize / 2).toFixed(2);
			av.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${item.scale.toFixed(4)})`;
			if (dot) dot.style.opacity = item.dotOpacity.toFixed(3);
			if (img) {
				if (item.avatarUrl) {
					img.style.display = 'block';
					img.style.opacity = item.imgOpacity.toFixed(3);
					img.style.borderRadius = item.borderRadius;
				} else {
					img.style.display = 'none';
				}
			}
		} else {
			const ln = morphLnEls[item.index];
			if (!ln) continue;
			ln.style.left = `${item.centerX - 1.75}px`;
			ln.style.width = `${item.width.toFixed(2)}px`;
			ln.style.height = `${item.height.toFixed(2)}px`;
			ln.style.transform = `translate3d(${((3.5 - item.width) / 2).toFixed(2)}px, ${item.top.toFixed(2)}px, 0)`;
			const ink = remapProgress(item.width, 2, 3.5);
			ln.style.backgroundColor = ink === 1 ? 'var(--pakki-fg-muted)'
				: ink === 0 ? ''
				: `color-mix(in srgb, var(--pakki-fg-muted) ${(ink * 100).toFixed(1)}%, var(--pakki-thread-line))`;
			ln.style.opacity = item.opacity.toFixed(3);
		}
	}
}
