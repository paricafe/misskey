/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { mountPakkiOverlay } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormLink, PakkiFormSection, PakkiFormSplit, PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiTokenGenerateModal } from './PakkiTokenGenerateModal.js';
import styles from './pakki-settings-integrations.module.scss';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiSettingsConnectPageProps = {
	onNavigate?: (path: string) => void;
};

function renderWebhookStatusIcon(webhook: Misskey.entities.UserWebhook) {
	if (webhook.active === false) {
		return h('i', { className: 'ti ti-player-pause', 'aria-hidden': true });
	}
	if (webhook.latestStatus === null) {
		return h('i', { className: 'ti ti-circle', 'aria-hidden': true });
	}
	if ([200, 201, 204].includes(webhook.latestStatus)) {
		return h('i', {
			className: 'ti ti-check',
			style: { color: 'var(--MI_THEME-success)' },
			'aria-hidden': true,
		});
	}
	return h('i', {
		className: 'ti ti-alert-triangle',
		style: { color: 'var(--MI_THEME-error)' },
		'aria-hidden': true,
	});
}

export function PakkiSettingsConnectPage({ onNavigate }: PakkiSettingsConnectPageProps = {}) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._settings.serviceConnection,
		icon: 'ti ti-link',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const [webhooks, setWebhooks] = useState<Misskey.entities.UserWebhook[]>([]);
	const [webhooksLoading, setWebhooksLoading] = useState(true);
	const [webhooksError, setWebhooksError] = useState(false);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setWebhooksLoading(true);
		setWebhooksError(false);

		void pakkiApi<Misskey.entities.UserWebhook[]>('i/webhooks/list', {}).then((list) => {
			if (cancelled) return;
			setWebhooks(Array.isArray(list) ? list : []);
			setWebhooksLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setWebhooksError(true);
			setWebhooksLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	const handleNavigate = useCallback((ev: ReactMouseEvent<HTMLElement>, path: string) => {
		if (onNavigate) {
			ev.preventDefault();
			onNavigate(path);
		} else if (bridge) {
			ev.preventDefault();
			bridge.actions.navigate(path);
		}
	}, [bridge, onNavigate]);

	const handleOpenTokenModal = useCallback(() => {
		mountPakkiOverlay((dispose) => h(PakkiTokenGenerateModal, {
			onClosed: dispose,
		}));
	}, []);

	const origin = typeof window !== 'undefined' && window.location?.origin
		? window.location.origin
		: 'https://localhost';
	const wsOrigin = origin.replace(/^http/i, 'ws');
	const userId = account?.id ?? snapshot?.user?.id ?? null;

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'connect' },
		h(PakkiFormSection, {
			first: true,
			label: [
				h('i', { key: 'icon', className: 'ti ti-api', 'aria-hidden': true }),
				' ',
				pakkiI18n.ts._settings.api,
			],
		},
		h('div', { className: styles.sectionStack },
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					dataTestId: 'connect-generate-token',
					onClick: handleOpenTokenModal,
				}, pakkiI18n.ts.generateAccessToken),
			),
			h(PakkiFormLink, {
				to: '/settings/apps',
				icon: h('i', { className: 'ti ti-plug', 'aria-hidden': true }),
				onClick: (ev) => handleNavigate(ev, '/settings/apps'),
			}, pakkiI18n.ts.manageAccessTokens),
			h(PakkiFormLink, {
				to: '/api-console',
				icon: h('i', { className: 'ti ti-terminal-2', 'aria-hidden': true }),
				onClick: (ev) => handleNavigate(ev, '/api-console'),
			}, pakkiI18n.ts._pakki.apiConsole),
			h(PakkiFormLink, {
				to: '/api-doc',
				behavior: 'browser',
				icon: h('i', { className: 'ti ti-book', 'aria-hidden': true }),
			}, pakkiI18n.ts._pakki.apiDoc),
		),
		),
		h(PakkiFormSection, {
			label: [
				h('i', { key: 'icon', className: 'ti ti-webhook', 'aria-hidden': true }),
				' ',
				pakkiI18n.ts._settings.webhook,
			],
		},
		h('div', { className: styles.sectionStack },
			h(PakkiFormLink, {
				to: '/settings/webhook',
				icon: h('i', { className: 'ti ti-webhook', 'aria-hidden': true }),
				onClick: (ev) => handleNavigate(ev, '/settings/webhook'),
			}, pakkiI18n.ts._settings.webhook),
			h(PakkiFormLink, {
				to: '/settings/webhook/new',
				icon: h('i', { className: 'ti ti-plus', 'aria-hidden': true }),
				onClick: (ev) => handleNavigate(ev, '/settings/webhook/new'),
			}, pakkiI18n.ts._webhookSettings.createWebhook),
			h(PakkiFolder, {
				defaultOpen: true,
				label: pakkiI18n.ts.manage,
			},
			webhooksLoading
				? h(PakkiLoading, { reserveResult: true })
				: webhooksError
					? h(PakkiResult, { type: 'error' },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							inline: true,
							onClick: () => setReloadSeq((n) => n + 1),
						}, pakkiI18n.ts.retry),
					)
					: webhooks.length === 0
						? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
						: h('div', { className: styles.tightStack },
							webhooks.map((webhook) => h(PakkiFormLink, {
								key: webhook.id,
								to: `/settings/webhook/edit/${webhook.id}`,
								icon: renderWebhookStatusIcon(webhook),
								suffix: webhook.latestSentAt
									? h(PakkiTime, { time: webhook.latestSentAt })
									: undefined,
								onClick: (ev) => handleNavigate(ev, `/settings/webhook/edit/${webhook.id}`),
							}, webhook.name || webhook.url)),
						),
			),
		),
		),
		h(PakkiFormSection, {
			label: [
				h('i', { key: 'icon', className: 'ti ti-code', 'aria-hidden': true }),
				' ',
				pakkiI18n.ts.developer,
			],
		},
		h(PakkiFormSplit, { minWidth: 240 },
			h(PakkiKeyValue, {
				keyLabel: 'API Base URL',
				value: `${origin}/api`,
				copy: `${origin}/api`,
			}),
			h(PakkiKeyValue, {
				keyLabel: 'Streaming URL',
				value: `${wsOrigin}/streaming`,
				copy: `${wsOrigin}/streaming`,
			}),
			userId && h(PakkiKeyValue, {
				keyLabel: 'User ID',
				value: userId,
				copy: userId,
			}),
		),
		),
	);
}
