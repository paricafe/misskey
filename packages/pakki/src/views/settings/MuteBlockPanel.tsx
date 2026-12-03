/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { Acct } from '../../components/motion/Acct.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import collectionsStyles from '../collections/collections.module.scss';
import styles from './settings.module.scss';
import type { entities } from 'misskey-js';

export function MuteBlockPanel() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [mutes, setMutes] = useState<entities.Muting[]>([]);
	const [blocks, setBlocks] = useState<entities.Blocking[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		if (!sessionState.account) {
			setLoading(false);
			return;
		}
		let canceled = false;
		setLoading(true);
		const client = session.getClient();
		void Promise.all([
			client.request('mute/list', { limit: 40 }).catch(() => [] as entities.Muting[]),
			client.request('blocking/list', { limit: 40 }).catch(() => [] as entities.Blocking[]),
		])
			.then(([m, b]) => {
				if (canceled) return;
				setMutes(m);
				setBlocks(b);
			})
			.finally(() => {
				if (!canceled) setLoading(false);
			});
		return () => {
			canceled = true;
		};
	}, [session, sessionState.account]);

	const unmute = async (userId: string) => {
		try {
			await session.getClient().request('mute/delete', { userId });
			setMutes((prev) => prev.filter((item) => item.muteeId !== userId));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Unmute failed', 'error');
		}
	};

	const unblock = async (userId: string) => {
		try {
			await session.getClient().request('blocking/delete', { userId });
			setBlocks((prev) => prev.filter((item) => item.blockeeId !== userId));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Unblock failed', 'error');
		}
	};

	if (loading) {
		return <div className={viewStyles.emptyMsg}>{t('loading')}</div>;
	}

	return (
		<div className={styles.panelBody} data-pakki-settings-panel="mute-block">
			<div className={styles.groupCard}>
				<strong>{t('settingsMutesTitle')}</strong>
				{mutes.length === 0 ? (
					<div className={styles.settingDesc}>{t('settingsMuteBlockEmpty')}</div>
				) : (
					mutes.map((item) => (
						<div key={item.id} className={collectionsStyles.itemCard} data-pakki-muted-user={item.muteeId}>
							<div className={collectionsStyles.itemMain}>
								<span className={collectionsStyles.itemTitle}>{item.mutee.name || item.mutee.username}</span>
								<Acct user={item.mutee} interactiveHost={false} />
							</div>
							<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void unmute(item.muteeId)}>
								{t('settingsUnmuteBtn')}
							</button>
						</div>
					))
				)}
			</div>

			<div className={styles.groupCard}>
				<strong>{t('settingsBlocksTitle')}</strong>
				{blocks.length === 0 ? (
					<div className={styles.settingDesc}>{t('settingsMuteBlockEmpty')}</div>
				) : (
					blocks.map((item) => (
						<div key={item.id} className={collectionsStyles.itemCard} data-pakki-blocked-user={item.blockeeId}>
							<div className={collectionsStyles.itemMain}>
								<span className={collectionsStyles.itemTitle}>{item.blockee.name || item.blockee.username}</span>
								<Acct user={item.blockee} interactiveHost={false} />
							</div>
							<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void unblock(item.blockeeId)}>
								{t('settingsUnblockBtn')}
							</button>
						</div>
					))
				)}
			</div>
		</div>
	);
}
