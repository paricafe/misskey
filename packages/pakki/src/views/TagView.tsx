/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { MfmRenderer } from '../components/mfm/MfmRenderer.js';
import { Acct } from '../components/motion/Acct.js';
import { NoteCard } from '../components/note/NoteCard.js';
import { usePakkiCopy, usePakkiRouter, usePakkiSession } from '../core/context.js';
import styles from './views.module.scss';
import type { entities } from 'misskey-js';

export function TagView(props: { tag: string; kind: 'tags' | 'user-tags' }) {
	const { store: session } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { t } = usePakkiCopy();

	const [notes, setNotes] = useState<entities.Note[]>([]);
	const [users, setUsers] = useState<entities.UserDetailed[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let canceled = false;
		setLoading(true);
		const client = session.getClient();

		if (props.kind === 'user-tags') {
			void client.request('hashtags/users', { tag: props.tag, sort: '-follower', limit: 30 })
				.then((res) => { if (!canceled) setUsers(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoading(false); });
		} else {
			void client.request('notes/search-by-tag', { tag: props.tag, limit: 25 })
				.then((res) => { if (!canceled) setNotes(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoading(false); });
		}

		return () => {
			canceled = true;
		};
	}, [props.kind, props.tag, session]);

	return (
		<div className={styles.viewRoot} data-pakki-tag-view="true">
			<div className={styles.viewHeaderBar}>
				<strong>#{props.tag}</strong>
				<div style={{ display: 'inline-flex', gap: '6px' }}>
					<button
						type="button"
						className={`${styles.viewTabBtn} ${props.kind === 'tags' ? styles.viewTabBtnActive : ''}`}
						onClick={() => router.navigate(`/tags/${encodeURIComponent(props.tag)}`, 'replace')}
					>
						{t('searchNotesTab')}
					</button>
					<button
						type="button"
						className={`${styles.viewTabBtn} ${props.kind === 'user-tags' ? styles.viewTabBtnActive : ''}`}
						onClick={() => router.navigate(`/user-tags/${encodeURIComponent(props.tag)}`, 'replace')}
					>
						{t('searchUsersTab')}
					</button>
				</div>
			</div>

			{loading ? <div className={styles.emptyMsg}>{t('loading')}</div> : null}

			{!loading && props.kind === 'tags' ? (
				notes.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					notes.map((n) => <NoteCard key={n.id} note={n} />)
				)
			) : null}

			{!loading && props.kind === 'user-tags' ? (
				users.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					users.map((u) => (
						<div
							key={u.id}
							className={styles.userRowCard}
							onClick={() => router.navigate(u.host ? `/@${u.username}@${u.host}` : `/@${u.username}`, 'push')}
						>
							<div className={styles.userRowMain}>
								<img src={u.avatarUrl} alt="" className={styles.userRowAvatar} />
								<div>
									<MfmRenderer text={u.name || u.username} plain nowrap nyaize={false} />
									<div><Acct user={u} interactiveHost={false} /></div>
								</div>
							</div>
						</div>
					))
				)
			) : null}
		</div>
	);
}
