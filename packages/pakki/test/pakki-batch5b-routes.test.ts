/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import {
	PakkiNotFoundPage,
	clearPakkiReactRoutes,
	matchPakkiReactRoute,
	registerPakkiBatch5BRoutes,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { ReactNode } from 'react';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Pakki Batch 5B Route Registry', () => {
	it('registers all 36 admin and manager routes with specific parameter precedence', () => {
		clearPakkiReactRoutes();
		const dispose = registerPakkiBatch5BRoutes({
			isSignedIn: () => true,
			isAdmin: () => true,
			isModerator: () => true,
			canManageCustomEmojis: () => true,
			canManageAvatarDecorations: () => true,
			onNavigate: vi.fn(),
		});

		try {
			const expectedPaths: Array<[string, string]> = [
				['/admin', 'pakki-batch5b-admin-root'],
				['/admin/overview', 'pakki-batch5b-admin-overview'],
				['/admin/users', 'pakki-batch5b-admin-users'],
				['/admin/user/u1', 'pakki-batch5b-admin-user-detail'],
				['/admin/files', 'pakki-batch5b-admin-files'],
				['/admin/file/f1', 'pakki-batch5b-admin-file-detail'],
				['/admin/invites', 'pakki-batch5b-admin-invites'],
				['/admin/approvals', 'pakki-batch5b-admin-approvals'],
				['/admin/roles/new', 'pakki-batch5b-admin-roles-new'],
				['/admin/roles/r1/edit', 'pakki-batch5b-admin-roles-edit'],
				['/admin/roles/r1', 'pakki-batch5b-admin-roles-detail'],
				['/admin/roles', 'pakki-batch5b-admin-roles'],
				['/admin/emojis', 'pakki-batch5b-admin-emojis'],
				['/admin/emojis2', 'pakki-batch5b-admin-emojis2'],
				['/admin/avatar-decorations', 'pakki-batch5b-admin-avatar-decorations'],
				['/custom-emojis-manager', 'pakki-batch5b-standalone-custom-emojis'],
				['/avatar-decorations', 'pakki-batch5b-standalone-avatar-decorations'],
				['/admin/federation', 'pakki-batch5b-admin-federation'],
				['/admin/federation-job-queue', 'pakki-batch5b-admin-federation-job-queue'],
				['/admin/job-queue', 'pakki-batch5b-admin-job-queue'],
				['/admin/announcements', 'pakki-batch5b-admin-announcements'],
				['/admin/ads', 'pakki-batch5b-admin-ads'],
				['/admin/database', 'pakki-batch5b-admin-database'],
				['/admin/abuses', 'pakki-batch5b-admin-abuses'],
				['/admin/abuse-report-notification-recipient', 'pakki-batch5b-admin-abuse-notification-recipient'],
				['/admin/modlog', 'pakki-batch5b-admin-modlog'],
				['/admin/settings', 'pakki-batch5b-admin-settings'],
				['/admin/branding', 'pakki-batch5b-admin-branding'],
				['/admin/moderation', 'pakki-batch5b-admin-moderation'],
				['/admin/email-settings', 'pakki-batch5b-admin-email-settings'],
				['/admin/object-storage', 'pakki-batch5b-admin-object-storage'],
				['/admin/security', 'pakki-batch5b-admin-security'],
				['/admin/relays', 'pakki-batch5b-admin-relays'],
				['/admin/external-services', 'pakki-batch5b-admin-external-services'],
				['/admin/performance', 'pakki-batch5b-admin-performance'],
				['/admin/system-webhook', 'pakki-batch5b-admin-system-webhook'],
			];

			for (const [path, id] of expectedPaths) {
				const matched = matchPakkiReactRoute(path);
				expect(matched?.entry.id, `Expected ${path} -> ${id}`).toBe(id);
			}
		} finally {
			dispose();
			clearPakkiReactRoutes();
		}
	});

	it('gates admin routes to PakkiNotFoundPage for non-moderators and honors policy gates', async () => {
		clearPakkiReactRoutes();
		let allowEmojis = false;
		let allowMod = false;
		const dispose = registerPakkiBatch5BRoutes({
			isSignedIn: () => true,
			isAdmin: () => false,
			isModerator: () => allowMod,
			canManageCustomEmojis: () => allowEmojis,
			canManageAvatarDecorations: () => false,
			onNavigate: vi.fn(),
		});

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);

		try {
			const ctx = {
				fullPath: '/admin/overview',
				pathname: '/admin/overview',
				query: new URLSearchParams(),
				hash: '',
			};
			const adminMatch = matchPakkiReactRoute('/admin/overview')!;
			const renderedDenied = adminMatch.entry.render(adminMatch.params, ctx) as { type?: { name?: string } };
			expect(renderedDenied.type?.name).toBe('PakkiNotFoundPage');

			const emojiDeniedMatch = matchPakkiReactRoute('/custom-emojis-manager')!;
			const emojiDenied = emojiDeniedMatch.entry.render(emojiDeniedMatch.params, {
				...ctx,
				fullPath: '/custom-emojis-manager',
				pathname: '/custom-emojis-manager',
			}) as { type?: { name?: string } };
			expect(emojiDenied.type?.name).toBe('PakkiNotFoundPage');

			allowEmojis = true;
			allowMod = true;
			const emojiAllowedMatch = matchPakkiReactRoute('/custom-emojis-manager')!;
			const emojiAllowed = emojiAllowedMatch.entry.render(emojiAllowedMatch.params, {
				...ctx,
				fullPath: '/custom-emojis-manager',
				pathname: '/custom-emojis-manager',
			}) as { type?: unknown };
			expect(emojiAllowed.type).not.toBe(PakkiNotFoundPage);

			setPakkiI18n(createTestPakkiI18n());
			setPakkiApiRuntime({
				request: vi.fn(async () => []) as unknown as PakkiApiRuntime['request'],
				requestGet: vi.fn(async () => []) as unknown as PakkiApiRuntime['requestGet'],
				connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
				subscribeNote: () => () => {},
			});
			act(() => {
				root.render(createElement(Suspense, { fallback: createElement('div') }, emojiAllowed as ReactNode));
			});
			await vi.waitFor(() => {
				expect(container.querySelector('[data-pakki-admin-emojis="v1"]')).not.toBeNull();
			});
		} finally {
			act(() => {
				root.unmount();
			});
			container.remove();
			resetPakkiApiRuntime();
			dispose();
			clearPakkiReactRoutes();
		}
	});
});
