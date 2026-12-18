/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { PAKKI_EASING, clamp, shouldAnimatePakki } from '../core/pakki-motion.js';
import type { RefObject } from 'react';

type Anchor = HTMLElement | RefObject<HTMLElement | null> | null;
type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

export function panelDuration(open: boolean, drawer = false) {
	return drawer ? (open ? 330 : 220) : (open ? 280 : 180);
}

function isMobileCompositorPreferred(): boolean {
	if (typeof window === 'undefined') return false;
	if (window.document.body?.dataset?.pakkiViewport === 'mobile') return true;
	return Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse) and (max-width: 767px)')?.matches);
}

// Clip around the nearest point inside the panel on desktop; use compositor-only transform+opacity on mobile WebKit.
export function panelFrames(source: Box | undefined, panel: Box, open: boolean, compositorOnly = false): Keyframe[] {
	const width = Math.min(source?.width || panel.width * 0.7, panel.width);
	const height = Math.min(source?.height || 44, panel.height);
	const x = source ? source.left - panel.left + (source.width - width) / 2 : (panel.width - width) / 2;
	const y = source ? source.top - panel.top + (source.height - height) / 2 : 0;
	const left = clamp(x, 0, panel.width - width);
	const top = clamp(y, 0, panel.height - height);
	if (compositorOnly) {
		const anchorX = source ? clamp(source.left + source.width / 2 - panel.left, 0, panel.width) : panel.width / 2;
		const anchorY = source ? clamp(source.top + source.height / 2 - panel.top, 0, panel.height) : 0;
		const transformOrigin = `${anchorX}px ${anchorY}px`;
		const shiftX = source ? clamp(source.left + source.width / 2 - (panel.left + anchorX), -48, 48) : 0;
		const shiftY = source ? clamp(source.top + source.height / 2 - (panel.top + anchorY), -48, 48) : -8;
		const closed: Keyframe = {
			transformOrigin,
			transform: `translate3d(${shiftX}px, ${shiftY}px, 0) scale(0.86)`,
			opacity: 0,
		};
		const expanded: Keyframe = {
			transformOrigin,
			transform: 'translate3d(0, 0, 0) scale(1)',
			opacity: 1,
		};
		return open
			? [closed, { opacity: 1, offset: 0.45 }, expanded]
			: [expanded, { opacity: 1, offset: 0.45 }, closed];
	}
	const inset = [
		top / panel.height, 1 - (left + width) / panel.width,
		1 - (top + height) / panel.height, left / panel.width,
	].map(ratio => `${100 * Math.max(0, ratio)}%`).join(' ');
	const closed = {
		clipPath: `inset(${inset} round ${Math.min(width / 2, height / 2, 18)}px)`,
		transform: `translate3d(${x - left}px, ${y - top}px, 0)`,
		opacity: 0,
	};
	const expanded = {
		clipPath: 'inset(-44px round 22px)',
		transform: 'translate3d(0, 0, 0)',
		opacity: 1,
	};
	const edge = { clipPath: 'inset(0% round 20px)' };
	return open
		? [closed, { opacity: 1, offset: 0.52 }, { ...edge, offset: 0.9 }, expanded]
		: [expanded, { ...edge, offset: 0.1 }, { opacity: 1, offset: 0.48 }, closed];
}

export function useAnchoredPanel(
	ref: RefObject<HTMLElement | null>,
	anchor: Anchor,
	open: boolean,
	enabled: boolean,
	drawer = false,
	fallback?: Box,
	surfaceSelector?: string,
) {
	const [retained, setRetained] = useState(false);
	const current = useRef<{ panel: HTMLElement; open: boolean; motion?: Animation } | null>(null);
	const origin = useRef<HTMLElement | null>(null);
	const animated = enabled && shouldAnimatePakki();

	useLayoutEffect(() => () => current.current?.motion?.cancel(), []);
	useLayoutEffect(() => {
		const container = ref.current;
		const panel = surfaceSelector && container ? container.querySelector<HTMLElement>(surfaceSelector) ?? container : container;
		if (!animated || !panel?.animate || (!open && !current.current)) {
			current.current?.motion?.cancel();
			current.current = null;
			origin.current = null;
			setRetained(false);
			return;
		}
		if (open) {
			origin.current = anchor instanceof HTMLElement ? anchor : anchor?.current ?? null;
			setRetained(true);
		}
		// Popup positioning commits a second layout pass before the first paint.
		let disposed = false;
		queueMicrotask(() => {
			if (disposed || !panel.isConnected) return;
			const previous = current.current;
			if (previous?.panel === panel && previous.open === open) return;
			let motion = previous?.motion;
			if (motion?.playState === 'running' && previous?.panel === panel) {
				motion.reverse();
			} else {
				motion?.cancel();
				const target = panel.getBoundingClientRect();
				if (!target.width || !target.height) {
					current.current = null;
					setRetained(false);
					return;
				}
				const button = origin.current;
				const icon = button?.querySelector(':scope > svg:only-child');
				const source = button?.isConnected ? (icon ?? button).getBoundingClientRect() : undefined;
				const vp = window.visualViewport;
				const minViewportTop = Math.min(0, vp?.offsetTop ?? 0);
				const maxViewportBottom = Math.max(window.innerHeight, (vp?.offsetTop ?? 0) + (vp?.height || window.innerHeight));
				const visible = source && source.width && source.height && source.bottom > minViewportTop && source.top < maxViewportBottom;
				const compositorOnly = isMobileCompositorPreferred();
				motion = panel.animate(panelFrames(visible ? source : fallback, target, open, compositorOnly), {
					duration: panelDuration(open, drawer),
					easing: open ? PAKKI_EASING.settle : PAKKI_EASING.exit,
					fill: 'both',
				});
			}
			current.current = { panel, open, motion };
			motion.onfinish = () => {
				if (current.current?.motion !== motion) return;
				if (open) {
					motion.cancel();
					current.current = { panel, open };
				} else {
					current.current = null;
					origin.current = null;
					setRetained(false);
				}
			};
		});
		return () => { disposed = true; };
	}, [anchor, animated, drawer, fallback, open, ref, surfaceSelector]);

	return open || (animated && retained);
}
