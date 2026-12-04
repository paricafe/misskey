/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { Button, Input, Modal, Select, Spinner, Switch } from '@/ui/index.js';

type SystemWebhookRow = {
	id: string;
	isActive: boolean;
	name: string;
	on: string[];
	url: string;
	secret: string;
	latestStatus: number | null;
	latestSentAt: string | null;
};

type AdminInviteRow = {
	id: string;
	code: string;
	createdAt: string;
	expiresAt: string | null;
	usedAt: string | null;
	usedBy: Misskey.entities.UserLite | null;
};

type TableStatEntry = {
	count: number;
	size: number;
};

const WEBHOOK_EVENTS = [
	'abuseReport',
	'abuseReportResolved',
	'userCreated',
	'inactiveModeratorsWarning',
	'inactiveModeratorsInvitationOnlyChanged',
] as const;

export function WebhooksSubTab(): ReactElement {
	const [hooks, setHooks] = useState<SystemWebhookRow[]>([]);
	const [loading, setLoading] = useState(true);
	const [modalOpen, setModalOpen] = useState(false);
	const [editing, setEditing] = useState<SystemWebhookRow | null>(null);
	const [name, setName] = useState('');
	const [url, setUrl] = useState('');
	const [secret, setSecret] = useState('');
	const [isActive, setIsActive] = useState(true);
	const [onEvents, setOnEvents] = useState<string[]>(['abuseReport']);

	async function loadHooks(): Promise<void> {
		setLoading(true);
		try {
			const rows = await pakkiApi<SystemWebhookRow[]>('admin/system-webhook/list', {});
			setHooks(rows);
		} catch {
			setHooks([]);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadHooks();
	}, []);

	function toggleEvent(evName: string): void {
		setOnEvents((prev) =>
			prev.includes(evName) ? prev.filter((item) => item !== evName) : [...prev, evName],
		);
	}

	async function saveHook(): Promise<void> {
		if (!name.trim() || !url.trim() || onEvents.length === 0) {
			showToast('Name, URL, and at least one event are required.', 'error');
			return;
		}
		if (editing) {
			await pakkiApi('admin/system-webhook/update', {
				id: editing.id,
				isActive,
				name: name.trim(),
				on: onEvents,
				url: url.trim(),
				secret,
			});
		} else {
			await pakkiApi('admin/system-webhook/create', {
				isActive,
				name: name.trim(),
				on: onEvents,
				url: url.trim(),
				secret,
			});
		}
		setModalOpen(false);
		showToast('System webhook saved.', 'success');
		await loadHooks();
	}

	async function testHook(hook: SystemWebhookRow): Promise<void> {
		try {
			await pakkiApi('admin/system-webhook/test', {
				webhookId: hook.id,
				type: hook.on[0] || 'abuseReport',
			});
			showToast('Test webhook dispatched.', 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Test failed.', 'error');
		}
	}

	return (
		<div className={s.stack}>
			<div>
				<Button
					variant="primary"
					pill
					icon="plus"
					onClick={() => {
						setEditing(null);
						setName('');
						setUrl('');
						setSecret('');
						setIsActive(true);
						setOnEvents(['abuseReport']);
						setModalOpen(true);
					}}
				>
					Add Webhook
				</Button>
			</div>

			{loading ? <Spinner /> : hooks.length === 0 ? (
				<div className={s.muted}>No system webhooks configured.</div>
			) : (
				hooks.map((h) => (
					<div key={h.id} className={s.card}>
						<div className={s.row} style={{ justifyContent: 'space-between' }}>
							<strong>{h.name}</strong>
							<span className={s.badge}>{h.isActive ? 'Active' : 'Disabled'}</span>
						</div>
						<div className={s.muted}>{h.url} · Events: {h.on.join(', ')}</div>
						<div className={s.row}>
							<Button size="sm" variant="tonal" pill icon="player-play" onClick={() => { void testHook(h); }}>
								Test
							</Button>
							<Button
								size="sm"
								variant="default"
								pill
								onClick={() => {
									setEditing(h);
									setName(h.name);
									setUrl(h.url);
									setSecret(h.secret);
									setIsActive(h.isActive);
									setOnEvents(h.on);
									setModalOpen(true);
								}}
							>
								Edit
							</Button>
							<Button
								size="sm"
								variant="danger"
								pill
								onClick={() => {
									void confirmDialog(`Delete webhook "${h.name}"?`).then((ok) => {
										if (!ok) return;
										return pakkiApi('admin/system-webhook/delete', { id: h.id }).then(() => loadHooks());
									});
								}}
							>
								Delete
							</Button>
						</div>
					</div>
				))
			)}

			<Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'Edit System Webhook' : 'Create System Webhook'} icon="plug">
				<div className={s.stack}>
					<Input label="Name" value={name} onChange={setName} />
					<Input label="Webhook URL" value={url} onChange={setUrl} />
					<Input label="Secret" value={secret} onChange={setSecret} />
					<Switch checked={isActive} onChange={setIsActive} label="Active" />
					<div className={s.stack}>
						<strong>Events</strong>
						{WEBHOOK_EVENTS.map((evName) => (
							<Switch
								key={evName}
								checked={onEvents.includes(evName)}
								onChange={() => toggleEvent(evName)}
								label={evName}
							/>
						))}
					</div>
					<Button variant="primary" pill icon="check" onClick={() => { void saveHook(); }}>Save</Button>
				</div>
			</Modal>
		</div>
	);
}

