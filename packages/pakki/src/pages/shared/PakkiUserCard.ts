/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { host as configHost } from '@@/js/config.js';
import { acct as formatSharedAcct, userPage } from '@@/js/user.js';
import { connectPakkiChannel, pakkiApi, pakkiApiGet } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiAcct } from '../../mfm/PakkiAcct.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { usePakkiMfmContext } from '../../mfm/mfm-context.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import { pakkiConfirm } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiMiniChart } from './PakkiMiniChart.js';
import { PakkiResult } from './PakkiResult.js';
import styles from './pakki-pages-shared.module.scss';
import type { PakkiPaginatorHandle } from './use-pakki-paginator.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

type PakkiViewerSummary = {
	id?: string;
	username?: string;
	isAdmin?: boolean;
	isModerator?: boolean;
} | null | undefined;

function isViewerMatchingUser(
	user: Pick<Misskey.entities.UserDetailed, 'id' | 'username' | 'host'>,
	viewer: PakkiViewerSummary,
): boolean {
	if (!viewer) return false;
	if (viewer.id != null) return viewer.id === user.id;
	return user.host == null && viewer.username != null && viewer.username === user.username;
}

export function isPakkiUserFollowingVisibleForMe(
	user: Misskey.entities.UserDetailed,
	viewer: PakkiViewerSummary,
): boolean {
	if (viewer && (isViewerMatchingUser(user, viewer) || viewer.isAdmin || viewer.isModerator)) {
		return true;
	}
	if (user.followingVisibility === 'private') return false;
	if (user.followingVisibility === 'followers' && !user.isFollowing) return false;
	return true;
}

export function isPakkiUserFollowersVisibleForMe(
	user: Misskey.entities.UserDetailed,
	viewer: PakkiViewerSummary,
): boolean {
	if (viewer && (isViewerMatchingUser(user, viewer) || viewer.isAdmin || viewer.isModerator)) {
		return true;
	}
	if (user.followersVisibility === 'private') return false;
	if (user.followersVisibility === 'followers' && !user.isFollowing) return false;
	return true;
}

export type PakkiFollowButtonProps = {
	user: Misskey.entities.UserDetailed;
	mini?: boolean;
	full?: boolean;
	large?: boolean;
	confirmFollow?: boolean;
	withReplies?: boolean;
	className?: string;
	style?: CSSProperties;
	onUpdateUser?: (user: Misskey.entities.UserDetailed) => void;
};

