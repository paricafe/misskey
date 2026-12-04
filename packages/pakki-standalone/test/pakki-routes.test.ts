/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { isWideAreaRouteMatch, parsePakkiRoute } from '@/core/router.js';
import { resolveSettingsRoute } from '@/views/settings/registry.js';

describe('pakki full native route coverage', () => {
	test('resolves active settings sections and excludes trimmed Pakki sections', () => {
		const sections = [
			'profile', 'privacy', 'reaction', 'drive', 'notifications', 'email',
			'security', 'general', 'theme', 'import-export', 'instance-mute',
			'mute-block', 'word-mute', 'renote-mute', 'api', 'webhook', 'custom-css',
			'accounts', 'account-info', 'data-saver', 'update', 'other',
			'preferences-backups', '2fa', 'apps',
			'preferences', 'pari', 'emoji-palette', 'note-mute', 'backups', 'profiles',
			'connect', 'account-data', 'webhook/new', 'webhook/edit/wh-1', 'drive/cleaner', 'experimental',
		];

		for (const section of sections) {
			const match = parsePakkiRoute(`/settings/${section}`);
			expect(match.name).toBe('settings');
			if (match.name === 'settings') {
				expect(resolveSettingsRoute(match.section)?.canonical).toBeTruthy();
			}
		}
		for (const trimmed of ['sounds', 'statusbar', 'plugins', 'plugin', 'avatar-decoration', 'navbar', 'theme/install', 'theme/manage']) {
			expect(resolveSettingsRoute(trimmed)).toBeNull();
		}
		expect(resolveSettingsRoute('2fa')?.canonical).toBe('2fa');
		expect(resolveSettingsRoute('note-mute')?.canonical).toBe('renote-mute');
		expect(resolveSettingsRoute('backups')?.canonical).toBe('preferences-backups');
		expect(resolveSettingsRoute('webhook/edit/wh-1')).toEqual({ canonical: 'webhook', subParam: 'wh-1' });
	});

	test('routes auth, OAuth, MiAuth, share, lookup, extensions cleanly', () => {
		expect(parsePakkiRoute('/signin')).toMatchObject({ name: 'signin', mode: 'signin' });
		expect(parsePakkiRoute('/signin?add=1')).toMatchObject({ name: 'signin', mode: 'add' });
		expect(parsePakkiRoute('/signup?code=INV123')).toMatchObject({ name: 'signup', inviteCode: 'INV123' });
		expect(parsePakkiRoute('/signup-complete/ABC')).toMatchObject({ name: 'signupComplete', code: 'ABC' });
		expect(parsePakkiRoute('/verify-email/TOK')).toMatchObject({ name: 'verifyEmail', code: 'TOK' });
		expect(parsePakkiRoute('/reset-password/RST')).toMatchObject({ name: 'resetPassword', token: 'RST' });
		expect(parsePakkiRoute('/oauth/authorize?client_id=x').name).toBe('oauthAuthorize');
		expect(parsePakkiRoute('/miauth/s1')).toMatchObject({ name: 'miauth', session: 's1' });
		expect(parsePakkiRoute('/auth/t1')).toMatchObject({ name: 'legacyAuth', token: 't1' });
		expect(parsePakkiRoute('/share?text=hello').name).toBe('share');
		expect(parsePakkiRoute('/notes/create').name).toBe('share');
		expect(parsePakkiRoute('/lookup?uri=https://example.com').name).toBe('lookup');
		expect(parsePakkiRoute('/install-extensions').name).toBe('installExtensions');
		expect(parsePakkiRoute('/install-extentions').name).toBe('installExtensions');
	});

	test('orders static subpaths before parameterized ids and keeps direct pages links only', () => {
		expect(parsePakkiRoute('/@alice/pages/hello/world')).toMatchObject({ name: 'pages', acct: 'alice', pageName: 'hello/world' });
		expect(parsePakkiRoute('/pages').name).toBe('notFound');
		expect(parsePakkiRoute('/pages/new').name).toBe('notFound');
		expect(parsePakkiRoute('/pages/edit/p1').name).toBe('notFound');
		expect(parsePakkiRoute('/channels/new').name).toBe('notFound');
		expect(parsePakkiRoute('/gallery/new').name).toBe('notFound');
		expect(parsePakkiRoute('/play/new').name).toBe('notFound');
		expect(parsePakkiRoute('/my/drive/folder/fld1')).toMatchObject({ name: 'drive', folderId: 'fld1' });
		expect(parsePakkiRoute('/my/drive/file/fil1')).toMatchObject({ name: 'drive', fileId: 'fil1' });
		expect(parsePakkiRoute('/my/lists/l1')).toMatchObject({ name: 'lists', listId: 'l1' });
		expect(parsePakkiRoute('/my/antennas/create').name).toBe('antennas');
		expect(parsePakkiRoute('/my/antennas/a1')).toMatchObject({ name: 'antennas', antennaId: 'a1' });
		expect(parsePakkiRoute('/clips/c1')).toMatchObject({ name: 'clips', clipId: 'c1' });
		expect(parsePakkiRoute('/my/favorites').name).toBe('favorites');
		expect(parsePakkiRoute('/my/follow-requests').name).toBe('followRequests');
	});

	test('routes instance, community, admin, and excludes trimmed ads/games/tools routes', () => {
		expect(parsePakkiRoute('/about')).toMatchObject({ name: 'about', tab: 'overview' });
		expect(parsePakkiRoute('/about-misskey')).toMatchObject({ name: 'about', tab: 'misskey' });
		expect(parsePakkiRoute('/contact')).toMatchObject({ name: 'about', tab: 'contact' });
		expect(parsePakkiRoute('/instance-info/misskey.io')).toMatchObject({ name: 'remoteInstance', host: 'misskey.io' });
		expect(parsePakkiRoute('/roles/r1')).toMatchObject({ name: 'roleDetail', roleId: 'r1' });
		expect(parsePakkiRoute('/invite').name).toBe('invite');
		expect(parsePakkiRoute('/custom-emojis-manager').name).toBe('customEmojisManager');
		expect(parsePakkiRoute('/preview').name).toBe('preview');
		expect(parsePakkiRoute('/registry/keys/local').name).toBe('registry');
		expect(parsePakkiRoute('/api-console').name).toBe('apiConsole');
		expect(parsePakkiRoute('/scratchpad').name).toBe('scratchpad');
		expect(parsePakkiRoute('/debug').name).toBe('debug');

		for (const removed of ['/ads', '/my/achievements', '/avatar-decorations', '/qr?text=hi', '/theme-editor', '/games', '/clicker', '/reversi/g/rv1', '/bubble-game']) {
			expect(parsePakkiRoute(removed).name).toBe('notFound');
		}

		const adminRoute = parsePakkiRoute('/admin/user/u1');
		expect(adminRoute).toMatchObject({ name: 'admin', section: 'users' });
		expect(isWideAreaRouteMatch(adminRoute)).toBe(true);
		expect(parsePakkiRoute('/admin/abuses')).toMatchObject({ name: 'admin', section: 'abuses' });
		expect(parsePakkiRoute('/no-such-route-xyz').name).toBe('notFound');
	});
});
