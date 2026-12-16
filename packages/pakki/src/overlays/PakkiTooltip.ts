/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePakkiSnapshotField } from '../core/host-context.js';
import { schedulePakkiEnterFrame, shouldAnimatePakki } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { computePakkiTooltipPosition } from './overlay-position.js';
import { claimPakkiZIndex } from './overlay-stack.js';
import styles from './pakki-popups-banners.module.scss';
import type { ReactNode } from 'react';

export type PakkiTooltipProps = {
	showing: boolean;
	anchorElement?: HTMLElement | null;
	x?: number;
	y?: number;
	text?: string;
	content?: ReactNode;
	maxWidth?: number;
	direction?: 'top' | 'bottom' | 'right' | 'left';
	innerMargin?: number;
	portal?: boolean;
	onClosed?: () => void;
};

export function PakkiTooltip({
	showing,
	anchorElement = null,
	x,
	y,
	text,
	content,
	maxWidth = 250,
	direction = 'top',
	innerMargin = 0,
	portal = true,
	onClosed,
}: PakkiTooltipProps) {
	const animationField = usePakkiSnapshotField('animation');
	const animated = animationField !== undefined ? animationField : shouldAnimatePakki();
	const rootElRef = useRef<HTMLDivElement | null>(null);
	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	const [rendered, setRendered] = useState(showing);
	const [entered, setEntered] = useState(!animated);
	const [pos, setPos] = useState<{ left: number; top: number; transformOrigin: string }>({
		left: x ?? 0,
		top: y ?? 0,
		transformOrigin: 'center bottom',
	});
	const wasShownRef = useRef(showing);
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;

	const updatePosition = useCallback(() => {
		if (!rootElRef.current || typeof window === 'undefined') return;
		const rect = anchorElement ? anchorElement.getBoundingClientRect() : null;
		const next = computePakkiTooltipPosition({
			anchorRect: rect
				? {
					left: rect.left,
					top: rect.top,
					width: anchorElement?.offsetWidth || rect.width,
					height: anchorElement?.offsetHeight || rect.height,
				}
				: null,
			point: x != null && y != null ? { x, y } : undefined,
			contentSize: {
				width: rootElRef.current.offsetWidth,
				height: rootElRef.current.offsetHeight,
			},
			viewport: {
				innerWidth: window.innerWidth,
				innerHeight: window.innerHeight,
				scrollX: window.scrollX,
				scrollY: window.scrollY,
			},
			direction,
			innerMargin,
		});
		setPos((prev) => (
			prev.left === next.left
			&& prev.top === next.top
			&& prev.transformOrigin === next.transformOrigin
				? prev
				: {
					left: next.left,
					top: next.top,
					transformOrigin: next.transformOrigin,
				}
		));
	}, [anchorElement, direction, innerMargin, x, y]);

	useEffect(() => {
		if (!showing) {
			if (!wasShownRef.current) {
				onClosedRef.current?.();
				return;
			}
			const timer = window.setTimeout(() => {
				setRendered(false);
				onClosedRef.current?.();
			}, animated ? 140 : 0);
			return () => window.clearTimeout(timer);
		}
		wasShownRef.current = true;
		setRendered(true);
		if (!animated) {
			setEntered(true);
			return undefined;
		}
		setEntered(false);
		return schedulePakkiEnterFrame(() => setEntered(true));
	}, [animated, showing]);

	useLayoutEffect(() => {
		if (!rendered || !showing || typeof window === 'undefined') return;
		updatePosition();
		let rafId: number | null = null;
		const scheduleUpdate = () => {
			if (rafId != null) return;
			rafId = window.requestAnimationFrame(() => {
				rafId = null;
				updatePosition();
			});
		};
		window.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true });
		window.addEventListener('resize', scheduleUpdate, { passive: true });

		let resizeObserver: ResizeObserver | null = null;
		if (typeof window.ResizeObserver === 'function') {
			resizeObserver = new window.ResizeObserver(scheduleUpdate);
			if (rootElRef.current) resizeObserver.observe(rootElRef.current);
			if (anchorElement?.isConnected) resizeObserver.observe(anchorElement);
		}

		let mutationObserver: MutationObserver | null = null;
		if (anchorElement && typeof window.MutationObserver === 'function') {
			mutationObserver = new window.MutationObserver(scheduleUpdate);
			mutationObserver.observe(anchorElement, {
				attributes: true,
				attributeFilter: ['style', 'class'],
			});
		}

		return () => {
			if (rafId != null) window.cancelAnimationFrame(rafId);
			window.removeEventListener('scroll', scheduleUpdate, true);
			window.removeEventListener('resize', scheduleUpdate);
			resizeObserver?.disconnect();
			mutationObserver?.disconnect();
		};
	}, [anchorElement, rendered, showing, text, updatePosition]);

	if (!rendered) {
		return null;
	}

	const node = h('div', {
		ref: rootElRef,
		role: 'tooltip',
		className: cx('_acrylic', '_shadow', styles.tooltipRoot, (!showing || !entered) && styles.tooltipHidden),
		style: {
			zIndex,
			maxWidth: `${maxWidth}px`,
			left: `${pos.left}px`,
			top: `${pos.top}px`,
			transformOrigin: pos.transformOrigin,
		},
	}, content ?? text);

	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}
