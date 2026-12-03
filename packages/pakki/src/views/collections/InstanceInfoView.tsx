/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { MfmRenderer } from '../../components/mfm/MfmRenderer.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';

type InstanceStats = {
	notesCount: number;
	originalNotesCount?: number;
	usersCount: number;
	originalUsersCount?: number;
	instances?: number;
};

export function InstanceInfoView(props: { host?: string }) {
	const { store: session } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [fedInstance, setFedInstance] = useState<entities.FederationInstance | null>(null);
	const [meta, setMeta] = useState<entities.MetaLite | null>(null);
	const [stats, setStats] = useState<InstanceStats | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let canceled = false;
		setLoading(true);
		const client = session.getClient();

		if (props.host) {
			void client.request('federation/show-instance', { host: props.host })
				.then((res) => {
					if (!canceled) setFedInstance(res);
				})
				.catch((err) => {
					if (!canceled) {
						setFedInstance(null);
						overlay.toast(err instanceof Error ? err.message : t('instanceInfoNotFound'), 'error');
					}
				})
				.finally(() => {
					if (!canceled) setLoading(false);
				});
		} else {
			void Promise.all([
				client.request('meta', { detail: true }),
				client.request('stats', {}),
			])
				.then(([metaRes, statsRes]) => {
					if (canceled) return;
					setMeta(metaRes);
					setStats(statsRes);
				})
				.catch((err) => {
					if (!canceled) overlay.toast(err instanceof Error ? err.message : t('instanceInfoNotFound'), 'error');
				})
				.finally(() => {
					if (!canceled) setLoading(false);
				});
		}

		return () => {
			canceled = true;
		};
	}, [overlay, props.host, session, t]);

	if (loading) {
		return <div className={viewStyles.emptyMsg}>{t('loading')}</div>;
	}

	if (props.host) {
		return (
			<div className={styles.collectionRoot} data-pakki-view="instance-info">
				<div className={viewStyles.viewHeaderBar}>
					<strong>{fedInstance?.name || props.host}</strong>
					<span className={viewStyles.subtleBadge}>{props.host}</span>
				</div>
				{!fedInstance ? (
					<div className={viewStyles.emptyMsg}>{t('instanceInfoNotFound')}</div>
				) : (
					<div className={styles.sectionBody}>
						<div className={styles.formPanel}>
							{fedInstance.iconUrl ? (
								<img
									src={fedInstance.iconUrl}
									alt=""
									style={{ width: '52px', height: '52px', borderRadius: '12px', objectFit: 'cover' }}
								/>
							) : null}
							{fedInstance.description ? <p style={{ margin: 0 }}>{fedInstance.description}</p> : null}
							{fedInstance.softwareName ? (
								<div className={styles.itemMeta}>
									{t('aboutSoftwareLabel')}: {fedInstance.softwareName} {fedInstance.softwareVersion ?? ''}
								</div>
							) : null}
							{fedInstance.maintainerName ? (
								<div className={styles.itemMeta}>
									{t('aboutMaintainerLabel')}: {fedInstance.maintainerName}
								</div>
							) : null}
						</div>

						<div className={styles.statGrid}>
							<div className={styles.statCard}>
								<span className={styles.itemMeta}>{t('aboutUsersCount')}</span>
								<span className={styles.statValue}>{fedInstance.usersCount}</span>
							</div>
							<div className={styles.statCard}>
								<span className={styles.itemMeta}>{t('aboutNotesCount')}</span>
								<span className={styles.statValue}>{fedInstance.notesCount}</span>
							</div>
						</div>
					</div>
				)}
			</div>
		);
	}

	return (
		<div className={styles.collectionRoot} data-pakki-view="about">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{meta?.name || meta?.shortName || 'Misskey'}</strong>
				{meta?.version ? <span className={viewStyles.subtleBadge}>v{meta.version}</span> : null}
			</div>
			<div className={styles.sectionBody}>
				<div className={styles.formPanel}>
					{meta?.description ? <MfmRenderer text={meta.description} nyaize={false} /> : null}
					{meta?.maintainerName ? (
						<div className={styles.itemMeta}>
							{t('aboutMaintainerLabel')}: {meta.maintainerName}
						</div>
					) : null}
					{meta?.tosUrl ? (
						<a href={meta.tosUrl} target="_blank" rel="noopener noreferrer" className={styles.breadcrumbBtn}>
							{t('aboutTosLabel')}
						</a>
					) : null}
				</div>

				{stats ? (
					<div className={styles.statGrid}>
						<div className={styles.statCard}>
							<span className={styles.itemMeta}>{t('aboutUsersCount')}</span>
							<span className={styles.statValue}>{stats.originalUsersCount ?? stats.usersCount}</span>
						</div>
						<div className={styles.statCard}>
							<span className={styles.itemMeta}>{t('aboutNotesCount')}</span>
							<span className={styles.statValue}>{stats.originalNotesCount ?? stats.notesCount}</span>
						</div>
						{stats.instances != null ? (
							<div className={styles.statCard}>
								<span className={styles.itemMeta}>{t('aboutInstancesCount')}</span>
								<span className={styles.statValue}>{stats.instances}</span>
							</div>
						) : null}
					</div>
				) : null}
			</div>
		</div>
	);
}
