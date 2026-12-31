/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import { cx, h } from '../shell/h.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import {
	cancelPakkiRouteOnHover,
	prefetchPakkiRoute,
	prefetchPakkiRouteChunks,
	prefetchPakkiRouteOnHover,
} from '../core/pakki-warmup.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties, MouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';

export type PakkiButtonProps = {
	type?: 'button' | 'submit' | 'reset' | 'a' | 'routerLink';
	primary?: boolean;
	gradate?: boolean;
	rounded?: boolean;
	inline?: boolean;
	autofocus?: boolean;
	wait?: boolean;
	danger?: boolean;
	full?: boolean;
	small?: boolean;
	large?: boolean;
	transparent?: boolean;
	asLike?: boolean;
	iconOnly?: boolean;
	active?: boolean;
	name?: string;
	value?: string;
	disabled?: boolean;
	href?: string;
	target?: string;
	rel?: string;
	to?: string;
	onNavigate?: (path: string) => void;
	onClick?: (ev: MouseEvent<HTMLElement>) => void;
	className?: string;
	style?: CSSProperties;
	ariaLabel?: string;
	title?: string;
	dataTestId?: string;
	children?: ReactNode;
};

export function PakkiButton({
	type = 'button',
	primary,
	gradate,
	rounded,
	inline,
	autofocus,
	wait,
	danger,
	full,
	small,
	large,
	transparent,
	asLike,
	iconOnly,
	active,
	name,
	value,
	disabled,
	href,
	target,
	rel,
	to,
	onNavigate,
	onClick,
	className,
	style,
	ariaLabel,
	title,
	dataTestId,
	children,
}: PakkiButtonProps) {
	const bridge = useOptionalPakkiBridge();
	const rootElRef = useRef<HTMLElement | null>(null);
	const ripplesElRef = useRef<HTMLDivElement | null>(null);
	const hoveredPrefetchToRef = useRef<string | null>(null);

	useEffect(() => {
		if (hoveredPrefetchToRef.current && hoveredPrefetchToRef.current !== to) {
			cancelPakkiRouteOnHover(hoveredPrefetchToRef.current);
			hoveredPrefetchToRef.current = null;
		}
	}, [to]);

	useEffect(() => () => {
		if (hoveredPrefetchToRef.current) {
			cancelPakkiRouteOnHover(hoveredPrefetchToRef.current);
			hoveredPrefetchToRef.current = null;
		}
	}, []);

	useEffect(() => {
		if (autofocus && rootElRef.current) {
			rootElRef.current.focus({ preventScroll: true });
		}
	}, [autofocus]);

	const handleMouseDown = useCallback((ev: MouseEvent<HTMLElement>) => {
		if (disabled || wait) return;
		const rootEl = rootElRef.current;
		const ripplesEl = ripplesElRef.current;
		if (!rootEl || !ripplesEl) return;

		const rect = rootEl.getBoundingClientRect();
		const x = ev.clientX - rect.left;
		const y = ev.clientY - rect.top;
		const dist = (x1: number, y1: number, x2: number, y2: number) => Math.hypot(x2 - x1, y2 - y1);
		const size = Math.max(
			dist(x, y, 0, 0),
			dist(x, y, rect.width, 0),
			dist(x, y, 0, rect.height),
			dist(x, y, rect.width, rect.height),
		) * 2;

		const ripple = window.document.createElement('div');
		ripple.className = cx(
			styles.btnRipple,
			primary && styles.btnRipplePrimary,
			asLike && styles.btnRippleAsLike,
		);
		ripple.style.left = `${x - 1}px`;
		ripple.style.top = `${y - 1}px`;
		ripplesEl.appendChild(ripple);

		if (typeof ripple.animate === 'function') {
			ripple.animate(
				[
					{ transform: 'scale(1)' },
					{ transform: `scale(${size / 2})` },
				],
				{
					duration: 500,
					easing: 'cubic-bezier(0,.5,0,1)',
					fill: 'forwards',
				},
			);
			const fadeOut = ripple.animate(
				[
					{ opacity: 1 },
					{ opacity: 0 },
				],
				{
					delay: 1000,
					duration: 1000,
					easing: 'ease',
					fill: 'forwards',
				},
			);
			fadeOut.finished.then(
				() => ripple.remove(),
				() => ripple.remove(),
			);
		} else {
			ripple.remove();
		}
	}, [asLike, disabled, primary, wait]);

	const handleClick = useCallback((ev: MouseEvent<HTMLElement>) => {
		if (type !== 'a' && (disabled || wait)) {
			ev.preventDefault();
			return;
		}
		if (type === 'routerLink' && to && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			if (onNavigate) {
				onNavigate(to);
			} else if (bridge) {
				bridge.actions.navigate(to);
			}
		}
		onClick?.(ev);
	}, [bridge, disabled, onClick, onNavigate, to, type, wait]);

	const classes = cx(
		'_button',
		styles.btn,
		primary && styles.btnPrimary,
		gradate && styles.btnGradate,
		rounded && styles.btnRounded,
		inline && styles.btnInline,
		wait && styles.btnWait,
		danger && styles.btnDanger,
		full && styles.btnFull,
		small && styles.btnSmall,
		large && styles.btnLarge,
		transparent && styles.btnTransparent,
		asLike && styles.btnAsLike,
		iconOnly && styles.btnIconOnly,
		active && styles.btnActive,
		className,
	);

	const inner = [
		h('div', {
			key: 'ripples',
			ref: ripplesElRef,
			className: styles.btnRipples,
		}),
		h('div', {
			key: 'content',
			className: styles.btnContent,
		}, children),
	];

	if (type === 'a') {
		return h('a', {
			ref: (node: HTMLAnchorElement | null) => {
				rootElRef.current = node;
			},
			className: classes,
			style,
			href: href ?? '#',
			target,
			rel,
			title,
			'aria-label': ariaLabel,
			'data-testid': dataTestId,
			onMouseDown: handleMouseDown,
			onClick: handleClick,
		}, inner);
	}

	if (type === 'routerLink') {
		const canPrefetch = !disabled && !wait && Boolean(to && to.startsWith('/'));
		const prefetchHover = canPrefetch
			? (ev: ReactPointerEvent<HTMLAnchorElement>) => {
				if (ev.pointerType && ev.pointerType !== 'mouse') return;
				if (hoveredPrefetchToRef.current && hoveredPrefetchToRef.current !== to) {
					cancelPakkiRouteOnHover(hoveredPrefetchToRef.current);
				}
				hoveredPrefetchToRef.current = to!;
				prefetchPakkiRouteOnHover(to!);
			}
			: undefined;
		const prefetchLeave = canPrefetch
			? () => {
				if (hoveredPrefetchToRef.current) {
					cancelPakkiRouteOnHover(hoveredPrefetchToRef.current);
					hoveredPrefetchToRef.current = null;
				} else if (to) {
					cancelPakkiRouteOnHover(to);
				}
			}
			: undefined;
		const prefetchPress = canPrefetch
			? (ev: ReactPointerEvent<HTMLAnchorElement>) => {
				if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
				if (!ev.pointerType || ev.pointerType === 'mouse') {
					if (ev.button !== 0) return;
					prefetchPakkiRoute(to!);
				} else {
					prefetchPakkiRouteChunks(to!);
				}
			}
			: undefined;
		return h('a', {
			ref: (node: HTMLAnchorElement | null) => {
				rootElRef.current = node;
			},
			className: classes,
			style,
			href: to ?? '#',
			target,
			rel,
			title,
			'aria-label': ariaLabel,
			'data-testid': dataTestId,
			onPointerEnter: prefetchHover,
			onPointerLeave: prefetchLeave,
			onPointerDown: prefetchPress,
			onMouseDown: handleMouseDown,
			onClick: handleClick,
		}, inner);
	}

	return h('button', {
		ref: (node: HTMLButtonElement | null) => {
			rootElRef.current = node;
		},
		type,
		name,
		value,
		disabled: Boolean(disabled || wait),
		className: classes,
		style,
		title,
		'aria-label': ariaLabel,
		'data-testid': dataTestId,
		onMouseDown: handleMouseDown,
		onClick: handleClick,
	}, inner);
}
