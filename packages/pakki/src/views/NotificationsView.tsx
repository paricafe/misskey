/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { notificationTypes } from 'misskey-js';
import type * as Misskey from 'misskey-js';
import { notePage } from '@@/js/note.js';
import { userPage } from '@@/js/user.js';
import { pakkiApi, connectStreamChannel } from '@/core/api.js';
import { getDirectMessageParticipantIds } from '@/core/direct-message.js';
import { ingestNotes } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { openContextMenu, showToast } from '@/core/overlay.js';
import { usePref } from '@/core/preferences.js';
import { getShellScrollElement, navigateTo } from '@/core/router.js';
import { getAccount, patchAccount } from '@/core/session.js';
import { resolveViewportMode } from '@/core/theme.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { NoteCard } from '@/note/NoteCard.js';
import { getNoteSummary } from '@/note/note-helpers.js';
import { ReactionIcon } from '@/note/NoteReactions.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { getSeparatorInfo, isSeparatorNeeded } from '@/timeline/date-separator.js';
import { Icon, Spinner, Tabs } from '@/ui/index.js';
import styles from '@/views/notifications.module.scss';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';

type AnyNotification = Misskey.entities.Notification & {
	note?: Misskey.entities.Note;
	user?: Misskey.entities.UserDetailed;
	reaction?: string;
	reactions?: Array<{ user: Misskey.entities.UserDetailed; reaction: string }>;
	users?: Misskey.entities.UserDetailed[];
	role?: { name: string; iconUrl: string | null };
	header?: string;
	body?: string;
};

const VISIBLE_NOTIFICATION_TYPES = notificationTypes.filter((t) => t !== 'achievementEarned');

function isDirectMessageNote(note: Misskey.entities.Note | null | undefined): boolean {
	if (!note || note.visibility !== 'specified') return false;
	return getDirectMessageParticipantIds(note).length >= 2;
}

function shouldHideNotification(n: AnyNotification): boolean {
	return n.type === 'achievementEarned' || isDirectMessageNote(n.note);
}

