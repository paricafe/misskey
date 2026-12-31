/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { cx, h } from '../shell/h.js';
import { useOptionalPakkiBridge, useOptionalPakkiShownRoute, usePakkiSnapshotField, usePakkiSnapshotSelector } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { pakkiI18n } from '../core/runtime.js';
import { isPakkiPeerRoute } from '../shell/layout-rules.js';
import { PakkiAvatar, resolvePakkiStaticAvatarUrl } from './PakkiAvatar.js';
import { PakkiTabs } from './PakkiTabs.js';
import { scrollPakkiToTop } from './shared-gesture-state.js';
import styles from './pakki-ui-layout.module.scss';
import type { PakkiTabDeckKind } from './PakkiTabDeck.js';
import type { PakkiTab } from './PakkiTabs.js';
import type { PakkiAvatarUser } from './PakkiAvatar.js';
import type { CSSProperties, MouseEvent, ReactNode, TouchEvent } from 'react';

export type PakkiPageMetadata = {
	title?: string;
	subtitle?: string;
	icon?: string | null;
	avatar?: PakkiAvatarUser | null;
	userName?: ReactNode;
	needWideArea?: boolean;
};

export type PakkiPageHeaderAction = {
	text?: string;
	icon: string;
	highlighted?: boolean;
	danger?: boolean;
	handler: (ev: MouseEvent<HTMLButtonElement>) => void;
};

export type PakkiPageHeaderProps<K extends string = string> = {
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
	onBack?: () => void;
	onOpenAccountMenu?: (anchorEl: HTMLButtonElement) => void;
	className?: string;
	style?: CSSProperties;
};

