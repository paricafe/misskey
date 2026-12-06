/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiApiWithDialog, pakkiAlert } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSection } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import styles from './pakki-admin-shared.module.scss';

export const SYSTEM_WEBHOOK_EVENT_KEYS = [
	'abuseReport',
	'abuseReportResolved',
	'userCreated',
	'inactiveModeratorsWarning',
	'inactiveModeratorsInvitationOnlyChanged',
] as const;

export type SystemWebhookEventKey = (typeof SYSTEM_WEBHOOK_EVENT_KEYS)[number];

export type PakkiSystemWebhookEditorResult = {
	canceled: boolean;
	id?: string;
};

const EMPTY_REQUIRED_EVENTS: readonly SystemWebhookEventKey[] = [];

export type PakkiSystemWebhookEditorProps = {
	mode: 'create' | 'edit';
	id?: string;
	requiredEvents?: readonly SystemWebhookEventKey[];
	onDone: (res: PakkiSystemWebhookEditorResult) => void;
	onClosed: () => void;
};

export function PakkiSystemWebhookEditorDialog({
	mode,
	id,
	requiredEvents = EMPTY_REQUIRED_EVENTS,
	onDone,
	onClosed,
}: PakkiSystemWebhookEditorProps) {
	const [loading, setLoading] = useState(mode === 'edit');
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const [saving, setSaving] = useState(false);
	const [name, setName] = useState('');
	const [url, setUrl] = useState('');
	const [secret, setSecret] = useState('');
	const [isActive, setIsActive] = useState(true);
	const [events, setEvents] = useState<Record<SystemWebhookEventKey, boolean>>({
		abuseReport: true,
		abuseReportResolved: true,
		userCreated: true,
		inactiveModeratorsWarning: true,
		inactiveModeratorsInvitationOnlyChanged: true,
	});

	useEffect(() => {
		if (mode !== 'edit' || !id) return undefined;
		let cancelled = false;
		setLoading(true);
		void pakkiApi<Misskey.entities.SystemWebhook>('admin/system-webhook/show', { id })
			.then((res) => {
				if (cancelled) return;
				setName(res.name);
				setUrl(res.url);
				setSecret(res.secret);
				setIsActive(res.isActive);
				const nextEvents: Record<SystemWebhookEventKey, boolean> = {
					abuseReport: res.on.includes('abuseReport') || requiredEvents.includes('abuseReport'),
					abuseReportResolved: res.on.includes('abuseReportResolved') || requiredEvents.includes('abuseReportResolved'),
					userCreated: res.on.includes('userCreated') || requiredEvents.includes('userCreated'),
					inactiveModeratorsWarning: res.on.includes('inactiveModeratorsWarning') || requiredEvents.includes('inactiveModeratorsWarning'),
					inactiveModeratorsInvitationOnlyChanged: res.on.includes('inactiveModeratorsInvitationOnlyChanged') || requiredEvents.includes('inactiveModeratorsInvitationOnlyChanged'),
				};
				setEvents(nextEvents);
				setLoading(false);
			})
			.catch(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [id, mode, requiredEvents]);

	const finish = (res: PakkiSystemWebhookEditorResult) => {
		onDone(res);
		modalRef.current?.close();
	};

	const submit = async () => {
		if (!name.trim() || !url.trim() || !secret.trim() || saving) return;
		setSaving(true);
		const selectedEvents = SYSTEM_WEBHOOK_EVENT_KEYS.filter((ev) => events[ev]);
		try {
			if (mode === 'create') {
				const created = await pakkiApi<Misskey.entities.SystemWebhook>('admin/system-webhook/create', {
					name,
					url,
					secret,
					isActive,
					on: selectedEvents,
				});
				finish({ canceled: false, id: created.id });
			} else if (id) {
				await pakkiApi('admin/system-webhook/update', {
					id,
					name,
					url,
					secret,
					isActive,
					on: selectedEvents,
				});
				finish({ canceled: false, id });
			}
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.error,
				text: err instanceof Error ? err.message : pakkiI18n.ts.internalServerErrorDescription,
			});
		} finally {
			setSaving(false);
		}
	};

	const canSubmit = name.trim() !== '' && url.trim() !== '' && secret.trim() !== '';

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 450,
		height: 590,
		onClose: () => finish({ canceled: true }),
		onClosed,
		header: h('span', null, mode === 'create'
			? pakkiI18n.ts._webhookSettings.createWebhook
			: pakkiI18n.ts._webhookSettings.modifyWebhook),
	},
	h('div', { className: styles.dialogBody, 'data-pakki-system-webhook-editor': mode },
		loading
			? h(PakkiLoading)
			: [
				h(PakkiInput, {
					key: 'name',
					label: pakkiI18n.ts._webhookSettings.name,
					value: name,
					onChange: (v) => setName(String(v ?? '')),
				}),
				h(PakkiInput, {
					key: 'url',
					label: 'URL',
					type: 'url',
					placeholder: 'https://example.com/webhook',
					value: url,
					onChange: (v) => setUrl(String(v ?? '')),
				}),
				h(PakkiInput, {
					key: 'secret',
					label: pakkiI18n.ts._webhookSettings.secret,
					value: secret,
					onChange: (v) => setSecret(String(v ?? '')),
				}),
				h(PakkiSwitch, {
					key: 'active',
					checked: isActive,
					label: pakkiI18n.ts.enable,
					onChange: setIsActive,
				}),
				h(PakkiFormSection, {
					key: 'events',
					label: pakkiI18n.ts._webhookSettings.trigger,
				},
				h('div', { className: '_gaps_s' },
					SYSTEM_WEBHOOK_EVENT_KEYS.map((ev) => h('div', { key: ev, className: styles.webhookEventRow },
						h(PakkiSwitch, {
							checked: events[ev],
							disabled: requiredEvents.includes(ev),
							label: pakkiI18n.ts._webhookSettings._systemEvents[ev],
							onChange: (next) => setEvents((prev) => ({ ...prev, [ev]: next })),
						}),
						mode === 'edit' && id && h(PakkiButton, {
							small: true,
							disabled: !(isActive && events[ev]),
							onClick: () => {
								void pakkiApiWithDialog('admin/system-webhook/test', {
									webhookId: id,
									type: ev,
									override: { secret, url },
								});
							},
						}, pakkiI18n.ts._webhookSettings.testRemarks),
					)),
				),
				),
			],
	),
	h('div', { className: styles.dialogFooter },
		h(PakkiButton, { rounded: true, onClick: () => finish({ canceled: true }) }, pakkiI18n.ts.cancel),
		h(PakkiButton, {
			primary: true,
			rounded: true,
			wait: saving,
			disabled: !canSubmit || saving || loading,
			onClick: () => {
				void submit();
			},
		}, pakkiI18n.ts.ok),
	),
	);
}

export function showPakkiSystemWebhookEditorDialog(opts: {
	mode: 'create' | 'edit';
	id?: string;
	requiredEvents?: readonly SystemWebhookEventKey[];
}): Promise<PakkiSystemWebhookEditorResult> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (res: PakkiSystemWebhookEditorResult) => {
			if (settled) return;
			settled = true;
			resolve(res);
		};
		mountPakkiOverlay((dispose) => h(PakkiSystemWebhookEditorDialog, {
			mode: opts.mode,
			id: opts.id,
			requiredEvents: opts.requiredEvents,
			onDone: finish,
			onClosed: () => {
				finish({ canceled: true });
				dispose();
			},
		}));
	});
}
