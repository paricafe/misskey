/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { clamp, lerp } from '@/core/motion.js';

export type MorphAvatarItem = {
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

export type MorphLineItem = {
	kind: 'line';
	index: number;
	centerX: number;
	top: number;
	width: number;
	height: number;
	opacity: number;
};

export type MorphItem = MorphAvatarItem | MorphLineItem;

export type MeasuredDotsPlan = {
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

export const MAX_MORPH_AVATARS = 3;

export function measureDotsPlanFromDom(opts: {
	stageEl: HTMLElement | null;
	innerEl: HTMLElement | null;
	foldRowEl: HTMLElement | null;
	spineEl: HTMLElement | null;
	dotsEl: HTMLElement | null;
	displayNotes: readonly Misskey.entities.Note[];
	resolveMorphAvatarUrl: (note: Misskey.entities.Note) => string | null;
}): MeasuredDotsPlan | null {
	const { stageEl, innerEl, foldRowEl, spineEl, dotsEl, displayNotes, resolveMorphAvatarUrl } = opts;
	if (!stageEl || !innerEl) return null;

	const stageRect = stageEl.getBoundingClientRect();
	const foldRowRect = foldRowEl?.getBoundingClientRect();
	const foldRowHeight = foldRowRect ? Math.max(20, foldRowRect.height) : 24;
	const foldRowCenterY = foldRowRect
		? (foldRowRect.top - stageRect.top + foldRowRect.height / 2)
		: foldRowHeight / 2;

	const totalHeight = Math.max(0, innerEl.scrollHeight);
	const avatarEls = Array.from(innerEl.querySelectorAll<HTMLElement>('[data-pakki-thread-avatar="true"]'));
	const avatarCount = Math.min(MAX_MORPH_AVATARS, displayNotes.length, avatarEls.length);
	const targets: MeasuredDotsPlan['targets'] = [];

	for (let i = 0; i < avatarCount; i++) {
		const rect = avatarEls[i].getBoundingClientRect();
		const note = displayNotes[i];
		const size = rect.width > 0 ? rect.width : 40;
		targets.push({
			x: rect.left - stageRect.left + size / 2,
			centerY: rect.top - stageRect.top + size / 2,
			size,
			avatarUrl: resolveMorphAvatarUrl(note),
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

	const extraDotCount = Math.max(0, 3 - avatarCount);
	const lineTargets: MeasuredDotsPlan['lineTargets'] = [];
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

	return { foldRowHeight, totalHeight, dotCenters, targets, lineTargets };
}

export function buildMorphFrame(plan: MeasuredDotsPlan, eased: number, curH: number): MorphItem[] {
	const items: MorphItem[] = [];
	const avatarCount = plan.targets.length;
	const maxBottom = Math.max(plan.foldRowHeight, plan.foldRowHeight + curH);
	const lineCenterX = plan.targets[plan.targets.length - 1]?.x ?? plan.dotCenters[0]?.x ?? 42;

	for (let i = 0; i < 3; i++) {
		const dot = plan.dotCenters[i] ?? { x: lineCenterX, y: 12 };
		if (i < avatarCount) {
			const tgt = plan.targets[i];
			const localP = clamp((eased - i * 0.06) / (1 - i * 0.06), 0, 1);
			const dotScale = 3.5 / Math.max(1, tgt.size);
			items.push({
				kind: 'avatar',
				index: i,
				centerX: lerp(dot.x, tgt.x, localP),
				currentCenterY: lerp(dot.y, tgt.centerY, localP),
				targetSize: tgt.size,
				scale: lerp(dotScale, 1, localP),
				borderRadius: localP < 0.25 ? '999px' : 'var(--pakki-radius-avatar, 28%)',
				dotOpacity: clamp(1 - localP / 0.45, 0, 1),
				imgOpacity: clamp((localP - 0.18) / 0.65, 0, 1),
				avatarUrl: tgt.avatarUrl,
			});
		} else {
			const lineIdx = i - avatarCount;
			const lineTgt = plan.lineTargets[lineIdx] ?? { top: dot.y, height: 18 };
			const localP = clamp(eased / 0.85, 0, 1);
			const rawTop = lerp(dot.y - 1.75, lineTgt.top, localP);
			const clampedTop = Math.min(rawTop, Math.max(0, maxBottom - 3.5));
			const rawHeight = lerp(3.5, lineTgt.height, localP);
			items.push({
				kind: 'line',
				index: i,
				centerX: lerp(dot.x, lineCenterX, localP),
				top: clampedTop,
				width: lerp(3.5, 2, localP),
				height: clamp(rawHeight, 2, Math.max(2, maxBottom - clampedTop)),
				opacity: lerp(0.75, 1, localP),
			});
		}
	}

	return items;
}
