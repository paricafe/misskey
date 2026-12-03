/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { usePakkiCopy, usePakkiRouter, usePakkiSession } from '../core/context.js';
import { MfmRenderer } from '../components/mfm/MfmRenderer.js';
import { Acct } from '../components/motion/Acct.js';
import { NoteCard } from '../components/note/NoteCard.js';
import styles from './views.module.scss';
import type { entities } from 'misskey-js';

type ExploreTab = 'featured' | 'tags' | 'users';

export function ExploreView(props: { tab?: string }) {
	const { store: session } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { t } = usePakkiCopy();

	const [tab, setTab] = useState<ExploreTab>(() => (
		props.tab === 'tags' ? 'tags' : props.tab === 'users' ? 'users' : 'featured'
	));
	const [featuredNotes, setFeaturedNotes] = useState<entities.Note[]>([]);
	const [tags, setTags] = useState<entities.Hashtag[]>([]);
	const [users, setUsers] = useState<entities.UserDetailed[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let canceled = false;
		setLoading(true);
		const client = session.getClient();

		if (tab === 'featured') {
			void client.request('notes/featured', { limit: 25 })
				.then((res) => { if (!canceled) setFeaturedNotes(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoading(false); });
		} else if (tab === 'tags') {
			void client.request('hashtags/list', { sort: '-mentionedUsers', limit: 35 })
				.then((res) => { if (!canceled) setTags(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoading(false); });
		} else {
			void client.request('users/recommendation', { limit: 25 })
				.then((res) => { if (!canceled) setUsers(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoading(false); });
		}

		return () => {
			canceled = true;
		};
	}, [session, tab]);

	return (
		<div className={styles.viewRoot} data-pakki-explore-view="true">
			<div className={styles.viewTabStrip}>
				<button
					type="button"
					className={`${styles.viewTabBtn} ${tab === 'featured' ? styles.viewTabBtnActive : ''}`}
					data-pakki-explore-tab="featured"
					onClick={() => setTab('featured')}
				>
					{t('exploreFeatured')}
				</button>
				<button
					type="button"
					className={`${styles.viewTabBtn} ${tab === 'tags' ? styles.viewTabBtnActive : ''}`}
					data-pakki-explore-tab="tags"
					onClick={() => setTab('tags')}
				>
					{t('explorePopularTags')}
				</button>
				<button
					type="button"
					className={`${styles.viewTabBtn} ${tab === 'users' ? styles.viewTabBtnActive : ''}`}
					data-pakki-explore-tab="users"
					onClick={() => setTab('users')}
				>
					{t('exploreUsers')}
				</button>
			</div>

			{loading ? <div className={styles.emptyMsg}>{t('loading')}</div> : null}

			{!loading && tab === 'featured' ? (
				featuredNotes.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					featuredNotes.map((note) => <NoteCard key={note.id} note={note} />)
				)
			) : null}

			{!loading && tab === 'tags' ? (
				tags.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					tags.map((item) => (
						<div
							key={item.tag}
							className={styles.userRowCard}
							onClick={() => router.navigate(`/tags/${encodeURIComponent(item.tag)}`, 'push')}
						>
							<span style={{ fontWeight: 700 }}>#{item.tag}</span>
							<span className={styles.subtleBadge}>{item.mentionedUsersCount}</span>
						</div>
					))
				)
			) : null}

			{!loading && tab === 'users' ? (
				users.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					users.map((user) => (
						<div
							key={user.id}
							className={styles.userRowCard}
							onClick={() => router.navigate(user.host ? `/@${user.username}@${user.host}` : `/@${user.username}`, 'push')}
						>
							<div className={styles.userRowMain}>
								<img src={user.avatarUrl} alt="" className={styles.userRowAvatar} />
								<div style={{ minWidth: 0 }}>
									<MfmRenderer text={user.name || user.username} plain nowrap nyaize={false} />
									<div><Acct user={user} interactiveHost={false} /></div>
								</div>
							</div>
							<span className={styles.subtleBadge}>{user.followersCount}</span>
						</div>
					))
				)
			) : null}
		</div>
	);
}
