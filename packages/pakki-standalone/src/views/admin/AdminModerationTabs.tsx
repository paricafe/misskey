/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
							<div className={s.kpiLbl}>{pk('本地用户', 'Local Users', 'ローカルユーザー')}</div>
						</div>
						<div className={s.kpiCard}>
							<div className={s.kpiVal}>{stats ? stats.originalNotesCount.toLocaleString() : '—'}</div>
							<div className={s.kpiLbl}>{pk('本地帖子', 'Local Notes', 'ローカルノート')}</div>
						</div>
						<div className={s.kpiCard}>
							<div className={s.kpiVal}>{stats ? stats.instances.toLocaleString() : '—'}</div>
							<div className={s.kpiLbl}>{pk('已知服务器', 'Known Instances', '既知のサーバー')}</div>
						</div>
						<div className={s.kpiCard}>
							<div className={s.kpiVal}>{serverInfo?.cpu?.cores ?? '—'}</div>
							<div className={s.kpiLbl}>{pk('CPU 核心数', 'CPU Cores', 'CPU コア数')}</div>
						</div>
					</div>

					<SvgChart
						title={i18n.ts._charts.activeUsers}
						span={span}
						onChangeSpan={setSpan}
						series={[
							{ id: 'rw', label: pk('读写活跃', 'Read & Write', '読み書き'), color: '#86b300', values: reverseSeries(activeChart?.readWrite) },
							{ id: 'r', label: pk('仅浏览', 'Read', '閲覧'), color: '#3b82f6', values: reverseSeries(activeChart?.read) },
							{ id: 'w', label: pk('发帖/写入', 'Write', '書き込み'), color: '#f59e0b', values: reverseSeries(activeChart?.write) },
						]}
					/>

					{serverInfo ? (
						<SectionCard title={pk('运行环境', 'Environment', 'サーバー環境')} icon="server">
							<div className={s.grid2}>
								<div>{pk('操作系统：', 'OS: ', 'OS: ')}<strong>{serverInfo.os || '—'}</strong> ({serverInfo.machine || '—'})</div>
								<div>{pk('Node.js：', 'Node.js: ', 'Node.js: ')}<strong>{serverInfo.node || '—'}</strong></div>
								<div>{pk('PostgreSQL：', 'PostgreSQL: ', 'PostgreSQL: ')}<strong>{serverInfo.psql || '—'}</strong></div>
								<div>{pk('CPU：', 'CPU: ', 'CPU: ')}<strong>{serverInfo.cpu?.model || '—'}</strong></div>
								<div>{pk('总内存：', 'Memory Total: ', '総メモリ: ')}<strong>{serverInfo.mem?.total ? `${(serverInfo.mem.total / (1024 ** 3)).toFixed(1)} GB` : '—'}</strong></div>
								<div>{pk('已用存储：', 'Storage Used: ', 'ストレージ使用量: ')}<strong>{serverInfo.fs?.used && serverInfo.fs?.total ? `${(serverInfo.fs.used / (1024 ** 3)).toFixed(1)} / ${(serverInfo.fs.total / (1024 ** 3)).toFixed(1)} GB` : '—'}</strong></div>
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
				if (!cancelled) showToast(err instanceof Error ? err.message : i18n.ts.requireAdminForView, 'error');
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
			showToast(pk('服务器设置已保存。', 'Server settings saved.', 'サーバー設定を保存しました。'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('保存设置失败。', 'Failed to save settings.', '設定の保存に失敗しました。'), 'error');
		} finally {
			setSaving(false);
		}
	}

	if (loading) return <Spinner />;
	if (!meta) return <div className={s.muted}>{pk('无法加载管理员设置。', 'Unable to load admin settings.', '管理設定を読み込めませんでした。')}</div>;

	return (
		<div className={s.stack}>
			<SectionCard title={i18n.ts.instanceInfo} icon="settings">
				<div className={s.grid2}>
					<Input label={i18n.ts.instanceName} value={meta.name ?? ''} onChange={(v) => setMeta({ ...meta, name: v })} />
					<Input label={i18n.ts._serverSettings.shortName} value={meta.shortName ?? ''} onChange={(v) => setMeta({ ...meta, shortName: v })} />
					<Input label={i18n.ts.maintainerName} value={meta.maintainerName ?? ''} onChange={(v) => setMeta({ ...meta, maintainerName: v })} />
					<Input label={i18n.ts.maintainerEmail} value={meta.maintainerEmail ?? ''} onChange={(v) => setMeta({ ...meta, maintainerEmail: v })} />
					<Input label={i18n.ts.tosUrl} value={meta.tosUrl ?? ''} onChange={(v) => setMeta({ ...meta, tosUrl: v })} />
					<Input label={i18n.ts.privacyPolicyUrl} value={meta.privacyPolicyUrl ?? ''} onChange={(v) => setMeta({ ...meta, privacyPolicyUrl: v })} />
				</div>
				<Textarea label={`${i18n.ts.instanceDescription} (MFM)`} value={meta.description ?? ''} onChange={(v) => setMeta({ ...meta, description: v })} />
			</SectionCard>

			<SectionCard title={pk('注册与策略', 'Registration & Policies', '登録とポリシー')} icon="shield-check">
				<div className={s.stack}>
					<Switch
						checked={meta.disableRegistration}
						onChange={(v) => setMeta({ ...meta, disableRegistration: v })}
						label={pk('仅限邀请注册（关闭开放注册）', 'Invite-only registration (disable open signup)', '招待制のみ（オープン登録を無効化）')}
					/>
					<Switch
						checked={meta.emailRequiredForSignup}
						onChange={(v) => setMeta({ ...meta, emailRequiredForSignup: v })}
						label={i18n.ts.emailRequiredForSignup}
					/>
					<Switch
						checked={meta.enableEmail}
						onChange={(v) => setMeta({ ...meta, enableEmail: v })}
						label={i18n.ts.enableEmail}
					/>
					<Input
						label={pk('单帖最大字数', 'Max Note Text Length', 'ノートの最大文字数')}
						value={String(meta.maxNoteTextLength)}
						onChange={(v) => setMeta({ ...meta, maxNoteTextLength: Number.parseInt(v || '0', 10) })}
					/>
				</div>
			</SectionCard>

			<SectionCard title={pk('联邦服务器限制列表', 'Host Moderation Lists', 'サーバー制限リスト')} icon="ban">
				<div className={s.grid2}>
					<Textarea
						label={pk('已屏蔽的服务器（每行一个）', 'Blocked Hosts (one per line)', 'ブロック中のサーバー（1行に1件）')}
						value={(meta.blockedHosts ?? []).join('\n')}
						onChange={(v) => setMeta({ ...meta, blockedHosts: v.split('\n').map((x) => x.trim()).filter(Boolean) })}
					/>
					<Textarea
						label={pk('已静音的服务器（每行一个）', 'Silenced Hosts (one per line)', 'サイレンス中のサーバー（1行に1件）')}
						value={(meta.silencedHosts ?? []).join('\n')}
						onChange={(v) => setMeta({ ...meta, silencedHosts: v.split('\n').map((x) => x.trim()).filter(Boolean) })}
					/>
					<Textarea
						label={pk('隐藏媒体的服务器（每行一个）', 'Media-Silenced Hosts (one per line)', 'メディアサイレンス中のサーバー（1行に1件）')}
						value={(meta.mediaSilencedHosts ?? []).join('\n')}
						onChange={(v) => setMeta({ ...meta, mediaSilencedHosts: v.split('\n').map((x) => x.trim()).filter(Boolean) })}
					/>
				</div>
			</SectionCard>

			<div className={s.row}>
				<Button variant="primary" pill loading={saving} icon="check" onClick={() => { void saveMeta(); }}>
					{i18n.ts.save}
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
			showToast(pk('举报状态已更新。', 'Report updated.', '通報を更新しました。'), 'success');
			await loadModeration(reportState);
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('操作失败。', 'Action failed.', '操作に失敗しました。'), 'error');
		}
	}

	const modLogLabels = new Map<string, string>(Object.entries(i18n.ts._moderationLogTypes));

	return (
		<div className={s.stack}>
			<SectionCard title={i18n.ts.abuseReports} icon="flag">
				<div className={s.stack}>
					<div className={s.row}>
						<Select<'unresolved' | 'resolved' | 'all'>
							value={reportState}
							onChange={setReportState}
							options={[
								{ value: 'unresolved', label: i18n.ts.unresolved },
								{ value: 'resolved', label: i18n.ts.resolved },
								{ value: 'all', label: i18n.ts.all },
							]}
						/>
						<Button size="sm" variant="default" pill icon="refresh" onClick={() => { void loadModeration(reportState); }}>
							{i18n.ts.reload}
						</Button>
					</div>

					{loading ? (
						<Spinner />
					) : reports.length === 0 ? (
						<div className={s.muted}>{pk('当前筛选条件下暂无举报。', 'No reports in this filter.', '該当する通報はありません。')}</div>
					) : (
						<div className={s.stack}>
							{reports.map((rep) => (
								<div key={rep.id} className={s.card}>
									<div className={s.row} style={{ justifyContent: 'space-between' }}>
										<div className={s.row}>
											<Avatar user={rep.reporter} className={s.miniAvatar} />
											<span>@{rep.reporter.username}</span>
											<span className={s.muted}>{pk('举报了', 'reported', 'が通報:')}</span>
											<Avatar user={rep.targetUser} className={s.miniAvatar} />
											<strong>@{rep.targetUser.username}{rep.targetUser.host ? `@${rep.targetUser.host}` : ''}</strong>
										</div>
										<span className={`${s.badge} ${rep.resolved ? '' : s.badgeWarn}`}>
											{rep.resolved ? i18n.ts.resolved : i18n.ts.unresolved}
										</span>
									</div>
									<div>{rep.comment || pk('（无说明）', '(No comment)', '（コメントなし）')}</div>
									<div className={s.row}>
										<Button size="sm" variant="primary" pill icon="check" onClick={() => { void resolveReport(rep.id, 'accept'); }}>
											{i18n.ts._abuseUserReport.accept}
										</Button>
										<Button size="sm" variant="default" pill icon="x" onClick={() => { void resolveReport(rep.id, 'reject'); }}>
											{i18n.ts._abuseUserReport.reject}
										</Button>
										{rep.resolved ? (
											<Button size="sm" variant="ghost" pill onClick={() => { void resolveReport(rep.id, null); }}>
												{pk('重新打开', 'Reopen', '再オープン')}
											</Button>
										) : null}
									</div>
								</div>
							))}
						</div>
					)}
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.moderationLogs} icon="list">
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>{pk('时间', 'Time', '日時')}</th>
								<th>{i18n.ts.moderator}</th>
								<th>{pk('操作', 'Action', '操作')}</th>
								<th>{i18n.ts.details}</th>
							</tr>
						</thead>
						<tbody>
							{logs.map((log) => (
								<tr key={log.id}>
									<td>{new Date(log.createdAt).toLocaleString()}</td>
									<td>@{log.user.username}</td>
									<td><span className={s.badge}>{modLogLabels.get(log.type) ?? log.type}</span></td>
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
