/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	PakkiApp,
	isPakkiReactRoute,
	matchPakkiReactRoute,
	pakkiI18n,
	registerPakkiBatch3Routes,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type { PakkiApiRuntime, PakkiChannelConnection } from '../src/core/api-client.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
			id: 'u1',
			username: 'alice',
			name: 'Alice',
			avatarUrl: '/avatar.png',
			followingCount: 1,
			followersCount: 1,
			isAdmin: false,
			isModerator: false,
			chatAvailable: true,
			chatAvailability: 'available',
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
			hasUnreadAnnouncement: false,
			noteEachClipsLimit: 20,
		},
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		noteSearchableScope: 'local',
		notesSearchAvailable: true,
		usersSearchAvailable: true,
		ltlAvailable: true,
		gtlAvailable: true,
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [
			{ key: 'home', label: 'Home', icon: 'ti ti-home' },
			{ key: 'local', label: 'Local', icon: 'ti ti-planet' },
			{ key: 'global', label: 'Global', icon: 'ti ti-whirl' },
		],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: false,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: true,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		realtimeMode: false,
		pollingInterval: 1000 * 60,
		enablePullToRefresh: false,
		enableInfiniteScroll: false,
		enableHorizontalSwipe: false,
		useGroupedNotifications: true,
		useStickyIcons: false,
		chatSendOnEnter: true,
		chatShowSenderName: true,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function createBridge(initial: PakkiSnapshot): { bridge: PakkiBridge; setPath: (fullPath: string) => void } {
	let snapshot = initial;
	const listeners = new Set<() => void>();
	const notify = () => {
		for (const listener of [...listeners]) listener();
	};

	const actions = {
		navigate: vi.fn(),
		goBack: vi.fn(),
		openCompose: vi.fn(),
		publishQuickNote: vi.fn(async () => true),
		uploadFiles: vi.fn(async () => []),
		pickDriveFiles: vi.fn(async () => []),
		switchUserAccount: vi.fn(),
		openAccountMenu: vi.fn(),
		reorderNavItem: vi.fn(),
		reorderDrawerItem: vi.fn(),
		setTimelineSrc: vi.fn(),
		setTimelineFilter: vi.fn(),
		openUrl: vi.fn(),
		openSearch: vi.fn(),
		openInstanceMenu: vi.fn(),
		openThemeToggle: vi.fn(),
		setPakkiFont: vi.fn(),
		setPakkiContrast: vi.fn(),
		openSignin: vi.fn(),
		openSignup: vi.fn(),
		loadTrends: vi.fn(async () => []),
		setPageMetadata: vi.fn(),
		subscribeGlobalEvent: vi.fn(() => () => {}),
		emitGlobalEvent: vi.fn(),
		playSfx: vi.fn(),
		refreshCurrentAccount: vi.fn(),
		markAnnouncementReadLocally: vi.fn(),
		markChatMessagesReadLocally: vi.fn(),
		openAbuseReport: vi.fn(),
		openEmbedCode: vi.fn(),
		openPleaseLogin: vi.fn(),
		openPostWithHashtag: vi.fn(),
		pickUserWithOptions: vi.fn(async () => null),
		getServerContextNote: vi.fn(() => null),
	} as unknown as PakkiBridgeActions;

	return {
		setPath: (fullPath: string) => {
			const clean = fullPath.split('?')[0]?.split('#')[0] ?? '/';
			snapshot = {
				...snapshot,
				fullPath,
				isTimelineRoute: clean === '/' || clean === '/timeline' || clean.startsWith('/timeline/'),
			};
			notify();
		},
		bridge: {
			getSnapshot: () => snapshot,
			subscribe: (listener) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			dispose: () => listeners.clear(),
			actions,
		},
	};
}

