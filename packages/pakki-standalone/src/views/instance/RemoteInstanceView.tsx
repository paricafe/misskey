/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { reverseSeries, SvgChart, type ChartSpan } from './SvgChart.js';
import s from './instance.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
		const ok = await confirmDialog(
			next
				? pk(`确定暂停与 ${host} 的联邦通信吗？`, `Suspend federation with ${host}?`, `${host} との連合を停止しますか？`)
				: pk(`确定恢复与 ${host} 的联邦通信吗？`, `Unsuspend federation with ${host}?`, `${host} との連合を再開しますか？`),
		);
		if (!ok) return;
		setBusy(true);
		try {
			await pakkiApi('admin/federation/update-instance', {
				host,
				isSuspended: next,
				moderationNote: modNote,
			});
			showToast(
				next
					? pk('已暂停该服务器联邦通信。', 'Instance suspended.', 'サーバーの配信を停止しました。')
					: pk('已恢复该服务器联邦通信。', 'Instance unsuspended.', 'サーバーの配信を再開しました。'),
				'success',
			);
			await loadAll(span);
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('操作失败。', 'Action failed.', '操作に失敗しました。'), 'error');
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
			showToast(pk('管理笔记已保存。', 'Moderation note saved.', 'モデレーションノートを保存しました。'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('保存失败。', 'Failed to save.', '保存に失敗しました。'), 'error');
		} finally {
			setBusy(false);
		}
	}

	async function refreshMeta(): Promise<void> {
		setBusy(true);
		try {
			await pakkiApi('admin/federation/refresh-remote-instance-metadata', { host });
			showToast(pk('已将元数据刷新加入队列。', 'Metadata refresh queued.', 'メタデータの更新をキューに追加しました。'), 'success');
			await loadAll(span);
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('刷新失败。', 'Refresh failed.', '更新に失敗しました。'), 'error');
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
			showToast(
				!mediaSilenced
					? pk('已开启敏感 / 媒体静音。', 'NSFW / Media silence enabled.', 'メディアサイレンスを有効にしました。')
					: pk('已关闭媒体静音。', 'Media silence disabled.', 'メディアサイレンスを無効にしました。'),
				'success',
			);
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('更新失败。', 'Update failed.', '更新に失敗しました。'), 'error');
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
						<div className={s.muted}>{pk('无法加载服务器信息。', 'Instance information could not be loaded.', 'サーバー情報を読み込めませんでした。')}</div>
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
										{info.softwareName ? `${info.softwareName} ${info.softwareVersion ?? ''}` : pk('未知软件', 'Unknown software', '不明なソフトウェア')}
									</div>
								</div>
								{info.isSuspended ? <span className={`${s.badge} ${s.badgeDanger}`}>{i18n.ts.suspended}</span> : null}
								{info.isNotResponding ? <span className={`${s.badge} ${s.badgeWarn}`}>{i18n.ts.notResponding}</span> : null}
							</div>
							{info.description ? <p>{info.description}</p> : null}
						</SectionCard>

						<div className={s.kpiGrid}>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.usersCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>{i18n.ts.users}</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.notesCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>{i18n.ts.notes}</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.followingCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>{i18n.ts.following}</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{info.followersCount.toLocaleString()}</div>
								<div className={s.kpiLbl}>{i18n.ts.followers}</div>
							</div>
						</div>

						{chart ? (
							<SvgChart
								title={pk(`服务器流量 (${host})`, `Instance Traffic (${host})`, `サーバートラフィック (${host})`)}
								span={span}
								onChangeSpan={setSpan}
								series={[
									{ id: 'ok', label: pk('投递成功', 'Delivered OK', '配信成功'), color: '#86b300', values: reverseSeries(chart.requests?.succeeded) },
									{ id: 'recv', label: pk('收件箱接收', 'Inbox Received', 'Inbox 受信'), color: '#3b82f6', values: reverseSeries(chart.requests?.received) },
									{ id: 'fail', label: pk('失败', 'Failed', '失敗'), color: '#ef4444', values: reverseSeries(chart.requests?.failed) },
								]}
							/>
						) : null}

						{isMod ? (
							<SectionCard title={i18n.ts.moderation} icon="shield">
								<div className={s.stack}>
									<div className={s.toolbar}>
										<Button variant={info.isSuspended ? 'primary' : 'danger'} pill loading={busy} icon="ban" onClick={() => { void toggleSuspend(); }}>
											{info.isSuspended ? pk('恢复服务器联邦', 'Unsuspend Instance', 'サーバーの配信を再開') : pk('暂停服务器联邦', 'Suspend Instance', 'サーバーの配信を停止')}
										</Button>
										<Button variant="tonal" pill loading={busy} icon="refresh" onClick={() => { void refreshMeta(); }}>
											{pk('刷新元数据', 'Refresh Metadata', 'メタデータを更新')}
										</Button>
										{isAdmin ? (
											<Button variant="default" pill loading={busy} icon="eye-off" onClick={() => { void toggleMediaSilence(); }}>
												{mediaSilenced ? pk('取消敏感 / 媒体静音', 'Unmark NSFW / Media Silence', 'メディアサイレンスを解除') : i18n.ts.mediaSilenceThisInstance}
											</Button>
										) : null}
									</div>
									<Textarea
										label={i18n.ts.moderationNote}
										value={modNote}
										onChange={setModNote}
										onSave={() => { void saveModNote(); }}
										manualSave
									/>
								</div>
							</SectionCard>
						) : null}

						<SectionCard title={pk('已知用户', 'Known Users', '既知のユーザー')} icon="users">
							{users.length === 0 ? (
								<div className={s.muted}>{pk('未找到已缓存的远程用户。', 'No cached remote users found.', 'キャッシュされたリモートユーザーは見つかりませんでした。')}</div>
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
