/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSection } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-integrations.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiSettingsWebhookMode = 'list' | 'new' | 'edit';

export type PakkiSettingsWebhookPageProps = {
	webhookId?: string;
	mode?: PakkiSettingsWebhookMode;
	onNavigate?: (path: string) => void;
};

type WebhookEventType = Misskey.entities.UserWebhook['on'][number];

const WEBHOOK_EVENTS: ReadonlyArray<{
	key: WebhookEventType;
	disabled?: boolean;
}> = [
	{ key: 'follow' },
	{ key: 'followed' },
	{ key: 'note' },
	{ key: 'reply' },
	{ key: 'renote' },
	{ key: 'reaction', disabled: true },
	{ key: 'mention' },
];

function getWebhookEventLabel(key: WebhookEventType): string {
	const table = pakkiI18n.ts._webhookSettings._events as Record<string, string | undefined>;
	return table?.[key] ?? key;
}

function buildEventState(source?: readonly WebhookEventType[]): Record<WebhookEventType, boolean> {
	if (!source) {
		return {
			follow: true,
			followed: true,
			note: true,
			reply: true,
			renote: true,
			reaction: true,
			mention: true,
			unfollow: false,
		};
	}
	const set = new Set(source);
	return {
		follow: set.has('follow'),
		followed: set.has('followed'),
		note: set.has('note'),
		reply: set.has('reply'),
		renote: set.has('renote'),
		reaction: set.has('reaction'),
		mention: set.has('mention'),
		unfollow: set.has('unfollow'),
	};
}

function collectSelectedEvents(map: Record<WebhookEventType, boolean>): WebhookEventType[] {
	const out: WebhookEventType[] = [];
	for (const evt of WEBHOOK_EVENTS) {
		if (map[evt.key]) {
			out.push(evt.key);
		}
	}
	return out;
}

function renderWebhookStatusSummary(webhook: Misskey.entities.UserWebhook) {
	const isActive = webhook.active !== false;
	const status = webhook.latestStatus;
	const isSuccess = status != null && [200, 201, 204].includes(status);

	let iconClass = 'ti ti-circle';
	let statusClass: string | undefined;
	if (!isActive) {
		iconClass = 'ti ti-player-pause';
	} else if (status != null) {
		if (isSuccess) {
			iconClass = 'ti ti-check';
			statusClass = styles.webhookStatusOk;
		} else {
			iconClass = 'ti ti-alert-triangle';
			statusClass = styles.webhookStatusErr;
		}
	}

	return h('div', { className: cx(styles.webhookStatusText, statusClass) },
		h('i', { className: iconClass, 'aria-hidden': true }),
		h('span', null, isActive ? pakkiI18n.ts._webhookSettings.active : pakkiI18n.ts.itsOff),
		status != null && h('span', { 'data-testid': `webhook-status-${webhook.id}` }, `HTTP ${status}`),
		webhook.latestSentAt != null && h(PakkiTime, { time: webhook.latestSentAt }),
	);
}

