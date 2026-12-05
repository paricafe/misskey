/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { clamp, lerp } from '../core/pakki-motion.js';
import type { PakkiNoteContextValue } from './note-context.js';

export const PAKKI_THREAD_MORPH_MAX_AVATARS = 3;
export const PAKKI_THREAD_MORPH_SLOTS = [0, 1, 2] as const;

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

export function buildPakkiMorphFrame(plan: PakkiMeasuredDotsPlan, eased: number, curH: number): PakkiMorphItem[] {
	const items: PakkiMorphItem[] = [];
	const avatarCount = plan.targets.length;
	const maxBottom = Math.max(plan.foldRowHeight, plan.foldRowHeight + curH);
	const lineCenterX = plan.targets[plan.targets.length - 1]?.x ?? plan.dotCenters[0]?.x ?? 42;

	for (let i = 0; i < 3; i++) {
		const dot = plan.dotCenters[i] ?? { x: lineCenterX, y: 12 };
		if (i < avatarCount) {
			const tgt = plan.targets[i];
			const localP = clamp((eased - i * 0.06) / (1 - i * 0.06), 0, 1);
			const dotScale = 3.5 / Math.max(1, tgt.size);
			const curScale = lerp(dotScale, 1, localP);
			const curY = lerp(dot.y, tgt.centerY, localP);
			const dotOpacity = clamp(1 - localP / 0.45, 0, 1);
			const imgOpacity = clamp((localP - 0.18) / 0.65, 0, 1);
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
			const localP = clamp(eased / 0.85, 0, 1);
			const rawTop = lerp(dot.y - 1.75, lineTgt.top, localP);
			const clampedTop = Math.min(rawTop, Math.max(0, maxBottom - 3.5));
			const rawHeight = lerp(3.5, lineTgt.height, localP);
			const clampedHeight = clamp(rawHeight, 2, Math.max(2, maxBottom - clampedTop));
			items.push({
				kind: 'line',
				index: i,
				centerX: lerp(dot.x, lineCenterX, localP),
				top: clampedTop,
				width: lerp(3.5, 2, localP),
				height: clampedHeight,
				opacity: lerp(0.75, 1, localP),
			});
		}
	}

	return items;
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
}): void {
	const { morphLayerEl, morphAvEls, morphDotEls, morphImgEls, morphLnEls, plan, curP, curH } = params;
	const frames = buildPakkiMorphFrame(plan, curP, curH);
	if (morphLayerEl) {
		morphLayerEl.style.display = 'block';
	}
	for (const i of PAKKI_THREAD_MORPH_SLOTS) {
		const av = morphAvEls[i];
		const ln = morphLnEls[i];
		if (av) av.style.display = 'none';
		if (ln) ln.style.display = 'none';
	}
	for (const item of frames) {
		if (item.kind === 'avatar') {
			const av = morphAvEls[item.index];
			const dot = morphDotEls[item.index];
			const img = morphImgEls[item.index];
			if (!av) continue;
			av.style.display = 'block';
			av.style.width = `${item.targetSize}px`;
			av.style.height = `${item.targetSize}px`;
			av.style.left = `${item.centerX - item.targetSize / 2}px`;
			av.style.borderRadius = item.borderRadius;
			av.style.transform = `translate3d(0, ${(item.currentCenterY - item.targetSize / 2).toFixed(2)}px, 0) scale(${item.scale.toFixed(4)})`;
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
			ln.style.display = 'block';
			ln.style.left = `${item.centerX - 1.75}px`;
			ln.style.width = `${item.width.toFixed(2)}px`;
			ln.style.height = `${item.height.toFixed(2)}px`;
			ln.style.transform = `translate3d(${((3.5 - item.width) / 2).toFixed(2)}px, ${item.top.toFixed(2)}px, 0)`;
			ln.style.opacity = item.opacity.toFixed(3);
		}
	}
}
