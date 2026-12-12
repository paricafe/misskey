/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { filterValidPermissions, parseSafeCallbackUrl } from './auth-helpers.js';
import { PakkiSigninForm } from './PakkiSigninForm.js';
import styles from './pakki-auth.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiLegacyAuthPageProps = {
	token: string;
};

type LegacyAuthState = 'loading' | 'waiting' | 'accepted' | 'denied' | 'fetch-session-error';

export function PakkiLegacyAuthPage({ token }: PakkiLegacyAuthPageProps) {
	const snapshot = useOptionalPakkiSnapshot();

	const [state, setState] = useState<LegacyAuthState>('loading');
	const [session, setSession] = useState<Misskey.entities.AuthSessionShowResponse | null>(null);
	const [submitting, setSubmitting] = useState(false);

	usePakkiPageMetadata({
		title: pakkiI18n.ts._auth.shareAccessTitle,
		icon: 'ti ti-apps',
	});

	const handleAccepted = useCallback((resolvedSession: Misskey.entities.AuthSessionShowResponse) => {
		if (resolvedSession.app.callbackUrl) {
			const url = parseSafeCallbackUrl(resolvedSession.app.callbackUrl);
			if (!url) {
				setState('fetch-session-error');
				return;
			}
			setState('accepted');
			url.searchParams.set('token', resolvedSession.token);
			window.location.href = url.toString();
			return;
		}
		setState('accepted');
	}, []);

	const isSignedIn = Boolean(snapshot?.user);

	useEffect(() => {
		if (!isSignedIn) return undefined;
		let cancelled = false;
		setState('loading');

		void (async () => {
			try {
				const result = await pakkiApi<Misskey.entities.AuthSessionShowResponse>('auth/session/show', { token });
				if (cancelled) return;
				setSession(result);
				if (result.app.callbackUrl && !parseSafeCallbackUrl(result.app.callbackUrl)) {
					setState('fetch-session-error');
					return;
				}
				if (result.app.isAuthorized) {
					await pakkiApi('auth/accept', { token: result.token });
					if (!cancelled) handleAccepted(result);
				} else {
					setState('waiting');
				}
			} catch {
				if (!cancelled) setState('fetch-session-error');
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [handleAccepted, isSignedIn, token]);

	const handleAcceptClick = useCallback(async () => {
		if (!session || submitting) return;
		if (session.app.callbackUrl && !parseSafeCallbackUrl(session.app.callbackUrl)) {
			setState('fetch-session-error');
			return;
		}
		setSubmitting(true);
		try {
			await pakkiApi('auth/accept', { token: session.token });
			handleAccepted(session);
		} catch {
			setState('fetch-session-error');
		} finally {
			setSubmitting(false);
		}
	}, [handleAccepted, session, submitting]);

	const permissionDict = pakkiI18n.ts._permissions as Record<string, string>;

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'legacy-auth',
	},
	h('div', { className: styles.authCard },
		h('div', { className: styles.cardBanner },
			h('i', { className: 'ti ti-apps', 'aria-hidden': true }),
			h('span', { className: styles.cardBannerTitle }, pakkiI18n.ts._auth.shareAccessTitle),
		),
		!isSignedIn && h('div', { className: styles.cardBody, 'data-testid': 'legacy-auth-signin' },
			h('div', { className: styles.centerText }, pakkiI18n.ts._auth.pleaseLogin),
			h(PakkiSigninForm, {
				autoSet: true,
			}),
		),
		isSignedIn && state === 'fetch-session-error' && h('div', { className: styles.cardBody },
			h(PakkiResult, { type: 'error', text: pakkiI18n.ts.somethingHappened }),
		),
		isSignedIn && state === 'loading' && h('div', { className: styles.cardBody },
			h(PakkiLoading),
		),
		isSignedIn && session && state === 'waiting' && (() => {
			const perms = filterValidPermissions(session.app.permission);
			return h('section', { className: styles.cardBody, 'data-testid': 'legacy-auth-form' },
				perms.length > 0 && h('div', { className: styles.permissionCard },
					h('div', null, pakkiI18n.tsx._auth.permission({ name: session.app.name })),
					h('ul', { className: styles.permissionList },
						perms.map((p) => h('li', { key: p }, permissionDict[p] ?? p)),
					),
				),
				h('div', { className: styles.centerText },
					pakkiI18n.tsx._auth.shareAccess({ name: `${session.app.name} (${session.app.id})` }),
				),
				h('div', { className: styles.centerRow },
					h(PakkiButton, {
						inline: true,
						rounded: true,
						dataTestId: 'legacy-auth-cancel',
						onClick: () => setState('denied'),
					}, pakkiI18n.ts.cancel),
					h(PakkiButton, {
						inline: true,
						primary: true,
						rounded: true,
						disabled: submitting,
						dataTestId: 'legacy-auth-accept',
						onClick: () => {
							void handleAcceptClick();
						},
					}, pakkiI18n.ts.accept),
				),
			);
		})(),
		isSignedIn && state === 'denied' && h('div', { className: styles.cardBody, 'data-testid': 'legacy-auth-denied' },
			h('div', { className: styles.appTitle, style: { textAlign: 'center' } }, pakkiI18n.ts._auth.denied),
		),
		isSignedIn && session && state === 'accepted' && h('div', { className: styles.cardBody, 'data-testid': 'legacy-auth-accepted' },
			h('div', { className: styles.appTitle, style: { textAlign: 'center' } },
				session.app.isAuthorized ? pakkiI18n.ts._auth.alreadyAuthorized : pakkiI18n.ts._auth.accepted,
			),
			session.app.callbackUrl
				? h('div', { className: styles.centerText }, `${pakkiI18n.ts._auth.callback}...`)
				: h('div', { className: styles.centerText }, pakkiI18n.ts._auth.pleaseGoBack),
		),
	),
	);
}