async function flushUi(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe('registerPakkiBatch3Routes & PakkiApp cutover', () => {
	let container: HTMLDivElement | null = null;
	let root: Root | null = null;
	let disposeRoutes: (() => void) | null = null;
	let savedI18n: typeof pakkiI18n;

	beforeEach(() => {
		savedI18n = pakkiI18n;
		setPakkiI18n(createTestPakkiI18n());
		const runtime: PakkiApiRuntime = {
			request: (async <T = unknown>(endpoint: string): Promise<T> => {
				if (endpoint === 'notes/show') {
					return {
						id: 'n1',
						createdAt: '2026-12-01T00:00:00.000Z',
						userId: 'u1',
						user: { id: 'u1', name: 'Alice', username: 'alice', host: null },
						text: 'Detail note',
						cw: null,
						visibility: 'public',
						localOnly: false,
						renoteCount: 0,
						repliesCount: 0,
						reactions: {},
						reactionEmojis: {},
						files: [],
						tags: [],
					} as unknown as T;
				}
				return [] as unknown as T;
			}),
			requestGet: (async <T = unknown>(): Promise<T> => [] as unknown as T),
			connectChannel: (): PakkiChannelConnection => ({
				on: () => {},
				off: () => {},
				send: () => {},
				dispose: () => {},
			}),
			subscribeNote: () => () => {},
			sendStream: () => {},
		};
		setPakkiApiRuntime(runtime);
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
	});

	afterEach(async () => {
		disposeRoutes?.();
		disposeRoutes = null;
		if (root) {
			await act(async () => {
				root!.unmount();
			});
			root = null;
		}
		container?.remove();
		container = null;
		resetPakkiApiRuntime();
		setPakkiI18n(savedI18n);
	});

	it('respects signed-in and chatAvailability route guards cleanly and cleans up on dispose', () => {
		let signedIn = false;
		let chatAvailability: 'available' | 'readonly' | 'unavailable' = 'available';
		disposeRoutes = registerPakkiBatch3Routes({
			isSignedIn: () => signedIn,
			getChatAvailability: () => chatAvailability,
		});

		expect(isPakkiReactRoute('/')).toBe(false);
		expect(isPakkiReactRoute('/my/notifications')).toBe(false);
		expect(isPakkiReactRoute('/chat')).toBe(false);
		expect(isPakkiReactRoute('/chat/user/u2')).toBe(false);
		expect(isPakkiReactRoute('/timeline')).toBe(true);
		expect(isPakkiReactRoute('/notes/n1/renotes')).toBe(true);
		expect(isPakkiReactRoute('/explore#users')).toBe(true);
		expect(isPakkiReactRoute('/search?q=misskey&tab=user')).toBe(true);
		expect(isPakkiReactRoute('/tags/misskey%2Bdev')).toBe(true);
		expect(isPakkiReactRoute('/announcements')).toBe(true);
		expect(isPakkiReactRoute('/announcements/a1')).toBe(true);
		expect(isPakkiReactRoute('/admin/announcements')).toBe(false);

		signedIn = true;
		expect(isPakkiReactRoute('/')).toBe(true);
		expect(isPakkiReactRoute('/my/notifications')).toBe(true);
		expect(isPakkiReactRoute('/chat')).toBe(true);
		expect(isPakkiReactRoute('/chat/user/u2')).toBe(true);
		expect(isPakkiReactRoute('/chat/direct/u2,u3')).toBe(true);
		expect(isPakkiReactRoute('/chat/room/r1')).toBe(true);
		expect(isPakkiReactRoute('/chat/messages/m1')).toBe(true);

		chatAvailability = 'unavailable';
		expect(isPakkiReactRoute('/chat/room/r1')).toBe(false);
		expect(isPakkiReactRoute('/chat/messages/m1')).toBe(false);
		expect(isPakkiReactRoute('/chat/direct/u2')).toBe(true);

		const exploreMatch = matchPakkiReactRoute('/explore#roles');
		expect(exploreMatch?.context.hash).toBe('roles');

		disposeRoutes();
		disposeRoutes = null;
		expect(isPakkiReactRoute('/')).toBe(false);
		expect(isPakkiReactRoute('/notes/n1')).toBe(false);
		expect(isPakkiReactRoute('/explore')).toBe(false);
	});

	it('mounts React routes across all 5 Batch 3 groups inside PakkiApp and hides Vue page slot', async () => {
		disposeRoutes = registerPakkiBatch3Routes({
			isSignedIn: () => true,
			getChatAvailability: () => 'available',
		});

		const { bridge, setPath } = createBridge(createSnapshot({ fullPath: '/' }));
		root = createRoot(container!);
		await act(async () => {
			root!.render(
				createElement(PakkiApp, {
					bridge,
					onSlotsReady: () => {},
				}),
			);
		});
		await flushUi();

		expect(container!.querySelector('[data-pakki-react-route]')).not.toBeNull();
		const vueSlot = container!.querySelector('#pakki-page-slot') as HTMLElement | null;
		expect(vueSlot?.style.display).toBe('none');

		const paths = [
			'/notes/n1',
			'/my/notifications',
			'/chat',
			'/chat/user/u2',
			'/explore',
			'/search?q=misskey',
			'/tags/misskey',
			'/announcements',
		];

		for (const nextPath of paths) {
			act(() => {
				setPath(nextPath);
			});
			await flushUi();
			const reactSlot = container!.querySelector('[data-pakki-react-route]');
			expect(reactSlot).not.toBeNull();
			expect(reactSlot!.children.length).toBeGreaterThan(0);
		}
	});
});
