/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { notificationTypes } from 'misskey-js';
import type * as Misskey from 'misskey-js';
import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { ingestNotes } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { openContextMenu, showToast } from '@/core/overlay.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteCard } from '@/note/NoteCard.js';
import { getNoteSummary } from '@/note/note-helpers.js';
import { ReactionIcon } from '@/note/NoteReactions.js';
import { Avatar, LoadingSpinner, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { getSeparatorInfo, isSeparatorNeeded } from '@/timeline/date-separator.js';
import styles from '@/views/notifications.module.scss';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';

type AnyNotification = Misskey.entities.Notification & {
	note?: Misskey.entities.Note;
	user?: Misskey.entities.UserDetailed;
	reaction?: string;
	reactions?: Array<{ user: Misskey.entities.UserDetailed; reaction: string }>;
	users?: Misskey.entities.UserDetailed[];
	role?: { name: string; iconUrl: string | null };
	achievement?: string;
	header?: string;
	body?: string;
};

const NotificationRow = memo(({ n, onRefresh }: { n: AnyNotification; onRefresh: () => void }) => {
	const me = getAccount();
	const subIcon = n.type === 'follow' ? { cls: styles.badgeFollow, icon: 'ti ti-plus' }
		: n.type === 'receiveFollowRequest' ? { cls: styles.badgeFollow, icon: 'ti ti-clock' }
		: n.type === 'followRequestAccepted' ? { cls: styles.badgeFollow, icon: 'ti ti-check' }
		: n.type === 'renote' ? { cls: styles.badgeRenote, icon: 'ti ti-repeat' }
		: n.type === 'achievementEarned' ? { cls: styles.badgeAchievement, icon: 'ti ti-medal' }
		: n.type === 'login' ? { cls: styles.badgeReply, icon: 'ti ti-login-2' }
		: n.type === 'pollEnded' ? { cls: styles.badgeOther, icon: 'ti ti-chart-arrows' }
		: { cls: styles.badgeOther, icon: 'ti ti-bell' };

	const actor = n.user ?? n.note?.user ?? me;
	const targetNote = n.note;
	const quoteNote = n.type === 'renote' && targetNote?.renote ? targetNote.renote : targetNote;

	const headerNode = (() => {
		if (n.type === 'pollEnded') return <span>{i18n.ts._notification.pollEnded}</span>;
		if (n.type === 'login') return <span>{i18n.ts._notification.login}</span>;
		if (n.type === 'achievementEarned') return <span>{i18n.ts._notification.achievementEarned}</span>;
		if (n.type === 'roleAssigned') return <span>{i18n.ts._notification.roleAssigned}</span>;
		if (n.type === 'app') return <span>{n.header}</span>;
		if (n.type === 'reaction:grouped' && targetNote) {
			const count = n.reactions?.length ?? 0;
			return <span>{targetNote.reactionAcceptance === 'likeOnly' ? i18n.tsx._notification.likedBySomeUsers({ n: count }) : i18n.tsx._notification.reactedBySomeUsers({ n: count })}</span>;
		}
		if (n.type === 'renote:grouped') {
			return <span>{i18n.tsx._notification.renotedBySomeUsers({ n: n.users?.length ?? 0 })}</span>;
		}
		if (n.user) {
			return (
				<a
					href={userPage(n.user)}
					className={styles.headerName}
					onClick={(ev) => {
						if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
							ev.preventDefault();
							navigateTo(userPage(n.user!));
						}
					}}
				>
					<UserNameText user={n.user} />
				</a>
			);
		}
		return <span>{n.type}</span>;
	})();

	return (
		<div className={styles.rowRoot}>
			<div className={styles.head}>
				{n.type === 'reaction:grouped' ? (
					<div className={cx(styles.groupCircle, targetNote?.reactionAcceptance === 'likeOnly' ? styles.groupHeart : styles.groupReaction)}>
						<i className={targetNote?.reactionAcceptance === 'likeOnly' ? 'ti ti-heart' : 'ti ti-plus'} />
					</div>
				) : n.type === 'renote:grouped' ? (
					<div className={cx(styles.groupCircle, styles.groupRenote)}>
						<i className="ti ti-repeat" />
					</div>
				) : actor ? (
					<Avatar user={actor as Misskey.entities.UserLite} link className={styles.avatarIcon} />
				) : null}

				{n.type === 'reaction' && n.reaction ? (
					<div className={styles.subIcon}>
						<ReactionIcon reaction={n.reaction.replace(/^:(\w+):$/, ':$1@.:')} noStyle />
					</div>
				) : n.type !== 'reaction:grouped' && n.type !== 'renote:grouped' ? (
					<div className={cx(styles.subIcon, subIcon.cls)}>
						<i className={subIcon.icon} />
					</div>
				) : null}
			</div>

			<div className={styles.tail}>
				<header className={styles.header}>
					{headerNode}
					<span className={styles.headerTime}><TimeText time={n.createdAt} /></span>
				</header>

				<div>
					{quoteNote && (
						<a
							href={notePage(targetNote ?? quoteNote)}
							className={styles.snippet}
							onClick={(ev) => {
								if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
									ev.preventDefault();
									navigateTo(notePage(targetNote ?? quoteNote));
								}
							}}
						>
							{(n.type === 'reaction' || n.type === 'reaction:grouped' || n.type === 'renote' || n.type === 'renote:grouped') && (
								<i className={cx('ti ti-quote', styles.quote, styles.quoteStart)} />
							)}
							<MfmRenderer text={getNoteSummary(quoteNote)} plain nowrap author={quoteNote.user} />
							{(n.type === 'reaction' || n.type === 'reaction:grouped' || n.type === 'renote' || n.type === 'renote:grouped') && (
								<i className={cx('ti ti-quote', styles.quote, styles.quoteEnd)} />
							)}
						</a>
					)}

					{n.type === 'follow' && (
						<span className={styles.snippet} style={{ opacity: 0.6 }}>{i18n.ts.youGotNewFollower}</span>
					)}
					{n.type === 'followRequestAccepted' && (
						<div className={styles.snippet} style={{ opacity: 0.6 }}>{i18n.ts.followRequestAccepted}</div>
					)}
					{n.type === 'receiveFollowRequest' && (
						<span className={styles.snippet} style={{ opacity: 0.6 }}>{i18n.ts.receiveFollowRequest}</span>
					)}

					{n.type === 'receiveFollowRequest' && n.user && (
						<div className={styles.followRequestActions}>
							<button
								type="button"
								className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)}
								onClick={async () => {
									await pakkiApi('following/requests/accept', { userId: n.user!.id });
									onRefresh();
								}}
							>
								{i18n.ts.accept}
							</button>
							<button
								type="button"
								className={cx('_button', headerStyles.pakkiBtn)}
								onClick={async () => {
									await pakkiApi('following/requests/reject', { userId: n.user!.id });
									onRefresh();
								}}
							>
								{i18n.ts.reject}
							</button>
						</div>
					)}
				</div>
			</div>
		</div>
	);
});

