/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { CustomEmoji } from '../components/mfm/CustomEmoji.js';
import { MfmRenderer } from '../components/mfm/MfmRenderer.js';
import { UnicodeEmoji } from '../components/mfm/UnicodeEmoji.js';
import { formatRelativeTime } from '../components/note/note-format.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../core/context.js';
import styles from './views.module.scss';
import type { entities } from 'misskey-js';

type NotifFilter = 'all' | 'mention' | 'reply' | 'reaction' | 'follow';

export function NotificationsView() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [filter, setFilter] = useState<NotifFilter>('all');
	const [items, setItems] = useState<entities.Notification[]>([]);
	const [loading, setLoading] = useState(true);

	const reload = useCallback(async () => {
		if (!sessionState.account) {
			setItems([]);
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			const res = await session.getClient().request('i/notifications', { limit: 40 });
			setItems(res);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load notifications', 'error');
		} finally {
			setLoading(false);
		}
	}, [overlay, session, sessionState.account]);

	useEffect(() => {
		void reload();
	}, [reload]);

	useEffect(() => {
		if (!sessionState.account) return;
		const conn = session.useChannel('main', null);
		if (!conn) return;
		const onNotification = (notif: entities.Notification) => {
			setItems((prev) => (prev.some((x) => x.id === notif.id) ? prev : [notif, ...prev]));
		};
		conn.on('notification', onNotification);
		return () => {
			conn.off('notification', onNotification);
			conn.dispose();
		};
	}, [session, sessionState.account]);

	const markAllRead = async () => {
		await session.getClient().request('notifications/mark-all-as-read', {});
		await session.refresh();
		void reload();
	};

	const visibleItems = filter === 'all' ? items : items.filter((n) => n.type === filter);

	const describeNotification = (n: entities.Notification): { icon: string; label: string } => {
		switch (n.type) {
			case 'follow':
				return { icon: 'ti-user-plus', label: t('notifFollowText') };
			case 'mention':
				return { icon: 'ti-at', label: t('notifMentionText') };
			case 'reply':
				return { icon: 'ti-arrow-back-up', label: t('notifReplyText') };
			case 'renote':
				return { icon: 'ti-repeat', label: t('notifRenoteText') };
			case 'quote':
				return { icon: 'ti-quote', label: t('notifQuoteText') };
			case 'reaction':
				return { icon: 'ti-heart', label: t('notifReactionText') };
			default:
				return { icon: 'ti-bell', label: n.type };
		}
	};

	const renderReactionBadge = (raw: string, emojiUrls?: Record<string, string>) => {
		if (raw.startsWith(':') && raw.endsWith(':')) {
			const clean = raw.slice(1, -1).replace(/@\.$/, '');
			return <CustomEmoji name={clean} emojiUrls={emojiUrls} />;
		}
		return <UnicodeEmoji emoji={raw} />;
	};

	return (
		<div className={styles.viewRoot} data-pakki-notifications-view="true">
			<div className={styles.viewHeaderBar}>
				<div className={styles.viewTabStrip} style={{ borderBottom: 'none', padding: 0 }}>
					{(['all', 'mention', 'reply', 'reaction', 'follow'] as NotifFilter[]).map((key) => {
						const labelKey = key === 'all'
							? 'notifFilterAll'
							: key === 'mention'
								? 'notifFilterMention'
								: key === 'reply'
									? 'notifFilterReply'
									: key === 'reaction'
										? 'notifFilterReaction'
										: 'notifFilterFollow';
						return (
							<button
								key={key}
								type="button"
								data-pakki-notif-filter={key}
								className={`${styles.viewTabBtn} ${filter === key ? styles.viewTabBtnActive : ''}`}
								onClick={() => setFilter(key)}
							>
								{t(labelKey)}
							</button>
						);
					})}
				</div>
				{sessionState.account ? (
					<button
						type="button"
						className={styles.secondaryActionBtn}
						data-pakki-notif-mark-read="true"
						onClick={() => void markAllRead()}
					>
						<i className="ti ti-check" aria-hidden="true" />
						<span>{t('notificationsMarkAllRead')}</span>
					</button>
				) : null}
			</div>

			{loading ? <div className={styles.emptyMsg}>{t('loading')}</div> : null}

			{!loading && visibleItems.length === 0 ? (
				<div className={styles.emptyMsg}>{t('notifEmpty')}</div>
			) : null}

			{visibleItems.map((notif) => {
				const meta = describeNotification(notif);
				const actor = 'user' in notif ? notif.user : null;
				const relatedNote = 'note' in notif ? notif.note : null;
				const reaction = notif.type === 'reaction' ? notif.reaction : null;

				return (
					<div
						key={notif.id}
						className={styles.notificationRow}
						data-pakki-notif-row={notif.type}
						onClick={() => {
							if (relatedNote) {
								router.navigate(`/notes/${relatedNote.id}`, 'push');
							} else if (actor) {
								router.navigate(actor.host ? `/@${actor.username}@${actor.host}` : `/@${actor.username}`, 'push');
							}
						}}
					>
						<span className={styles.notifIconBadge}>
							{reaction ? renderReactionBadge(reaction, relatedNote?.reactionEmojis) : <i className={`ti ${meta.icon}`} aria-hidden="true" />}
						</span>
						<div style={{ flex: 1, minWidth: 0 }}>
							<div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'baseline' }}>
								<span>
									{actor ? (
										<strong style={{ marginRight: '6px' }}>
											<MfmRenderer text={actor.name || actor.username} plain nowrap nyaize={false} />
										</strong>
									) : null}
									<span>{meta.label}</span>
								</span>
								<span className={styles.subtleBadge}>{formatRelativeTime(notif.createdAt)}</span>
							</div>
							{relatedNote?.text ? (
								<div className={styles.notifSnippet}>{relatedNote.text}</div>
							) : null}
						</div>
					</div>
				);
			})}
		</div>
	);
}