const NotificationRow = memo(({ n, onRefresh }: { n: AnyNotification; onRefresh: () => void }) => {
	const me = getAccount();
	const subIcon = n.type === 'follow' ? { cls: styles.badgeFollow, icon: 'plus' }
		: n.type === 'receiveFollowRequest' ? { cls: styles.badgeFollow, icon: 'clock' }
		: n.type === 'followRequestAccepted' ? { cls: styles.badgeFollow, icon: 'check' }
		: n.type === 'renote' ? { cls: styles.badgeRenote, icon: 'repeat' }
		: n.type === 'login' ? { cls: styles.badgeReply, icon: 'login-2' }
		: n.type === 'pollEnded' ? { cls: styles.badgeOther, icon: 'chart-arrows' }
		: { cls: styles.badgeOther, icon: 'bell' };

	const actor = n.user ?? n.note?.user ?? me;
	const targetNote = n.note;
	const quoteNote = n.type === 'renote' && targetNote?.renote ? targetNote.renote : targetNote;

	const headerNode = (() => {
		if (n.type === 'pollEnded') return <span>{i18n.ts._notification.pollEnded}</span>;
		if (n.type === 'login') return <span>{i18n.ts._notification.login}</span>;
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
						<Icon name={targetNote?.reactionAcceptance === 'likeOnly' ? 'heart' : 'plus'} />
					</div>
				) : n.type === 'renote:grouped' ? (
					<div className={cx(styles.groupCircle, styles.groupRenote)}>
						<Icon name="repeat" />
					</div>
				) : actor ? (
					<Avatar user={actor as Misskey.entities.UserLite} link className={styles.avatarIcon} />
				) : null}

				{n.type === 'reaction' && n.reaction ? (
					<div className={styles.subIcon}>
						<ReactionIcon reaction={n.reaction.replace(/^:([\w-]+):$/, ':$1@.:')} noStyle />
					</div>
				) : n.type !== 'reaction:grouped' && n.type !== 'renote:grouped' ? (
					<div className={cx(styles.subIcon, subIcon.cls)}>
						<Icon name={subIcon.icon} />
					</div>
				) : null}
			</div>

			<div className={styles.tail}>
				<header className={styles.header}>
					{headerNode}
					<span className={styles.headerTime}><TimeText time={n.createdAt} /></span>
				</header>

				<div>
					{n.type === 'reaction:grouped' && n.reactions && n.reactions.length > 0 && (
						<div className={styles.groupedUsers}>
							{n.reactions.slice(0, 8).map((entry, idx) => (
								<span key={`${entry.user.id}-${idx}`} className={styles.groupedChip}>
									<Avatar user={entry.user} link className={styles.groupedAvatar} />
									<ReactionIcon reaction={entry.reaction.replace(/^:([\w-]+):$/, ':$1@.:')} />
								</span>
							))}
						</div>
					)}

					{n.type === 'renote:grouped' && n.users && n.users.length > 0 && (
						<div className={styles.groupedUsers}>
							{n.users.slice(0, 8).map((u) => (
								<Avatar key={u.id} user={u} link className={styles.groupedAvatar} />
							))}
						</div>
					)}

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
								<Icon name="quote" className={cx(styles.quote, styles.quoteStart)} />
							)}
							<MfmRenderer text={getNoteSummary(quoteNote)} plain nowrap author={quoteNote.user} />
							{(n.type === 'reaction' || n.type === 'reaction:grouped' || n.type === 'renote' || n.type === 'renote:grouped') && (
								<Icon name="quote" className={cx(styles.quote, styles.quoteEnd)} />
							)}
						</a>
					)}

					{n.type === 'roleAssigned' && n.role?.name && (
						<span className={styles.snippet} style={{ opacity: 0.78 }}>{n.role.name}</span>
					)}
					{n.type === 'app' && n.body && (
						<span className={styles.snippet} style={{ opacity: 0.78 }}>{n.body}</span>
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

type NotifFilterTab = 'all' | 'mentions' | 'reactions' | 'follows' | 'quotes' | 'polls';

const NOTIF_FILTER_TABS: readonly NotifFilterTab[] = ['all', 'mentions', 'reactions', 'follows', 'quotes', 'polls'];

function typesForFilterTab(tab: NotifFilterTab): string[] | null {
	switch (tab) {
		case 'mentions':
			return ['mention', 'reply'];
		case 'reactions':
			return ['reaction'];
		case 'follows':
			return ['follow', 'receiveFollowRequest', 'followRequestAccepted'];
		case 'quotes':
			return ['quote', 'renote'];
		case 'polls':
			return ['pollEnded'];
		default:
			return null;
	}
}

export const NotificationsView = memo(() => {
	const [filterTab, setFilterTab] = useState<NotifFilterTab>('all');
	const [includeTypes, setIncludeTypes] = useState<string[] | null>(null);
	const [items, setItems] = useState<AnyNotification[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [canMore, setCanMore] = useState(false);
	const [isMobileViewport, setIsMobileViewport] = useState(() => (
		typeof window !== 'undefined' ? resolveViewportMode() === 'mobile' : false
	));
	const loadSeqRef = useRef(0);
	const rawCursorIdRef = useRef<string | null>(null);
	const loadingMoreRef = useRef(false);
	const itemsRef = useRef(items);
	itemsRef.current = items;
	const sentinelRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		const onResize = () => setIsMobileViewport(resolveViewportMode() === 'mobile');
		window.addEventListener('resize', onResize, { passive: true });
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const useGrouped = usePref('useGroupedNotifications');
	const enableInfiniteScroll = usePref('enableInfiniteScroll');
	const enableHorizontalSwipe = usePref('enableHorizontalSwipe');
	const endpoint = useGrouped ? 'i/notifications-grouped' : 'i/notifications';
	const activeIncludeTypes = useMemo(() => includeTypes ?? typesForFilterTab(filterTab), [filterTab, includeTypes]);
	const excludeTypes = useMemo(
		() => (activeIncludeTypes
			? notificationTypes.filter((t) => t === 'achievementEarned' || !activeIncludeTypes.includes(t))
			: ['achievementEarned']),
		[activeIncludeTypes],
	);

	const loadInitial = useCallback(async (opts?: { silent?: boolean }) => {
		const seq = ++loadSeqRef.current;
		loadingMoreRef.current = false;
		setLoadingMore(false);
		if (!opts?.silent) {
			setLoading(true);
		}
		try {
			const res = await pakkiApi<AnyNotification[]>(endpoint, { limit: 20, excludeTypes });
			if (seq !== loadSeqRef.current) return;
			const filtered = res.filter((n) => !shouldHideNotification(n));
			const notes = filtered.flatMap((n) => (n.note ? [n.note] : []));
			if (notes.length > 0) ingestNotes(notes);
			rawCursorIdRef.current = res.at(-1)?.id ?? null;
			setItems(filtered);
			setCanMore(res.length > 0);
		} catch {
			if (seq !== loadSeqRef.current) return;
			if (!opts?.silent) {
				setItems([]);
				setCanMore(false);
			}
		} finally {
			if (seq === loadSeqRef.current) {
				setLoading(false);
			}
		}
	}, [endpoint, excludeTypes]);

	useEffect(() => {
		void loadInitial();
	}, [loadInitial]);

	useEffect(() => {
		return connectStreamChannel('main', undefined, (type, payload) => {
			if (type !== 'notification' || !payload || typeof payload !== 'object') return;
			const incoming = payload as AnyNotification;
			if (shouldHideNotification(incoming)) return;
			if (incoming.note) ingestNotes([incoming.note]);
			if (activeIncludeTypes && !activeIncludeTypes.includes(incoming.type)) return;
			setItems((prev) => [incoming, ...prev.filter((item) => item.id !== incoming.id)]);
		});
	}, [activeIncludeTypes]);

	const loadMore = useCallback(async () => {
		if (loadingMoreRef.current || !canMore) return;
		const cursorId = rawCursorIdRef.current ?? itemsRef.current.at(-1)?.id;
		if (!cursorId) return;
		const seq = loadSeqRef.current;
		loadingMoreRef.current = true;
		setLoadingMore(true);
		try {
			const res = await pakkiApi<AnyNotification[]>(endpoint, {
				limit: 20,
				untilId: cursorId,
				excludeTypes,
			}).catch(() => []);
			if (seq !== loadSeqRef.current) return;
			const nextCursor = res.at(-1)?.id ?? null;
			if (res.length === 0 || !nextCursor || nextCursor === cursorId) {
				setCanMore(false);
				return;
			}
			rawCursorIdRef.current = nextCursor;
			const filtered = res.filter((n) => !shouldHideNotification(n));
			const notes = filtered.flatMap((n) => (n.note ? [n.note] : []));
			if (notes.length > 0) ingestNotes(notes);
			setItems((prev) => {
				const seen = new Set(prev.map((item) => item.id));
				return [...prev, ...filtered.filter((item) => !seen.has(item.id))];
			});
		} finally {
			if (seq === loadSeqRef.current) {
				loadingMoreRef.current = false;
				setLoadingMore(false);
			}
		}
	}, [canMore, endpoint, excludeTypes]);

	useEffect(() => {
		if (!enableInfiniteScroll || !canMore || loading || loadingMore) return;
		const el = sentinelRef.current;
		if (!el || typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') return;
		const io = new window.IntersectionObserver((observed) => {
			if (observed.some((entry) => entry.isIntersecting)) {
				void loadMore();
			}
		}, {
			root: getShellScrollElement(),
			rootMargin: '240px',
		});
		io.observe(el);
		return () => io.disconnect();
	}, [canMore, enableInfiniteScroll, loadMore, loading, loadingMore]);

	const actions: PakkiPageHeaderAction[] = [
		{
			text: i18n.ts.filter,
			icon: 'ti ti-filter',
			highlighted: includeTypes != null,
			handler: (ev) => {
				const rect = ev.currentTarget.getBoundingClientRect();
				const types = VISIBLE_NOTIFICATION_TYPES.map((t) => ({
					text: i18n.ts._notification._types[t as keyof typeof i18n.ts._notification._types],
					action: () => {
						setFilterTab('all');
						setIncludeTypes([t]);
					},
				}));
				openContextMenu(
					includeTypes
						? [{ text: i18n.ts.clear, icon: 'ti ti-x', action: () => setIncludeTypes(null) }, { type: 'divider' }, ...types]
						: types,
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
				patchAccount({ hasUnreadNotification: false, unreadNotificationsCount: 0 });
				setItems((prev) => prev.map((item) => ({ ...item, isRead: true })));
				showToast(i18n.ts.done);
			},
		},
	];

	return (
		<PageWithHeader
			title={i18n.ts.notifications}
			icon="ti ti-bell"
			actions={actions}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				<PullToRefresh onRefresh={() => loadInitial({ silent: true })}>
					<div style={{ marginBottom: '12px' }}>
						<Tabs
							value={filterTab}
							onChange={(next) => {
								setIncludeTypes(null);
								setFilterTab(next);
							}}
							items={[
								{ key: 'all', label: i18n.ts.all, icon: 'point' },
								{ key: 'mentions', label: i18n.ts.mentions, icon: 'at' },
								{ key: 'reactions', label: i18n.ts.reactions, icon: 'mood-happy' },
								{ key: 'follows', label: i18n.ts._notification._types.follow, icon: 'user-plus' },
								{ key: 'quotes', label: i18n.ts._notification._types.quote, icon: 'quote' },
								{ key: 'polls', label: i18n.ts.poll, icon: 'chart-bar' },
							]}
						/>
					</div>
					<SwipeableView
						tabs={NOTIF_FILTER_TABS}
						activeTab={filterTab}
						enabled={enableHorizontalSwipe}
						overswipeStart={isMobileViewport}
						onChangeTab={(next) => {
							setIncludeTypes(null);
							setFilterTab(next);
						}}
					>
						{loading ? (
							<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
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
													<span><Icon name="chevron-up" /> {sep.prevText}</span>
													<span className={styles.dateHairline} />
													<span>{sep.nextText} <Icon name="chevron-down" /></span>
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
								{loadingMore ? (
									<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
								) : canMore ? (
									<>
										<div ref={sentinelRef} aria-hidden="true" style={{ height: '1px' }} />
										<button type="button" className={cx('_button', styles.moreBtn)} onClick={() => void loadMore()}>
											{i18n.ts.loadMore}
										</button>
									</>
								) : null}
							</div>
						)}
					</SwipeableView>
				</PullToRefresh>
			</div>
		</PageWithHeader>
	);
});