export function PakkiPageHeader<K extends string = string>({
	metadata,
	tabs = [],
	tab,
	tabDeck,
	onTabChange,
	actions,
	thin = false,
	hideTitle = false,
	hideTitleOnDesktop = false,
	canOmitTitle = false,
	displayMyAvatar = false,
	currentPath,
	onBack,
	onOpenAccountMenu,
	className,
	style,
}: PakkiPageHeaderProps<K>) {
	const bridge = useOptionalPakkiBridge();
	const viewport = usePakkiSnapshotField('viewport');
	const user = usePakkiSnapshotField('user');
	const useStaticAvatars = usePakkiSnapshotField('useStaticAvatars');
	const animation = usePakkiSnapshotField('animation');
	const shownRoute = useOptionalPakkiShownRoute();
	const hasExplicitPath = currentPath !== undefined || shownRoute?.fullPath !== undefined;
	const fallbackFullPath = usePakkiSnapshotSelector((snap) => (hasExplicitPath ? undefined : snap?.fullPath));
	const rootRef = useRef<HTMLDivElement | null>(null);

	const isMobileViewport = isPakkiMobile(viewport);
	const [narrow, setNarrow] = useState(isMobileViewport);

	useLayoutEffect(() => {
		const el = rootRef.current;
		const parent = el?.parentElement;
		if (!el || !parent || typeof window.ResizeObserver !== 'function') return;

		const applyWidth = (width: number) => {
			if (width > 0) {
				const next = width < 500;
				setNarrow((prev) => (prev === next ? prev : next));
			}
		};
		const updateNarrow = (entries?: ResizeObserverEntry[]) => {
			if (!window.document.body.contains(el)) return;
			const entry = entries?.[0];
			const observedWidth = entry?.contentBoxSize?.[0]?.inlineSize ?? entry?.contentRect.width;
			applyWidth(observedWidth !== undefined ? observedWidth : parent.offsetWidth);
		};
		updateNarrow();

		const observer = new window.ResizeObserver(updateNarrow);
		observer.observe(parent);
		return () => observer.disconnect();
	}, []);

	const effectiveHideTitle = Boolean(
		hideTitle
		|| (canOmitTitle && tabs.length > 0)
		|| (hideTitleOnDesktop && !narrow && tabs.length > 0),
	);

	const showHeader = !effectiveHideTitle || tabs.length > 0 || (actions != null && actions.length > 0);
	const resolvedPath = currentPath ?? shownRoute?.fullPath ?? fallbackFullPath ?? '/';
	const normalizedPath = resolvedPath.split('?')[0]?.split('#')[0] ?? '/';
	const isSignedIn = Boolean(user);
	const chatAvailable = Boolean(user?.chatAvailable);
	const isRootPath = normalizedPath === '/' || normalizedPath === '' || normalizedPath === '/timeline';

	const showMobileDrawerTrigger = Boolean(
		!thin
		&& isMobileViewport
		&& !isRootPath
		&& isPakkiPeerRoute(resolvedPath, isSignedIn, chatAvailable, user?.username),
	);

	const showBack = Boolean(
		!thin
		&& normalizedPath !== '/'
		&& normalizedPath !== ''
		&& !showMobileDrawerTrigger,
	);

	const hasActions = actions != null && actions.length > 0;
	const hasTabs = tabs.length > 0;
	const hasTitle = Boolean(metadata && !effectiveHideTitle);
	const showLowerTabs = hasTabs && hasTitle;
	const showUpperTabs = hasTabs && !hasTitle;
	const hasCenteredMobileTitle = !thin && narrow && hasTitle;
	const showRightSpacer = hasCenteredMobileTitle || hasActions;

	const scrollToTop = useCallback(() => {
		const el = rootRef.current;
		if (!el) return;
		scrollPakkiToTop(el, {
			behavior: animation ? 'smooth' : 'instant',
		});
	}, [animation]);

	const handleBackClick = useCallback(() => {
		if (onBack) {
			onBack();
		} else if (bridge) {
			bridge.actions.goBack();
		} else {
			window.history.back();
		}
	}, [bridge, onBack]);

	const handleMobileDrawerClick = useCallback(() => {
		window.dispatchEvent(new window.CustomEvent('pakki:toggle-drawer'));
	}, []);

	if (!showHeader) {
		return null;
	}

	return h('div', {
		ref: rootRef,
		className: cx(styles.pageHeaderRoot, className),
		style,
	},
	h('div', {
		className: cx(
			styles.pageHeaderUpper,
			narrow && styles.pageHeaderSlim,
			thin && styles.pageHeaderThin,
			hasCenteredMobileTitle && styles.pageHeaderHasCenteredTitle,
		),
	},
	showMobileDrawerTrigger && h('button', {
		type: 'button',
		className: cx('_button', styles.pageHeaderMobileAvatarBtn),
		'aria-label': pakkiI18n.ts.menu,
		'data-pakki-drawer-trigger': 'true',
		onClick: handleMobileDrawerClick,
	},
	user
		? h('img', {
			className: styles.pageHeaderMobileAvatarImg,
			src: resolvePakkiStaticAvatarUrl(user.avatarUrl, Boolean(useStaticAvatars), bridge?.actions.getStaticImageUrl) ?? user.avatarUrl,
			alt: user.name ?? user.username,
		})
		: h('i', { className: 'ti ti-menu-2' }),
	),
	showBack && h('button', {
		type: 'button',
		className: cx('_button', styles.pageHeaderBackBtn),
		'data-pakki-back-btn': 'true',
		'aria-label': pakkiI18n.ts.goBack,
		title: pakkiI18n.ts.goBack,
		onClick: handleBackClick,
	}, h('i', { className: 'ti ti-arrow-left' })),
	!thin && (narrow || isMobileViewport) && displayMyAvatar && user && h('button', {
		type: 'button',
		className: cx('_button', styles.pageHeaderUserAvatarBtn),
		onClick: (ev: MouseEvent<HTMLButtonElement>) => onOpenAccountMenu?.(ev.currentTarget),
	}, h(PakkiAvatar, {
		user,
		className: styles.pageHeaderUserAvatarImg,
	})),
	metadata && !effectiveHideTitle && h('div', {
		className: styles.pageHeaderTitleContainer,
		onClick: scrollToTop,
	},
	metadata.avatar
		? h('div', { className: styles.pageHeaderTitleAvatarContainer },
			h(PakkiAvatar, {
				user: metadata.avatar,
				indicator: true,
				className: styles.pageHeaderTitleAvatar,
			}),
		)
		: metadata.icon
			? h('i', { className: cx(styles.pageHeaderTitleIcon, metadata.icon) })
			: null,
	h('div', { className: cx('_nowrap', styles.pageHeaderTitle) },
		metadata.userName
			? metadata.userName
			: metadata.title
				? h('div', { className: '_nowrap' }, metadata.title)
				: null,
		metadata.subtitle && h('div', { className: styles.pageHeaderSubtitle }, metadata.subtitle),
	),
	),
	showUpperTabs && h(PakkiTabs<K>, {
		tabs,
		tab,
		tabDeck,
		variant: 'header',
		centered: true,
		className: styles.pageHeaderTabs,
		onTabChange,
		onTabClick: scrollToTop,
	}),
	showRightSpacer && h('div', { className: styles.pageHeaderButtons },
		actions?.map((action, idx) => h('button', {
			key: `${action.icon}-${idx}`,
			type: 'button',
			className: cx(
				'_button',
				styles.pageHeaderActionBtn,
				action.highlighted && styles.pageHeaderActionHighlighted,
			),
			title: action.text,
			'aria-label': action.text,
			onClick: (ev: MouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				action.handler(ev);
			},
			onTouchStart: (ev: TouchEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
			},
		}, h('i', { className: action.icon }))),
	),
	),
	showLowerTabs && h('div', {
		className: cx(
			styles.pageHeaderLower,
			styles.pageHeaderSlim,
			thin && styles.pageHeaderThin,
		),
	},
	h(PakkiTabs<K>, {
		tabs,
		tab,
		tabDeck,
		variant: 'header',
		centered: true,
		className: styles.pageHeaderTabs,
		onTabChange,
		onTabClick: scrollToTop,
	}),
	),
	);
}
