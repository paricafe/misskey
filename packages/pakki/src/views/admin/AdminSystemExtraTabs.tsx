/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './admin.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
			showToast(
				pk('请填写名称、URL 并至少选择一个事件。', 'Name, URL, and at least one event are required.', '名前、URL、および1つ以上のイベントが必要です。'),
				'error',
			);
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
		showToast(pk('系统 Webhook 已保存。', 'System webhook saved.', 'システム Webhook を保存しました。'), 'success');
		await loadHooks();
	}

	async function testHook(hook: SystemWebhookRow): Promise<void> {
		try {
			await pakkiApi('admin/system-webhook/test', {
				webhookId: hook.id,
				type: hook.on[0] || 'abuseReport',
			});
			showToast(pk('测试 Webhook 已发送。', 'Test webhook dispatched.', 'テスト Webhook を送信しました。'), 'success');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('测试失败。', 'Test failed.', 'テストに失敗しました。'), 'error');
		}
	}

	const systemEventLabels = new Map<string, string>(Object.entries(i18n.ts._webhookSettings._systemEvents));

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
					{i18n.ts._webhookSettings.createWebhook}
				</Button>
			</div>

			{loading ? <Spinner /> : hooks.length === 0 ? (
				<div className={s.muted}>{pk('尚未配置系统 Webhook。', 'No system webhooks configured.', 'システム Webhook は設定されていません。')}</div>
			) : (
				hooks.map((h) => (
					<div key={h.id} className={s.card}>
						<div className={s.row} style={{ justifyContent: 'space-between' }}>
							<strong>{h.name}</strong>
							<span className={s.badge}>{h.isActive ? i18n.ts.enabled : pk('已禁用', 'Disabled', '無効')}</span>
						</div>
						<div className={s.muted}>
							{h.url} · {pk('事件', 'Events', 'イベント')}: {h.on.map((ev) => systemEventLabels.get(ev) ?? ev).join(', ')}
						</div>
						<div className={s.row}>
							<Button size="sm" variant="tonal" pill icon="player-play" onClick={() => { void testHook(h); }}>
								{pk('测试', 'Test', 'テスト')}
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
								{i18n.ts.edit}
							</Button>
							<Button
								size="sm"
								variant="danger"
								pill
								onClick={() => {
									void confirmDialog(i18n.tsx.deleteAreYouSure({ x: h.name })).then((ok) => {
										if (!ok) return;
										return pakkiApi('admin/system-webhook/delete', { id: h.id }).then(() => loadHooks());
									});
								}}
							>
								{i18n.ts.delete}
							</Button>
						</div>
					</div>
				))
			)}

			<Modal
				open={modalOpen}
				onClose={() => setModalOpen(false)}
				title={editing ? i18n.ts._webhookSettings.modifyWebhook : i18n.ts._webhookSettings.createWebhook}
				icon="plug"
			>
				<div className={s.stack}>
					<Input label={i18n.ts._webhookSettings.name} value={name} onChange={setName} />
					<Input label={pk('Webhook 地址', 'Webhook URL', 'Webhook URL')} value={url} onChange={setUrl} />
					<Input label={i18n.ts._webhookSettings.secret} value={secret} onChange={setSecret} />
					<Switch checked={isActive} onChange={setIsActive} label={i18n.ts._webhookSettings.active} />
					<div className={s.stack}>
						<strong>{pk('触发事件', 'Events', 'イベント')}</strong>
						{WEBHOOK_EVENTS.map((evName) => (
							<Switch
								key={evName}
								checked={onEvents.includes(evName)}
								onChange={() => toggleEvent(evName)}
								label={i18n.ts._webhookSettings._systemEvents[evName]}
							/>
						))}
					</div>
					<Button variant="primary" pill icon="check" onClick={() => { void saveHook(); }}>{i18n.ts.save}</Button>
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
		showToast(
			pk(`已生成 ${n} 个邀请码。`, `Generated ${n} invite code(s).`, `招待コードを ${n} 件作成しました。`),
			'success',
		);
		await loadInvites(typeFilter);
	}

	return (
		<div className={s.stack}>
			<div className={s.row}>
				<Select<'all' | 'unused' | 'used' | 'expired'>
					value={typeFilter}
					onChange={setTypeFilter}
					options={[
						{ value: 'all', label: i18n.ts.all },
						{ value: 'unused', label: i18n.ts.unused },
						{ value: 'used', label: i18n.ts.used },
						{ value: 'expired', label: i18n.ts.expired },
					]}
				/>
				<Input value={count} onChange={setCount} placeholder={i18n.ts.createCount} />
				<Button variant="primary" pill icon="plus" onClick={() => { void generateCodes(); }}>
					{i18n.ts.createInviteCode}
				</Button>
			</div>

			{loading ? <Spinner /> : (
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>{pk('邀请码', 'Code', '招待コード')}</th>
								<th>{i18n.ts.state}</th>
								<th>{i18n.ts.createdAt}</th>
								<th>{i18n.ts.copy}</th>
							</tr>
						</thead>
						<tbody>
							{invites.map((inv) => (
								<tr key={inv.id}>
									<td><code>{inv.code}</code></td>
									<td>
										{inv.usedBy
											? pk(`已由 @${inv.usedBy.username} 使用`, `Used by @${inv.usedBy.username}`, `@${inv.usedBy.username} が使用済み`)
											: i18n.ts.unused}
									</td>
									<td>{new Date(inv.createdAt).toLocaleDateString()}</td>
									<td>
										<Button
											size="sm"
											variant="tonal"
											pill
											icon="copy"
											onClick={() => {
												void window.navigator.clipboard?.writeText(inv.code);
												showToast(i18n.ts.copiedToClipboard, 'success');
											}}
										>
											{i18n.ts.copy}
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
						{ value: 'local', label: pk('本地文件', 'Local Files', 'ローカルファイル') },
						{ value: 'remote', label: pk('远程缓存', 'Remote Cached', 'リモートキャッシュ') },
						{ value: 'combined', label: pk('全部文件', 'All Files', 'すべてのファイル') },
					]}
				/>
				<Button size="sm" variant="default" pill icon="refresh" onClick={() => { void loadFiles(origin); }}>
					{i18n.ts.reload}
				</Button>
			</div>

			{loading ? <Spinner /> : (
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>{i18n.ts.file}</th>
								<th>{i18n.ts.type}</th>
								<th>{i18n.ts.size}</th>
								<th>{pk('上传者', 'Uploader', 'アップロード元')}</th>
								<th>{pk('操作', 'Action', '操作')}</th>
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
												void confirmDialog(i18n.tsx.deleteAreYouSure({ x: f.name })).then((ok) => {
													if (!ok) return;
													return pakkiApi('drive/files/delete', { fileId: f.id }).then(() => loadFiles(origin));
												});
											}}
										>
											{i18n.ts.delete}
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
						<th>{pk('数据表', 'Table', 'テーブル')}</th>
						<th>{pk('行数', 'Rows', '行数')}</th>
						<th>{i18n.ts.size}</th>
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