export function PakkiFollowButton({
	user,
	mini = false,
	full = false,
	large = false,
	confirmFollow,
	withReplies,
	className,
	style,
	onUpdateUser,
}: PakkiFollowButtonProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const resolvedConfirmFollow = confirmFollow ?? snapshot?.alwaysConfirmFollow ?? true;
	const resolvedWithReplies = withReplies ?? snapshot?.defaultFollowWithReplies ?? true;

	const [isFollowing, setIsFollowing] = useState<boolean | undefined>(user.isFollowing);
	const [hasPendingFollowRequestFromYou, setHasPendingFollowRequestFromYou] = useState<boolean | undefined>(
		user.hasPendingFollowRequestFromYou,
	);
	const [wait, setWait] = useState(false);

	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	useEffect(() => {
		setIsFollowing(user.isFollowing);
		setHasPendingFollowRequestFromYou(user.hasPendingFollowRequestFromYou);
	}, [user.hasPendingFollowRequestFromYou, user.id, user.isFollowing]);

	const applyUserFollowState = useCallback((nextUser: Misskey.entities.UserDetailed) => {
		if (!mountedRef.current || nextUser.id !== user.id) return;
		setIsFollowing(nextUser.isFollowing);
		setHasPendingFollowRequestFromYou(nextUser.hasPendingFollowRequestFromYou);
	}, [user.id]);

	const viewerId = snapshot?.user?.id ?? null;
	const canConnect = snapshot == null || viewerId != null;

	useEffect(() => {
		if (user.isFollowing != null || !viewerId) return undefined;
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: user.id })
			.then((res) => {
				if (!cancelled && res) applyUserFollowState(res);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [applyUserFollowState, user.id, user.isFollowing, viewerId]);

	useEffect(() => {
		if (!canConnect) return undefined;
		let connection: ReturnType<typeof connectPakkiChannel> | null = null;
		const onFollowChange = (payload: unknown) => {
			if (!payload || typeof payload !== 'object') return;
			applyUserFollowState(payload as Misskey.entities.UserDetailed);
		};
		try {
			connection = connectPakkiChannel('main');
			connection.on('follow', onFollowChange);
			connection.on('unfollow', onFollowChange);
		} catch {
			// Ignore when realtime channel is unavailable in static/test environments
		}
		return () => {
			connection?.off('follow', onFollowChange);
			connection?.off('unfollow', onFollowChange);
			connection?.dispose();
		};
	}, [applyUserFollowState, canConnect]);

	const handleClick = useCallback(async (ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		if (wait) return;

		if (snapshot != null && snapshot.user == null) {
			if (bridge?.actions.openPleaseLogin) {
				const loggedIn = await bridge.actions.openPleaseLogin({
					openOnRemote: {
						type: 'web',
						path: `/@${user.username}@${user.host ?? snapshot.localHost ?? configHost}`,
					},
				});
				if (!loggedIn) return;
			} else {
				await bridge?.actions.openSignin();
				return;
			}
		}

		setWait(true);
		const displayName = user.name || user.username;

		try {
			if (isFollowing) {
				const { canceled } = await pakkiConfirm({
					type: 'warning',
					text: pakkiI18n.tsx.unfollowConfirm({ name: displayName }),
				});
				if (canceled) return;

				await pakkiApi('following/delete', { userId: user.id });
				if (!mountedRef.current) return;
				setIsFollowing(false);
				setHasPendingFollowRequestFromYou(false);
				onUpdateUser?.({ ...user, isFollowing: false, hasPendingFollowRequestFromYou: false });
			} else if (hasPendingFollowRequestFromYou) {
				const { canceled } = await pakkiConfirm({
					type: 'question',
					text: pakkiI18n.tsx.cancelFollowRequestConfirm({ name: displayName }),
					okText: pakkiI18n.ts.yes,
					cancelText: pakkiI18n.ts.no,
				});
				if (canceled) return;

				await pakkiApi('following/requests/cancel', { userId: user.id });
				if (!mountedRef.current) return;
				setHasPendingFollowRequestFromYou(false);
				onUpdateUser?.({ ...user, hasPendingFollowRequestFromYou: false });
			} else {
				if (resolvedConfirmFollow) {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						text: pakkiI18n.tsx.followConfirm({ name: displayName }),
					});
					if (canceled) return;
				}

				const res = await pakkiApi<Misskey.entities.UserDetailed | undefined>('following/create', {
					userId: user.id,
					withReplies: resolvedWithReplies,
				});
				if (!mountedRef.current) return;
				if (res && typeof res === 'object' && 'isFollowing' in res) {
					setIsFollowing(Boolean(res.isFollowing));
					setHasPendingFollowRequestFromYou(Boolean(res.hasPendingFollowRequestFromYou));
					onUpdateUser?.({ ...res, withReplies: resolvedWithReplies });
				} else if (user.isLocked) {
					setHasPendingFollowRequestFromYou(true);
					onUpdateUser?.({ ...user, hasPendingFollowRequestFromYou: true, withReplies: resolvedWithReplies });
				} else {
					setIsFollowing(true);
					setHasPendingFollowRequestFromYou(false);
					onUpdateUser?.({ ...user, isFollowing: true, hasPendingFollowRequestFromYou: false, withReplies: resolvedWithReplies });
				}
			}
		} catch (err) {
			console.error(err);
		} finally {
			if (mountedRef.current) {
				setWait(false);
			}
		}
	}, [
		bridge,
		hasPendingFollowRequestFromYou,
		isFollowing,
		onUpdateUser,
		resolvedConfirmFollow,
		resolvedWithReplies,
		snapshot,
		user,
		wait,
	]);

	const showText = Boolean(full && !mini);
	const isActive = Boolean(isFollowing || hasPendingFollowRequestFromYou);

	const label = wait
		? pakkiI18n.ts.processing
		: hasPendingFollowRequestFromYou && user.isLocked
			? pakkiI18n.ts.followRequestPending
			: hasPendingFollowRequestFromYou
				? pakkiI18n.ts.processing
				: isFollowing
					? pakkiI18n.ts.youFollowing
					: user.isLocked
						? pakkiI18n.ts.followRequest
						: pakkiI18n.ts.follow;

	let innerContent: ReactNode;
	if (wait || (hasPendingFollowRequestFromYou && !user.isLocked)) {
		innerContent = [
			showText && h('span', { key: 'txt', className: styles.followBtnText }, pakkiI18n.ts.processing),
			h(PakkiLoading, { key: 'spin', em: true, colored: false, inline: true }),
		];
	} else if (hasPendingFollowRequestFromYou && user.isLocked) {
		innerContent = [
			showText && h('span', { key: 'txt', className: styles.followBtnText }, pakkiI18n.ts.followRequestPending),
			h('i', { key: 'icon', className: 'ti ti-hourglass-empty', 'aria-hidden': true }),
		];
	} else if (isFollowing) {
		innerContent = [
			showText && h('span', { key: 'txt', className: styles.followBtnText }, pakkiI18n.ts.youFollowing),
			h('i', { key: 'icon', className: 'ti ti-minus', 'aria-hidden': true }),
		];
	} else {
		innerContent = [
			showText && h('span', {
				key: 'txt',
				className: styles.followBtnText,
			}, user.isLocked ? pakkiI18n.ts.followRequest : pakkiI18n.ts.follow),
			h('i', { key: 'icon', className: 'ti ti-plus', 'aria-hidden': true }),
		];
	}

	return h('button', {
		type: 'button',
		disabled: wait,
		title: label,
		'aria-label': label,
		'data-pakki-follow-btn': 'true',
		className: cx(
			'_button',
			styles.followBtn,
			wait && styles.followBtnWait,
			isActive && styles.followBtnActive,
			full && styles.followBtnFull,
			large && styles.followBtnLarge,
			mini && !full && styles.followBtnMini,
			className,
		),
		style,
		onClick: handleClick,
	}, innerContent);
}

