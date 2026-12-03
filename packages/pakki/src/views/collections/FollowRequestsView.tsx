/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { MfmRenderer } from '../../components/mfm/MfmRenderer.js';
import { Acct } from '../../components/motion/Acct.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';

type FollowRequestItem = {
	id: string;
	follower: entities.UserLite;
	followee: entities.UserLite;
};

export function FollowRequestsView() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [requests, setRequests] = useState<FollowRequestItem[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		if (!sessionState.account) {
			setLoading(false);
			return;
		}
		let canceled = false;
		setLoading(true);
		void session.getClient().request('following/requests/list', { limit: 40 })
			.then((res) => {
				if (!canceled) setRequests(res as FollowRequestItem[]);
			})
			.catch((err) => {
				if (!canceled) overlay.toast(err instanceof Error ? err.message : 'Failed to load follow requests', 'error');
			})
			.finally(() => {
				if (!canceled) setLoading(false);
			});
		return () => {
			canceled = true;
		};
	}, [overlay, session, sessionState.account]);

	const handleDecision = async (userId: string, accept: boolean) => {
		try {
			await session.getClient().request(accept ? 'following/requests/accept' : 'following/requests/reject', { userId });
			setRequests((prev) => prev.filter((item) => item.follower.id !== userId));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Request action failed', 'error');
		}
	};

	if (!sessionState.account) {
		return (
			<div className={viewStyles.emptyMsg}>
				<button type="button" className={viewStyles.primaryActionBtn} onClick={() => overlay.openSignInDialog()}>
					{t('signIn')}
				</button>
			</div>
		);
	}

	return (
		<div className={styles.collectionRoot} data-pakki-view="follow-requests">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navFollowRequests')}</strong>
			</div>
			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && requests.length === 0 ? <div className={viewStyles.emptyMsg}>{t('followRequestsEmpty')}</div> : null}
			{!loading && requests.map((req) => {
				const u = req.follower;
				const profilePath = u.host ? `/@${u.username}@${u.host}` : `/@${u.username}`;
				return (
					<div key={req.id} className={viewStyles.userRowCard} data-pakki-follow-req={u.id}>
						<div className={viewStyles.userRowMain} onClick={() => router.navigate(profilePath, 'push')}>
							<img src={u.avatarUrl} alt="" className={viewStyles.userRowAvatar} />
							<div>
								<MfmRenderer text={u.name || u.username} plain nowrap nyaize={false} />
								<div><Acct user={u} interactiveHost={false} /></div>
							</div>
						</div>
						<div className={styles.rowActions}>
							<button
								type="button"
								className={viewStyles.primaryActionBtn}
								data-pakki-req-accept={u.id}
								onClick={() => void handleDecision(u.id, true)}
							>
								{t('followRequestAccept')}
							</button>
							<button
								type="button"
								className={viewStyles.secondaryActionBtn}
								data-pakki-req-reject={u.id}
								onClick={() => void handleDecision(u.id, false)}
							>
								{t('followRequestReject')}
							</button>
						</div>
					</div>
				);
			})}
		</div>
	);
}
