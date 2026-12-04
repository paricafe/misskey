/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { reverseSeries, SvgChart, type ChartSpan } from './SvgChart.js';
import s from './instance.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Button, SectionCard, Spinner, Textarea } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import { UserInfoCard } from '@/views/UserCards.js';

type InstanceDetail = {
	id: string;
	host: string;
	name: string | null;
	description: string | null;
	maintainerName: string | null;
	maintainerEmail: string | null;
	iconUrl: string | null;
	faviconUrl: string | null;
	themeColor: string | null;
	softwareName: string | null;
	softwareVersion: string | null;
	usersCount: number;
	notesCount: number;
	followingCount: number;
	followersCount: number;
	isSuspended: boolean;
	isNotResponding: boolean;
	moderationNote: string | null;
};

type InstanceChart = {
	requests?: { succeeded?: number[]; failed?: number[]; received?: number[] };
	notes?: { inc?: number[]; dec?: number[] };
	users?: { inc?: number[]; dec?: number[] };
};

export function RemoteInstanceView({ host }: { host: string }): ReactElement {
	const { account } = useSession();
	const isMod = Boolean(account?.isModerator || account?.isAdmin);
	const isAdmin = Boolean(account?.isAdmin);

	const [info, setInfo] = useState<InstanceDetail | null>(null);
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [chart, setChart] = useState<InstanceChart | null>(null);
	const [span, setSpan] = useState<ChartSpan>('day');
	const [loading, setLoading] = useState(true);
	const [modNote, setModNote] = useState('');
	const [mediaSilenced, setMediaSilenced] = useState(false);
	const [busy, setBusy] = useState(false);

	async function loadAll(currentSpan: ChartSpan): Promise<void> {
		setLoading(true);
		try {
			const [inst, userList, chartData] = await Promise.all([
				pakkiApi<InstanceDetail>('federation/show-instance', { host }, null),
				pakkiApi<Misskey.entities.UserDetailed[]>('federation/users', { host, limit: 20 }, null).catch(() => []),
				pakkiApi<InstanceChart>('charts/instance', { host, span: currentSpan, limit: 30 }, null).catch(() => null),
			]);
			setInfo(inst);
			setModNote(inst.moderationNote ?? '');
			setUsers(userList);
			setChart(chartData);
			if (isAdmin) {
				const meta = await pakkiApi<{ mediaSilencedHosts?: string[] }>('admin/meta', {}).catch(() => null);
				if (meta?.mediaSilencedHosts) {
					setMediaSilenced(meta.mediaSilencedHosts.includes(host));
				}
			}
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		updateDocumentTitle(host);
		void loadAll(span);
	}, [host, span, isAdmin]);

	async function toggleSuspend(): Promise<void> {
		if (!info) return;
		const next = !info.isSuspended;
		const ok = await confirmDialog(`${next ? 'Suspend' : 'Unsuspend'} federation with ${host}?`);
		if (!ok) return;
		setBusy(true);
		try {
			await pakkiApi('admin/federation/update-instance', {
				host,
				isSuspended: next,
				moderationNote: modNote,
			});
			showToast(next ? 'Instance suspended.' : 'Instance unsuspended.', 'success');
			await loadAll(span);
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
		} finally {
			setBusy(false);
		}
	}

	async function saveModNote(): Promise<void> {
		setBusy(true);
		try {
			await pakkiApi('admin/federation/update-instance', {
				host,
				moderationNote: modNote,
			});
			showToast('Moderation note saved.', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Failed to save.', 'error');
		} finally {
			setBusy(false);
		}
	}

	async function refreshMeta(): Promise<void> {
		setBusy(true);
		try {
			await pakkiApi('admin/federation/refresh-remote-instance-metadata', { host });
			showToast('Metadata refresh queued.', 'success');
			await loadAll(span);
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Refresh failed.', 'error');
		} finally {
			setBusy(false);
		}
	}

	async function toggleMediaSilence(): Promise<void> {
		setBusy(true);
		try {
			const meta = await pakkiApi<{ mediaSilencedHosts?: string[] }>('admin/meta', {});
			const list = meta.mediaSilencedHosts ?? [];
			const nextList = mediaSilenced ? list.filter((h) => h !== host) : [...new Set([...list, host])];
			await pakkiApi('admin/update-meta', { mediaSilencedHosts: nextList });
			setMediaSilenced(!mediaSilenced);
			showToast(!mediaSilenced ? 'NSFW / Media silence enabled.' : 'Media silence disabled.', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
		} finally {
			setBusy(false);
		}
	}

	return (
		<PageWithHeader title={info?.name || host} subtitle={host}>
			<div className={s.page}>
				{loading && !info ? (
					<Spinner />
				) : !info ? (
					<SectionCard title={host} icon="world">
						<div className={s.muted}>Instance information could not be loaded.</div>
					</SectionCard>
				) : (
					<div className={s.stack}>
						<SectionCard title={info.name || host} icon="world">
							<div className={s.headerRow}>
								{(info.iconUrl || info.faviconUrl) ? (
									<img className={s.iconImg} src={info.iconUrl || info.faviconUrl || ''} alt={host} />
								) : null}
								<div>
									<h2 className={s.title}>{info.name || host}</h2>
									<div className={s.muted}>
										{info.softwareName ? `${info.softwareName} ${info.softwareVersion ?? ''}` : 'Unknown software'}
									</div>
								</div>
								{info.isSuspended ? <span className={`${s.badge} ${s.badgeDanger}`}>Suspended</span> : null}
								{info.isNotResponding ? <span className={`${s.badge} ${s.badgeWarn}`}>Unreachable</span> : null}
							</div>
							{info.description ? <p>{info.description}</p> : null}
						</SectionCard>

						<div className={s.kpiGrid}>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.usersCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>Users</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.notesCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>Notes</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.followingCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>Following</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.followersCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>Followers</div>
							</div>
						</div>

						{chart ? (
							<SvgChart
								title={`Instance Traffic (${host})`}
								span={span}
								onChangeSpan={setSpan}
								series={[
									{ id: 'ok', label: 'Delivered OK', color: '#86b300', values: reverseSeries(chart.requests?.succeeded) },
									{ id: 'recv', label: 'Inbox Received', color: '#3b82f6', values: reverseSeries(chart.requests?.received) },
									{ id: 'fail', label: 'Failed', color: '#ef4444', values: reverseSeries(chart.requests?.failed) },
								]}
							/>
						) : null}

						{isMod ? (
							<SectionCard title="Moderation" icon="shield">
								<div className={s.stack}>
									<div className={s.toolbar}>
										<Button variant={info.isSuspended ? 'primary' : 'danger'} pill loading={busy} icon="ban" onClick={() => { void toggleSuspend(); }}>
											{info.isSuspended ? 'Unsuspend Instance' : 'Suspend Instance'}
										</Button>
										<Button variant="tonal" pill loading={busy} icon="refresh" onClick={() => { void refreshMeta(); }}>
											Refresh Metadata
										</Button>
										{isAdmin ? (
											<Button variant="default" pill loading={busy} icon="eye-off" onClick={() => { void toggleMediaSilence(); }}>
												{mediaSilenced ? 'Unmark NSFW / Media Silence' : 'Mark NSFW / Media Silence'}
											</Button>
										) : null}
									</div>
									<Textarea
										label="Internal Moderation Note"
										value={modNote}
										onChange={setModNote}
										onSave={() => { void saveModNote(); }}
										manualSave
									/>
								</div>
							</SectionCard>
						) : null}

						<SectionCard title="Known Users" icon="users">
							{users.length === 0 ? (
								<div className={s.muted}>No cached remote users found.</div>
							) : (
								<div className={s.gridCards}>
									{users.map((u) => (
										<UserInfoCard key={u.id} user={u} />
									))}
								</div>
							)}
						</SectionCard>
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}
