/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiAlert, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { showPakkiSystemWebhookEditorDialog } from '../shared/PakkiSystemWebhookEditor.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

type RecipientMethod = 'email' | 'webhook';
type FilterMethod = RecipientMethod | null;
type SystemWebhookOption = Misskey.entities.SystemWebhook | { id: null; name: string };

function RecipientEditorModal({
	mode,
	id,
	onSubmitted,
	onCanceled,
	onClosed,
}: {
	mode: 'create' | 'edit';
	id?: string;
	onSubmitted: () => void;
	onCanceled: () => void;
	onClosed: () => void;
}) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const [loadingCount, setLoadingCount] = useState(1);
	const [title, setTitle] = useState('');
	const [method, setMethod] = useState<RecipientMethod>('email');
	const [userId, setUserId] = useState<string | null>(null);
	const [systemWebhookId, setSystemWebhookId] = useState<string | null>(null);
	const [isActive, setIsActive] = useState(true);
	const [moderators, setModerators] = useState<Misskey.entities.User[]>([]);
	const [systemWebhooks, setSystemWebhooks] = useState<SystemWebhookOption[]>([]);

	const fetchSystemWebhooks = useCallback(async () => {
		const list = await pakkiApi<Misskey.entities.SystemWebhook[]>('admin/system-webhook/list', {});
		const next: SystemWebhookOption[] = [
			{ id: null, name: pakkiI18n.ts.createNew },
			...(Array.isArray(list) ? list : []),
		];
		setSystemWebhooks(next);
		return next;
	}, []);

	const fetchModerators = useCallback(async () => {
		const users: Misskey.entities.User[] = [];
		for (;;) {
			const res = await pakkiApi<Misskey.entities.User[]>('admin/show-users', {
				limit: 100,
				state: 'adminOrModerator',
				origin: 'local',
				offset: users.length,
			});
			if (!Array.isArray(res) || res.length === 0) break;
			users.push(...res);
			if (res.length < 100) break;
		}
		setModerators(users);
		return users;
	}, []);

	useEffect(() => {
		let cancelled = false;
		setLoadingCount(1);

		const load = async () => {
			try {
				const [mods, hooks] = await Promise.all([
					fetchModerators(),
					fetchSystemWebhooks(),
				]);
				if (cancelled) return;

				if (mode === 'edit') {
					if (!id) throw new Error('id is required');
					const res = await pakkiApi<Misskey.entities.AbuseReportNotificationRecipient>(
						'admin/abuse-report/notification-recipient/show',
						{ id },
					);
					if (cancelled) return;
					setTitle(res.name);
					setMethod(res.method as RecipientMethod);
					setUserId(res.userId ?? null);
					setSystemWebhookId(res.systemWebhookId ?? null);
					setIsActive(res.isActive);
				} else {
					setUserId(mods[0]?.id ?? null);
					setSystemWebhookId(hooks[0]?.id ?? null);
				}
			} catch (err) {
				if (cancelled) return;
				const msg = err instanceof Error ? err.message : pakkiI18n.ts.internalServerErrorDescription;
				await pakkiAlert({ type: 'error', title: pakkiI18n.ts.error, text: msg });
				onCanceled();
				modalRef.current?.close();
			} finally {
				if (!cancelled) {
					setLoadingCount(0);
				}
			}
		};

		void load();
		return () => {
			cancelled = true;
		};
	}, [fetchModerators, fetchSystemWebhooks, id, mode, onCanceled]);

	const methodItems = useMemo<readonly PakkiSelectItem<RecipientMethod>[]>(() => [
		{ label: pakkiI18n.ts._abuseReport._notificationRecipient._recipientType.mail, value: 'email' },
		{ label: pakkiI18n.ts._abuseReport._notificationRecipient._recipientType.webhook, value: 'webhook' },
	], []);

	const userItems = useMemo<readonly PakkiSelectItem<string | null>[]>(() => (
		moderators.map((u) => ({
			label: u.name ? `${u.name}(${u.username})` : u.username,
			value: u.id,
		}))
	), [moderators]);

	const webhookItems = useMemo<readonly PakkiSelectItem<string | null>[]>(() => (
		systemWebhooks.map((w) => ({
			label: w.name,
			value: w.id,
		}))
	), [systemWebhooks]);

	const methodCaption = method === 'email'
		? pakkiI18n.ts._abuseReport._notificationRecipient._recipientType._captions.mail
		: pakkiI18n.ts._abuseReport._notificationRecipient._recipientType._captions.webhook;

	const disableSubmitButton = !title || (method === 'email' ? userId === null : systemWebhookId === null);

	const handleSubmit = useCallback(async () => {
		if (disableSubmitButton) return;
		setLoadingCount((c) => c + 1);
		const params = {
			isActive,
			name: title,
			method,
			userId: method === 'email' ? userId ?? undefined : undefined,
			systemWebhookId: method === 'webhook' ? systemWebhookId ?? undefined : undefined,
		};
		try {
			if (mode === 'create') {
				await pakkiApi('admin/abuse-report/notification-recipient/create', params);
			} else if (id) {
				await pakkiApi('admin/abuse-report/notification-recipient/update', { id, ...params });
			}
			onSubmitted();
			modalRef.current?.close();
		} catch (err) {
			const msg = err instanceof Error ? err.message : pakkiI18n.ts.internalServerErrorDescription;
			await pakkiAlert({ type: 'error', title: pakkiI18n.ts.error, text: msg });
			onCanceled();
			modalRef.current?.close();
		} finally {
			setLoadingCount((c) => Math.max(0, c - 1));
		}
	}, [disableSubmitButton, id, isActive, method, mode, onCanceled, onSubmitted, systemWebhookId, title, userId]);

	const handleCancel = useCallback(() => {
		onCanceled();
		modalRef.current?.close();
	}, [onCanceled]);

	const handleEditSystemWebhook = useCallback(async () => {
		const res = systemWebhookId === null
			? await showPakkiSystemWebhookEditorDialog({ mode: 'create' })
			: await showPakkiSystemWebhookEditorDialog({ mode: 'edit', id: systemWebhookId });
		if (res.canceled) return;
		await fetchSystemWebhooks();
		setSystemWebhookId(res.id ?? null);
	}, [fetchSystemWebhooks, systemWebhookId]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 400,
		height: 490,
		onClose: handleCancel,
		onClosed,
		header: h('span', null, mode === 'create'
			? pakkiI18n.ts._abuseReport._notificationRecipient.createRecipient
			: pakkiI18n.ts._abuseReport._notificationRecipient.modifyRecipient),
		footer: loadingCount === 0
			? h('div', { className: styles.modalFooter },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					disabled: disableSubmitButton,
					onClick: () => {
						void handleSubmit();
					},
				}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.ok),
				h(PakkiButton, {
					rounded: true,
					onClick: handleCancel,
				}, h('i', { className: 'ti ti-x', 'aria-hidden': true }), ' ', pakkiI18n.ts.cancel),
			)
			: undefined,
	},
	loadingCount > 0
		? h(PakkiLoading)
		: h('div', { className: styles.modalBody, 'data-pakki-recipient-editor': mode },
			h(PakkiInput, {
				label: pakkiI18n.ts.title,
				value: title,
				onChange: (v) => setTitle(String(v ?? '')),
			}),
			h(PakkiSelect<RecipientMethod>, {
				label: pakkiI18n.ts._abuseReport._notificationRecipient.recipientType,
				caption: methodCaption,
				items: methodItems,
				value: method,
				onChange: setMethod,
			}),
			method === 'email'
				? h(PakkiSelect<string | null>, {
					label: pakkiI18n.ts._abuseReport._notificationRecipient.notifiedUser,
					items: userItems,
					value: userId,
					onChange: setUserId,
				})
				: h('div', { className: styles.webhookPickerRow },
					h(PakkiSelect<string | null>, {
						className: styles.webhookPickerSelect,
						label: pakkiI18n.ts._abuseReport._notificationRecipient.notifiedWebhook,
						items: webhookItems,
						value: systemWebhookId,
						onChange: setSystemWebhookId,
					}),
					h(PakkiButton, {
						rounded: true,
						iconOnly: true,
						ariaLabel: systemWebhookId === null ? pakkiI18n.ts.createNew : pakkiI18n.ts.edit,
						onClick: () => {
							void handleEditSystemWebhook();
						},
					}, h('i', { className: systemWebhookId === null ? 'ti ti-plus' : 'ti ti-settings', 'aria-hidden': true })),
				),
			h('div', { className: styles.divider }),
			h(PakkiSwitch, {
				checked: isActive,
				label: pakkiI18n.ts.enable,
				onChange: setIsActive,
			}),
		),
	);
}

