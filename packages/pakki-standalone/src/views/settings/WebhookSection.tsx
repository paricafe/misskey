/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState } from 'react';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { TimeText } from '@/note/Primitives.js';
import { Button, Checkbox, Input, SectionCard, Switch } from '@/ui/index.js';
import { CenterLoading, KeyValueRow, StatusBadge, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

type UserWebhook = {
	id: string;
	userId: string;
	name: string;
	on: string[];
	url: string;
	secret: string;
	active: boolean;
	latestSentAt: string | null;
	latestStatus: number | null;
};

const WEBHOOK_EVENTS = [
	'mention',
	'unfollow',
	'follow',
	'followed',
	'note',
	'reply',
	'renote',
] as const;

function getWebhookEventLabel(ev: string): string {
	switch (ev) {
		case 'mention': return i18n.ts._webhookSettings._events.mention;
		case 'follow': return i18n.ts._webhookSettings._events.follow;
		case 'followed': return i18n.ts._webhookSettings._events.followed;
		case 'note': return i18n.ts._webhookSettings._events.note;
		case 'reply': return i18n.ts._webhookSettings._events.reply;
		case 'renote': return i18n.ts._webhookSettings._events.renote;
		case 'unfollow': return pk('取消关注时', 'When unfollowing a user', 'フォローを解除したとき');
		default: return ev;
	}
}

export const WebhookSection = memo(({ subParam }: { subParam?: string }) => {
	const { account: me } = useSession();
	const [webhooks, setWebhooks] = useState<UserWebhook[]>([]);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);

	const [editingId, setEditingId] = useState<string | 'new' | null>(null);
	const [name, setName] = useState('');
	const [url, setUrl] = useState('');
	const [secret, setSecret] = useState('');
	const [active, setActive] = useState(true);
	const [events, setEvents] = useState<string[]>(['mention', 'reply']);

	const loadWebhooks = useCallback(async () => {
		setLoading(true);
		try {
			const res = await pakkiApi<UserWebhook[]>('i/webhooks/list');
			setWebhooks(Array.isArray(res) ? res : []);
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!me) return;
		void loadWebhooks();
	}, [me?.id, loadWebhooks]);

	useEffect(() => {
		if (subParam === 'new') {
			setEditingId('new');
			setName('');
			setUrl('');
			setSecret('');
			setActive(true);
			setEvents(['mention', 'reply']);
			return;
		}
		if (subParam) {
			const found = webhooks.find((w) => w.id === subParam);
			if (found) {
				setEditingId(found.id);
				setName(found.name);
				setUrl(found.url);
				setSecret(found.secret ?? '');
				setActive(found.active);
				setEvents(found.on ?? []);
			}
		}
	}, [subParam, webhooks]);

	if (!me) return null;

	const openEditor = (target: UserWebhook | 'new') => {
		if (target === 'new') {
			setEditingId('new');
			setName('');
			setUrl('');
			setSecret('');
			setActive(true);
			setEvents(['mention', 'reply']);
			return;
		}
		setEditingId(target.id);
		setName(target.name);
		setUrl(target.url);
		setSecret(target.secret ?? '');
		setActive(target.active);
		setEvents(target.on ?? []);
	};

	const toggleEvent = (ev: string, checked: boolean) => {
		setEvents((prev) => (checked ? Array.from(new Set([...prev, ev])) : prev.filter((x) => x !== ev)));
	};

	const saveWebhook = async () => {
		if (!name.trim() || !url.trim()) {
			showToast(pk('请填写名称和 URL', 'Name and URL are required', '名前とURLは必須です'), 'info');
			return;
		}
		setSaving(true);
		try {
			if (editingId === 'new') {
				await pakkiApi('i/webhooks/create', {
					name: name.trim(),
					url: url.trim(),
					secret: secret.trim(),
					on: events,
				});
				showToast(pk('Webhook 已创建', 'Webhook created', 'Webhookを作成しました'), 'success');
			} else if (editingId) {
				await pakkiApi('i/webhooks/update', {
					webhookId: editingId,
					name: name.trim(),
					url: url.trim(),
					secret: secret.trim() || null,
					on: events,
					active,
				});
				showToast(pk('Webhook 已更新', 'Webhook updated', 'Webhookを更新しました'), 'success');
			}
			setEditingId(null);
			if (subParam) navigateTo('/settings/webhook');
			await loadWebhooks();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	const testWebhook = async (webhook: UserWebhook) => {
		setSaving(true);
		try {
			const evType = webhook.on[0] ?? 'note';
			await pakkiApi('i/webhooks/test', {
				webhookId: webhook.id,
				type: evType,
			});
			showToast(pk(`已发送测试事件 (${evType})`, `Test event (${evType}) sent`, `テストイベント (${evType}) を送信しました`), 'success');
			await loadWebhooks();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	const deleteWebhook = async (webhook: UserWebhook) => {
		const ok = await confirmDialog(
			pk(`确定删除 Webhook “${webhook.name}”吗？`, `Delete webhook "${webhook.name}"?`, `Webhook「${webhook.name}」を削除しますか？`),
			tr(i18n.ts.delete, 'Delete Webhook'),
		);
		if (!ok) return;
		setSaving(true);
		try {
			await pakkiApi('i/webhooks/delete', { webhookId: webhook.id });
			setWebhooks((prev) => prev.filter((w) => w.id !== webhook.id));
			if (editingId === webhook.id) setEditingId(null);
			showToast(pk('Webhook 已删除', 'Webhook deleted', 'Webhookを削除しました'), 'info');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className={styles.stack}>
			{editingId != null && (
				<SectionCard
					title={editingId === 'new' ? i18n.ts._webhookSettings.createWebhook : i18n.ts._webhookSettings.modifyWebhook}
					icon="webhook"
					actions={(
						<Button size="sm" icon="x" onClick={() => setEditingId(null)}>
							{tr(i18n.ts.cancel, 'Cancel')}
						</Button>
					)}
				>
					<div className={styles.stack}>
						<Input label={tr(i18n.ts.name, 'Name')} value={name} onChange={setName} maxLength={100} />
						<Input label={pk('目标 URL', 'Endpoint URL', 'エンドポイントURL')} type="url" value={url} onChange={setUrl} placeholder="https://example.com/hook" maxLength={1024} />
						<Input label={i18n.ts._webhookSettings.secret} type="password" value={secret} onChange={setSecret} maxLength={1024} />
						{editingId !== 'new' && (
							<Switch label={i18n.ts._webhookSettings.active} checked={active} onChange={setActive} />
						)}
						<div className={styles.stackSm}>
							<span className={styles.mutedText}>{i18n.ts._webhookSettings.trigger}</span>
							<div className={styles.splitGrid}>
								{WEBHOOK_EVENTS.map((ev) => (
									<Checkbox
										key={ev}
										label={getWebhookEventLabel(ev)}
										checked={events.includes(ev)}
										onChange={(checked) => toggleEvent(ev, checked)}
									/>
								))}
							</div>
						</div>
						<div className={styles.row}>
							<Button variant="primary" icon="check" loading={saving} onClick={() => void saveWebhook()}>
								{tr(i18n.ts.save, 'Save Webhook')}
							</Button>
						</div>
					</div>
				</SectionCard>
			)}

			<SectionCard
				title={`${tr(i18n.ts._settings.webhook, 'Webhooks')} (${webhooks.length})`}
				icon="webhook"
				actions={(
					<div className={styles.row}>
						<Button size="sm" icon="refresh" onClick={() => void loadWebhooks()}>
							{tr(i18n.ts.reload, 'Refresh')}
						</Button>
						<Button size="sm" variant="primary" icon="plus" onClick={() => openEditor('new')}>
							{tr(i18n.ts._webhookSettings.createWebhook, 'Create')}
						</Button>
					</div>
				)}
			>
				{loading ? (
					<CenterLoading />
				) : webhooks.length === 0 ? (
					<span className={styles.mutedText}>
						{pk('尚未配置任何 Webhook。', 'No webhooks configured.', '設定済みの Webhook はありません。')}
					</span>
				) : (
					<div className={styles.stack}>
						{webhooks.map((hook) => {
							const tone = !hook.active
								? 'neutral'
								: hook.latestStatus == null
									? 'neutral'
									: [200, 201, 204].includes(hook.latestStatus)
										? 'success'
										: 'error';
							const statusLabel = !hook.active
								? pk('已暂停', 'Paused', '一時停止')
								: hook.latestStatus == null
									? pk('空闲', 'Idle', '待機中')
									: `HTTP ${hook.latestStatus}`;
							return (
								<div key={hook.id} className={styles.listCard}>
									<div className={styles.rowBetween}>
										<div className={styles.row}>
											<strong>{hook.name}</strong>
											<StatusBadge tone={tone}>{statusLabel}</StatusBadge>
										</div>
										<div className={styles.row}>
											<Button size="sm" icon="player-play" disabled={saving} onClick={() => void testWebhook(hook)}>
												{pk('测试', 'Test', 'テスト')}
											</Button>
											<Button size="sm" icon="pencil" onClick={() => openEditor(hook)}>
												{tr(i18n.ts.edit, 'Edit')}
											</Button>
											<Button size="sm" variant="danger" icon="trash" disabled={saving} onClick={() => void deleteWebhook(hook)} />
										</div>
									</div>
									<KeyValueRow label="URL" value={hook.url} monospace />
									<KeyValueRow label={i18n.ts._webhookSettings.trigger} value={hook.on.map(getWebhookEventLabel).join(', ') || i18n.ts.none} />
									{hook.latestSentAt && (
										<KeyValueRow label={pk('最近投递', 'Last delivery', '最終配信')} value={<TimeText time={hook.latestSentAt} mode="detail" />} />
									)}
								</div>
							);
						})}
					</div>
				)}
			</SectionCard>
		</div>
	);
});
