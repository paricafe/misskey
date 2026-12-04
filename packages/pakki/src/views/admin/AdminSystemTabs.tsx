/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { DatabaseSubTab, DriveFilesSubTab, InvitesSubTab, WebhooksSubTab } from './AdminSystemExtraTabs.js';
import s from './admin.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { Button, Input, SectionCard, Spinner, Tabs } from '@/ui/index.js';

type FedInstanceRow = {
	id: string;
	host: string;
	softwareName: string | null;
	softwareVersion: string | null;
	usersCount: number;
	notesCount: number;
	isSuspended: boolean;
};

type RelayRow = {
	id: string;
	inbox: string;
	status: string;
};

type QueueCounters = {
	wait: number;
	active: number;
	delayed: number;
	failed: number;
	completed: number;
};

export function FederationTab(): ReactElement {
	const [subTab, setSubTab] = useState<'instances' | 'relays'>('instances');
	const [hostFilter, setHostFilter] = useState('');
	const [instances, setInstances] = useState<FedInstanceRow[]>([]);
	const [relays, setRelays] = useState<RelayRow[]>([]);
	const [relayInbox, setRelayInbox] = useState('');
	const [loading, setLoading] = useState(true);

	async function loadAll(): Promise<void> {
		setLoading(true);
		try {
			const params: Record<string, unknown> = { limit: 40, sort: '-latestRequestReceivedAt' };
			if (hostFilter.trim()) params.host = hostFilter.trim();
			const [instRows, relayRows] = await Promise.all([
				pakkiApi<FedInstanceRow[]>('federation/instances', params, null).catch(() => []),
				pakkiApi<RelayRow[]>('admin/relays/list', {}).catch(() => []),
			]);
			setInstances(instRows);
			setRelays(relayRows);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadAll();
	}, []);

	async function toggleSuspend(inst: FedInstanceRow): Promise<void> {
		const next = !inst.isSuspended;
		await pakkiApi('admin/federation/update-instance', { host: inst.host, isSuspended: next });
		showToast(
			next
				? pk(`已停止向 ${inst.host} 投递。`, `Suspended ${inst.host}.`, `${inst.host} への配信を停止しました。`)
				: pk(`已恢复向 ${inst.host} 投递。`, `Unsuspended ${inst.host}.`, `${inst.host} への配信を再開しました。`),
			'success',
		);
		await loadAll();
	}

	async function addRelay(): Promise<void> {
		if (!relayInbox.trim()) return;
		await pakkiApi('admin/relays/add', { inbox: relayInbox.trim() });
		setRelayInbox('');
		showToast(pk('已添加中继。', 'Relay added.', 'リレーを追加しました。'), 'success');
		await loadAll();
	}

	const relayStatusLabel = (status: string): string => {
		if (status === 'accepted') return i18n.ts._relayStatus.accepted;
		if (status === 'rejected') return i18n.ts._relayStatus.rejected;
		if (status === 'requesting') return i18n.ts._relayStatus.requesting;
		return status;
	};

	return (
		<div className={s.stack}>
			<Tabs<'instances' | 'relays'>
				value={subTab}
				onChange={setSubTab}
				items={[
					{ key: 'instances', label: `${i18n.ts.instances} (${instances.length})`, icon: 'world' },
					{ key: 'relays', label: `${i18n.ts.relays} (${relays.length})`, icon: 'plug' },
				]}
			/>

			{loading ? <Spinner /> : subTab === 'instances' ? (
				<div className={s.stack}>
					<div className={s.row}>
						<div className={s.grow}>
							<Input
								value={hostFilter}
								onChange={setHostFilter}
								onEnter={() => { void loadAll(); }}
								placeholder={pk('搜索主机名...', 'Search host...', 'ホストを検索...')}
								icon="search"
							/>
						</div>
						<Button variant="tonal" pill icon="search" onClick={() => { void loadAll(); }}>{i18n.ts.filter}</Button>
					</div>
					<div className={s.tableWrap}>
						<table className={s.table}>
							<thead>
								<tr>
									<th>{i18n.ts.host}</th>
									<th>{i18n.ts.software}</th>
									<th>{i18n.ts.state}</th>
									<th>{pk('操作', 'Actions', '操作')}</th>
								</tr>
							</thead>
							<tbody>
								{instances.map((inst) => (
									<tr key={inst.id}>
										<td>
											<Button size="sm" variant="ghost" onClick={() => navigateTo(`/instance-info/${encodeURIComponent(inst.host)}`)}>
												{inst.host}
											</Button>
										</td>
										<td>{inst.softwareName ? `${inst.softwareName} ${inst.softwareVersion ?? ''}` : '—'}</td>
										<td>
											<span className={`${s.badge} ${inst.isSuspended ? s.badgeDanger : ''}`}>
												{inst.isSuspended ? i18n.ts.suspended : i18n.ts._delivery._type.none}
											</span>
										</td>
										<td>
											<div className={s.row}>
												<Button
													size="sm"
													variant={inst.isSuspended ? 'primary' : 'danger'}
													pill
													onClick={() => { void toggleSuspend(inst); }}
												>
													{inst.isSuspended ? i18n.ts._delivery.resume : i18n.ts._delivery.stop}
												</Button>
												<Button
													size="sm"
													variant="default"
													pill
													onClick={() => {
														void pakkiApi('admin/federation/refresh-remote-instance-metadata', { host: inst.host })
															.then(() => showToast(pk('已加入元数据刷新队列。', 'Metadata refresh queued.', 'メタデータの更新をキューに追加しました。'), 'success'));
													}}
												>
													{i18n.ts.reload}
												</Button>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			) : (
				<div className={s.stack}>
					<div className={s.row}>
						<div className={s.grow}>
							<Input value={relayInbox} onChange={setRelayInbox} placeholder="https://relay.example.com/inbox" icon="link" />
						</div>
						<Button variant="primary" pill icon="plus" onClick={() => { void addRelay(); }}>
							{i18n.ts.addRelay}
						</Button>
					</div>
					{relays.map((r) => (
						<div key={r.id} className={s.card}>
							<div className={s.row} style={{ justifyContent: 'space-between' }}>
								<strong>{r.inbox}</strong>
								<span className={s.badge}>{relayStatusLabel(r.status)}</span>
							</div>
							<div>
								<Button
									size="sm"
									variant="danger"
									pill
									onClick={() => {
										void confirmDialog(i18n.tsx.removeAreYouSure({ x: r.inbox })).then((ok) => {
											if (!ok) return;
											return pakkiApi('admin/relays/remove', { inbox: r.inbox }).then(() => loadAll());
										});
									}}
								>
									{i18n.ts.remove}
								</Button>
							</div>
						</div>
					))}
				</div>
			)}
		</div>
	);
}

export function SystemTab(): ReactElement {
	const [subTab, setSubTab] = useState<'queues' | 'webhooks' | 'invites' | 'drive' | 'database'>('queues');
	const [queueStats, setQueueStats] = useState<Record<string, QueueCounters> | null>(null);
	const [deliverDelayed, setDeliverDelayed] = useState<Array<[string, number]>>([]);
	const [inboxDelayed, setInboxDelayed] = useState<Array<[string, number]>>([]);

	async function loadQueues(): Promise<void> {
		const [qs, del, inb] = await Promise.all([
			pakkiApi<Record<string, QueueCounters>>('admin/queue/stats', {}).catch(() => null),
			pakkiApi<Array<[string, number]>>('admin/queue/deliver-delayed', {}).catch(() => []),
			pakkiApi<Array<[string, number]>>('admin/queue/inbox-delayed', {}).catch(() => []),
		]);
		setQueueStats(qs && typeof qs === 'object' ? qs : null);
		setDeliverDelayed(Array.isArray(del) ? del : []);
		setInboxDelayed(Array.isArray(inb) ? inb : []);
	}

	useEffect(() => {
		if (subTab === 'queues') {
			void loadQueues();
		}
	}, [subTab]);

	return (
		<div className={s.stack}>
			<Tabs<'queues' | 'webhooks' | 'invites' | 'drive' | 'database'>
				value={subTab}
				onChange={setSubTab}
				items={[
					{ key: 'queues', label: i18n.ts.jobQueue, icon: 'activity' },
					{ key: 'webhooks', label: pk('系统 Webhook', 'System Webhooks', 'システム Webhook'), icon: 'plug' },
					{ key: 'invites', label: i18n.ts.invites, icon: 'ticket' },
					{ key: 'drive', label: i18n.ts.files, icon: 'folder' },
					{ key: 'database', label: i18n.ts.database, icon: 'database' },
				]}
			/>

			{subTab === 'queues' ? (
				<div className={s.stack}>
					<div className={s.row}>
						<Button size="sm" variant="default" pill icon="refresh" onClick={() => { void loadQueues(); }}>
							{pk('刷新队列', 'Refresh Queues', 'キューを更新')}
						</Button>
					</div>
					{queueStats ? (
						<div className={s.grid2}>
							{Object.entries(queueStats).map(([qName, counts]) => (
								<SectionCard key={qName} title={qName} icon="activity">
									<div className={s.stack}>
										<div className={s.row}>
											<span className={s.badge}>{pk('等待', 'Wait', '待機')}: {counts.wait}</span>
											<span className={s.badge}>{pk('运行中', 'Active', '実行中')}: {counts.active}</span>
											<span className={s.badge}>{i18n.ts.delayed}: {counts.delayed}</span>
											<span className={`${s.badge} ${counts.failed > 0 ? s.badgeDanger : ''}`}>{pk('失败', 'Failed', '失敗')}: {counts.failed}</span>
										</div>
										<div className={s.row}>
											<Button
												size="sm"
												variant="danger"
												pill
												onClick={() => {
													void confirmDialog(
														pk(`确定要清空队列“${qName}”中的失败任务吗？`, `Clear failed jobs in "${qName}"?`, `キュー「${qName}」の失敗したジョブをクリアしますか？`),
													).then((ok) => {
														if (!ok) return;
														return pakkiApi('admin/queue/clear', { queue: qName, state: 'failed' }).then(() => loadQueues());
													});
												}}
											>
												{pk('清除失败任务', 'Clear Failed', '失敗ジョブをクリア')}
											</Button>
											<Button
												size="sm"
												variant="tonal"
												pill
												onClick={() => {
													void confirmDialog(
														pk(`确定要清空队列“${qName}”中的延迟任务吗？`, `Clear delayed jobs in "${qName}"?`, `キュー「${qName}」の遅延ジョブをクリアしますか？`),
													).then((ok) => {
														if (!ok) return;
														return pakkiApi('admin/queue/clear', { queue: qName, state: 'delayed' }).then(() => loadQueues());
													});
												}}
											>
												{pk('清除延迟任务', 'Clear Delayed', '遅延ジョブをクリア')}
											</Button>
										</div>
									</div>
								</SectionCard>
							))}
						</div>
					) : (
						<Spinner />
					)}

					<div className={s.grid2}>
						<SectionCard title={pk(`延迟投递 (${deliverDelayed.length})`, `Delayed Deliver (${deliverDelayed.length})`, `遅延配信 (${deliverDelayed.length})`)} icon="send">
							{deliverDelayed.slice(0, 15).map(([host, cnt]) => (
								<div key={host} className={s.row} style={{ justifyContent: 'space-between' }}>
									<span>{host}</span>
									<span className={s.badge}>{cnt}</span>
								</div>
							))}
						</SectionCard>
						<SectionCard title={pk(`延迟接收 (${inboxDelayed.length})`, `Delayed Inbox (${inboxDelayed.length})`, `遅延受信 (${inboxDelayed.length})`)} icon="mail">
							{inboxDelayed.slice(0, 15).map(([host, cnt]) => (
								<div key={host} className={s.row} style={{ justifyContent: 'space-between' }}>
									<span>{host}</span>
									<span className={s.badge}>{cnt}</span>
								</div>
							))}
						</SectionCard>
					</div>
				</div>
			) : subTab === 'webhooks' ? (
				<WebhooksSubTab />
			) : subTab === 'invites' ? (
				<InvitesSubTab />
			) : subTab === 'drive' ? (
				<DriveFilesSubTab />
			) : (
				<DatabaseSubTab />
			)}
		</div>
	);
}
