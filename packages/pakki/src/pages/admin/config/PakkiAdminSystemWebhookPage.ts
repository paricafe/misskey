/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { pakkiAlert, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSection, PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { showPakkiSystemWebhookEditorDialog } from '../shared/PakkiSystemWebhookEditor.js';
import { extractAdminApiErrorMessage, renderAdminLoadFallback } from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type * as Misskey from 'misskey-js';

function SystemWebhookItem({
	entity,
	onEdit,
	onDelete,
}: {
	entity: Misskey.entities.SystemWebhook;
	onEdit: (entity: Misskey.entities.SystemWebhook) => void;
	onDelete: (entity: Misskey.entities.SystemWebhook) => void;
}) {
	const iconNode = !entity.isActive
		? h('i', { className: 'ti ti-player-pause', 'aria-hidden': true })
		: entity.latestStatus === null
			? h('i', { className: 'ti ti-circle', 'aria-hidden': true })
			: [200, 201, 204].includes(entity.latestStatus)
				? h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' }, 'aria-hidden': true })
				: h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-error)' }, 'aria-hidden': true });

	const suffixNode = entity.latestSentAt
		? h('span', { className: styles.webhookSuffixTime }, h(PakkiTime, { time: entity.latestSentAt }))
		: h('span', null, '-');

	return h(PakkiFolder, {
		icon: iconNode,
		label: entity.name || entity.url,
		caption: entity.name != null && entity.name !== '' ? entity.url : undefined,
		suffix: suffixNode,
		footer: h('div', { className: '_buttons' },
			h(PakkiButton, {
				dataTestId: `system-webhook-edit-${entity.id}`,
				onClick: () => onEdit(entity),
			}, h('i', { className: 'ti ti-settings', 'aria-hidden': true }), ' ', pakkiI18n.ts.edit),
			h(PakkiButton, {
				danger: true,
				dataTestId: `system-webhook-delete-${entity.id}`,
				onClick: () => onDelete(entity),
			}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
		),
	},
	h('div', { className: '_gaps' },
		h(PakkiKeyValue, {
			keyLabel: pakkiI18n.ts.latestStatus,
			value: entity.latestStatus ?? '-',
		}),
	),
	);
}

export function PakkiAdminSystemWebhookPage() {
	const [webhooks, setWebhooks] = useState<Misskey.entities.SystemWebhook[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<Error | null>(null);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._pakki.adminSystemWebhook,
		icon: 'ti ti-webhook',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const fetchWebhooks = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const result = await pakkiApi<Misskey.entities.SystemWebhook[]>('admin/system-webhook/list', {});
			const sorted = Array.isArray(result)
				? result.slice().sort((a, b) => a.id.localeCompare(b.id))
				: [];
			setWebhooks(sorted);
		} catch (err) {
			setError(err instanceof Error ? err : new Error(extractAdminApiErrorMessage(err)));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void fetchWebhooks();
	}, [fetchWebhooks]);

	const onCreateWebhookClicked = useCallback(async () => {
		await showPakkiSystemWebhookEditorDialog({
			mode: 'create',
		});
		await fetchWebhooks();
	}, [fetchWebhooks]);

	const onEditButtonClicked = useCallback(async (webhook: Misskey.entities.SystemWebhook) => {
		await showPakkiSystemWebhookEditorDialog({
			mode: 'edit',
			id: webhook.id,
		});
		await fetchWebhooks();
	}, [fetchWebhooks]);

	const onDeleteButtonClicked = useCallback(async (webhook: Misskey.entities.SystemWebhook) => {
		const result = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts._webhookSettings.deleteConfirm,
		});
		if (result.canceled) return;
		try {
			await pakkiApi('admin/system-webhook/delete', {
				id: webhook.id,
			});
			await fetchWebhooks();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: extractAdminApiErrorMessage(err),
			});
		}
	}, [fetchWebhooks]);

	const fallback = renderAdminLoadFallback({
		loading,
		error,
		onRetry: () => {
			void fetchWebhooks();
		},
	});

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: `_spacer ${styles.pageSpacerWebhook}`,
		'data-pakki-admin-page': 'system-webhook',
	},
	h(PakkiSearchMarker, {
		path: '/admin/system-webhook',
		label: pakkiI18n.ts._pakki.adminSystemWebhook,
		keywords: ['webhook'],
		icon: 'ti ti-webhook',
	},
	h('div', { className: '_gaps_m' },
		h(PakkiSearchMarker, null,
			h(PakkiButton, {
				primary: true,
				dataTestId: 'system-webhook-create-btn',
				onClick: () => {
					void onCreateWebhookClicked();
				},
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts._webhookSettings.createWebhook),
		),
		fallback ?? h(PakkiFormSection, null,
			h('div', { className: '_gaps' },
				webhooks.map((item) => h(SystemWebhookItem, {
					key: item.id,
					entity: item,
					onEdit: (w) => {
						void onEditButtonClicked(w);
					},
					onDelete: (w) => {
						void onDeleteButtonClicked(w);
					},
				})),
			),
		),
	),
	),
	),
	);
}
