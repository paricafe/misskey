/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { isWideAreaRouteMatch, parsePakkiRoute } from '@/core/router.js';
import { resolveSettingsRoute } from '@/views/settings/registry.js';

describe('pakki full native route coverage', () => {
	test('resolves all 30 settings sections and legacy aliases without classic fallback', () => {
		const sections = [
			'profile', 'privacy', 'reaction', 'drive', 'notifications', 'email',
			'security', 'general', 'theme', 'navbar', 'statusbar', 'sounds',
			'plugins', 'import-export', 'instance-mute', 'mute-block', 'word-mute',
			'renote-mute', 'api', 'webhook', 'custom-css', 'accounts', 'account-info',
			'data-saver', 'update', 'other', 'preferences-backups', 'avatar-decoration',
			'2fa', 'apps',
			'preferences', 'pari', 'emoji-palette', 'note-mute', 'backups', 'profiles',
			'connect', 'account-data', 'plugin', 'plugin/install', 'theme/install',
			'theme/manage', 'webhook/new', 'webhook/edit/wh-1', 'drive/cleaner', 'experimental',
		];

		for (const section of sections) {
			const match = parsePakkiRoute(`/settings/${section}`);
			expect(match.name).toBe('settings');
			if (match.name === 'settings') {
				expect(resolveSettingsRoute(match.section)?.canonical).toBeTruthy();
			}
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

	test('orders static subpaths before parameterized ids for collections and apps', () => {
		expect(parsePakkiRoute('/channels/new')).toMatchObject({ name: 'channels', mode: 'new' });
		expect(parsePakkiRoute('/channels/ch1/edit')).toMatchObject({ name: 'channels', mode: 'edit', channelId: 'ch1' });
		expect(parsePakkiRoute('/channels/ch1')).toMatchObject({ name: 'channels', mode: 'detail', channelId: 'ch1' });
		expect(parsePakkiRoute('/gallery/new')).toMatchObject({ name: 'gallery', mode: 'new' });
		expect(parsePakkiRoute('/gallery/g1/edit')).toMatchObject({ name: 'gallery', mode: 'edit', postId: 'g1' });
		expect(parsePakkiRoute('/gallery/g1')).toMatchObject({ name: 'gallery', mode: 'detail', postId: 'g1' });
		expect(parsePakkiRoute('/pages/new').name).toBe('pageEditor');
		expect(parsePakkiRoute('/pages/edit/p1')).toMatchObject({ name: 'pageEditor', pageId: 'p1' });
		expect(parsePakkiRoute('/@alice/pages/hello/world')).toMatchObject({ name: 'pages', acct: 'alice', pageName: 'hello/world' });
		expect(parsePakkiRoute('/play/new')).toMatchObject({ name: 'play', mode: 'new' });
		expect(parsePakkiRoute('/play/f1/edit')).toMatchObject({ name: 'play', mode: 'edit', flashId: 'f1' });
		expect(parsePakkiRoute('/play/f1')).toMatchObject({ name: 'play', mode: 'detail', flashId: 'f1' });
		expect(parsePakkiRoute('/my/drive/folder/fld1')).toMatchObject({ name: 'drive', folderId: 'fld1' });
		expect(parsePakkiRoute('/my/drive/file/fil1')).toMatchObject({ name: 'drive', fileId: 'fil1' });
		expect(parsePakkiRoute('/my/lists/l1')).toMatchObject({ name: 'lists', listId: 'l1' });
		expect(parsePakkiRoute('/my/antennas/create').name).toBe('antennas');
		expect(parsePakkiRoute('/my/antennas/a1')).toMatchObject({ name: 'antennas', antennaId: 'a1' });
		expect(parsePakkiRoute('/clips/c1')).toMatchObject({ name: 'clips', clipId: 'c1' });
		expect(parsePakkiRoute('/my/favorites').name).toBe('favorites');
		expect(parsePakkiRoute('/my/follow-requests').name).toBe('followRequests');
	});

	test('routes instance, community, tools, games, admin, and 404 without fallback', () => {
		expect(parsePakkiRoute('/about')).toMatchObject({ name: 'about', tab: 'overview' });
		expect(parsePakkiRoute('/about-misskey')).toMatchObject({ name: 'about', tab: 'misskey' });
		expect(parsePakkiRoute('/contact')).toMatchObject({ name: 'about', tab: 'contact' });
		expect(parsePakkiRoute('/instance-info/misskey.io')).toMatchObject({ name: 'remoteInstance', host: 'misskey.io' });
		expect(parsePakkiRoute('/roles/r1')).toMatchObject({ name: 'roleDetail', roleId: 'r1' });
		expect(parsePakkiRoute('/invite').name).toBe('invite');
		expect(parsePakkiRoute('/ads').name).toBe('ads');
		expect(parsePakkiRoute('/my/achievements').name).toBe('achievements');
		expect(parsePakkiRoute('/custom-emojis-manager').name).toBe('customEmojisManager');
		expect(parsePakkiRoute('/avatar-decorations').name).toBe('avatarDecorations');
		expect(parsePakkiRoute('/qr?text=hi')).toMatchObject({ name: 'qr', initialText: 'hi' });
		expect(parsePakkiRoute('/theme-editor').name).toBe('themeEditor');
		expect(parsePakkiRoute('/preview').name).toBe('preview');
		expect(parsePakkiRoute('/registry/keys/local').name).toBe('registry');
		expect(parsePakkiRoute('/api-console').name).toBe('apiConsole');
		expect(parsePakkiRoute('/scratchpad').name).toBe('scratchpad');
		expect(parsePakkiRoute('/debug').name).toBe('debug');
		expect(parsePakkiRoute('/games').name).toBe('games');
		expect(parsePakkiRoute('/clicker').name).toBe('clicker');
		expect(parsePakkiRoute('/reversi/g/rv1')).toMatchObject({ name: 'reversi', gameId: 'rv1' });
		expect(parsePakkiRoute('/bubble-game').name).toBe('bubbleGame');

		const adminRoute = parsePakkiRoute('/admin/user/u1');
		expect(adminRoute).toMatchObject({ name: 'admin', section: 'users' });
		expect(isWideAreaRouteMatch(adminRoute)).toBe(true);
		expect(parsePakkiRoute('/admin/abuses')).toMatchObject({ name: 'admin', section: 'abuses' });
		expect(parsePakkiRoute('/no-such-route-xyz').name).toBe('notFound');
	});
});
