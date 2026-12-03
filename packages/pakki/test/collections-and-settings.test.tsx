/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createPakkiAppStores } from '../src/App.js';
import { OverlayHost } from '../src/components/OverlayHost.js';
import { PakkiStoresProvider } from '../src/core/context.js';
import { writeJson } from '../src/core/storage.js';
import { AnnouncementsView } from '../src/views/collections/AnnouncementsView.js';
import { AntennasView } from '../src/views/collections/AntennasView.js';
import { ClipsView } from '../src/views/collections/ClipsView.js';
import { DriveView } from '../src/views/collections/DriveView.js';
import { FavoritesView } from '../src/views/collections/FavoritesView.js';
import { FollowRequestsView } from '../src/views/collections/FollowRequestsView.js';
import { InstanceInfoView } from '../src/views/collections/InstanceInfoView.js';
import { ListsView } from '../src/views/collections/ListsView.js';
import { SettingsView } from '../src/views/settings/SettingsView.js';

const USER_ME = {
	id: 'u-me',
	name: 'Me User',
	username: 'meuser',
	host: null,
	avatarUrl: '/avatar/me',
	avatarBlurhash: null,
	avatarDecorations: [],
	isBot: false,
	isCat: false,
	emojis: {},
	onlineStatus: 'online' as const,
	description: 'Bio text',
	location: 'Tokyo',
	isLocked: false,
	autoAcceptFollowed: false,
	isExplorable: true,
	hideOnlineStatus: false,
	token: 'tok-p5',
};

const SAMPLE_NOTE = {
	id: 'n-fav',
	createdAt: '2026-12-03T10:00:00.000Z',
	text: 'Favorited & list note',
	cw: null,
	userId: USER_ME.id,
	user: USER_ME,
	replyId: null,
	reply: null,
	renoteId: null,
	renote: null,
	visibility: 'public' as const,
	localOnly: false,
	reactionAcceptance: null,
	renoteCount: 0,
	repliesCount: 0,
	reactionCount: 0,
	reactions: {},
	reactionEmojis: {},
	emojis: {},
	fileIds: [],
	files: [],
	tags: [],
	visibleUserIds: [],
	mentions: [],
};

const SAMPLE_FILE = {
	id: 'drv-1',
	createdAt: '2026-12-03T09:00:00.000Z',
	name: 'photo.png',
	type: 'image/png',
	md5: '123',
	size: 2048,
	isSensitive: false,
	blurhash: null,
	properties: { width: 800, height: 600 },
	url: '/files/photo.png',
	thumbnailUrl: '/files/photo-thumb.png',
	comment: 'Sample photo',
	folderId: null,
	folder: null,
	userId: USER_ME.id,
	user: null,
};

