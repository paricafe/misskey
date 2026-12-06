/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { registerPakkiReactRoute } from '../../core/route-registry.js';
import { h } from '../../shell/h.js';
import { decodePathSegment } from '../shared/route-url.js';
import { PakkiLegacyAuthPage } from './PakkiLegacyAuthPage.js';
import { PakkiMiAuthPage } from './PakkiMiAuthPage.js';
import { PakkiOAuthAuthorizePage } from './PakkiOAuthAuthorizePage.js';
import { PakkiResetPasswordPage } from './PakkiResetPasswordPage.js';
import { PakkiSharePage } from './PakkiSharePage.js';
import { PakkiSignupCompletePage } from './PakkiSignupCompletePage.js';
import { PakkiSignupPage } from './PakkiSignupPage.js';
import { PakkiVerifyEmailPage } from './PakkiVerifyEmailPage.js';
import { PakkiWelcomePage } from './PakkiWelcomePage.js';

export * from './auth-helpers.js';
export * from './PakkiCaptcha.js';
export * from './PakkiForgotPasswordForm.js';
export * from './PakkiSigninForm.js';
export * from './PakkiSignupFlow.js';
export * from './PakkiSignupPage.js';
export * from './PakkiSignupCompletePage.js';
export * from './PakkiVerifyEmailPage.js';
export * from './PakkiResetPasswordPage.js';
export * from './PakkiWelcomeSetup.js';
export * from './PakkiWelcomePage.js';
export * from './PakkiAuthConfirmView.js';
export * from './PakkiLegacyAuthPage.js';
export * from './PakkiMiAuthPage.js';
export * from './PakkiOAuthAuthorizePage.js';
export * from './PakkiSharePage.js';

export type PakkiAuthRouteOptions = {
	isSignedIn?: () => boolean;
};

export function registerPakkiAuthRoutes(options: PakkiAuthRouteOptions = {}): () => void {
	const isSignedIn = options.isSignedIn ?? (() => false);

	const disposers = [
		registerPakkiReactRoute({
			id: 'pakki-batch5-welcome',
			chromeless: true,
			match: (normalizedPath) => (!isSignedIn() && normalizedPath === '/' ? {} : null),
			render: () => h(PakkiWelcomePage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-signup',
			chromeless: true,
			match: (normalizedPath) => (normalizedPath === '/signup' ? {} : null),
			render: (_params, context) => h(PakkiSignupPage, { query: context.query }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-signup-complete',
			chromeless: true,
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/signup-complete\/([^/]+)$/);
				return matched?.[1] ? { code: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiSignupCompletePage, { key: params.code, code: params.code }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-verify-email',
			chromeless: true,
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/verify-email\/([^/]+)$/);
				return matched?.[1] ? { code: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiVerifyEmailPage, { key: params.code, code: params.code }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-reset-password',
			chromeless: true,
			match: (normalizedPath): Record<string, string> | null => {
				if (normalizedPath === '/reset-password') return {};
				const matched = normalizedPath.match(/^\/reset-password\/([^/]+)$/);
				return matched?.[1] ? { token: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiResetPasswordPage, { key: params.token ?? 'request', token: params.token }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-legacy-auth',
			chromeless: true,
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/auth\/([^/]+)$/);
				return matched?.[1] ? { token: decodePathSegment(matched[1]) } : null;
			},
			render: (params) => h(PakkiLegacyAuthPage, { key: params.token, token: params.token }),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-miauth',
			chromeless: true,
			match: (normalizedPath) => {
				const matched = normalizedPath.match(/^\/miauth\/([^/]+)$/);
				return matched?.[1] ? { session: decodePathSegment(matched[1]) } : null;
			},
			render: (params, context) => h(PakkiMiAuthPage, {
				key: params.session,
				session: params.session,
				query: context.query,
			}),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-oauth-authorize',
			chromeless: true,
			match: (normalizedPath) => (normalizedPath === '/oauth/authorize' ? {} : null),
			render: () => h(PakkiOAuthAuthorizePage),
		}),
		registerPakkiReactRoute({
			id: 'pakki-batch5-share',
			chromeless: true,
			match: (normalizedPath) => (normalizedPath === '/share' ? {} : null),
			render: (_params, context) => h(PakkiSharePage, {
				query: context.query,
				fullPath: context.fullPath,
			}),
		}),
	];

	return () => {
		for (const dispose of disposers) {
			dispose();
		}
	};
}