function showRecipientEditor(mode: 'create' | 'edit', id?: string): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (needReload: boolean) => {
			if (settled) return;
			settled = true;
			resolve(needReload);
		};
		mountPakkiOverlay((dispose) => h(RecipientEditorModal, {
			mode,
			id,
			onSubmitted: () => finish(true),
			onCanceled: () => finish(false),
			onClosed: () => {
				finish(false);
				dispose();
			},
		}));
	});
}

function RecipientItem({
	entity,
	onEdit,
	onDelete,
}: {
	entity: Misskey.entities.AbuseReportNotificationRecipient;
	onEdit: (id: string) => void;
	onDelete: (id: string) => void;
}) {
	const methodIcon = entity.method === 'email'
		? 'ti-mail'
		: entity.method === 'webhook'
			? 'ti-webhook'
			: 'ti-help';
	const methodName = entity.method === 'email'
		? pakkiI18n.ts._abuseReport._notificationRecipient._recipientType.mail
		: entity.method === 'webhook'
			? pakkiI18n.ts._abuseReport._notificationRecipient._recipientType.webhook
			: pakkiI18n.ts.unknown;

	return h('div', { className: cx('_panel', styles.recipientCard), 'data-pakki-recipient-item': entity.id },
		h('div', { className: styles.recipientColMethod },
			h('i', { className: cx('ti', methodIcon), 'aria-hidden': true }),
			h('span', null, methodName),
		),
		h('div', { className: styles.recipientColName }, entity.name),
		h('div', { className: styles.recipientColTarget },
			entity.method === 'email' && entity.user && h('div', null,
				`${pakkiI18n.ts._abuseReport._notificationRecipient.notifiedUser}: ${entity.user.name ? `${entity.user.name}(${entity.user.username})` : entity.user.username}`,
			),
			entity.method === 'webhook' && entity.systemWebhook && h('div', null,
				`${pakkiI18n.ts._abuseReport._notificationRecipient.notifiedWebhook}: ${entity.systemWebhook.name}`,
			),
		),
		h('div', { className: styles.recipientActions },
			h('button', {
				type: 'button',
				className: styles.recipientIconBtn,
				'aria-label': pakkiI18n.ts.edit,
				onClick: () => onEdit(entity.id),
			}, h('i', { className: 'ti ti-settings', 'aria-hidden': true })),
			h('button', {
				type: 'button',
				className: styles.recipientIconBtn,
				'aria-label': pakkiI18n.ts.delete,
				onClick: () => onDelete(entity.id),
			}, h('i', { className: 'ti ti-trash', 'aria-hidden': true })),
		),
	);
}

