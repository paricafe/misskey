/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import styles from './pakki-settings-integrations.module.scss';
import type * as Misskey from 'misskey-js';

type AuthorizedAppToken = Misskey.entities.IAppsResponse[number];

function getPermissionDisplay(perm: string): string {
	const table = pakkiI18n.ts._permissions as Record<string, string | undefined>;
	return table?.[perm] ?? perm;
}

export function PakkiSettingsAppsPage() {
	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.installedApps,
		icon: 'ti ti-plug',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const [tokens, setTokens] = useState<AuthorizedAppToken[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [revokingId, setRevokingId] = useState<string | null>(null);
	const [reloadSeq, setReloadSeq] = useState(0);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(false);

		void pakkiApi<AuthorizedAppToken[]>('i/apps', {
			sort: '+lastUsedAt',
		}).then((res) => {
			if (cancelled) return;
			setTokens(Array.isArray(res) ? res : []);
			setLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setError(true);
			setLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [reloadSeq]);

	const handleRevoke = useCallback(async (token: AuthorizedAppToken) => {
		if (revokingId != null) return;
		const label = token.name || pakkiI18n.ts.noName;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.deleteAreYouSure({ x: label }),
		});
		if (canceled) return;

		setRevokingId(token.id);
		try {
			await pakkiApiWithDialog('i/revoke-token', {
				tokenId: token.id,
			});
			setTokens((prev) => prev.filter((item) => item.id !== token.id));
		} catch {
			// pakkiApiWithDialog surfaces API failure dialog
		} finally {
			setRevokingId(null);
		}
	}, [revokingId]);

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'apps' },
		loading
			? h(PakkiLoading)
			: error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => setReloadSeq((n) => n + 1),
					}, pakkiI18n.ts.retry),
				)
				: tokens.length === 0
					? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
					: h('div', { className: styles.sectionStack },
						tokens.map((token) => {
							const permissions = Array.isArray(token.permission) ? token.permission : [];
							return h(PakkiFolder, {
								key: token.id,
								defaultOpen: true,
								icon: token.iconUrl
									? h('img', {
										className: styles.appIcon,
										src: token.iconUrl,
										alt: '',
									})
									: h('i', { className: 'ti ti-plug', 'aria-hidden': true }),
								label: token.name || pakkiI18n.ts.noName,
								caption: token.description
									? h('span', { 'data-pakki-keep-caption': 'true' }, token.description)
									: undefined,
								suffix: token.lastUsedAt != null
									? h(PakkiTime, { time: token.lastUsedAt })
									: undefined,
								footer: h(PakkiButton, {
									danger: true,
									wait: revokingId === token.id,
									disabled: revokingId != null,
									dataTestId: `app-revoke-${token.id}`,
									onClick: () => {
										void handleRevoke(token);
									},
								}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
							},
							h('div', { className: styles.tightStack },
								token.description && h('div', null, token.description),
								h('div', { className: styles.tightStack },
									h(PakkiKeyValue, {
										oneline: true,
										keyLabel: pakkiI18n.ts.installedDate,
										value: h(PakkiTime, { time: token.createdAt, mode: 'detail' }),
									}),
									token.lastUsedAt != null && h(PakkiKeyValue, {
										oneline: true,
										keyLabel: pakkiI18n.ts.lastUsedDate,
										value: h(PakkiTime, { time: token.lastUsedAt, mode: 'detail' }),
									}),
								),
								h(PakkiFolder, {
									label: pakkiI18n.ts.permission,
									suffix: permissions.length === 0 ? pakkiI18n.ts.none : String(permissions.length),
								},
								permissions.length === 0
									? h('div', { className: styles.helperNote }, pakkiI18n.ts.none)
									: h('ul', { className: styles.permissionList },
										permissions.map((perm) => h('li', { key: perm }, getPermissionDisplay(perm))),
									),
								),
							),
							);
						}),
					),
	);
}
