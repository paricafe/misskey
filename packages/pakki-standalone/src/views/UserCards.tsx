/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { acct as formatAcct, userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { getPref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { formatNumberCount } from '@/note/note-helpers.js';
import { Avatar, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/index.js';
import styles from '@/views/user-cards.module.scss';

export const FollowButton = memo(({
	user,
	mini = false,
	full = false,
	className,
	onUpdated,
}: {
	user: Misskey.entities.UserDetailed;
	mini?: boolean;
	full?: boolean;
	className?: string;
	onUpdated?: (next: Misskey.entities.UserDetailed) => void;
}) => {
	const me = getAccount();
	const [busy, setBusy] = useState(false);
	const [following, setFollowing] = useState(Boolean(user.isFollowing));
	const [pending, setPending] = useState(Boolean(user.hasPendingFollowRequestFromYou));

	if (!me || me.id === user.id) return null;

	const toggle = async () => {
		if (busy) return;
		setBusy(true);
		try {
			if (following) {
				await pakkiApi('following/delete', { userId: user.id });
				setFollowing(false);
				onUpdated?.({ ...user, isFollowing: false });
			} else if (pending) {
				await pakkiApi('following/requests/cancel', { userId: user.id });
				setPending(false);
				onUpdated?.({ ...user, hasPendingFollowRequestFromYou: false });
			} else {
				const res = await pakkiApi<Misskey.entities.UserDetailed>('following/create', {
					userId: user.id,
					withReplies: getPref('defaultFollowWithReplies'),
				});
				setFollowing(Boolean(res?.isFollowing ?? !user.isLocked));
				setPending(Boolean(res?.hasPendingFollowRequestFromYou ?? user.isLocked));
				if (res) onUpdated?.(res);
			}
		} finally {
			setBusy(false);
		}
	};

	return (
		<button
			type="button"
			disabled={busy}
			className={cx(
				styles.followBtn,
				!(following || pending) && styles.followBtnActive,
				mini && !full && styles.followBtnMini,
				className,
			)}
			onClick={(ev) => {
				ev.stopPropagation();
				void toggle();
			}}
		>
			{following ? (
				<>
					{!mini && <span>{i18n.ts.following}</span>}
					<Icon name="minus" />
				</>
			) : pending ? (
				<>
					{!mini && <span>{i18n.ts.followRequestPending}</span>}
					<Icon name="hourglass" />
				</>
			) : (
				<>
					{!mini && <span>{user.isLocked ? i18n.ts.followRequest : i18n.ts.follow}</span>}
					<Icon name="plus" />
				</>
			)}
		</button>
	);
});

export const UserCardMini = memo(({ user }: { user: Misskey.entities.UserLite }) => {
	const href = userPage(user);
	return (
		<a
			href={href}
			className={styles.userCardMini}
			onClick={(ev) => {
				if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
					ev.preventDefault();
					navigateTo(href);
				}
			}}
		>
			<Avatar user={user} indicator className={styles.userMiniAvatar} />
			<div className={styles.userMiniBody}>
				<span className={cx('_nowrap', styles.userMiniName)}>
					<UserNameText user={user} />
				</span>
				<span className={cx('_nowrap', '_monospace', styles.userMiniSub)}>
					@{formatAcct(user)}
				</span>
			</div>
		</a>
	);
});

export const UserInfoCard = memo(({ user }: { user: Misskey.entities.UserDetailed }) => {
	const me = getAccount();
	const href = userPage(user);
	const handleNav = (ev: React.MouseEvent<HTMLAnchorElement>, target: string) => {
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
			ev.preventDefault();
			navigateTo(target);
		}
	};

	return (
		<div className={cx('_panel', styles.userInfo)}>
			<div
				className={styles.userInfoBanner}
				style={user.bannerUrl ? { backgroundImage: `url(${user.bannerUrl})` } : undefined}
			/>
			<a href={href} onClick={(ev) => handleNav(ev, href)}>
				<Avatar user={user} indicator className={styles.userInfoAvatar} />
			</a>
			<div className={styles.userInfoTitle}>
				<a href={href} className={styles.userInfoName} onClick={(ev) => handleNav(ev, href)}>
					<UserNameText user={user} />
				</a>
				<p className={styles.userInfoUsername}>@{formatAcct(user)}</p>
			</div>
			{me && me.id !== user.id && user.isFollowed && (
				<span className={styles.userInfoFollowed}>{i18n.ts.followsYou}</span>
			)}
			<div className={styles.userInfoDescription}>
				{user.description ? (
					<MfmRenderer text={user.description} author={user} />
				) : (
					<span style={{ opacity: 0.7 }}>{i18n.ts.noAccountDescription}</span>
				)}
			</div>
			<div className={styles.userInfoStatus}>
				<a href={userPage(user, 'notes')} className={styles.userInfoStatusItem} onClick={(ev) => handleNav(ev, userPage(user, 'notes'))}>
					<p className={styles.userInfoStatusLabel}>{i18n.ts.notes}</p>
					<span className={styles.userInfoStatusVal}>{formatNumberCount(user.notesCount)}</span>
				</a>
				<a href={userPage(user, 'following')} className={styles.userInfoStatusItem} onClick={(ev) => handleNav(ev, userPage(user, 'following'))}>
					<p className={styles.userInfoStatusLabel}>{i18n.ts.following}</p>
					<span className={styles.userInfoStatusVal}>{formatNumberCount(user.followingCount)}</span>
				</a>
				<a href={userPage(user, 'followers')} className={styles.userInfoStatusItem} onClick={(ev) => handleNav(ev, userPage(user, 'followers'))}>
					<p className={styles.userInfoStatusLabel}>{i18n.ts.followers}</p>
					<span className={styles.userInfoStatusVal}>{formatNumberCount(user.followersCount)}</span>
				</a>
			</div>
			<FollowButton user={user} mini className={styles.userInfoFollow} />
		</div>
	);
});

export const RolePreviewCard = memo(({ role }: { role: Misskey.entities.Role }) => {
	const href = `/roles/${role.id}`;
	return (
		<a
			href={href}
			className={cx('_panel', styles.roleCard)}
			style={{ '--role-color': role.color ?? 'var(--MI_THEME-accent)' } as CSSProperties}
			onClick={(ev) => {
				if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
					ev.preventDefault();
					navigateTo(href);
				}
			}}
		>
			<div className={styles.roleTitle}>
				{role.iconUrl ? (
					<img src={role.iconUrl} alt="" style={{ height: '1.3em', marginRight: '8px' }} />
				) : (
					<Icon name="user" style={{ marginRight: '8px' }} />
				)}
				<span>{role.name}</span>
				<span className={styles.roleUsers}>{i18n.tsx.nUsers({ n: role.usersCount })}</span>
			</div>
			{role.description && <div className={styles.roleDesc}>{role.description}</div>}
		</a>
	);
});