export type PakkiUserCardProps = {
	user: Misskey.entities.UserDetailed;
	scrollAnchorId?: string;
	className?: string;
	style?: CSSProperties;
	onNavigate?: (path: string) => void;
	onUpdateUser?: (user: Misskey.entities.UserDetailed) => void;
};

export function PakkiUserCard({
	user,
	scrollAnchorId,
	className,
	style,
	onNavigate,
	onUpdateUser,
}: PakkiUserCardProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const mfmCtx = usePakkiMfmContext();
	const noteCtx = usePakkiNoteContext();

	const viewer: PakkiViewerSummary = noteCtx?.currentUser ?? (snapshot?.user
		? {
			id: snapshot.user.id,
			username: snapshot.user.username,
			isAdmin: snapshot.user.isAdmin,
			isModerator: snapshot.user.isModerator,
		}
		: null);

	const isSelf = isViewerMatchingUser(user, viewer);
	const followingVisible = isPakkiUserFollowingVisibleForMe(user, viewer);
	const followersVisible = isPakkiUserFollowersVisibleForMe(user, viewer);

	const navigateToPath = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		if (onNavigate) {
			onNavigate(path);
		} else {
			bridge?.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const disableAnim = Boolean(noteCtx?.disableShowingAnimatedImages ?? mfmCtx?.disableShowingAnimatedImages);
	const resolveStatic = mfmCtx?.getStaticImageUrl ?? noteCtx?.resolveStaticImageUrl;
	const bannerSrc = user.bannerUrl
		? (disableAnim && resolveStatic ? resolveStatic(user.bannerUrl) : user.bannerUrl)
		: null;

	const basePath = userPage(user);
	const notesPath = userPage(user, 'notes');
	const followingPath = userPage(user, 'following');
	const followersPath = userPage(user, 'followers');

	return h('div', {
		className: cx('_panel', styles.userCard, className),
		style,
		'data-pakki-user-card': user.id,
		'data-scroll-anchor': scrollAnchorId,
	},
	h('div', {
		className: styles.userCardBanner,
		style: bannerSrc ? { backgroundImage: `url("${bannerSrc.replaceAll('"', '\\"')}")` } : undefined,
	}),
	h('a', {
		href: basePath,
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateToPath(ev, basePath),
	},
	h(PakkiAvatar, {
		className: styles.userCardAvatar,
		user,
		indicator: true,
	}),
	),
	h('div', { className: styles.userCardTitle },
		h('a', {
			className: styles.userCardName,
			'data-pakki-profile-part': 'name',
			href: basePath,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateToPath(ev, basePath),
		}, h(PakkiUserName, { user, nowrap: false })),
		h('p', { className: styles.userCardUsername },
			h(PakkiAcct, { user, interactiveHost: true }),
		),
	),
	viewer != null && !isSelf && user.isFollowed && h('span', {
		className: styles.userCardFollowed,
	}, pakkiI18n.ts.followsYou),
	h('div', { className: styles.userCardDescription },
		user.description
			? h('div', { className: styles.userCardMfm },
				h(PakkiMfm, { text: user.description, author: user, emojiUrls: user.emojis }),
			)
			: h('span', { className: styles.userCardNoDesc }, pakkiI18n.ts.noAccountDescription),
	),
	h('div', { className: styles.userCardStatus },
		h('a', {
			className: styles.userCardStatusItem,
			href: notesPath,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateToPath(ev, notesPath),
		},
		h('p', { className: styles.userCardStatusLabel }, pakkiI18n.ts.notes),
		h('span', { className: styles.userCardStatusValue }, formatPakkiNumber(user.notesCount)),
		),
		followingVisible && h('a', {
			className: styles.userCardStatusItem,
			href: followingPath,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateToPath(ev, followingPath),
		},
		h('p', { className: styles.userCardStatusLabel }, pakkiI18n.ts.following),
		h('span', { className: styles.userCardStatusValue }, formatPakkiNumber(user.followingCount)),
		),
		followersVisible && h('a', {
			className: styles.userCardStatusItem,
			href: followersPath,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateToPath(ev, followersPath),
		},
		h('p', { className: styles.userCardStatusLabel }, pakkiI18n.ts.followers),
		h('span', { className: styles.userCardStatusValue }, formatPakkiNumber(user.followersCount)),
		),
	),
	!isSelf && h(PakkiFollowButton, {
		className: styles.userCardFollow,
		user,
		mini: true,
		onUpdateUser,
	}),
	);
}

export type PakkiUserCardMiniProps = {
	user: Misskey.entities.UserLite;
	scrollAnchorId?: string;
	sub?: ReactNode;
	children?: ReactNode;
	link?: boolean;
	withChart?: boolean;
	href?: string;
	title?: string;
	className?: string;
	style?: CSSProperties;
	onClick?: (ev: ReactMouseEvent<HTMLElement>) => void;
	onNavigate?: (path: string) => void;
};

export function PakkiUserCardMini({
	user,
	scrollAnchorId,
	sub,
	children,
	link = false,
	withChart = false,
	href: hrefOverride,
	title,
	className,
	style,
	onClick,
	onNavigate,
}: PakkiUserCardMiniProps) {
	const bridge = useOptionalPakkiBridge();
	const href = hrefOverride ?? userPage(user);
	const subContent = sub ?? children ?? h('span', { className: '_monospace', 'data-pakki-profile-part': 'acct' }, `@${formatSharedAcct(user)}`);
	const [chartValues, setChartValues] = useState<number[] | null>(null);

	useEffect(() => {
		if (!withChart) {
			setChartValues(null);
			return undefined;
		}
		let cancelled = false;
		void pakkiApiGet<Misskey.entities.ChartsUserNotesResponse>('charts/user/notes', {
			userId: user.id,
			limit: 17,
			span: 'day',
		}).then((res) => {
			if (cancelled) return;
			const inc = Array.isArray(res?.inc) ? res.inc.slice(1) : [];
			setChartValues(inc);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [user.id, withChart]);

	const body = [
		h(PakkiAvatar, {
			key: 'avatar',
			className: styles.userMiniAvatar,
			user,
			indicator: true,
		}),
		h('div', { key: 'body', className: styles.userMiniBody },
			h('span', { className: styles.userMiniName, 'data-pakki-profile-part': 'name' }, h(PakkiUserName, { user })),
			h('span', { className: styles.userMiniSub }, subContent),
		),
		withChart && chartValues && h(PakkiMiniChart, {
			key: 'chart',
			src: chartValues,
			className: styles.userMiniChart,
		}),
	];

	if (link) {
		return h('a', {
			href,
			title,
			className: cx(styles.userMiniRoot, styles.userMiniClickable, className),
			style,
			'data-pakki-user-card-mini': user.id,
			'data-scroll-anchor': scrollAnchorId,
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
				if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
					ev.preventDefault();
					if (onNavigate) {
						onNavigate(href);
					} else {
						bridge?.actions.navigate(href);
					}
				}
				onClick?.(ev);
			},
		}, body);
	}

	return h('div', {
		title,
		className: cx(styles.userMiniRoot, onClick && styles.userMiniClickable, className),
		style,
		'data-pakki-user-card-mini': user.id,
		'data-scroll-anchor': scrollAnchorId,
		onClick,
	}, body);
}

export type PakkiUserListProps<T extends { id: string; createdAt?: string } = Misskey.entities.UserDetailed> = {
	paginator?: PakkiPaginatorHandle<T>;
	users?: readonly Misskey.entities.UserDetailed[];
	extractor?: (item: T) => Misskey.entities.UserDetailed;
	mini?: boolean;
	noGap?: boolean;
	emptyText?: string;
	className?: string;
	style?: CSSProperties;
	onNavigate?: (path: string) => void;
};

export function PakkiUserList<T extends { id: string; createdAt?: string } = Misskey.entities.UserDetailed>({
	paginator,
	users,
	extractor,
	mini = false,
	noGap = false,
	emptyText,
	className,
	style,
	onNavigate,
}: PakkiUserListProps<T>) {
	if (paginator) {
		if (paginator.fetching) {
			return h(PakkiLoading);
		}
		if (paginator.error) {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void paginator.init();
					},
				}, pakkiI18n.ts.retry),
			);
		}
		if (paginator.items.length === 0) {
			return h(PakkiResult, {
				type: 'empty',
				emptyIcon: 'people',
				text: emptyText ?? pakkiI18n.ts.noUsers,
			});
		}

		const extract = extractor ?? ((item: T) => item as unknown as Misskey.entities.UserDetailed);

		return h('div', {
			className: cx(styles.userListRoot, className),
			style,
			'data-pakki-user-list': 'true',
		},
		h('div', { className: cx(styles.userListGrid, noGap && styles.userListGridNoGap) },
			paginator.items.map((item) => {
				const user = extract(item);
				return mini
					? h(PakkiUserCardMini, { key: item.id, user, scrollAnchorId: item.id, link: true, onNavigate })
					: h(PakkiUserCard, { key: item.id, user, scrollAnchorId: item.id, onNavigate });
			}),
		),
		paginator.canFetchOlder && h('div', { className: styles.userListMoreWrap },
			paginator.moreFetching
				? h(PakkiLoading)
				: h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: () => {
						void paginator.fetchOlder();
					},
				}, pakkiI18n.ts.loadMore),
		),
		);
	}

	const list = users ?? [];
	if (list.length === 0) {
		return h(PakkiResult, {
			type: 'empty',
			emptyIcon: 'people',
			text: emptyText ?? pakkiI18n.ts.noUsers,
		});
	}

	return h('div', {
		className: cx(styles.userListRoot, className),
		style,
		'data-pakki-user-list': 'true',
	},
	h('div', { className: cx(styles.userListGrid, noGap && styles.userListGridNoGap) },
		list.map((user) => (
			mini
				? h(PakkiUserCardMini, { key: user.id, user, link: true, onNavigate })
				: h(PakkiUserCard, { key: user.id, user, onNavigate })
		)),
	),
	);
}
