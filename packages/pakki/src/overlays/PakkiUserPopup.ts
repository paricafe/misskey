/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import { formatPakkiNumber } from '../core/locale-format.js';
import { pakkiI18n } from '../core/runtime.js';
import { schedulePakkiEnterFrame, shouldAnimatePakki } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar, formatPakkiAcct, getPakkiUserPagePath } from '../ui/PakkiAvatar.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { computePakkiUserPopupPosition } from './overlay-position.js';
import { claimPakkiZIndex } from './overlay-stack.js';
import styles from './pakki-popups-banners.module.scss';
import type { PakkiAvatarUser } from '../ui/PakkiAvatar.js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiUserPopupUser = PakkiAvatarUser & {
	id: string;
	username: string;
	name?: string | null;
	host?: string | null;
	bannerUrl?: string | null;
	description?: string | null;
	notesCount: number;
	followingCount: number;
	followersCount: number;
	followingVisibility?: 'public' | 'followers' | 'private' | string;
	followersVisibility?: 'public' | 'followers' | 'private' | string;
	isFollowing?: boolean;
	isFollowed?: boolean;
	isLocked?: boolean;
	hasPendingFollowRequestFromYou?: boolean;
};

export type PakkiUserPopupViewer = {
	id: string;
	isAdmin?: boolean;
	isModerator?: boolean;
} | null | undefined;

export function isPakkiFollowingVisibleForMe(user: PakkiUserPopupUser, viewer?: PakkiUserPopupViewer): boolean {
	if (viewer && (viewer.id === user.id || viewer.isAdmin || viewer.isModerator)) {
		return true;
	}
	if (user.followingVisibility === 'private') return false;
	if (user.followingVisibility === 'followers') return Boolean(user.isFollowing);
	return true;
}

export function isPakkiFollowersVisibleForMe(user: PakkiUserPopupUser, viewer?: PakkiUserPopupViewer): boolean {
	if (viewer && (viewer.id === user.id || viewer.isAdmin || viewer.isModerator)) {
		return true;
	}
	if (user.followersVisibility === 'private') return false;
	if (user.followersVisibility === 'followers') return Boolean(user.isFollowing);
	return true;
}

function formatCompactCount(value: number): string {
	return Number.isFinite(value) ? formatPakkiNumber(value) : '0';
}

export type PakkiUserPopupProps = {
	showing: boolean;
	user?: PakkiUserPopupUser | null;
	loading?: boolean;
	error?: boolean;
	viewer?: PakkiUserPopupViewer;
	followBusy?: boolean;
	source: HTMLElement | null;
	staticBannerUrl?: string | null;
	portal?: boolean;
	renderBio?: (bio: string) => ReactNode;
	onRetry?: () => void;
	onToggleFollow?: (user: PakkiUserPopupUser) => void;
	onOpenMenu?: (user: PakkiUserPopupUser, anchorEl: HTMLElement) => void;
	onNavigate?: (path: string) => void;
	onMouseOver?: () => void;
	onMouseLeave?: () => void;
	onClosed?: () => void;
};

