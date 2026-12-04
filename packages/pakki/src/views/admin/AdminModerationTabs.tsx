/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { showToast } from '@/core/overlay.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, Input, SectionCard, Select, Spinner, Switch, Textarea } from '@/ui/index.js';
import { reverseSeries, SvgChart, type ChartSpan } from '@/views/instance/SvgChart.js';

type ServerInfo = {
	machine?: string;
	os?: string;
	node?: string;
	psql?: string;
	cpu?: { model?: string; cores?: number };
	mem?: { total?: number };
	fs?: { total?: number; used?: number };
};

type AdminMeta = {
	name: string | null;
	shortName: string | null;
	description: string | null;
	maintainerName: string | null;
	maintainerEmail: string | null;
	tosUrl: string | null;
	privacyPolicyUrl: string | null;
	disableRegistration: boolean;
	emailRequiredForSignup: boolean;
	enableEmail: boolean;
	maxNoteTextLength: number;
	blockedHosts: string[];
	silencedHosts: string[];
	mediaSilencedHosts: string[];
};

type AbuseReport = {
	id: string;
	createdAt: string;
	comment: string;
	resolved: boolean;
	reporter: Misskey.entities.UserDetailed;
	targetUser: Misskey.entities.UserDetailed;
	assignee?: Misskey.entities.UserDetailed | null;
};

type ModerationLog = {
	id: string;
	createdAt: string;
	type: string;
	user: Misskey.entities.UserDetailed;
	info: Record<string, unknown>;
};