export function InvitesSubTab(): ReactElement {
	const [typeFilter, setTypeFilter] = useState<'all' | 'unused' | 'used' | 'expired'>('all');
	const [invites, setInvites] = useState<AdminInviteRow[]>([]);
	const [count, setCount] = useState('5');
	const [loading, setLoading] = useState(true);

	async function loadInvites(t: 'all' | 'unused' | 'used' | 'expired'): Promise<void> {
		setLoading(true);
		try {
			const rows = await pakkiApi<AdminInviteRow[]>('admin/invite/list', { limit: 50, type: t });
			setInvites(rows);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadInvites(typeFilter);
	}, [typeFilter]);

	async function generateCodes(): Promise<void> {
		const n = Math.max(1, Math.min(100, Number.parseInt(count, 10) || 1));
		await pakkiApi('admin/invite/create', { count: n });
		showToast(`Generated ${n} invite code(s).`, 'success');
		await loadInvites(typeFilter);
	}

	return (
		<div className={s.stack}>
			<div className={s.row}>
				<Select<'all' | 'unused' | 'used' | 'expired'>
					value={typeFilter}
					onChange={setTypeFilter}
					options={[
						{ value: 'all', label: 'All Codes' },
						{ value: 'unused', label: 'Unused' },
						{ value: 'used', label: 'Used' },
						{ value: 'expired', label: 'Expired' },
					]}
				/>
				<Input value={count} onChange={setCount} placeholder="Count" />
				<Button variant="primary" pill icon="plus" onClick={() => { void generateCodes(); }}>
					Generate Codes
				</Button>
			</div>

			{loading ? <Spinner /> : (
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>Code</th>
								<th>Status</th>
								<th>Created</th>
								<th>Copy</th>
							</tr>
						</thead>
						<tbody>
							{invites.map((inv) => (
								<tr key={inv.id}>
									<td><code>{inv.code}</code></td>
									<td>{inv.usedBy ? `Used by @${inv.usedBy.username}` : 'Unused'}</td>
									<td>{new Date(inv.createdAt).toLocaleDateString()}</td>
									<td>
										<Button
											size="sm"
											variant="tonal"
											pill
											icon="copy"
											onClick={() => {
												void window.navigator.clipboard?.writeText(inv.code);
												showToast('Copied!', 'success');
											}}
										>
											Copy
										</Button>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}

export function DriveFilesSubTab(): ReactElement {
	const [origin, setOrigin] = useState<'local' | 'remote' | 'combined'>('local');
	const [files, setFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [loading, setLoading] = useState(true);

	async function loadFiles(orig: 'local' | 'remote' | 'combined'): Promise<void> {
		setLoading(true);
		try {
			const rows = await pakkiApi<Misskey.entities.DriveFile[]>('admin/drive/files', { limit: 40, origin: orig });
			setFiles(rows);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadFiles(origin);
	}, [origin]);

	return (
		<div className={s.stack}>
			<div className={s.row}>
				<Select<'local' | 'remote' | 'combined'>
					value={origin}
					onChange={setOrigin}
					options={[
						{ value: 'local', label: 'Local Files' },
						{ value: 'remote', label: 'Remote Cached' },
						{ value: 'combined', label: 'All Files' },
					]}
				/>
				<Button size="sm" variant="default" pill icon="refresh" onClick={() => { void loadFiles(origin); }}>
					Refresh
				</Button>
			</div>

			{loading ? <Spinner /> : (
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>File</th>
								<th>Type</th>
								<th>Size</th>
								<th>Uploader</th>
								<th>Action</th>
							</tr>
						</thead>
						<tbody>
							{files.map((f) => (
								<tr key={f.id}>
									<td>
										<div className={s.row}>
											{f.thumbnailUrl ? <img className={s.thumb} src={f.thumbnailUrl} alt={f.name} /> : null}
											<span>{f.name}</span>
										</div>
									</td>
									<td>{f.type}</td>
									<td>{(f.size / 1024).toFixed(1)} KB</td>
									<td>{f.user ? `@${f.user.username}` : '—'}</td>
									<td>
										<Button
											size="sm"
											variant="danger"
											pill
											onClick={() => {
												void confirmDialog(`Delete "${f.name}"?`).then((ok) => {
													if (!ok) return;
													return pakkiApi('drive/files/delete', { fileId: f.id }).then(() => loadFiles(origin));
												});
											}}
										>
											Delete
										</Button>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}

export function DatabaseSubTab(): ReactElement {
	const [tables, setTables] = useState<Array<{ name: string; count: number; size: number }>>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		pakkiApi<Record<string, TableStatEntry>>('admin/get-table-stats', {})
			.then((res) => {
				const list = Object.entries(res)
					.map(([name, val]) => ({ name, count: val.count, size: val.size }))
					.sort((a, b) => b.size - a.size);
				setTables(list);
			})
			.catch(() => {})
			.finally(() => setLoading(false));
	}, []);

	if (loading) return <Spinner />;

	return (
		<div className={s.tableWrap}>
			<table className={s.table}>
				<thead>
					<tr>
						<th>Table</th>
						<th>Rows</th>
						<th>Size</th>
					</tr>
				</thead>
				<tbody>
					{tables.map((t) => (
						<tr key={t.name}>
							<td><code>{t.name}</code></td>
							<td>{t.count.toLocaleString()}</td>
							<td>{(t.size / (1024 * 1024)).toFixed(2)} MB</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
