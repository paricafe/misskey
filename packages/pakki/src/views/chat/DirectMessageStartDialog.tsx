/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { MfmRenderer } from '../../components/mfm/MfmRenderer.js';
import { Acct } from '../../components/motion/Acct.js';
import { usePakkiCopy, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import { canDirectMessageUser, makeDirectConversationPath } from '../../core/direct-message.js';
import shellStyles from '../../styles/pakki-shell.module.scss';
import styles from './chat.module.scss';
import type { entities } from 'misskey-js';

export function DirectMessageStartDialog(props: {
	onStarted: (path: string) => void;
	onClose: () => void;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { t, format } = usePakkiCopy();

	const [query, setQuery] = useState('');
	const [results, setResults] = useState<entities.UserDetailed[]>([]);
	const [selected, setSelected] = useState<entities.UserDetailed[]>([]);
	const [searching, setSearching] = useState(false);

	useEffect(() => {
		const trimmed = query.trim();
		if (!trimmed) {
			setResults([]);
			return;
		}
		let canceled = false;
		const timer = window.setTimeout(() => {
			setSearching(true);
			void session.getClient().request('users/search', {
				query: trimmed.replace(/^@/, ''),
				limit: 15,
				detail: true,
			})
				.then((res) => {
					if (!canceled) {
						const list = (res as entities.UserDetailed[]).filter((u) => (
							u.id !== sessionState.account?.id
							&& canDirectMessageUser(u, sessionState.account, sessionState.meta.federation)
						));
						setResults(list);
					}
				})
				.catch(() => {})
				.finally(() => {
					if (!canceled) setSearching(false);
				});
		}, 240);

		return () => {
			canceled = true;
			window.clearTimeout(timer);
		};
	}, [query, session, sessionState.account, sessionState.meta.federation]);

	const toggleUser = (user: entities.UserDetailed) => {
		setSelected((prev) => (
			prev.some((item) => item.id === user.id)
				? prev.filter((item) => item.id !== user.id)
				: [...prev, user]
		));
	};

	const startConversation = () => {
		if (selected.length === 0) return;
		const single = selected.length === 1 ? selected[0] : null;
		const path = single && single.host != null
			? `/chat/direct/${encodeURIComponent(single.id)}`
			: makeDirectConversationPath(selected.map((u) => u.id));
		props.onClose();
		props.onStarted(path);
		router.navigate(path, 'push');
	};

	return (
		<div className={shellStyles.dialogCard} data-pakki-dm-start-dialog="true" onClick={(ev) => ev.stopPropagation()}>
			<div className={shellStyles.dialogHeader}>
				<h2 className={shellStyles.dialogTitle}>{t('chatStartTitle')}</h2>
				<button type="button" className={shellStyles.topBarIconBtn} onClick={props.onClose} aria-label={t('cancel')}>
					<i className="ti ti-x" aria-hidden="true" />
				</button>
			</div>

			<input
				type="search"
				autoFocus
				className={shellStyles.fieldInput}
				placeholder={t('chatSearchUsersPlaceholder')}
				value={query}
				data-pakki-dm-search-input="true"
				onChange={(ev) => setQuery(ev.target.value)}
			/>

			{selected.length > 0 ? (
				<div className={styles.selectedChipsRow}>
					{selected.map((u) => (
						<span key={u.id} className={styles.selectedChip}>
							@{u.username}
							<button
								type="button"
								style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0 }}
								onClick={() => toggleUser(u)}
							>
								×
							</button>
						</span>
					))}
				</div>
			) : null}

			<div style={{ maxHeight: '240px', overflowY: 'auto' }}>
				{searching ? <p className={shellStyles.brandSub}>{t('loading')}</p> : null}
				{results.map((u) => {
					const picked = selected.some((s) => s.id === u.id);
					return (
						<div
							key={u.id}
							className={styles.chatHistoryRow}
							data-pakki-dm-user-candidate={u.id}
							onClick={() => toggleUser(u)}
						>
							<img src={u.avatarUrl} alt="" className={styles.chatAvatar} />
							<div className={styles.chatHistoryMain}>
								<MfmRenderer text={u.name || u.username} plain nowrap nyaize={false} />
								<Acct user={u} interactiveHost={false} />
							</div>
							<i className={`ti ${picked ? 'ti-check' : 'ti-plus'}`} aria-hidden="true" />
						</div>
					);
				})}
			</div>

			<div className={shellStyles.actionRow}>
				<button type="button" className={shellStyles.controlBtn} onClick={props.onClose}>{t('cancel')}</button>
				<button
					type="button"
					disabled={selected.length === 0}
					className={shellStyles.primaryBtn}
					data-pakki-dm-start-confirm="true"
					onClick={startConversation}
				>
					{format('chatStartSelected', { count: selected.length })}
				</button>
			</div>
		</div>
	);
}
