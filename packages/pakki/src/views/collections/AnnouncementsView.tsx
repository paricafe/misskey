/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { MfmRenderer } from '../../components/mfm/MfmRenderer.js';
import { formatRelativeTime } from '../../components/note/note-format.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';

export function AnnouncementsView(props: { announcementId?: string }) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [items, setItems] = useState<entities.Announcement[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let canceled = false;
		setLoading(true);
		void session.getClient().request('announcements', { limit: 30, isActive: true })
			.then((res) => {
				if (!canceled) setItems(res);
			})
			.catch((err) => {
				if (!canceled) overlay.toast(err instanceof Error ? err.message : 'Failed to load announcements', 'error');
			})
			.finally(() => {
				if (!canceled) setLoading(false);
			});
		return () => {
			canceled = true;
		};
	}, [overlay, session]);

	const markAsRead = async (announcementId: string) => {
		if (!sessionState.account) return;
		try {
			await session.getClient().request('i/read-announcement', { announcementId });
			setItems((prev) => prev.map((item) => (item.id === announcementId ? { ...item, isRead: true } : item)));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to mark as read', 'error');
		}
	};

	const displayed = props.announcementId
		? items.filter((item) => item.id === props.announcementId)
		: items;

	return (
		<div className={styles.collectionRoot} data-pakki-view="announcements">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navAnnouncements')}</strong>
			</div>

			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && displayed.length === 0 ? <div className={viewStyles.emptyMsg}>{t('announcementsEmpty')}</div> : null}

			{!loading && displayed.length > 0 ? (
				<div className={styles.sectionBody}>
					{displayed.map((ann) => (
						<article key={ann.id} className={styles.formPanel} data-pakki-announcement={ann.id}>
							<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
								<span className={styles.itemTitle}>{ann.title}</span>
								<span className={viewStyles.subtleBadge}>{formatRelativeTime(ann.createdAt)}</span>
							</div>
							{ann.imageUrl ? (
								<img
									src={ann.imageUrl}
									alt=""
									style={{ width: '100%', maxHeight: '220px', objectFit: 'cover', borderRadius: '8px' }}
								/>
							) : null}
							<div style={{ lineHeight: 1.65 }}>
								<MfmRenderer text={ann.text} nyaize={false} />
							</div>
							{sessionState.account && !ann.isRead ? (
								<div className={styles.rowActions}>
									<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void markAsRead(ann.id)}>
										{t('announcementsConfirmRead')}
									</button>
								</div>
							) : null}
						</article>
					))}
				</div>
			) : null}
		</div>
	);
}