export function PakkiSettingsWebhookPage({
	webhookId: propWebhookId,
	mode: propMode,
	onNavigate,
}: PakkiSettingsWebhookPageProps = {}) {
	const bridge = useOptionalPakkiBridge();

	const [internalView, setInternalView] = useState<{
		mode: PakkiSettingsWebhookMode;
		webhookId?: string;
	}>(() => ({
		mode: propMode ?? (propWebhookId ? 'edit' : 'list'),
		webhookId: propWebhookId,
	}));

	useEffect(() => {
		if (propMode !== undefined || propWebhookId !== undefined) {
			setInternalView({
				mode: propMode ?? (propWebhookId ? 'edit' : 'list'),
				webhookId: propWebhookId,
			});
		}
	}, [propMode, propWebhookId]);

	const activeMode = propMode ?? internalView.mode;
	const activeWebhookId = propWebhookId ?? internalView.webhookId;

	const metadata = useMemo(() => ({
		title: activeMode === 'new'
			? pakkiI18n.ts._webhookSettings.createWebhook
			: activeMode === 'edit'
				? pakkiI18n.ts._webhookSettings.modifyWebhook
				: pakkiI18n.ts._settings.webhook,
		icon: 'ti ti-webhook',
	}), [activeMode]);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const switchView = useCallback((nextMode: PakkiSettingsWebhookMode, nextId?: string) => {
		if (propMode === undefined) {
			setInternalView({ mode: nextMode, webhookId: nextId });
		}
		const targetPath = nextMode === 'new'
			? '/settings/webhook/new'
			: nextMode === 'edit' && nextId
				? `/settings/webhook/edit/${nextId}`
				: '/settings/webhook';
		if (onNavigate) {
			onNavigate(targetPath);
		} else if (propMode !== undefined && bridge) {
			bridge.actions.navigate(targetPath);
		}
	}, [bridge, onNavigate, propMode]);

	// List state
	const [webhooks, setWebhooks] = useState<Misskey.entities.UserWebhook[]>([]);
	const [listLoading, setListLoading] = useState(activeMode === 'list');
	const [listError, setListError] = useState(false);
	const [listReloadSeq, setListReloadSeq] = useState(0);

	useEffect(() => {
		if (activeMode !== 'list') return undefined;
		let cancelled = false;
		setListLoading(true);
		setListError(false);

		void pakkiApi<Misskey.entities.UserWebhook[]>('i/webhooks/list', {}).then((res) => {
			if (cancelled) return;
			setWebhooks(Array.isArray(res) ? res : []);
			setListLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setListError(true);
			setListLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [activeMode, listReloadSeq]);

	// Form state for new / edit
	const [formLoading, setFormLoading] = useState(activeMode === 'edit');
	const [formError, setFormError] = useState(false);
	const [formReloadSeq, setFormReloadSeq] = useState(0);
	const [name, setName] = useState('');
	const [url, setUrl] = useState('');
	const [secret, setSecret] = useState('');
	const [active, setActive] = useState(true);
	const [events, setEvents] = useState<Record<WebhookEventType, boolean>>(() => buildEventState());
	const [submitting, setSubmitting] = useState(false);
	const [testingEvent, setTestingEvent] = useState<WebhookEventType | null>(null);

	useEffect(() => {
		if (activeMode === 'new') {
			setFormLoading(false);
			setFormError(false);
			setName('');
			setUrl('');
			setSecret('');
			setActive(true);
			setEvents(buildEventState());
			return undefined;
		}
		if (activeMode !== 'edit' || !activeWebhookId) {
			return undefined;
		}
		let cancelled = false;
		setFormLoading(true);
		setFormError(false);

		void pakkiApi<Misskey.entities.UserWebhook>('i/webhooks/show', {
			webhookId: activeWebhookId,
		}).then((webhook) => {
			if (cancelled) return;
			setName(webhook.name ?? '');
			setUrl(webhook.url ?? '');
			setSecret(webhook.secret ?? '');
			setActive(webhook.active !== false);
			setEvents(buildEventState(webhook.on));
			setFormLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setFormError(true);
			setFormLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [activeMode, activeWebhookId, formReloadSeq]);

	const handleDeleteFromList = useCallback(async (webhook: Misskey.entities.UserWebhook) => {
		const label = webhook.name || webhook.url;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.deleteAreYouSure({ x: label }),
		});
		if (canceled) return;
		try {
			await pakkiApiWithDialog('i/webhooks/delete', {
				webhookId: webhook.id,
			});
			setWebhooks((prev) => prev.filter((item) => item.id !== webhook.id));
		} catch {
			// Error dialog already displayed
		}
	}, []);

	const handleCreate = useCallback(async () => {
		if (submitting) return;
		setSubmitting(true);
		try {
			const created = await pakkiApiWithDialog<Misskey.entities.UserWebhook>('i/webhooks/create', {
				name,
				url,
				secret,
				on: collectSelectedEvents(events),
			});
			if (!active && created?.id) {
				await pakkiApi('i/webhooks/update', {
					webhookId: created.id,
					active: false,
				});
			}
			setListReloadSeq((n) => n + 1);
			switchView('list');
		} catch {
			// Error dialog already displayed
		} finally {
			setSubmitting(false);
		}
	}, [active, events, name, secret, submitting, switchView, url]);

	const handleSaveEdit = useCallback(async () => {
		if (!activeWebhookId || submitting) return;
		setSubmitting(true);
		try {
			await pakkiApiWithDialog('i/webhooks/update', {
				webhookId: activeWebhookId,
				name,
				url,
				secret,
				on: collectSelectedEvents(events),
				active,
			});
		} catch {
			// Error dialog already displayed
		} finally {
			setSubmitting(false);
		}
	}, [active, activeWebhookId, events, name, secret, submitting, url]);

	const handleDeleteInEdit = useCallback(async () => {
		if (!activeWebhookId || submitting) return;
		const label = name || url || activeWebhookId;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.deleteAreYouSure({ x: label }),
		});
		if (canceled) return;
		setSubmitting(true);
		try {
			await pakkiApiWithDialog('i/webhooks/delete', {
				webhookId: activeWebhookId,
			});
			setListReloadSeq((n) => n + 1);
			switchView('list');
		} catch {
			// Error dialog already displayed
		} finally {
			setSubmitting(false);
		}
	}, [activeWebhookId, name, submitting, switchView, url]);

	const handleTestEvent = useCallback(async (evt: WebhookEventType) => {
		if (!activeWebhookId || testingEvent != null) return;
		setTestingEvent(evt);
		try {
			await pakkiApiWithDialog('i/webhooks/test', {
				webhookId: activeWebhookId,
				type: evt,
				override: {
					secret,
					url,
				},
			});
		} catch {
			// Error dialog already displayed
		} finally {
			setTestingEvent(null);
		}
	}, [activeWebhookId, secret, testingEvent, url]);

	if (activeMode === 'list') {
		return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'webhook-list' },
			h('div', { className: styles.webhookHeaderBar },
				h(PakkiButton, {
					primary: true,
					inline: true,
					dataTestId: 'webhook-create-btn',
					onClick: () => switchView('new'),
				}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._webhookSettings.createWebhook),
			),
			listLoading
				? h(PakkiLoading)
				: listError
					? h(PakkiResult, { type: 'error' },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							inline: true,
							onClick: () => setListReloadSeq((n) => n + 1),
						}, pakkiI18n.ts.retry),
					)
					: webhooks.length === 0
						? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
						: h('div', { className: styles.tightStack },
							webhooks.map((webhook) => h('div', {
								key: webhook.id,
								className: styles.webhookCard,
								'data-webhook-id': webhook.id,
							},
							h('div', { className: styles.webhookCardTop },
								h('div', { className: styles.webhookCardInfo },
									h('div', { className: styles.webhookCardTitleRow },
										h('span', { className: styles.webhookName }, webhook.name || webhook.url),
									),
									h('div', { className: styles.webhookUrl }, webhook.url),
									renderWebhookStatusSummary(webhook),
								),
								h('div', { className: styles.buttonRow },
									h(PakkiButton, {
										inline: true,
										dataTestId: `webhook-edit-${webhook.id}`,
										onClick: () => switchView('edit', webhook.id),
									}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true }), ' ', pakkiI18n.ts.edit),
									h(PakkiButton, {
										danger: true,
										inline: true,
										iconOnly: true,
										ariaLabel: pakkiI18n.ts.delete,
										dataTestId: `webhook-delete-${webhook.id}`,
										onClick: () => {
											void handleDeleteFromList(webhook);
										},
									}, h('i', { className: 'ti ti-trash', 'aria-hidden': true })),
								),
							),
							)),
						),
		);
	}

	const isEdit = activeMode === 'edit';

	return h('div', {
		className: styles.pageRoot,
		'data-pakki-settings-page': isEdit ? 'webhook-edit' : 'webhook-new',
	},
	h('div', { className: styles.webhookHeaderBar },
		h(PakkiButton, {
			inline: true,
			dataTestId: 'webhook-back-btn',
			onClick: () => switchView('list'),
		}, h('i', { className: 'ti ti-arrow-left', 'aria-hidden': true }), ' ', pakkiI18n.ts.goBack),
	),
	isEdit && formLoading
		? h(PakkiLoading)
		: isEdit && formError
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => setFormReloadSeq((n) => n + 1),
				}, pakkiI18n.ts.retry),
			)
			: h('div', { className: styles.sectionStack },
				h(PakkiInput, {
					value: name,
					label: pakkiI18n.ts._webhookSettings.name,
					onChange: (next) => setName(String(next)),
				}),
				h(PakkiInput, {
					value: url,
					type: 'url',
					label: 'URL',
					onChange: (next) => setUrl(String(next)),
				}),
				h(PakkiInput, {
					value: secret,
					prefix: h('i', { className: 'ti ti-lock', 'aria-hidden': true }),
					label: pakkiI18n.ts._webhookSettings.secret,
					onChange: (next) => setSecret(String(next)),
				}),
				h(PakkiFormSection, {
					label: pakkiI18n.ts._webhookSettings.trigger,
				},
				h('div', { className: styles.sectionStack },
					h('div', { className: styles.tightStack },
						WEBHOOK_EVENTS.map((evt) => {
							const checked = Boolean(events[evt.key]);
							const testDisabled = !(active && checked) || testingEvent != null;
							return h('div', { key: evt.key, className: styles.switchBox },
								h(PakkiSwitch, {
									checked,
									disabled: Boolean(evt.disabled),
									ariaLabel: getWebhookEventLabel(evt.key),
									onChange: (next) => {
										if (evt.disabled) return;
										setEvents((prev) => ({
											...prev,
											[evt.key]: next,
										}));
									},
								}, getWebhookEventLabel(evt.key)),
								isEdit && h(PakkiButton, {
									transparent: true,
									className: styles.testButton,
									disabled: testDisabled,
									ariaLabel: pakkiI18n.tsx._pakki.testWebhookEvent({ event: evt.key }),
									dataTestId: `webhook-test-${evt.key}`,
									onClick: () => {
										void handleTestEvent(evt.key);
									},
								}, h('i', { className: 'ti ti-send', 'aria-hidden': true })),
							);
						}),
					),
					isEdit && h('div', { className: styles.helperNote }, pakkiI18n.ts._webhookSettings.testRemarks),
				),
				),
				h(PakkiSwitch, {
					checked: active,
					ariaLabel: pakkiI18n.ts._webhookSettings.active,
					onChange: (next) => setActive(next),
				}, pakkiI18n.ts._webhookSettings.active),
				h('div', { className: styles.buttonRow },
					isEdit
						? [
							h(PakkiButton, {
								key: 'save',
								primary: true,
								inline: true,
								wait: submitting,
								dataTestId: 'webhook-save-btn',
								onClick: () => {
									void handleSaveEdit();
								},
							}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
							h(PakkiButton, {
								key: 'del',
								danger: true,
								inline: true,
								disabled: submitting,
								dataTestId: 'webhook-delete-edit-btn',
								onClick: () => {
									void handleDeleteInEdit();
								},
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
						]
						: h(PakkiButton, {
							primary: true,
							inline: true,
							wait: submitting,
							dataTestId: 'webhook-submit-create-btn',
							onClick: () => {
								void handleCreate();
							},
						}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.create),
				),
			),
	);
}
