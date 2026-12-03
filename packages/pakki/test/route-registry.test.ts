/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { buildUniversalFallbackUrl, resolvePakkiRoute } from '../src/core/route-registry.js';

describe('pakki route-registry', () => {
	test('keeps Misskey Pages list, view, and editor routes natively inside Pakki', () => {
		const pagesList = resolvePakkiRoute('/pages');
		expect(pagesList).toEqual({
			kind: 'pakki',
			id: 'pages-list',
			pathname: '/pages',
			peerRoot: true,
			requiresAuth: false,
			params: {},
		});

		const myPages = resolvePakkiRoute('/my/pages');
		expect(myPages.kind).toBe('pakki');
		if (myPages.kind === 'pakki') {
			expect(myPages.id).toBe('pages-list');
			expect(myPages.requiresAuth).toBe(true);
		}

		const pageView = resolvePakkiRoute('/@alice/pages/editorial/guide');
		expect(pageView).toEqual({
			kind: 'pakki',
			id: 'page-view',
			pathname: '/@alice/pages/editorial/guide',
			peerRoot: false,
			requiresAuth: false,
			params: {
				username: 'alice',
				pageName: 'editorial/guide',
			},
		});

		for (const editorPath of ['/pages/new', '/pages/edit/page-1', '/page-editor/foo']) {
			const resolved = resolvePakkiRoute(editorPath);
			expect(resolved.kind).toBe('pakki');
			if (resolved.kind === 'pakki') {
				expect(resolved.id).toBe('page-editor');
				expect(resolved.peerRoot).toBe(false);
			}
		}
	});

	test('separates user profile routes from user pages and tracks peer vs hierarchical roots', () => {
		const profile = resolvePakkiRoute('/@alice/notes');
		expect(profile).toEqual({
			kind: 'pakki',
			id: 'user',
			pathname: '/@alice/notes',
			peerRoot: false,
			requiresAuth: false,
			params: {
				acct: 'alice',
				tab: 'notes',
			},
		});

		for (const rootPath of ['/', '/timeline', '/explore', '/search', '/notifications', '/chat', '/settings']) {
			const res = resolvePakkiRoute(rootPath);
			expect(res.kind).toBe('pakki');
			expect(res.peerRoot).toBe(true);
		}

		for (const deepPath of ['/notes/note-1', '/chat/room/r1', '/chat/direct/u1,u2', '/instance-info/misskey.io', '/settings/privacy', '/tags/misskey', '/user-tags/rust', '/timeline/list/l1', '/timeline/antenna/a1', '/my/drive/folder/f1']) {
			const res = resolvePakkiRoute(deepPath);
			expect(res.kind).toBe('pakki');
			expect(res.peerRoot).toBe(false);
		}
		expect(resolvePakkiRoute('/my/notifications').kind).toBe('pakki');
		expect(resolvePakkiRoute('/my/follow-requests').kind).toBe('pakki');
	});

	test('classifies sub-boot and long-tail fallback routes accurately', () => {
		for (const authPath of ['/oauth/authorize?client_id=1', '/share?text=hi', '/miauth/abc']) {
			expect(resolvePakkiRoute(authPath).kind).toBe('sub-boot');
		}

		for (const fallbackPath of ['/admin', '/admin/users', '/reversi', '/clicker', '/play/123', '/theme-editor', '/gallery', '/channels/1', '/api-console', '/unknown/route']) {
			expect(resolvePakkiRoute(fallbackPath).kind).toBe('universal-fallback');
		}
	});

	test('buildUniversalFallbackUrl strips pakki=standalone and preserves query/hash with ui=default', () => {
		expect(buildUniversalFallbackUrl('/admin/users?tab=local&pakki=standalone#top')).toBe('/admin/users?tab=local&ui=default#top');
		expect(buildUniversalFallbackUrl('/reversi')).toBe('/reversi?ui=default');
	});
});
