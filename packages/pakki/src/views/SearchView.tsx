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

export function SearchView() {
	const { store: router, state: routerState } = usePakkiRouter();
	const { store: session } = usePakkiSession();
	const { t } = usePakkiCopy();

	const urlQuery = routerState.searchParams.get('q') ?? '';
	const urlTab = routerState.searchParams.get('tab') === 'users' ? 'users' : 'notes';

	const [inputQuery, setInputQuery] = useState(urlQuery);
	const [tab, setTab] = useState<'notes' | 'users'>(urlTab);
	const [notes, setNotes] = useState<entities.Note[]>([]);
	const [users, setUsers] = useState<entities.UserDetailed[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		setInputQuery(urlQuery);
	}, [urlQuery]);

	useEffect(() => {
		const trimmed = inputQuery.trim();
		const timer = window.setTimeout(() => {
			if (trimmed !== urlQuery.trim()) {
				const target = trimmed
					? `/search?q=${encodeURIComponent(trimmed)}${tab === 'users' ? '&tab=users' : ''}`
					: '/search';
				router.navigate(target, 'replace');
			}
		}, 320);
		return () => window.clearTimeout(timer);
	}, [inputQuery, router, tab, urlQuery]);

	useEffect(() => {
		const q = urlQuery.trim();
		if (!q) {
			setNotes([]);
			setUsers([]);
			return;
		}
		let canceled = false;
		setLoading(true);
		const client = session.getClient();

		if (tab === 'notes') {
			void client.request('notes/search', { query: q, limit: 25 })
				.then((res) => { if (!canceled) setNotes(res); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoading(false); });
		} else {
			void client.request('users/search', { query: q, limit: 25, detail: true })
				.then((res) => { if (!canceled) setUsers(res as entities.UserDetailed[]); })
				.catch(() => {})
				.finally(() => { if (!canceled) setLoading(false); });
		}

		return () => {
			canceled = true;
		};
	}, [session, tab, urlQuery]);

	const handleSubmit = (qRaw: string) => {
		const trimmed = qRaw.trim();
		if (trimmed.startsWith('@') && !trimmed.includes(' ')) {
			router.navigate(`/${trimmed}`, 'push');
			return;
		}
		if (trimmed.startsWith('#') && !trimmed.includes(' ')) {
			router.navigate(`/tags/${encodeURIComponent(trimmed.slice(1))}`, 'push');
			return;
		}
		router.navigate(`/search?q=${encodeURIComponent(trimmed)}${tab === 'users' ? '&tab=users' : ''}`, 'replace');
	};

	return (
		<div className={styles.viewRoot} data-pakki-search-view="true">
			<form
				className={styles.searchBarForm}
				onSubmit={(ev) => {
					ev.preventDefault();
					handleSubmit(inputQuery);
				}}
			>
				<input
					type="search"
					className={styles.searchBarInput}
					placeholder={t('searchPlaceholder')}
					value={inputQuery}
					data-pakki-search-view-input="true"
					onChange={(ev) => setInputQuery(ev.target.value)}
				/>
				<button type="submit" className={styles.primaryActionBtn}>
					{t('navSearch')}
				</button>
			</form>

			<div className={styles.viewTabStrip}>
				<button
					type="button"
					className={`${styles.viewTabBtn} ${tab === 'notes' ? styles.viewTabBtnActive : ''}`}
					data-pakki-search-tab="notes"
					onClick={() => setTab('notes')}
				>
					{t('searchNotesTab')}
				</button>
				<button
					type="button"
					className={`${styles.viewTabBtn} ${tab === 'users' ? styles.viewTabBtnActive : ''}`}
					data-pakki-search-tab="users"
					onClick={() => setTab('users')}
				>
					{t('searchUsersTab')}
				</button>
			</div>

			{!urlQuery.trim() ? (
				<div className={styles.emptyMsg}>{t('searchPromptHint')}</div>
			) : loading ? (
				<div className={styles.emptyMsg}>{t('loading')}</div>
			) : tab === 'notes' ? (
				notes.length === 0 ? (
					<div className={styles.emptyMsg}>{t('searchNoResults')}</div>
				) : (
					notes.map((n) => <NoteCard key={n.id} note={n} />)
				)
			) : users.length === 0 ? (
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
			)}
		</div>
	);
}