export const ClipPreviewCard = memo(({ clip }: { clip: Misskey.entities.Clip }) => {
	const href = `/clips/${clip.id}`;
	return (
		<a
			href={href}
			className={cx('_panel', styles.clipCard)}
			onClick={(ev) => {
				if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
					ev.preventDefault();
					navigateTo(href);
				}
			}}
		>
			<b>{clip.name}</b>
			{clip.description && <div className={styles.clipDesc}><MfmRenderer text={clip.description} /></div>}
		</a>
	);
});

export const PagePreviewCard = memo(({ page }: { page: Misskey.entities.Page }) => {
	const href = `/@${page.user.username}/pages/${page.name}`;
	return (
		<a
			href={href}
			className={styles.pageCardRoot}
			onClick={(ev) => {
				if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
					ev.preventDefault();
					navigateTo(href);
				}
			}}
		>
			{page.eyeCatchingImage && (
				<div className={styles.pageCardThumb}>
					<img
						src={page.eyeCatchingImage.thumbnailUrl ?? page.eyeCatchingImage.url}
						alt={page.eyeCatchingImage.comment || page.title || page.name}
						style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
						loading="lazy"
						decoding="async"
					/>
				</div>
			)}
			<article className={cx(styles.pageCardBody, page.eyeCatchingImage && styles.pageCardBodyWithThumb)}>
				<header>
					<h1 className={styles.pageCardTitle} title={page.title || page.name}>{page.title || page.name}</h1>
				</header>
				{page.summary && <p className={styles.pageCardSummary} title={page.summary}>{page.summary.length > 85 ? `${page.summary.slice(0, 85)}…` : page.summary}</p>}
				<footer className={styles.pageCardFooter}>
					{page.user.avatarUrl && <img className={styles.pageCardAvatar} src={page.user.avatarUrl} alt="" />}
					<p><UserNameText user={page.user} /></p>
				</footer>
			</article>
		</a>
	);
});