export function PakkiUserPopup({
	showing,
	user = null,
	loading = false,
	error = false,
	viewer = null,
	followBusy = false,
	source,
	staticBannerUrl,
	portal = true,
	renderBio,
	onRetry,
	onToggleFollow,
	onOpenMenu,
	onNavigate,
	onMouseOver,
	onMouseLeave,
	onClosed,
}: PakkiUserPopupProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const animated = snapshot ? snapshot.animation : shouldAnimatePakki();
	const [zIndex] = useState(() => claimPakkiZIndex('middle'));
	const [rendered, setRendered] = useState(showing);
	const [entered, setEntered] = useState(!animated);
	const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
	const wasShownRef = useRef(showing);
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;

	useLayoutEffect(() => {
		if (!source || typeof window === 'undefined') return;
		const rect = source.getBoundingClientRect();
		const next = computePakkiUserPopupPosition({
			sourceRect: {
				left: rect.left,
				top: rect.top,
				width: source.offsetWidth || rect.width,
				height: source.offsetHeight || rect.height,
			},
			viewport: {
				innerWidth: window.innerWidth,
				innerHeight: window.innerHeight,
				scrollX: window.scrollX,
				scrollY: window.scrollY,
			},
		});
		setPos((prev) => (prev.left === next.left && prev.top === next.top ? prev : next));
	}, [source, showing]);

	useEffect(() => {
		if (!showing) {
			if (!wasShownRef.current) {
				onClosedRef.current?.();
				return;
			}
			const timer = window.setTimeout(() => {
				setRendered(false);
				onClosedRef.current?.();
			}, animated ? 160 : 0);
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

	const navigatePath = useCallback((path: string) => {
		if (onNavigate) {
			onNavigate(path);
		} else if (bridge) {
			bridge.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	if (!rendered) {
		return null;
	}

	const userPath = user ? getPakkiUserPagePath(user) : '/';
	const bannerBg = staticBannerUrl ?? user?.bannerUrl;
	const followActive = Boolean(user?.isFollowing || user?.hasPendingFollowRequestFromYou);
	const followLabel = followBusy
		? pakkiI18n.ts.processing
		: user?.hasPendingFollowRequestFromYou && user?.isLocked
			? pakkiI18n.ts.followRequestPending
			: user?.hasPendingFollowRequestFromYou
				? pakkiI18n.ts.processing
				: user?.isFollowing
					? pakkiI18n.ts.youFollowing
					: user?.isLocked
						? pakkiI18n.ts.followRequest
						: pakkiI18n.ts.follow;

	const node = h('div', {
		className: cx('_popup', '_shadow', styles.userPopupRoot, (!showing || !entered) && styles.userPopupHidden),
		style: { zIndex, top: `${pos.top}px`, left: `${pos.left}px` },
		onMouseOver: () => onMouseOver?.(),
		onMouseLeave: () => onMouseLeave?.(),
	},
	error
		? h('div', { className: styles.userPopupError },
			h('div', null, pakkiI18n.ts.somethingHappened),
			onRetry && h(PakkiButton, { inline: true, primary: true, rounded: true, small: true, onClick: onRetry }, pakkiI18n.ts.retry),
		)
		: user != null && !loading
			? h('div', { 'data-pakki-profile-source': '' },
				h('div', {
					className: styles.userPopupBanner,
					style: bannerBg ? { backgroundImage: `url(${bannerBg})` } : undefined,
				},
				viewer && viewer.id !== user.id && user.isFollowed && h('span', { className: styles.userPopupFollowed }, pakkiI18n.ts.followsYou),
				),
				h('svg', { viewBox: '0 0 128 128', className: styles.userPopupAvatarBack },
					h('g', { transform: 'matrix(1.6,0,0,1.6,-38.4,-51.2)' },
						h('path', {
							d: 'M64,32C81.661,32 96,46.339 96,64C95.891,72.184 104,72 104,72C104,72 74.096,80 64,80C52.755,80 24,72 24,72C24,72 31.854,72.018 32,64C32,46.339 46.339,32 64,32Z',
							style: { fill: 'var(--MI_THEME-popup)' },
						}),
					),
				),
				h(PakkiAvatar, {
					user,
					link: true,
					indicator: true,
					className: styles.userPopupAvatar,
					onNavigate: navigatePath,
				}),
				h('div', { className: styles.userPopupTitle },
					h('a', {
						href: userPath,
						className: styles.userPopupName,
						'data-pakki-profile-part': 'name',
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
							ev.preventDefault();
							navigatePath(userPath);
						},
					}, user.name || user.username),
					h('div', { className: styles.userPopupUsername, 'data-pakki-profile-part': 'acct' }, formatPakkiAcct(user)),
				),
				h('div', { className: styles.userPopupDescription },
					user.description
						? (renderBio ? renderBio(user.description) : h('div', { className: styles.userPopupBio }, user.description))
						: h('div', { style: { opacity: 0.7 } }, pakkiI18n.ts.noAccountDescription),
				),
				h('div', { className: styles.userPopupStatus },
					h('a', {
						href: `${userPath}/notes`,
						className: styles.userPopupStatusItem,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
							ev.preventDefault();
							navigatePath(userPath);
						},
					},
					h('div', { className: styles.userPopupStatusItemLabel }, pakkiI18n.ts.notes),
					h('div', null, formatCompactCount(user.notesCount)),
					),
					h('a', {
						href: `${userPath}/following`,
						className: styles.userPopupStatusItem,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
							ev.preventDefault();
							navigatePath(`${userPath}/following`);
						},
					},
					h('div', { className: styles.userPopupStatusItemLabel }, pakkiI18n.ts.following),
					h('div', null, isPakkiFollowingVisibleForMe(user, viewer) ? formatCompactCount(user.followingCount) : '-'),
					),
					h('a', {
						href: `${userPath}/followers`,
						className: styles.userPopupStatusItem,
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
							ev.preventDefault();
							navigatePath(`${userPath}/followers`);
						},
					},
					h('div', { className: styles.userPopupStatusItemLabel }, pakkiI18n.ts.followers),
					h('div', null, isPakkiFollowersVisibleForMe(user, viewer) ? formatCompactCount(user.followersCount) : '-'),
					),
				),
				h('button', {
					type: 'button',
					className: cx('_button', styles.userPopupMenuBtn),
					'aria-label': pakkiI18n.ts.menu,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => onOpenMenu?.(user, ev.currentTarget),
				}, h('i', { className: 'ti ti-dots' })),
				(!viewer || user.id !== viewer.id) && h('button', {
					type: 'button',
					className: cx('_button', styles.userPopupFollowBtn, followActive && styles.userPopupFollowActive),
					disabled: followBusy,
					title: followLabel,
					'aria-label': followLabel,
					onClick: () => onToggleFollow?.(user),
				}, followBusy || (user.hasPendingFollowRequestFromYou && !user.isLocked)
					? h(PakkiLoading, { em: true, colored: false })
					: h('i', {
						className: user.hasPendingFollowRequestFromYou && user.isLocked
							? 'ti ti-hourglass-empty'
							: user.isFollowing
								? 'ti ti-minus'
								: 'ti ti-plus',
					}),
				),
			)
			: h('div', { className: styles.userPopupLoading }, h(PakkiLoading)),
	);

	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}

export function usePakkiUserPreview({
	disabled = false,
	showDelayMs = 500,
	hideDelayMs = 500,
}: {
	disabled?: boolean;
	showDelayMs?: number;
	hideDelayMs?: number;
} = {}) {
	const [showing, setShowing] = useState(false);
	const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
	const showTimerRef = useRef<number | null>(null);
	const hideTimerRef = useRef<number | null>(null);

	const clearTimers = useCallback(() => {
		if (showTimerRef.current != null) {
			window.clearTimeout(showTimerRef.current);
			showTimerRef.current = null;
		}
		if (hideTimerRef.current != null) {
			window.clearTimeout(hideTimerRef.current);
			hideTimerRef.current = null;
		}
	}, []);

	const onAnchorEnter = useCallback((el: HTMLElement) => {
		if (disabled) return;
		clearTimers();
		showTimerRef.current = window.setTimeout(() => {
			if (el.isConnected) {
				setAnchorEl(el);
				setShowing(true);
			}
		}, showDelayMs);
	}, [clearTimers, disabled, showDelayMs]);

	const scheduleHide = useCallback(() => {
		clearTimers();
		hideTimerRef.current = window.setTimeout(() => {
			setShowing(false);
		}, hideDelayMs);
	}, [clearTimers, hideDelayMs]);

	const onAnchorClick = useCallback(() => {
		clearTimers();
		setShowing(false);
	}, [clearTimers]);

	useEffect(() => {
		if (!showing || !anchorEl || typeof window === 'undefined') return undefined;
		const timer = window.setInterval(() => {
			if (!anchorEl.isConnected) {
				setShowing(false);
			}
		}, 1000);
		return () => window.clearInterval(timer);
	}, [anchorEl, showing]);

	useEffect(() => () => clearTimers(), [clearTimers]);

	return {
		showing,
		anchorEl,
		onAnchorEnter,
		onAnchorLeave: scheduleHide,
		onAnchorClick,
		onPopupMouseOver: clearTimers,
		onPopupMouseLeave: scheduleHide,
		onClosed: () => setAnchorEl(null),
	};
}
