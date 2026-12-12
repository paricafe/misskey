/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { resolveViewportMode } from '../core/viewport.js';

export type PakkiDrawerDragEventDetail =
	| {
		phase: 'move';
		deltaX: number;
	}
	| {
		phase: 'end';
		deltaX: number;
		velocityX: number;
		canceled?: boolean;
	};

export type PakkiDrawerReleaseInput = {
	offsetPx: number;
	drawerWidth: number;
	velocityX: number;
	wasOpen: boolean;
	canceled?: boolean;
};

export function resolvePakkiDrawerWidth(viewportWidth: number): number {
	if (resolveViewportMode(viewportWidth) === 'mobile') {
		return Math.min(296, Math.round(viewportWidth * 0.8));
	}
	return 300;
}

export function clampPakkiDrawerOffset(rawOffsetPx: number, drawerWidth: number): number {
	if (drawerWidth <= 0) return 0;
	return Math.max(0, Math.min(drawerWidth, rawOffsetPx));
}

export function shouldOpenPakkiDrawerOnRelease(input: PakkiDrawerReleaseInput): boolean {
	if (input.canceled) return input.wasOpen;
	if (input.velocityX > 0.35) return true;
	if (input.velocityX < -0.35) return false;
	if (!input.wasOpen) {
		return input.offsetPx >= Math.min(input.drawerWidth * 0.35, 96);
	}
	return input.offsetPx > input.drawerWidth * 0.65;
}

export function syncPointerCapture(el: Element | null, pointerId: number, capture: boolean): void {
	if (!el) return;
	try {
		if (capture) {
			el.setPointerCapture?.(pointerId);
		} else if (el.hasPointerCapture?.(pointerId)) {
			el.releasePointerCapture(pointerId);
		}
	} catch {
		return;
	}
}
