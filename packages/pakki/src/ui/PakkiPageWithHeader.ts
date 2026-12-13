/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { Fragment, cx, h } from '../shell/h.js';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { PakkiStickyContainer } from './PakkiStickyContainer.js';
import { PakkiPageHeader } from './PakkiPageHeader.js';
import { PakkiTabs } from './PakkiTabs.js';
import { PakkiSwiper } from './PakkiSwiper.js';
import { scrollPakkiInContainer } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { PakkiTabDeckKind } from './PakkiTabDeck.js';
import type { PakkiSwiperOverswipeEndDetail } from './PakkiSwiper.js';
import type { PakkiTab } from './PakkiTabs.js';
import type { PakkiPageHeaderAction, PakkiPageMetadata } from './PakkiPageHeader.js';
import type { CSSProperties, ReactNode } from 'react';

export type PakkiPageWithHeaderHandle = {
	scrollToTop: () => void;
};

export type PakkiPageWithHeaderProps<K extends string = string> = {
	metadata?: PakkiPageMetadata | null;
	tabs?: readonly PakkiTab<K>[];
	tab?: K;
	tabDeck?: PakkiTabDeckKind;
	onTabChange?: (key: K) => void;
	actions?: readonly PakkiPageHeaderAction[] | null;
	thin?: boolean;
	hideTitle?: boolean;
	hideTitleOnDesktop?: boolean;
	canOmitTitle?: boolean;
	displayMyAvatar?: boolean;
	currentPath?: string;
	reversed?: boolean;
	swipable?: boolean;
	enableHorizontalSwipe?: boolean;
	showPageTabBarBottom?: boolean;
	allowOverswipeStart?: boolean;
	liveOverswipeStart?: boolean;
	onOverswipeStart?: () => void;
	onOverswipeMove?: (detail: { deltaX: number }) => void;
	onOverswipeEnd?: (detail: PakkiSwiperOverswipeEndDetail) => void;
	onBack?: () => void;
	onOpenAccountMenu?: (anchorEl: HTMLButtonElement) => void;
	footer?: ReactNode;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
};

export const PakkiPageWithHeader = forwardRef<PakkiPageWithHeaderHandle, PakkiPageWithHeaderProps<string>>((
	{
		metadata,
		tabs = [],
		tab,
		tabDeck,
		onTabChange,
		actions,
		thin,
		hideTitle,
		hideTitleOnDesktop,
		canOmitTitle,
		displayMyAvatar,
		currentPath,
		reversed = false,
		swipable = true,
		enableHorizontalSwipe = true,
		showPageTabBarBottom = false,
		allowOverswipeStart = false,
		liveOverswipeStart = false,
		onOverswipeStart,
		onOverswipeMove,
		onOverswipeEnd,
		onBack,
		onOpenAccountMenu,
		footer,
		children,
		className,
		style,
	},
	ref,
) => {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const snapshot = useOptionalPakkiSnapshot();

	const scrollToTop = useCallback(() => {
		if (!rootRef.current) return;
		scrollPakkiInContainer(rootRef.current, {
			top: 0,
			behavior: snapshot?.animation ? 'smooth' : 'instant',
		});
	}, [snapshot?.animation]);

	useImperativeHandle(ref, () => ({
		scrollToTop,
	}), [scrollToTop]);

	const shouldUseBottomTabs = showPageTabBarBottom && tabs.length > 0;
	const shouldUseSwiper = !tabDeck && swipable && ((enableHorizontalSwipe && tabs.length > 1) || allowOverswipeStart);

	const headerEl = h(PakkiPageHeader, {
		metadata,
		tabs: shouldUseBottomTabs ? undefined : tabs,
		tab,
		tabDeck,
		onTabChange,
		actions,
		thin,
		hideTitle,
		hideTitleOnDesktop,
		canOmitTitle,
		displayMyAvatar,
		currentPath,
		onBack,
		onOpenAccountMenu,
	});

	const footerEl = (footer || shouldUseBottomTabs)
		? h(Fragment, null,
			footer,
			shouldUseBottomTabs && h('div', {
				className: styles.pageWithHeaderFooterTabs,
			}, h(PakkiTabs, {
				tabs,
				tab,
				tabDeck,
				centered: true,
				tabHighlightUpper: true,
				onTabChange,
			})),
		)
		: undefined;

	return h('div', {
		ref: rootRef,
		className: cx(reversed ? '_pageScrollableReversed' : '_pageScrollable', className),
		style,
	},
	h(PakkiStickyContainer, {
		header: headerEl,
		footer: footerEl,
	},
	h('div', { className: styles.pageWithHeaderBody },
		shouldUseSwiper
			? h(PakkiSwiper, {
				tabs,
				tab,
				enableHorizontalSwipe,
				allowOverswipeStart,
				liveOverswipeStart,
				onTabChange,
				onOverswipeStart,
				onOverswipeMove,
				onOverswipeEnd,
			}, children)
			: children,
	),
	),
	);
},
);