export const NotificationsView = memo(() => {
	const [tab, setTab] = useState<'all' | 'mentions' | 'directNotes'>('all');
	const [includeTypes, setIncludeTypes] = useState<string[] | null>(null);
	const [items, setItems] = useState<AnyNotification[]>([]);
	const [loading, setLoading] = useState(true);
	const [canMore, setCanMore] = useState(false);

	const useGrouped = usePref('useGroupedNotifications');
	const endpoint = useGrouped ? 'i/notifications-grouped' : 'i/notifications';
	const excludeTypes = useMemo(
		() => (includeTypes ? notificationTypes.filter((t) => !includeTypes.includes(t)) : undefined),
		[includeTypes],
	);

	const loadInitial = useCallback(async () => {
		setLoading(true);
		try {
			const res = await pakkiApi<AnyNotification[]>(endpoint, { limit: 20, ...(excludeTypes ? { excludeTypes } : {}) });
			const notes = res.flatMap((n) => (n.note ? [n.note] : []));
			if (notes.length > 0) ingestNotes(notes);
			setItems(res);
			setCanMore(res.length > 0);
		} catch {
			setItems([]);
			setCanMore(false);
		} finally {
			setLoading(false);
		}
	}, [endpoint, excludeTypes]);

	useEffect(() => {
		if (tab === 'all') void loadInitial();
	}, [loadInitial, tab]);

	const loadMore = async () => {
		const last = items.at(-1);
		if (!last) return;
		const res = await pakkiApi<AnyNotification[]>(endpoint, {
			limit: 20,
			untilId: last.id,
			...(excludeTypes ? { excludeTypes } : {}),
		}).catch(() => []);
		if (res.length === 0) {
			setCanMore(false);
			return;
		}
		const notes = res.flatMap((n) => (n.note ? [n.note] : []));
		if (notes.length > 0) ingestNotes(notes);
		setItems((prev) => [...prev, ...res]);
	};

	const actions: PakkiPageHeaderAction[] = tab === 'all' ? [
		{
			text: i18n.ts.filter,
			icon: 'ti ti-filter',
			highlighted: includeTypes != null,
			handler: (ev) => {
				const rect = ev.currentTarget.getBoundingClientRect();
				const types = notificationTypes.map((t) => ({
					text: i18n.ts._notification._types[t as keyof typeof i18n.ts._notification._types],
					action: () => setIncludeTypes([t]),
				}));
				openContextMenu(
					includeTypes ? [{ text: i18n.ts.clear, icon: 'ti ti-x', action: () => setIncludeTypes(null) }, { type: 'divider' }, ...types] : types,
					rect.left,
					rect.bottom + 6,
				);
			},
		},
		{
			text: i18n.ts.markAllAsRead,
			icon: 'ti ti-check',
			handler: async () => {
				await pakkiApi('notifications/mark-all-as-read', {});
				showToast(i18n.ts.done);
			},
		},
	] : [];

	const tabs: PakkiPageHeaderTab[] = [
		{ key: 'all', title: i18n.ts.all, icon: 'ti ti-point' },
		{ key: 'mentions', title: i18n.ts.mentions, icon: 'ti ti-at' },
		{ key: 'directNotes', title: i18n.ts.directNotes, icon: 'ti ti-mail' },
	];

	return (
		<PageWithHeader
			title={i18n.ts.notifications}
			icon="ti ti-bell"
			tabs={tabs}
			activeTab={tab}
			onChangeTab={(k) => setTab(k as typeof tab)}
			actions={actions}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{tab === 'all' ? (
					loading ? (
						<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
					) : items.length === 0 ? (
						<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.noNotifications}</div>
					) : (
						<div className={styles.notifications}>
							{items.map((n, idx) => {
								const prev = idx > 0 ? items[idx - 1] : null;
								const sep = prev && isSeparatorNeeded(prev.createdAt, n.createdAt)
									? getSeparatorInfo(prev.createdAt, n.createdAt)
									: null;
								const isNoteRow = ['reply', 'quote', 'mention'].includes(n.type) && n.note != null;
								return (
									<div key={n.id} className={styles.itemWrap}>
										{sep && (
											<div className={styles.dateDivider}>
												<span><i className="ti ti-chevron-up" /> {sep.prevText}</span>
												<span className={styles.dateHairline} />
												<span>{sep.nextText} <i className="ti ti-chevron-down" /></span>
											</div>
										)}
										<div className={styles.item}>
											{isNoteRow ? (
												<NoteCard note={n.note!} withHardMute />
											) : (
												<NotificationRow n={n} onRefresh={() => void loadInitial()} />
											)}
										</div>
									</div>
								);
							})}
							{canMore && (
								<>
									<div aria-hidden="true" style={{ height: '1px' }} />
									<button type="button" className={cx('_button', styles.moreBtn)} onClick={() => void loadMore()}>
										{i18n.ts.loadMore}
									</button>
								</>
							)}
						</div>
					)
				) : tab === 'mentions' ? (
					<PaginatedNoteFeed endpoint="notes/mentions" limit={10} />
				) : (
					<PaginatedNoteFeed endpoint="notes/mentions" params={{ visibility: 'specified' }} limit={10} />
				)}
			</div>
		</PageWithHeader>
	);
});
