/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	computeClockwiseAvatarFanTransform,
	computeMorphFrameGeometry,
	computeResizedMorphBox,
	computeSharedLeftAlignedTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
	type MorphRectBox,
} from '@/mfm/morph-popover-geometry.js';
import { computeEffectiveBottom, resolveMorphPortalHost } from '@/motion/layers.js';
import { buildMorphFrame, measureDotsPlanFromDom } from '@/note/thread-fold-morph.js';

describe('pakki-morph-polish', () => {
	const anchorBox: MorphRectBox = { left: 120, top: 200, width: 92, height: 24 };
	const targetBox: MorphRectBox = { left: 100, top: 196, width: 280, height: 156 };

	test('computeSharedSlotTransform coincides with trigger at p=0 and rests at p=1', () => {
		const startSlot = toRelativeSlot({ left: 125, top: 205, width: 12, height: 14 }, anchorBox);
		const endSlot = toRelativeSlot({ left: 110, top: 206, width: 72, height: 72 }, targetBox);

		const atZero = computeSharedSlotTransform({
			startSlot,
			endSlot,
			anchorBox,
			curBox: anchorBox,
			targetBox,
			progress: 0,
		});
		const renderedCx0 = anchorBox.left + endSlot.x + endSlot.width / 2 + atZero.tx;
		const renderedCy0 = anchorBox.top + endSlot.y + endSlot.height / 2 + atZero.ty;
		expect(renderedCx0).toBeCloseTo(131, 4);
		expect(renderedCy0).toBeCloseTo(212, 4);
		expect(atZero.scale).toBeCloseTo(12 / 72, 4);

		const atOne = computeSharedSlotTransform({
			startSlot,
			endSlot,
			anchorBox,
			curBox: targetBox,
			targetBox,
			progress: 1,
		});
		expect(atOne.tx).toBeCloseTo(0, 4);
		expect(atOne.ty).toBeCloseTo(0, 4);
		expect(atOne.scale).toBeCloseTo(1, 4);
	});

	test('computeSharedLeftAlignedTransform preserves left edge and font height ratio', () => {
		const startSlot = toRelativeSlot({ left: 138, top: 205, width: 70, height: 14 }, anchorBox);
		const endSlot = toRelativeSlot({ left: 194, top: 208, width: 140, height: 21 }, targetBox);

		const atZero = computeSharedLeftAlignedTransform({
			startSlot,
			endSlot,
			anchorBox,
			curBox: anchorBox,
			targetBox,
			progress: 0,
		});
		expect(anchorBox.left + endSlot.x + atZero.tx).toBeCloseTo(138, 4);
		expect(anchorBox.top + endSlot.y + endSlot.height / 2 + atZero.ty).toBeCloseTo(212, 4);
		expect(atZero.scale).toBeCloseTo(14 / 21, 4);

		const atOne = computeSharedLeftAlignedTransform({
			startSlot,
			endSlot,
			anchorBox,
			curBox: targetBox,
			targetBox,
			progress: 1,
		});
		expect(atOne.tx).toBeCloseTo(0, 4);
		expect(atOne.ty).toBeCloseTo(0, 4);
		expect(atOne.scale).toBeCloseTo(1, 4);
	});

	test('computeClockwiseAvatarFanTransform sweeps horizontal pill avatars clockwise into a vertical column', () => {
		const pivotStart = toRelativeSlot({ left: 140, top: 202, width: 20, height: 20 }, anchorBox);
		const av1Start = toRelativeSlot({ left: 154, top: 202, width: 20, height: 20 }, anchorBox);
		const pivotEnd = toRelativeSlot({ left: 124, top: 208, width: 22, height: 22 }, targetBox);
		const av1End = toRelativeSlot({ left: 124, top: 244, width: 22, height: 22 }, targetBox);

		const p0 = computeClockwiseAvatarFanTransform({
			index: 1,
			pivotStartSlot: pivotStart,
			pivotEndSlot: pivotEnd,
			startSlot: av1Start,
			endSlot: av1End,
			anchorBox,
			curBox: anchorBox,
			targetBox,
			progress: 0,
		});
		expect(anchorBox.left + av1End.x + av1End.width / 2 + p0.tx).toBeCloseTo(164, 4);
		expect(anchorBox.top + av1End.y + av1End.height / 2 + p0.ty).toBeCloseTo(212, 4);
		expect(p0.rotateDeg).toBeCloseTo(0, 4);
		expect(p0.scale).toBeCloseTo(20 / 22, 4);

		const midBox: MorphRectBox = { left: 110, top: 198, width: 186, height: 90 };
		const pMid = computeClockwiseAvatarFanTransform({
			index: 1,
			pivotStartSlot: pivotStart,
			pivotEndSlot: pivotEnd,
			startSlot: av1Start,
			endSlot: av1End,
			anchorBox,
			curBox: midBox,
			targetBox,
			progress: 0.5,
		});
		const p0Mid = computeClockwiseAvatarFanTransform({
			index: 0,
			pivotStartSlot: pivotStart,
			pivotEndSlot: pivotEnd,
			startSlot: pivotStart,
			endSlot: pivotEnd,
			anchorBox,
			curBox: midBox,
			targetBox,
			progress: 0.5,
		});
		const midAv0X = midBox.left + pivotEnd.x + pivotEnd.width / 2 + p0Mid.tx;
		const midAv0Y = midBox.top + pivotEnd.y + pivotEnd.height / 2 + p0Mid.ty;
		const midAv1X = midBox.left + av1End.x + av1End.width / 2 + pMid.tx;
		const midAv1Y = midBox.top + av1End.y + av1End.height / 2 + pMid.ty;
		expect(midAv1X).toBeGreaterThan(midAv0X + 8);
		expect(midAv1Y).toBeGreaterThan(midAv0Y + 8);
		expect(pMid.rotateDeg).toBeCloseTo(14, 4);
		expect(p0Mid.rotateDeg).toBe(0);

		const p1 = computeClockwiseAvatarFanTransform({
			index: 1,
			pivotStartSlot: pivotStart,
			pivotEndSlot: pivotEnd,
			startSlot: av1Start,
			endSlot: av1End,
			anchorBox,
			curBox: targetBox,
			targetBox,
			progress: 1,
		});
		expect(p1.tx).toBeCloseTo(0, 4);
		expect(p1.ty).toBeCloseTo(0, 4);
		expect(p1.scale).toBeCloseTo(1, 4);
		expect(p1.rotateDeg).toBeCloseTo(0, 4);
	});

	test('measureDotsPlanFromDom computes avatar targets relative to innerEl and matches 26% avatar radius', () => {
		const stage = window.document.createElement('div');
		const foldRow = window.document.createElement('div');
		const inner = window.document.createElement('div');
		const avatar = window.document.createElement('div');
		avatar.dataset.pakkiThreadAvatar = 'true';
		inner.appendChild(avatar);
		stage.appendChild(foldRow);
		stage.appendChild(inner);

		const makeRect = (left: number, top: number, width: number, height: number): DOMRect => ({
			left,
			top,
			width,
			height,
			right: left + width,
			bottom: top + height,
			x: left,
			y: top,
			toJSON: () => ({ left, top, width, height }),
		});
		stage.getBoundingClientRect = () => makeRect(10, 100, 500, 28);
		foldRow.getBoundingClientRect = () => makeRect(10, 100, 500, 28);
		inner.getBoundingClientRect = () => makeRect(10, 128, 500, 180);
		Object.defineProperty(inner, 'scrollHeight', { value: 180, configurable: true });
		avatar.getBoundingClientRect = () => makeRect(32, 132, 40, 40);

		const plan = measureDotsPlanFromDom({
			stageEl: stage,
			innerEl: inner,
			foldRowEl: foldRow,
			spineEl: null,
			dotsEl: null,
			displayNotes: [{ id: 'n1', user: { avatarUrl: '/avatar/a.png' } } as never],
			resolveMorphAvatarUrl: (n) => n.user.avatarUrl ?? null,
		});
		expect(plan).not.toBeNull();
		expect(plan?.targets[0]?.x).toBe(42);
		expect(plan?.targets[0]?.centerY).toBe(52);

		const frame = buildMorphFrame(plan!, 0.8, 140);
		const avFrame = frame.find((item) => item.kind === 'avatar');
		expect(avFrame?.kind).toBe('avatar');
		if (avFrame?.kind === 'avatar') {
			expect(avFrame.borderRadius).toBe('var(--pakki-radius-avatar, 26%)');
		}
	});

	test('resolves stage portal z-index 22, FAB upward flip on async resize, and GPU clip insets', () => {
		const stage = window.document.createElement('div');
		stage.setAttribute('data-pakki-stage', 'true');
		const btn = window.document.createElement('button');
		stage.appendChild(btn);
		window.document.body.appendChild(stage);
		try {
			const portal = resolveMorphPortalHost(btn, () => 1_000_000);
			expect(portal.host).toBe(stage);
			expect(portal.zIndex).toBe(22);

			const inner = window.document.createElement('div');
			Object.defineProperty(inner, 'offsetWidth', { value: 280, configurable: true });
			Object.defineProperty(inner, 'scrollWidth', { value: 280, configurable: true });
			Object.defineProperty(inner, 'scrollHeight', { value: 190, configurable: true });
			const safeWithFab = {
				top: 64,
				bottom: 770,
				left: 8,
				right: 382,
				isInsideModal: false,
				fabRect: { left: 324, top: 706, right: 376, bottom: 758 },
			};
			expect(computeEffectiveBottom(safeWithFab, 96, 280)).toBe(696);
			const resized = computeResizedMorphBox({
				curAnchor: { left: 210, top: 590, width: 120, height: 22 },
				innerEl: inner,
				curBase: { left: 210, top: 590, width: 280, height: 80 },
				safe: safeWithFab,
				viewportWidth: 390,
				padding: 8,
				maxWidth: 356,
				maxHeight: 220,
			});
			expect(resized.box.top).toBe(590 + 22 - resized.box.height);
			expect(resized.box.top + resized.box.height).toBeLessThanOrEqual(696);

			const geom = computeMorphFrameGeometry(
				{ left: 210, top: 590, width: 120, height: 22 },
				resized.box,
				{ x: 0, y: 0 },
			);
			expect(geom.popTop).toBe(resized.box.top);
			expect(geom.inB).toBe(0);
			expect(geom.inT).toBeGreaterThan(100);
		} finally {
			stage.remove();
		}
	});
});
