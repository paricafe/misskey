/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { filterValidPermissions, parseSafeCallbackUrl } from './auth-helpers.js';
import { PakkiAuthConfirmView } from './PakkiAuthConfirmView.js';
import styles from './pakki-auth.module.scss';
import type { PakkiAuthConfirmHandle } from './PakkiAuthConfirmView.js';

export type PakkiMiAuthPageProps = {
	session: string;
	callback?: string;
	name?: string;
	icon?: string;
	permission?: string;
	query?: URLSearchParams;
};

export function PakkiMiAuthPage({
	session,
	callback: callbackProp,
	name: nameProp,
	icon: iconProp,
	permission: permissionProp,
	query,
}: PakkiMiAuthPageProps) {
	const authConfirmRef = useRef<PakkiAuthConfirmHandle | null>(null);

	usePakkiPageMetadata({
		title: 'MiAuth',
		icon: 'ti ti-apps',
	});

	const search = useMemo(
		() => query ?? (typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null),
		[query],
	);

	const callback = callbackProp ?? search?.get('callback') ?? undefined;
	const name = nameProp ?? search?.get('name') ?? undefined;
	const icon = iconProp ?? search?.get('icon') ?? undefined;
	const rawPermission = permissionProp ?? search?.get('permission') ?? undefined;

	const permissions = useMemo(
		() => (rawPermission ? filterValidPermissions(rawPermission.split(',').map((p) => p.trim())) : []),
		[rawPermission],
	);

	const handleAccept = useCallback(async (selectedToken: string) => {
		let cbUrl: URL | null = null;
		if (callback && callback !== '') {
			cbUrl = parseSafeCallbackUrl(callback);
			if (!cbUrl) {
				authConfirmRef.current?.showUI('failed');
				return;
			}
		}
		try {
			await pakkiApi('miauth/gen-token', {
				session,
				name,
				iconUrl: icon,
				permission: permissions,
			}, undefined, selectedToken);

			if (cbUrl) {
				cbUrl.searchParams.set('session', session);
				window.location.href = cbUrl.toString();
			} else {
				authConfirmRef.current?.showUI('success');
			}
		} catch {
			authConfirmRef.current?.showUI('failed');
		}
	}, [callback, icon, name, permissions, session]);

	const handleDeny = useCallback(() => {
		if (callback && callback !== '') {
			try {
				const cbUrl = new URL(callback);
				if (cbUrl.origin === window.location.origin && cbUrl.pathname === '/mastodon/oauth/callback') {
					cbUrl.searchParams.set('session', session);
					window.location.href = cbUrl.toString();
					return;
				}
			} catch {
			}
		}
		authConfirmRef.current?.showUI('denied');
	}, [callback, session]);

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'miauth',
	},
	h('div', { className: cx(styles.authCard, styles.authCardWide) },
		h(PakkiAuthConfirmView, {
			ref: authConfirmRef,
			name,
			icon: icon || undefined,
			permissions,
			additionalConsentInfo: callback != null
				? h('div', { className: styles.redirectBox, 'data-testid': 'miauth-redirect-notice' },
					h('div', null, pakkiI18n.ts._auth.byClickingYouWillBeRedirectedToThisUrl),
					h('div', { className: cx('_monospace', styles.redirectUrlText) }, callback),
				)
				: undefined,
			onAccept: handleAccept,
			onDeny: handleDeny,
		}),
	),
	);
}