export function PakkiAbuseNotificationRecipientPage() {
	const [recipients, setRecipients] = useState<Misskey.entities.AbuseReportNotificationRecipient[]>([]);
	const [loading, setLoading] = useState(true);
	const [filterMethod, setFilterMethod] = useState<FilterMethod>(null);
	const [filterText, setFilterText] = useState('');

	const fetchRecipients = useCallback(async () => {
		setLoading(true);
		try {
			const res = await pakkiApi<Misskey.entities.AbuseReportNotificationRecipient[]>(
				'admin/abuse-report/notification-recipient/list',
				{ method: ['email', 'webhook'] },
			);
			const list = Array.isArray(res) ? res : [];
			setRecipients([...list].sort((a, b) => (a.method + a.id).localeCompare(b.method + b.id)));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void fetchRecipients();
	}, [fetchRecipients]);

	const filteredRecipients = useMemo(() => {
		const trimmed = filterText.trim().toLowerCase();
		return recipients.filter((it) => {
			if (filterMethod && !it.method.includes(filterMethod)) {
				return false;
			}
			if (trimmed.length > 0) {
				const keywords = [it.name, it.systemWebhook?.name, it.user?.name, it.user?.username];
				return keywords.some((k) => k?.toLowerCase().includes(trimmed));
			}
			return true;
		});
	}, [filterMethod, filterText, recipients]);

	const handleAdd = useCallback(async () => {
		const needReload = await showRecipientEditor('create');
		if (needReload) await fetchRecipients();
	}, [fetchRecipients]);

	const handleEdit = useCallback(async (id: string) => {
		const needReload = await showRecipientEditor('edit', id);
		if (needReload) await fetchRecipients();
	}, [fetchRecipients]);

	const handleDelete = useCallback(async (id: string) => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts._abuseReport._notificationRecipient.deleteConfirm,
		});
		if (canceled) return;
		await pakkiApi('admin/abuse-report/notification-recipient/delete', { id });
		await fetchRecipients();
	}, [fetchRecipients]);

	const filterMethodItems = useMemo<readonly PakkiSelectItem<FilterMethod>[]>(() => [
		{ label: pakkiI18n.ts.all, value: null },
		{ label: pakkiI18n.ts._abuseReport._notificationRecipient._recipientType.mail, value: 'email' },
		{ label: pakkiI18n.ts._abuseReport._notificationRecipient._recipientType.webhook, value: 'webhook' },
	], []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.notificationSetting,
		icon: 'ti ti-bell',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-abuse-notification-recipient-page': 'true',
	},
	h('div', { className: cx('_gaps_m', styles.pageRoot) },
		h('div', { className: styles.toolbarRow },
			h(PakkiButton, {
				primary: true,
				onClick: () => {
					void handleAdd();
				},
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._abuseReport._notificationRecipient.createRecipient),
		),
		h('div', { className: styles.filterBar },
			h(PakkiSelect<FilterMethod>, {
				className: styles.filterField,
				label: pakkiI18n.ts._abuseReport._notificationRecipient.recipientType,
				items: filterMethodItems,
				value: filterMethod,
				onChange: setFilterMethod,
			}),
			h(PakkiInput, {
				className: styles.filterField,
				type: 'search',
				label: pakkiI18n.ts._abuseReport._notificationRecipient.keywords,
				value: filterText,
				onChange: (v) => setFilterText(String(v ?? '')),
			}),
		),
		h('div', { className: styles.divider }),
		loading
			? h(PakkiLoading)
			: filteredRecipients.length === 0
				? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
				: h('div', { className: '_gaps_s' },
					filteredRecipients.map((r) => h(RecipientItem, {
						key: r.id,
						entity: r,
						onEdit: (id) => {
							void handleEdit(id);
						},
						onDelete: (id) => {
							void handleDelete(id);
						},
					})),
				),
	),
	),
	);
}
