/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import {
	capturePakkiPaneSnapshot,
	spawnPakkiTapRipple,
	triggerPakkiItemActivation,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { usePakkiSlidingIndicator } from '../core/use-pakki-sliding-indicator.js';
import { cx, h } from '../shell/h.js';
import styles from './pakki-ui-layout.module.scss';
import type { CSSProperties, MouseEvent, WheelEvent } from 'react';

export type PakkiTab<K extends string = string> = {
	key: K;
	title: string;
	icon?: string;
	iconOnly?: boolean;
	onClick?: (ev: MouseEvent<HTMLButtonElement>) => void;
};

export type PakkiTabsProps<K extends string = string> = {
	tabs?: readonly PakkiTab<K>[];
	tab?: K;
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
	onTabChange,
	onTabClick,
	variant = 'standalone',
	centered = false,
	className,
	style,
}: PakkiTabsProps<K>) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const tabsInnerRef = useRef<HTMLDivElement | null>(null);
	const tabButtonRefs = useRef<Map<string, HTMLElement>>(new Map());
	const animated = usePakkiAnimated();
	const tabsSignature = tabs.map((item) => `${item.key}:${item.title}:${item.iconOnly ? 1 : 0}`).join('|');

	const indicator = usePakkiSlidingIndicator({
		containerRef: tabsInnerRef,
		itemRefs: tabButtonRefs,
		activeKey: tab ?? null,
		axis: 'x',
		sizeMode: 'scaleX',
		scaleBasePx: 100,
		layoutKey: tabsSignature,
		animated,
	});
	const prevTabRef = useRef<K | undefined>(tab);

	useLayoutEffect(() => {
		const prev = prevTabRef.current;
		prevTabRef.current = tab;
		if (!animated || prev == null || tab == null || prev === tab) return;
		const prevEl = tabButtonRefs.current.get(prev) ?? null;
		const currEl = tabButtonRefs.current.get(tab) ?? null;
		triggerPakkiItemActivation({ currentEl: currEl, previousEl: prevEl, animated });
	}, [animated, tab]);

	useEffect(() => {
		const container = rootRef.current;
		const activeEl = tab != null ? tabButtonRefs.current.get(tab) : null;
		if (!container || !activeEl) return;
		const left = activeEl.offsetLeft;
		const right = left + activeEl.offsetWidth;
		const viewLeft = container.scrollLeft;
		const viewRight = viewLeft + container.clientWidth;
		if (left < viewLeft) {
			container.scrollLeft = left;
		} else if (right > viewRight) {
			container.scrollLeft = right - container.clientWidth;
		}
	}, [tab, tabs]);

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
		className: cx(styles.tabsInner, indicator.visible && styles.tabsHasIndicator),
	},
		tabs.map((item) => {
			const isActive = item.key === tab;
			const hideLabel = Boolean(item.iconOnly && !isActive);
			return h('button', {
				key: item.key,
				type: 'button',
				ref: (el: HTMLButtonElement | null) => {
					if (el) tabButtonRefs.current.set(item.key, el);
					else tabButtonRefs.current.delete(item.key);
				},
				className: cx('_button', styles.tabBtn, isActive && styles.tabBtnActive),
				title: item.title,
				onMouseDown: () => {
					if (item.key && item.key !== tab) {
						capturePakkiPaneSnapshot('swiper');
						onTabChange?.(item.key);
					}
				},
				onClick: (ev: MouseEvent<HTMLButtonElement>) => {
					spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
					onTabClick?.(item.key);
					if (item.onClick) {
						ev.preventDefault();
						ev.stopPropagation();
						item.onClick(ev);
					} else {
						if (item.key === tab) {
							triggerPakkiItemActivation({ currentEl: ev.currentTarget, previousEl: ev.currentTarget, animated });
						} else {
							capturePakkiPaneSnapshot('swiper');
						}
						onTabChange?.(item.key);
					}
				},
			},
			h('div', { className: styles.tabInner },
				item.icon && h('i', { className: cx(styles.tabIcon, item.icon) }),
				!hideLabel && h('div', { className: cx(styles.tabTitle, styles.tabTitleAnimate) }, item.title),
			),
			);
		}),
		tabs.length > 0 && h('div', {
			className: cx(styles.tabIndicator, !indicator.ready && styles.tabIndicatorInstant),
			'aria-hidden': true,
			'data-pakki-tab-indicator': 'true',
			style: indicator.style,
		}),
	),
	);
}
