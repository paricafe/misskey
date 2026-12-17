/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { schedulePakkiEnterFrame } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { revealTab, TAB_SETTLE_MOTION, trackTabPan, useTabIndicator } from './use-tab-indicator.js';
import styles from './pakki-ui-layout.module.scss';
import type { PakkiTabDeckKind } from './PakkiTabDeck.js';
import type { CSSProperties, MouseEvent, WheelEvent } from 'react';

export type PakkiTab<K extends string = string> = {
	key: K;
	title: string;
	icon?: string;
	svgPath?: string;
	iconOnly?: boolean;
	hideLabel?: boolean;
	onClick?: (ev: MouseEvent<HTMLButtonElement>) => void;
};

export type PakkiTabsProps<K extends string = string> = {
	tabs?: readonly PakkiTab<K>[];
	tab?: K;
	tabDeck?: PakkiTabDeckKind;
	onTabChange?: (key: K) => void;
	onTabClick?: (key: K) => void;
	variant?: 'standalone' | 'header';
	centered?: boolean;
	tabHighlightUpper?: boolean;
	className?: string;
	style?: CSSProperties;
};

export function PakkiTabs<K extends string = string>({
	tabs = [],
	tab,
	tabDeck,
	onTabChange,
	onTabClick,
	variant = 'standalone',
	centered = false,
	className,
	style,
}: PakkiTabsProps<K>) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const tabsInnerRef = useRef<HTMLDivElement | null>(null);
	const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
	const [indicatorBox, setIndicatorBox] = useState<{ x: number; w: number }>({ x: 0, w: 0 });
	const [indicatorReady, setIndicatorReady] = useState(false);
	const indicatorRef = useTabIndicator(indicatorBox.w, indicatorReady && !tabDeck);
	const hasIndicator = indicatorBox.w > 0;
	const tabsSignature = tabs.map((item) => `${item.key}:${item.title}:${item.iconOnly ? 1 : 0}`).join('|');

	useLayoutEffect(() => {
		if (!tabDeck || !tab) return;
		const page = rootRef.current?.closest<HTMLElement>('[data-pakki-swiper], ._pageScrollable, ._pageScrollableReversed');
		const indicator = indicatorRef.current;
		if (!page || !indicator) return;
		return trackTabPan(page, indicator, tabDeck, tabs, tab, tabButtonRefs.current);
	}, [indicatorRef, tabDeck, tab, tabs]);

	const measureIndicator = useCallback(() => {
		const activeEl = tab != null ? tabButtonRefs.current[tab] : null;
		if (!activeEl || activeEl.offsetWidth <= 0) {
			setIndicatorBox((prev) => (prev.w === 0 ? prev : { x: 0, w: 0 }));
			return;
		}
		const nextX = activeEl.offsetLeft;
		const nextW = activeEl.offsetWidth;
		setIndicatorBox((prev) => (prev.x === nextX && prev.w === nextW ? prev : { x: nextX, w: nextW }));
	}, [tab]);

	useLayoutEffect(() => {
		measureIndicator();
		const innerEl = tabsInnerRef.current;
		const cleanups: (() => void)[] = [];
		if (innerEl && typeof ResizeObserver !== 'undefined') {
			const observer = new ResizeObserver(() => measureIndicator());
			observer.observe(innerEl);
			cleanups.push(() => observer.disconnect());
		}
		if (typeof window !== 'undefined') {
			const onWindowResize = () => {
				if (tabsInnerRef.current?.closest('[aria-hidden="true"], [inert]')) return;
				measureIndicator();
			};
			window.addEventListener('resize', onWindowResize);
			cleanups.push(() => window.removeEventListener('resize', onWindowResize));
		}
		return () => {
			for (const cleanup of cleanups) cleanup();
		};
	}, [measureIndicator, tabsSignature]);

	useEffect(() => {
		if (!hasIndicator) {
			setIndicatorReady(false);
			return undefined;
		}
		return schedulePakkiEnterFrame(() => setIndicatorReady(true));
	}, [hasIndicator]);

	useLayoutEffect(() => {
		const container = rootRef.current;
		const activeEl = tab != null ? tabButtonRefs.current[tab] : null;
		if (container && activeEl) revealTab(container, activeEl, indicatorReady);
	}, [tab, indicatorBox, indicatorReady]);

	const handleWheel = useCallback((ev: WheelEvent<HTMLDivElement>) => {
		if (variant !== 'header') return;
		if (ev.deltaY !== 0 && ev.deltaX === 0) {
			ev.preventDefault();
			ev.stopPropagation();
			ev.currentTarget.scrollBy({
				left: ev.deltaY,
				behavior: 'instant',
			});
		}
	}, [variant]);

	return h('div', {
		ref: rootRef,
		className: cx(
			styles.tabs,
			variant === 'header' && styles.tabsHeaderVariant,
			centered && styles.tabsCentered,
			className,
		),
		style,
		onWheel: variant === 'header' ? handleWheel : undefined,
	},
	h('div', {
		ref: tabsInnerRef,
		className: cx(styles.tabsInner, hasIndicator && styles.tabsHasIndicator),
	},
		tabs.map((item) => {
			const isActive = item.key === tab;
			const hideLabel = Boolean(item.hideLabel || (item.iconOnly && !isActive));
			const iconNode = item.svgPath
				? h('svg', {
					viewBox: '0 0 24 24',
					width: 18,
					height: 18,
					fill: 'currentColor',
					'aria-hidden': true,
					className: styles.tabIcon,
					style: { display: 'block', flexShrink: 0 },
				}, h('path', { d: item.svgPath }))
				: (item.icon && h('i', { className: cx(styles.tabIcon, item.icon) }));

			return h('button', {
				key: item.key,
				type: 'button',
				ref: (el: HTMLButtonElement | null) => {
					tabButtonRefs.current[item.key] = el;
				},
				className: cx('_button', styles.tabBtn, isActive && styles.tabBtnActive),
				'aria-label': item.hideLabel ? item.title : undefined,
				title: item.title,
				onMouseDown: tabDeck ? undefined : () => {
					if (item.key) {
						onTabChange?.(item.key);
					}
				},
				onClick: (ev: MouseEvent<HTMLButtonElement>) => {
					if (!tabDeck || isActive) onTabClick?.(item.key);
					if (item.onClick) {
						ev.preventDefault();
						ev.stopPropagation();
						item.onClick(ev);
					} else {
						onTabChange?.(item.key);
					}
				},
			},
			h('div', { className: styles.tabInner },
				iconNode,
				!hideLabel && h('div', { className: cx(styles.tabTitle, styles.tabTitleAnimate) }, item.title),
			),
			);
		}),
		tabs.length > 0 && h('div', {
			ref: indicatorRef,
			className: cx(styles.tabIndicator, !indicatorReady && styles.tabIndicatorInstant),
			'aria-hidden': true,
			'data-pakki-tab-indicator': 'true',
			style: {
				['--settle' as string]: tabDeck ? TAB_SETTLE_MOTION : undefined,
				opacity: hasIndicator ? 1 : 0,
				width: tabDeck ? `var(--pan-width, ${indicatorBox.w}px)` : `${indicatorBox.w}px`,
				translate: tabDeck ? `var(--pan-left, ${indicatorBox.x}px) 0` : `${indicatorBox.x}px 0`,
			},
		}),
	),
	);
}
