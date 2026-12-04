/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState } from 'react';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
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
			showToast('Name and URL are required', 'info');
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
				showToast('Webhook created', 'success');
			} else if (editingId) {
				await pakkiApi('i/webhooks/update', {
					webhookId: editingId,
					name: name.trim(),
					url: url.trim(),
					secret: secret.trim() || null,
					on: events,
					active,
				});
				showToast('Webhook updated', 'success');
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
			showToast(`Test event (${evType}) sent`, 'success');
			await loadWebhooks();
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setSaving(false);
		}
	};

	const deleteWebhook = async (webhook: UserWebhook) => {
		const ok = await confirmDialog(`Delete webhook "${webhook.name}"?`, tr(i18n.ts.delete, 'Delete Webhook'));
		if (!ok) return;
		setSaving(true);
		try {
			await pakkiApi('i/webhooks/delete', { webhookId: webhook.id });
			setWebhooks((prev) => prev.filter((w) => w.id !== webhook.id));
			if (editingId === webhook.id) setEditingId(null);
			showToast('Webhook deleted', 'info');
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
					title={editingId === 'new' ? tr(i18n.ts._webhookSettings.createWebhook, 'Create Webhook') : 'Edit Webhook'}
					icon="webhook"
					actions={(
						<Button size="sm" icon="x" onClick={() => setEditingId(null)}>
							{tr(i18n.ts.cancel, 'Cancel')}
						</Button>
					)}
				>
					<div className={styles.stack}>
						<Input label={tr(i18n.ts.name, 'Name')} value={name} onChange={setName} maxLength={100} />
						<Input label="Endpoint URL" type="url" value={url} onChange={setUrl} placeholder="https://example.com/hook" maxLength={1024} />
						<Input label="Secret" type="password" value={secret} onChange={setSecret} maxLength={1024} />
						{editingId !== 'new' && (
							<Switch label="Active" checked={active} onChange={setActive} />
						)}
						<div className={styles.stackSm}>
							<span className={styles.mutedText}>Trigger Events</span>
							<div className={styles.splitGrid}>
								{WEBHOOK_EVENTS.map((ev) => (
									<Checkbox
										key={ev}
										label={ev}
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
					<span className={styles.mutedText}>{tr(i18n.ts.noData, 'No webhooks configured.')}</span>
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
								? 'Paused'
								: hook.latestStatus == null
									? 'Idle'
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
												Test
											</Button>
											<Button size="sm" icon="pencil" onClick={() => openEditor(hook)}>
												{tr(i18n.ts.edit, 'Edit')}
											</Button>
											<Button size="sm" variant="danger" icon="trash" disabled={saving} onClick={() => void deleteWebhook(hook)} />
										</div>
									</div>
									<KeyValueRow label="URL" value={hook.url} monospace />
									<KeyValueRow label="Events" value={hook.on.join(', ') || 'None'} />
									{hook.latestSentAt && (
										<KeyValueRow label="Last delivery" value={<TimeText time={hook.latestSentAt} mode="detail" />} />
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
