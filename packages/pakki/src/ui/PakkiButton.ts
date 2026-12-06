/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import { cx, h } from '../shell/h.js';
import { useOptionalPakkiBridge } from '../core/host-context.js';
import {
	cancelPakkiWaapi,
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties, MouseEvent, ReactNode } from 'react';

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
	const animated = usePakkiAnimated();
	const rootElRef = useRef<HTMLElement | null>(null);
	const ripplesElRef = useRef<HTMLDivElement | null>(null);
	const activeRipplesRef = useRef<Set<() => void>>(new Set());

	useEffect(() => {
		if (autofocus && rootElRef.current) {
			rootElRef.current.focus();
		}
	}, [autofocus]);

	useEffect(() => () => {
		const cleanups = Array.from(activeRipplesRef.current);
		activeRipplesRef.current.clear();
		for (const cleanup of cleanups) {
			cleanup();
		}
	}, []);

	const handleMouseDown = useCallback((ev: MouseEvent<HTMLElement>) => {
		if (disabled || wait || !animated) return;
		const rootEl = rootElRef.current;
		const ripplesEl = ripplesElRef.current;
		if (!rootEl || !ripplesEl) return;

		const rect = rootEl.getBoundingClientRect();
		const x = rect.width > 0 ? ev.clientX - rect.left : 0;
		const y = rect.height > 0 ? ev.clientY - rect.top : 0;
		const dist = (x1: number, y1: number, x2: number, y2: number) => Math.hypot(x2 - x1, y2 - y1);
		const size = Math.max(
			40,
			Math.max(
				dist(x, y, 0, 0),
				dist(x, y, rect.width, 0),
				dist(x, y, 0, rect.height),
				dist(x, y, rect.width, rect.height),
			) * 2,
		);

		const ripple = window.document.createElement('div');
		ripple.className = cx(
			styles.btnRipple,
			primary && styles.btnRipplePrimary,
			asLike && styles.btnRippleAsLike,
		);
		ripple.style.left = `${x - 1}px`;
		ripple.style.top = `${y - 1}px`;
		ripplesEl.appendChild(ripple);

		const scaleTarget = (size / 2).toFixed(2);
		let anim: Animation | null = null;
		let timer = 0;
		let cleaned = false;
		const cleanup = () => {
			if (cleaned) return;
			cleaned = true;
			if (timer !== 0) {
				window.clearTimeout(timer);
				timer = 0;
			}
			activeRipplesRef.current.delete(cleanup);
			cancelPakkiWaapi(anim);
			anim = null;
			ripple.remove();
		};

		anim = runPakkiWaapi(
			ripple,
			[
				{ transform: 'scale(0.5)', opacity: 0.9 },
				{ transform: `scale(${scaleTarget})`, opacity: 0.45, offset: 0.45 },
				{ transform: `scale(${scaleTarget})`, opacity: 0 },
			],
			{
				duration: 380,
				easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
				fill: 'forwards',
			},
		);

		if (!anim) {
			ripple.remove();
			return;
		}

		activeRipplesRef.current.add(cleanup);
		timer = window.setTimeout(cleanup, 460);
		if (anim.finished && typeof anim.finished.then === 'function') {
			void anim.finished.then(cleanup, cleanup);
		}
	}, [animated, asLike, disabled, primary, wait]);

	const handleClick = useCallback((ev: MouseEvent<HTMLElement>) => {
		if (type !== 'a' && (disabled || wait)) {
			ev.preventDefault();
			return;
		}
		recordPakkiInteractionOrigin(ev);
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
