/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { DatabaseSubTab, DriveFilesSubTab, InvitesSubTab, WebhooksSubTab } from './AdminSystemExtraTabs.js';
import s from './admin.module.scss';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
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
		showToast(next ? `Suspended ${inst.host}.` : `Unsuspended ${inst.host}.`, 'success');
		await loadAll();
	}

	async function addRelay(): Promise<void> {
		if (!relayInbox.trim()) return;
		await pakkiApi('admin/relays/add', { inbox: relayInbox.trim() });
		setRelayInbox('');
		showToast('Relay added.', 'success');
		await loadAll();
	}

	return (
		<div className={s.stack}>
			<Tabs<'instances' | 'relays'>
				value={subTab}
				onChange={setSubTab}
				items={[
					{ key: 'instances', label: `Instances (${instances.length})`, icon: 'world' },
					{ key: 'relays', label: `Relays (${relays.length})`, icon: 'plug' },
				]}
			/>

			{loading ? <Spinner /> : subTab === 'instances' ? (
				<div className={s.stack}>
					<div className={s.row}>
						<div className={s.grow}>
							<Input value={hostFilter} onChange={setHostFilter} onEnter={() => { void loadAll(); }} placeholder="Search host..." icon="search" />
						</div>
						<Button variant="tonal" pill icon="search" onClick={() => { void loadAll(); }}>Filter</Button>
					</div>
					<div className={s.tableWrap}>
						<table className={s.table}>
							<thead>
								<tr>
									<th>Host</th>
									<th>Software</th>
									<th>Status</th>
									<th>Actions</th>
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
												{inst.isSuspended ? 'Suspended' : 'Active'}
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
													{inst.isSuspended ? 'Unsuspend' : 'Suspend'}
												</Button>
												<Button
													size="sm"
													variant="default"
													pill
													onClick={() => {
														void pakkiApi('admin/federation/refresh-remote-instance-metadata', { host: inst.host })
															.then(() => showToast('Metadata refresh queued.', 'success'));
													}}
												>
													Refresh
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
							Add Relay
						</Button>
					</div>
					{relays.map((r) => (
						<div key={r.id} className={s.card}>
							<div className={s.row} style={{ justifyContent: 'space-between' }}>
								<strong>{r.inbox}</strong>
								<span className={s.badge}>{r.status}</span>
							</div>
							<div>
								<Button
									size="sm"
									variant="danger"
									pill
									onClick={() => {
										void confirmDialog(`Remove relay ${r.inbox}?`).then((ok) => {
											if (!ok) return;
											return pakkiApi('admin/relays/remove', { inbox: r.inbox }).then(() => loadAll());
										});
									}}
								>
									Remove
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
					{ key: 'queues', label: 'Job Queues', icon: 'activity' },
					{ key: 'webhooks', label: 'System Webhooks', icon: 'plug' },
					{ key: 'invites', label: 'Invites', icon: 'ticket' },
					{ key: 'drive', label: 'Drive Files', icon: 'folder' },
					{ key: 'database', label: 'Database', icon: 'database' },
				]}
			/>

			{subTab === 'queues' ? (
				<div className={s.stack}>
					<div className={s.row}>
						<Button size="sm" variant="default" pill icon="refresh" onClick={() => { void loadQueues(); }}>
							Refresh Queues
						</Button>
					</div>
					{queueStats ? (
						<div className={s.grid2}>
							{Object.entries(queueStats).map(([qName, counts]) => (
								<SectionCard key={qName} title={qName} icon="activity">
									<div className={s.stack}>
										<div className={s.row}>
											<span className={s.badge}>Wait: {counts.wait}</span>
											<span className={s.badge}>Active: {counts.active}</span>
											<span className={s.badge}>Delayed: {counts.delayed}</span>
											<span className={`${s.badge} ${counts.failed > 0 ? s.badgeDanger : ''}`}>Failed: {counts.failed}</span>
										</div>
										<div className={s.row}>
											<Button
												size="sm"
												variant="danger"
												pill
												onClick={() => {
													void confirmDialog(`Clear failed jobs in "${qName}"?`).then((ok) => {
														if (!ok) return;
														return pakkiApi('admin/queue/clear', { queue: qName, state: 'failed' }).then(() => loadQueues());
													});
												}}
											>
												Clear Failed
											</Button>
											<Button
												size="sm"
												variant="tonal"
												pill
												onClick={() => {
													void confirmDialog(`Clear delayed jobs in "${qName}"?`).then((ok) => {
														if (!ok) return;
														return pakkiApi('admin/queue/clear', { queue: qName, state: 'delayed' }).then(() => loadQueues());
													});
												}}
											>
												Clear Delayed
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
						<SectionCard title={`Delayed Deliver (${deliverDelayed.length})`} icon="send">
							{deliverDelayed.slice(0, 15).map(([host, cnt]) => (
								<div key={host} className={s.row} style={{ justifyContent: 'space-between' }}>
									<span>{host}</span>
									<span className={s.badge}>{cnt}</span>
								</div>
							))}
						</SectionCard>
						<SectionCard title={`Delayed Inbox (${inboxDelayed.length})`} icon="mail">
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
