/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
	claimPakkiZIndex,
	clampPakkiLightboxPan,
	computePakkiAnchoredPosition,
	computePakkiLightboxSourceTransform,
	computePakkiModalPopupPosition,
	computePakkiPredictionConePolygon,
	computePakkiPredictionConePolygonWithY,
	computePakkiSubmenuPosition,
	computePakkiTooltipPosition,
	computePakkiUserPopupPosition,
	formatPakkiHms,
	isPakkiFollowersVisibleForMe,
	isPakkiFollowingVisibleForMe,
	resetPakkiZIndexesForTest,
	resolvePakkiModalType,
} from '../src/overlays/index.js';

describe('Batch 1.2 overlay math & policy helpers', () => {
	afterEach(() => {
		resetPakkiZIndexesForTest();
	});

	it('claims monotonically increasing z-index per priority tier', () => {
		expect(claimPakkiZIndex('low')).toBe(1_000_100);
		expect(claimPakkiZIndex('low')).toBe(1_000_200);
		expect(claimPakkiZIndex('middle')).toBe(2_000_100);
		expect(claimPakkiZIndex('high')).toBe(3_000_100);
		expect(claimPakkiZIndex('veryLow')).toBe(500_100);
	});

	it('resolves modal type across desktop, mobile popups, and explicit dialogs', () => {
		expect(resolvePakkiModalType('auto', { menuStyle: 'auto', isTouchUsing: false, isSmartphone: false, hasAnchor: true })).toBe('popup');
		expect(resolvePakkiModalType('auto', { menuStyle: 'auto', isTouchUsing: false, isSmartphone: false, hasAnchor: false })).toBe('dialog');
		expect(resolvePakkiModalType('auto', { menuStyle: 'auto', isTouchUsing: true, isSmartphone: true, hasAnchor: true })).toBe('popup');
		expect(resolvePakkiModalType('drawer', { menuStyle: 'drawer', isTouchUsing: true, isSmartphone: true, hasAnchor: true })).toBe('popup');
		expect(resolvePakkiModalType('auto', { isTouchUsing: true, isSmartphone: true, hasAnchor: false })).toBe('dialog');
		expect(resolvePakkiModalType('dialog', { isTouchUsing: true, isSmartphone: true, hasAnchor: true })).toBe('dialog');
		expect(resolvePakkiModalType('auto', { menuStyle: 'drawer', isTouchUsing: false, isSmartphone: false, hasAnchor: true })).toBe('drawer');
		expect(resolvePakkiModalType('popup', { menuStyle: 'drawer', isTouchUsing: true, isSmartphone: true, hasAnchor: true })).toBe('popup');
	});

	it('aligns mobile popups below the row or above a low button, with margins on both sides', () => {
		const viewport = { top: 0, left: 0, width: 390, height: 844 };
		const place = (left: number, top: number) => computePakkiAnchoredPosition({
			viewport, width: 220, height: 200, anchorRect: { left, top, width: 40, height: 40 },
		});
		expect(place(6, 12)).toMatchObject({ left: 12, top: 58, transformOrigin: '14px top' });
		expect(place(344, 750)).toMatchObject({ left: 158, top: 544, transformOrigin: '206px bottom' });
		expect(place(175, 385)).toMatchObject({ left: 85, top: 431 });
	});

	it('keeps the trigger visible on short landscape screens', () => {
		const viewport = { left: 0, top: 0, width: 844, height: 390 };
		const below = computePakkiAnchoredPosition({ viewport, width: 300, height: 307, anchorRect: { left: 467, top: 120, width: 68, height: 34 } });
		expect(below).toMatchObject({ top: 160, maxHeight: 218 });
		const above = computePakkiAnchoredPosition({ viewport, width: 286, height: 466, anchorRect: { left: 334, top: 266, width: 42, height: 40 } });
		expect(above).toMatchObject({ top: 12, maxHeight: 248 });
	});

	it.each([
		[0, 0, 320, 568],
		[0, 0, 390, 844],
		[44, 0, 756, 369],
		[0, 116, 390, 298],
		[40, 72, 250, 192],
	])('fits all four edges of the visible viewport (%i, %i) %i × %i even for oversized panels', (left, top, width, height) => {
		const viewport = { left, top, width, height };
		for (const x of [-32, 0, width / 2, width - 24, width + 80]) {
			for (const y of [-80, 12, height / 2, height - 40, height + 240]) {
				const anchorRect = { left: left + x, top: top + y, width: 44, height: 44 };
				const pos = computePakkiAnchoredPosition({ viewport, anchorRect, width: 800, height: 900 });
				expect(pos.left).toBeGreaterThanOrEqual(left + 12);
				expect(pos.top).toBeGreaterThanOrEqual(top + 12);
				expect(pos.left + pos.maxWidth).toBeLessThanOrEqual(left + width - 12);
				expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(top + height - 12);
				expect(pos.maxHeight).toBeGreaterThanOrEqual(Math.min(height - 24, 192));
			}
		}
	});

	it('positions modal popups below, flips above when underSpace < upperSpace / 3, and clamps right edge', () => {
		const bottomFit = computePakkiModalPopupPosition({
			anchorRect: { left: 200, top: 80, width: 40, height: 32 },
			contentSize: { width: 200, height: 220 },
			viewport: { innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0 },
		});
		expect(bottomFit.top).toBe(112);
		expect(bottomFit.left).toBe(120);
		expect(bottomFit.transformOrigin).toBe('center top');

		const flippedUp = computePakkiModalPopupPosition({
			anchorRect: { left: 1080, top: 700, width: 100, height: 32 },
			contentSize: { width: 220, height: 240 },
			viewport: { innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 100 },
			fixed: true,
		});
		expect(flippedUp.top).toBe(460);
		expect(flippedUp.left).toBe(964);
		expect(flippedUp.maxHeight).toBe(684);
		expect(flippedUp.transformOrigin).toBe('center bottom');
	});

	it('flips tooltip from top to bottom and left to right near viewport edges', () => {
		const flipDown = computePakkiTooltipPosition({
			anchorRect: { left: 100, top: 10, width: 40, height: 24 },
			contentSize: { width: 120, height: 32 },
			viewport: { innerWidth: 800, innerHeight: 600, scrollX: 0, scrollY: 0 },
			direction: 'top',
		});
		expect(flipDown.resolvedDirection).toBe('bottom');
		expect(flipDown.top).toBe(34);
		expect(flipDown.transformOrigin).toBe('center top');

		const flipRight = computePakkiTooltipPosition({
			anchorRect: { left: 12, top: 150, width: 40, height: 24 },
			contentSize: { width: 120, height: 32 },
			viewport: { innerWidth: 800, innerHeight: 600, scrollX: 0, scrollY: 0 },
			direction: 'left',
			innerMargin: 4,
		});
		expect(flipRight.resolvedDirection).toBe('right');
		expect(flipRight.left).toBe(56);
		expect(flipRight.transformOrigin).toBe('left center');

		const clampedRight = computePakkiTooltipPosition({
			anchorRect: { left: 760, top: 150, width: 32, height: 24 },
			contentSize: { width: 140, height: 32 },
			viewport: { innerWidth: 800, innerHeight: 600, scrollX: 0, scrollY: 0 },
			direction: 'bottom',
		});
		expect(clampedRight.left).toBe(659);
	});

	it('flips submenus left when hitting right viewport edge and clamps bottom', () => {
		const pos = computePakkiSubmenuPosition({
			anchorRect: { left: 820, top: 520, width: 180, height: 32 },
			rootRect: { left: 820, top: 400, width: 200, height: 180 },
			submenuSize: { width: 210, height: 150 },
			viewport: { innerWidth: 1024, innerHeight: 620 },
			anchorOffsetWidth: 200,
		});
		expect(pos.left).toBe(-210);
		expect(pos.top).toBe(54);
	});

	it('computes directional prediction cone polygons', () => {
		const rightCone = computePakkiPredictionConePolygon({
			clientX: 250,
			itemRect: { left: 200, top: 100, width: 160, height: 30 },
			rootRect: { left: 200, top: 80, width: 160, height: 200 },
			childRect: { left: 360, top: 100, width: 160, height: 120 },
		});
		expect(rightCone.direction).toBe('toRight');
		expect(rightCone.polygon).toContain('101%');

		const leftCone = computePakkiPredictionConePolygonWithY({
			clientX: 410,
			itemRect: { left: 360, top: 100, width: 160, height: 30 },
			rootRect: { left: 360, top: 80, width: 160, height: 200 },
			childRect: { left: 180, top: 100, width: 160, height: 120 },
		});
		expect(leftCone.direction).toBe('toLeft');
		expect(leftCone.polygon).toContain('0%');
	});

	it('computes user popup coordinates, lightbox FLIP transforms, pan clamping, and hms', () => {
		const up = computePakkiUserPopupPosition({
			sourceRect: { left: 20, top: 60, width: 48, height: 48 },
			viewport: { innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0 },
		});
		expect(up).toEqual({ left: 1, top: 108 });

		const flipCover = computePakkiLightboxSourceTransform({
			fit: 'cover',
			contentRenderingRect: { left: 200, top: 100, width: 800, height: 600 },
			sourceRect: { left: 40, top: 50, width: 120, height: 120 },
		});
		expect(flipCover.scale).toBeCloseTo(0.2);

		expect(clampPakkiLightboxPan({ x: 80, y: -900, scale: 2 }, { width: 500, height: 400 }, 24)).toEqual({
			x: 24,
			y: -424,
			scale: 2,
		});
		expect(clampPakkiLightboxPan({ x: 80, y: 80, scale: 1 }, { width: 500, height: 400 }, 24)).toEqual({
			x: 0,
			y: 0,
			scale: 1,
		});

		expect(formatPakkiHms(65_000)).toBe('01:05');
		expect(formatPakkiHms(3_661_000)).toBe('01:01:01');
	});

	it('enforces follower/following visibility rules', () => {
		const target = {
			id: 'u2',
			username: 'bob',
			notesCount: 10,
			followingCount: 5,
			followersCount: 8,
			followingVisibility: 'private',
			followersVisibility: 'followers',
			isFollowing: false,
		};
		expect(isPakkiFollowingVisibleForMe(target, { id: 'u1' })).toBe(false);
		expect(isPakkiFollowingVisibleForMe(target, { id: 'u2' })).toBe(true);
		expect(isPakkiFollowersVisibleForMe(target, { id: 'u1' })).toBe(false);
		expect(isPakkiFollowersVisibleForMe({ ...target, isFollowing: true }, { id: 'u1' })).toBe(true);
		expect(isPakkiFollowersVisibleForMe(target, { id: 'mod1', isModerator: true })).toBe(true);
	});
});