afterEach(() => {
	window.localStorage.clear();
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

async function flushAsync() {
	await act(async () => {
		await new Promise((r) => window.setTimeout(r, 25));
	});
}

describe('pakki Phase 5 collections, Drive picker, and settings', () => {
	test('renders Lists, Antennas, Clips, Favorites, FollowRequests, Drive, Announcements, and InstanceInfo', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		writeJson('account', USER_ME);
		let acceptedFollowReq = false;

		vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
			const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

			if (url.endsWith('/api/users/lists/list')) return respond([{ id: 'list-1', createdAt: '2026-12-01', name: 'Designers', userIds: [], isPublic: false }]);
			if (url.endsWith('/api/antennas/list')) return respond([{ id: 'ant-1', createdAt: '2026-12-01', name: 'Pakki Tag', keywords: [['pakki']], excludeKeywords: [], src: 'all', userListId: null, users: [], caseSensitive: false, localOnly: false, excludeBots: false, withReplies: false, withFile: false, isActive: true, hasUnreadNote: false, notify: false, excludeNotesInSensitiveChannel: false }]);
			if (url.endsWith('/api/clips/list')) return respond([{ id: 'clip-1', createdAt: '2026-12-01', lastClippedAt: null, userId: USER_ME.id, user: USER_ME, name: 'Saved UI', description: 'Great notes', isPublic: true, favoritedCount: 1, notesCount: 2 }]);
			if (url.endsWith('/api/i/favorites')) return respond([{ id: 'fav-row-1', createdAt: '2026-12-01', noteId: SAMPLE_NOTE.id, note: SAMPLE_NOTE }]);
			if (url.endsWith('/api/following/requests/list')) {
				return respond([{ id: 'req-1', follower: { ...USER_ME, id: 'u-req', username: 'requester', name: 'Requester' }, followee: USER_ME }]);
			}
			if (url.endsWith('/api/following/requests/accept')) {
				const body = JSON.parse(String(init?.body ?? '{}')) as { userId: string };
				if (body.userId === 'u-req') acceptedFollowReq = true;
				return new Response(null, { status: 204 });
			}
			if (url.endsWith('/api/drive/folders')) return respond([{ id: 'fld-1', createdAt: '2026-12-01', name: 'Assets', parentId: null }]);
			if (url.endsWith('/api/drive/files')) return respond([SAMPLE_FILE]);
			if (url.endsWith('/api/announcements')) {
				return respond([{ id: 'ann-1', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: null, text: 'Release ready', title: 'Maintenance Note', imageUrl: null, icon: 'info', display: 'normal', needConfirmationToRead: false, silence: false, forYou: false, isRead: false }]);
			}
			if (url.endsWith('/api/meta')) return respond({ name: 'Misskey Pari', version: '2026.11.1-pari.23', uri: 'https://example.local', description: 'Fast instance', maintainerName: 'Admin', langs: ['zh', 'ja'], disableRegistration: false, emailRequiredForSignup: false, approvalRequiredForSignup: false, enableHcaptcha: false, hcaptchaSiteKey: null, enableMcaptcha: false, mcaptchaSiteKey: null, enableRecaptcha: false, recaptchaSiteKey: null, enableTurnstile: false, turnstileSiteKey: null, enableTestcaptcha: false, features: {}, mediaProxy: '', tosUrl: null, repositoryUrl: null, feedbackUrl: null, defaultDarkTheme: null, defaultLightTheme: null, providesTarball: false, clientOptions: {} });
			if (url.endsWith('/api/stats')) return respond({ notesCount: 1200, originalNotesCount: 900, usersCount: 42, originalUsersCount: 40, reactionsCount: 5000, instances: 15, driveUsageLocal: 1000, driveUsageRemote: 200 });
			if (url.endsWith('/api/federation/show-instance')) return respond({ id: 'fed-1', firstRetrievedAt: '2026-01-01', host: 'remote.example', usersCount: 300, notesCount: 9000, followingCount: 10, followersCount: 20, isNotResponding: false, isSuspended: false, suspensionState: 'none', isBlocked: false, softwareName: 'misskey', softwareVersion: '2026.11', openRegistrations: true, name: 'Remote Social', description: 'Friendly instance', maintainerName: 'Ops', maintainerEmail: null, isSilenced: false, isMediaSilenced: false, iconUrl: null });
			return respond([]);
		});

		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({ initialPath: '/my/lists', autoBootSession: false });

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<ListsView />
					<AntennasView />
					<ClipsView />
					<FavoritesView />
					<FollowRequestsView />
					<DriveView />
					<AnnouncementsView />
					<InstanceInfoView />
					<InstanceInfoView host="remote.example" />
					<OverlayHost overlay={stores.overlay} session={stores.session} />
				</PakkiStoresProvider>,
			);
		});
		await flushAsync();

		expect(container.querySelector('[data-pakki-list-item="list-1"]')?.textContent).toContain('Designers');
		expect(container.querySelector('[data-pakki-antenna-item="ant-1"]')?.textContent).toContain('Pakki Tag');
		expect(container.querySelector('[data-pakki-clip-item="clip-1"]')?.textContent).toContain('Saved UI');
		expect(container.querySelector('[data-pakki-view="favorites"]')?.textContent).toContain('Favorited & list note');
		expect(container.querySelector('[data-pakki-announcement="ann-1"]')?.textContent).toContain('Maintenance Note');
		expect(container.querySelector('[data-pakki-view="about"]')?.textContent).toContain('Misskey Pari');
		expect(container.querySelector('[data-pakki-view="instance-info"]')?.textContent).toContain('Remote Social');

		const acceptBtn = container.querySelector<HTMLButtonElement>('[data-pakki-req-accept="u-req"]')!;
		await act(async () => {
			acceptBtn.click();
		});
		await flushAsync();
		expect(acceptedFollowReq).toBe(true);

		let pickerPromise!: Promise<unknown[] | null>;
		await act(async () => {
			pickerPromise = stores.overlay.openDrivePicker({ multiple: true });
		});
		await flushAsync();
		const picker = window.document.body.querySelector('[data-pakki-drive-picker="true"]')!;
		expect(picker).not.toBeNull();
		const fileTile = picker.querySelector<HTMLElement>('[data-pakki-drive-file="drv-1"]')!;
		await act(async () => {
			fileTile.click();
		});
		const confirmBtn = picker.querySelector<HTMLButtonElement>('[data-pakki-drive-picker-confirm="true"]')!;
		await act(async () => {
			confirmBtn.click();
		});
		const picked = await pickerPromise;
		expect(picked).toHaveLength(1);

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});

	test('SettingsView updates appearance prefs live and navigates fallback links with ?ui=default while preserving pakki ui', async () => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		window.localStorage.setItem('ui', 'pakki');
		writeJson('account', USER_ME);
		vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(JSON.stringify([]), { status: 200 }));

		const fallbacks: string[] = [];
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		const stores = createPakkiAppStores({
			initialPath: '/settings',
			autoBootSession: false,
			onUniversalFallback: (url) => fallbacks.push(url),
		});

		await act(async () => {
			root.render(
				<PakkiStoresProvider stores={stores}>
					<SettingsView />
				</PakkiStoresProvider>,
			);
		});

		const darkInput = container.querySelector<HTMLInputElement>('[data-pakki-pref-dark="true"]')!;
		await act(async () => {
			darkInput.click();
		});
		expect(stores.preferences.getSnapshot().darkMode).toBe(true);

		const slider = container.querySelector<HTMLInputElement>('[data-pakki-pref-fontsize="true"]')!;
		const valSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
		await act(async () => {
			valSetter.call(slider, '8');
			slider.dispatchEvent(new window.Event('input', { bubbles: true }));
			slider.dispatchEvent(new window.Event('change', { bubbles: true }));
		});
		expect(stores.preferences.getSnapshot().fontSize).toBe(8);

		const adminLink = container.querySelector<HTMLAnchorElement>('[data-pakki-fallback-link="/admin"]')!;
		await act(async () => {
			adminLink.click();
		});
		expect(fallbacks).toEqual(['/admin?ui=default']);
		expect(window.localStorage.getItem('ui')).toBe('pakki');

		await act(async () => {
			root.unmount();
		});
		stores.dispose();
	});
});