export function OverviewTab(): ReactElement {
	const [stats, setStats] = useState<{ originalUsersCount: number; originalNotesCount: number; instances: number } | null>(null);
	const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
	const [span, setSpan] = useState<ChartSpan>('day');
	const [activeChart, setActiveChart] = useState<{ readWrite?: number[]; read?: number[]; write?: number[] } | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		void Promise.all([
			pakkiApi<{ originalUsersCount: number; originalNotesCount: number; instances: number }>('stats', {}, null).catch(() => null),
			pakkiApi<ServerInfo>('admin/server-info', {}).catch(() => null),
			pakkiApi<{ readWrite?: number[]; read?: number[]; write?: number[] }>('charts/active-users', { span, limit: span === 'day' ? 30 : 24 }, null).catch(() => null),
		]).then(([st, si, ch]) => {
			if (!cancelled) {
				setStats(st);
				setServerInfo(si);
				setActiveChart(ch);
				setLoading(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [span]);

	return (
		<div className={s.stack}>
			{loading && !stats ? (
				<Spinner />
			) : (
				<>
					<div className={s.kpiGrid}>
						<div className={s.kpiCard}>
							<div className={s.kpiVal}>{stats ? stats.originalUsersCount.toLocaleString() : '—'}</div>
							<div className={s.kpiLbl}>Local Users</div>
						</div>
						<div className={s.kpiCard}>
							<div className={s.kpiVal}>{stats ? stats.originalNotesCount.toLocaleString() : '—'}</div>
							<div className={s.kpiLbl}>Local Notes</div>
						</div>
						<div className={s.kpiCard}>
							<div className={s.kpiVal}>{stats ? stats.instances.toLocaleString() : '—'}</div>
							<div className={s.kpiLbl}>Known Instances</div>
						</div>
						<div className={s.kpiCard}>
							<div className={s.kpiVal}>{serverInfo?.cpu?.cores ?? '—'}</div>
							<div className={s.kpiLbl}>CPU Cores</div>
						</div>
					</div>

					<SvgChart
						title="Active Users Overview"
						span={span}
						onChangeSpan={setSpan}
						series={[
							{ id: 'rw', label: 'Read & Write', color: '#86b300', values: reverseSeries(activeChart?.readWrite) },
							{ id: 'r', label: 'Read', color: '#3b82f6', values: reverseSeries(activeChart?.read) },
							{ id: 'w', label: 'Write', color: '#f59e0b', values: reverseSeries(activeChart?.write) },
						]}
					/>

					{serverInfo ? (
						<SectionCard title="Environment" icon="server">
							<div className={s.grid2}>
								<div>OS: <strong>{serverInfo.os || '—'}</strong> ({serverInfo.machine || '—'})</div>
								<div>Node.js: <strong>{serverInfo.node || '—'}</strong></div>
								<div>PostgreSQL: <strong>{serverInfo.psql || '—'}</strong></div>
								<div>CPU: <strong>{serverInfo.cpu?.model || '—'}</strong></div>
								<div>Memory Total: <strong>{serverInfo.mem?.total ? `${(serverInfo.mem.total / (1024 ** 3)).toFixed(1)} GB` : '—'}</strong></div>
								<div>Storage Used: <strong>{serverInfo.fs?.used && serverInfo.fs?.total ? `${(serverInfo.fs.used / (1024 ** 3)).toFixed(1)} / ${(serverInfo.fs.total / (1024 ** 3)).toFixed(1)} GB` : '—'}</strong></div>
							</div>
						</SectionCard>
					) : null}
				</>
			)}
		</div>
	);
}

export function SettingsTab(): ReactElement {
	const [meta, setMeta] = useState<AdminMeta | null>(null);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		let cancelled = false;
		pakkiApi<AdminMeta>('admin/meta', {})
			.then((res) => {
				if (!cancelled) setMeta(res);
			})
			.catch((err) => {
				if (!cancelled) showToast(err instanceof Error ? err.message : 'Admin permission required.', 'error');
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	async function saveMeta(): Promise<void> {
		if (!meta) return;
		setSaving(true);
		try {
			await pakkiApi('admin/update-meta', {
				name: meta.name || null,
				shortName: meta.shortName || null,
				description: meta.description || null,
				maintainerName: meta.maintainerName || null,
				maintainerEmail: meta.maintainerEmail || null,
				tosUrl: meta.tosUrl || null,
				privacyPolicyUrl: meta.privacyPolicyUrl || null,
				disableRegistration: meta.disableRegistration,
				emailRequiredForSignup: meta.emailRequiredForSignup,
				enableEmail: meta.enableEmail,
				maxNoteTextLength: Number(meta.maxNoteTextLength) || 3000,
				blockedHosts: meta.blockedHosts,
				silencedHosts: meta.silencedHosts,
				mediaSilencedHosts: meta.mediaSilencedHosts,
			});
			showToast('Server settings saved.', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
		} finally {
			setSaving(false);
		}
	}

	if (loading) return <Spinner />;
	if (!meta) return <div className={s.muted}>Unable to load admin settings.</div>;

	return (
		<div className={s.stack}>
			<SectionCard title="Instance Profile" icon="settings">
				<div className={s.grid2}>
					<Input label="Instance Name" value={meta.name ?? ''} onChange={(v) => setMeta({ ...meta, name: v })} />
					<Input label="Short Name" value={meta.shortName ?? ''} onChange={(v) => setMeta({ ...meta, shortName: v })} />
					<Input label="Maintainer Name" value={meta.maintainerName ?? ''} onChange={(v) => setMeta({ ...meta, maintainerName: v })} />
					<Input label="Maintainer Email" value={meta.maintainerEmail ?? ''} onChange={(v) => setMeta({ ...meta, maintainerEmail: v })} />
					<Input label="Terms of Service URL" value={meta.tosUrl ?? ''} onChange={(v) => setMeta({ ...meta, tosUrl: v })} />
					<Input label="Privacy Policy URL" value={meta.privacyPolicyUrl ?? ''} onChange={(v) => setMeta({ ...meta, privacyPolicyUrl: v })} />
				</div>
				<Textarea label="Description (MFM)" value={meta.description ?? ''} onChange={(v) => setMeta({ ...meta, description: v })} />
			</SectionCard>

			<SectionCard title="Registration & Policies" icon="shield-check">
				<div className={s.stack}>
					<Switch
						checked={meta.disableRegistration}
						onChange={(v) => setMeta({ ...meta, disableRegistration: v })}
						label="Invite-only registration (disable open signup)"
					/>
					<Switch
						checked={meta.emailRequiredForSignup}
						onChange={(v) => setMeta({ ...meta, emailRequiredForSignup: v })}
						label="Require email verification on signup"
					/>
					<Switch
						checked={meta.enableEmail}
						onChange={(v) => setMeta({ ...meta, enableEmail: v })}
						label="Enable SMTP email delivery"
					/>
					<Input
						label="Max Note Text Length"
						value={String(meta.maxNoteTextLength)}
						onChange={(v) => setMeta({ ...meta, maxNoteTextLength: Number.parseInt(v || '0', 10) })}
					/>
				</div>
			</SectionCard>

			<SectionCard title="Host Moderation Lists" icon="ban">
				<div className={s.grid2}>
					<Textarea
						label="Blocked Hosts (one per line)"
						value={(meta.blockedHosts ?? []).join('\n')}
						onChange={(v) => setMeta({ ...meta, blockedHosts: v.split('\n').map((x) => x.trim()).filter(Boolean) })}
					/>
					<Textarea
						label="Silenced Hosts (one per line)"
						value={(meta.silencedHosts ?? []).join('\n')}
						onChange={(v) => setMeta({ ...meta, silencedHosts: v.split('\n').map((x) => x.trim()).filter(Boolean) })}
					/>
					<Textarea
						label="Media-Silenced Hosts (one per line)"
						value={(meta.mediaSilencedHosts ?? []).join('\n')}
						onChange={(v) => setMeta({ ...meta, mediaSilencedHosts: v.split('\n').map((x) => x.trim()).filter(Boolean) })}
					/>
				</div>
			</SectionCard>

			<div className={s.row}>
				<Button variant="primary" pill loading={saving} icon="check" onClick={() => { void saveMeta(); }}>
					Save Configuration
				</Button>
			</div>
		</div>
	);
}

export function ModerationTab(): ReactElement {
	const [reportState, setReportState] = useState<'unresolved' | 'resolved' | 'all'>('unresolved');
	const [reports, setReports] = useState<AbuseReport[]>([]);
	const [logs, setLogs] = useState<ModerationLog[]>([]);
	const [loading, setLoading] = useState(true);

	async function loadModeration(stateFilter: 'unresolved' | 'resolved' | 'all'): Promise<void> {
		setLoading(true);
		try {
			const params: Record<string, unknown> = { limit: 30 };
			if (stateFilter !== 'all') params.state = stateFilter;
			const [repRows, logRows] = await Promise.all([
				pakkiApi<AbuseReport[]>('admin/abuse-user-reports', params).catch(() => []),
				pakkiApi<ModerationLog[]>('admin/show-moderation-logs', { limit: 30 }).catch(() => []),
			]);
			setReports(repRows);
			setLogs(logRows);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadModeration(reportState);
	}, [reportState]);

	async function resolveReport(reportId: string, resolvedAs: 'accept' | 'reject' | null): Promise<void> {
		try {
			await pakkiApi('admin/resolve-abuse-user-report', { reportId, resolvedAs });
			showToast('Report updated.', 'success');
			await loadModeration(reportState);
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
		}
	}

	return (
		<div className={s.stack}>
			<SectionCard title="Abuse Reports" icon="flag">
				<div className={s.stack}>
					<div className={s.row}>
						<Select<'unresolved' | 'resolved' | 'all'>
							value={reportState}
							onChange={setReportState}
							options={[
								{ value: 'unresolved', label: 'Unresolved' },
								{ value: 'resolved', label: 'Resolved' },
								{ value: 'all', label: 'All Reports' },
							]}
						/>
						<Button size="sm" variant="default" pill icon="refresh" onClick={() => { void loadModeration(reportState); }}>
							Refresh
						</Button>
					</div>

					{loading ? (
						<Spinner />
					) : reports.length === 0 ? (
						<div className={s.muted}>No reports in this filter.</div>
					) : (
						<div className={s.stack}>
							{reports.map((rep) => (
								<div key={rep.id} className={s.card}>
									<div className={s.row} style={{ justifyContent: 'space-between' }}>
										<div className={s.row}>
											<Avatar user={rep.reporter} className={s.miniAvatar} />
											<span>@{rep.reporter.username}</span>
											<span className={s.muted}>reported</span>
											<Avatar user={rep.targetUser} className={s.miniAvatar} />
											<strong>@{rep.targetUser.username}{rep.targetUser.host ? `@${rep.targetUser.host}` : ''}</strong>
										</div>
										<span className={`${s.badge} ${rep.resolved ? '' : s.badgeWarn}`}>
											{rep.resolved ? 'Resolved' : 'Pending'}
										</span>
									</div>
									<div>{rep.comment || '(No comment)'}</div>
									<div className={s.row}>
										<Button size="sm" variant="primary" pill icon="check" onClick={() => { void resolveReport(rep.id, 'accept'); }}>
											Accept
										</Button>
										<Button size="sm" variant="default" pill icon="x" onClick={() => { void resolveReport(rep.id, 'reject'); }}>
											Dismiss
										</Button>
										{rep.resolved ? (
											<Button size="sm" variant="ghost" pill onClick={() => { void resolveReport(rep.id, null); }}>
												Reopen
											</Button>
										) : null}
									</div>
								</div>
							))}
						</div>
					)}
				</div>
			</SectionCard>

			<SectionCard title="Moderation Audit Log" icon="list">
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>Time</th>
								<th>Moderator</th>
								<th>Action</th>
								<th>Details</th>
							</tr>
						</thead>
						<tbody>
							{logs.map((log) => (
								<tr key={log.id}>
									<td>{new Date(log.createdAt).toLocaleString()}</td>
									<td>@{log.user.username}</td>
									<td><span className={s.badge}>{log.type}</span></td>
									<td className={s.muted}>{JSON.stringify(log.info).slice(0, 110)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</SectionCard>
		</div>
	);
}
