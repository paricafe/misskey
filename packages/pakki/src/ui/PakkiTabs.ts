/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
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
	const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

	useEffect(() => {
		const container = rootRef.current;
		const activeEl = tab != null ? tabButtonRefs.current[tab] : null;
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
	h('div', { className: styles.tabsInner },
		tabs.map((item) => {
			const isActive = item.key === tab;
			const hideLabel = Boolean(item.iconOnly && !isActive);
			return h('button', {
				key: item.key,
				type: 'button',
				ref: (el: HTMLButtonElement | null) => {
					tabButtonRefs.current[item.key] = el;
				},
				className: cx('_button', styles.tabBtn, isActive && styles.tabBtnActive),
				title: item.title,
				onMouseDown: () => {
					if (item.key) {
						onTabChange?.(item.key);
					}
				},
				onClick: (ev: MouseEvent<HTMLButtonElement>) => {
					onTabClick?.(item.key);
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
				item.icon && h('i', { className: cx(styles.tabIcon, item.icon) }),
				!hideLabel && h('div', { className: cx(styles.tabTitle, styles.tabTitleAnimate) }, item.title),
			),
			);
		}),
	),
	);
}
