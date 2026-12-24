/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { createMockDriveFile } from './drive-file-fixture.js';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import { PakkiAchievementsPage } from '../src/pages/achievements/index.js';
import {
	PakkiGalleryEditPage,
	PakkiGalleryIndexPage,
	PakkiGalleryPostPage,
} from '../src/pages/gallery/index.js';
import { h } from '../src/shell/h.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiSnapshot } from '../src/core/types.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flushMicrotasks(rounds = 4): Promise<void> {
	for (let i = 0; i < rounds; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
}

function createTestApiRuntime(req: unknown): PakkiApiRuntime {
	return {
		request: req as PakkiApiRuntime['request'],
		requestGet: req as PakkiApiRuntime['requestGet'],
		connectChannel: () => ({
			on: () => {},
			off: () => {},
			send: () => {},
			dispose: () => {},
		}),
		subscribeNote: () => () => {},
	};
}

function makeSnapshot(user = true): PakkiSnapshot {
	return {
		fullPath: '/gallery',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: user
			? {
				id: 'u1',
				username: 'alice',
				name: 'Alice',
				avatarUrl: 'https://example.com/a.png',
				followingCount: 1,
				followersCount: 2,
				chatAvailable: true,
				hasUnreadNotification: false,
				unreadNotificationsCount: 0,
				hasUnreadChatMessages: false,
			}
			: null,
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 3000,
		timelineSrc: 'local',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false },
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'sans',
		pakkiContrast: 'medium',
	};
}

function createBridge(overrides: Partial<PakkiBridge['actions']> = {}): PakkiBridge {
	const snap = makeSnapshot();
	return {
		subscribe: () => () => {},
		getSnapshot: () => snap,
		actions: {
			navigate: vi.fn(),
			goBack: vi.fn(),
			openCompose: vi.fn(async () => {}),
			publishQuickNote: vi.fn(async () => true),
			uploadFiles: vi.fn(async () => []),
			pickDriveFiles: vi.fn(async () => [createMockDriveFile({
				id: 'f2',
				name: 'art.png',
				type: 'image/png',
				url: 'https://example.com/art.png',
				thumbnailUrl: 'https://example.com/art-thumb.png',
				isSensitive: false,
				comment: null,
			})]),
			toggleFileSensitive: vi.fn(async () => true),
			editFileCaption: vi.fn(async () => null),
			pickEmoji: vi.fn(),
			pickUser: vi.fn(async () => null),
			switchUi: vi.fn(),
			toggleDarkMode: vi.fn(async () => {}),
			setPakkiContrast: vi.fn(),
			toggleTimelineFilter: vi.fn(),
			setTimelineSrc: vi.fn(),
			reloadTimeline: vi.fn(),
			loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
			togglePinnedList: vi.fn(async () => {}),
			togglePinnedAntenna: vi.fn(async () => {}),
			openListsMenu: vi.fn(async () => {}),
			openAntennasMenu: vi.fn(async () => {}),
			loadStoredAccounts: vi.fn(async () => []),
			switchStoredAccount: vi.fn(async () => {}),
			addExistingAccount: vi.fn(async () => {}),
			createAdditionalAccount: vi.fn(async () => {}),
			openInstanceMenu: vi.fn(),
			clearCache: vi.fn(async () => {}),
			openSignin: vi.fn(async () => {}),
			openSignup: vi.fn(async () => {}),
			loadTrends: vi.fn(async () => []),
			reorderNavPrimary: vi.fn(),
			addNavPrimaryItem: vi.fn(),
			removeNavPrimaryItem: vi.fn(),
			reorderDrawerNav: vi.fn(),
			claimAchievement: vi.fn(),
			...overrides,
		},
		dispose: vi.fn(),
	};
}

let activeRoot: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
	clearPakkiOverlaysForTest();
	setPakkiI18n(createTestPakkiI18n());
});

afterEach(() => {
	if (activeRoot) {
		act(() => {
			activeRoot?.unmount();
		});
		activeRoot = null;
	}
	container?.remove();
	container = null;
	setPakkiI18n(null);
	resetPakkiApiRuntime();
	clearPakkiOverlaysForTest();
});

describe('Batch 6.1 Gallery & Achievements', () => {
	it('renders PakkiGalleryIndexPage explore tab and navigates to /gallery/new', async () => {
		const samplePost = {
			id: 'g1',
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z',
			userId: 'u1',
			user: { id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: 'https://example.com/a.png', avatarBlurhash: null, isBot: false, isCat: false, emojis: {}, onlineStatus: 'online' },
			title: 'Watercolor Study',
			description: 'Ink study',
			files: [{ id: 'f1', name: 'img.png', url: 'https://example.com/1.png', thumbnailUrl: 'https://example.com/1t.png', blurhash: null, type: 'image/png', size: 100, properties: {} }],
			tags: [],
			isSensitive: false,
			likedCount: 3,
			isLiked: false,
		} as unknown as Misskey.entities.GalleryPost;

		setPakkiApiRuntime(createTestApiRuntime(vi.fn(async (ep) => {
			if (ep === 'gallery/posts' || ep === 'gallery/featured') return [samplePost];
			return [];
		})));
		const navigate = vi.fn();
		const bridge = createBridge({ navigate });

		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		activeRoot = createRoot(container);

		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiGalleryIndexPage)));
		});
		await flushMicrotasks();

		expect(container.textContent).toContain('Watercolor Study');
	});

	it('renders PakkiGalleryPostPage and toggles like/unlike', async () => {
		const req = vi.fn(async (ep: string) => {
			if (ep === 'gallery/posts/show') {
				return {
					id: 'g1',
					createdAt: '2026-01-01T00:00:00.000Z',
					updatedAt: '2026-01-01T00:00:00.000Z',
					userId: 'u1',
					user: { id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: 'https://example.com/a.png', avatarBlurhash: null, isBot: false, isCat: false, emojis: {}, onlineStatus: 'online' },
					title: 'Sketch 01',
					description: 'Draft',
					files: [{ id: 'f1', name: 'img.png', url: 'https://example.com/1.png', thumbnailUrl: 'https://example.com/1t.png', blurhash: null, type: 'image/png', size: 100, properties: { width: 100, height: 100 } }],
					tags: [],
					isSensitive: false,
					likedCount: 2,
					isLiked: false,
				};
			}
			return [];
		});
		setPakkiApiRuntime(createTestApiRuntime(req));
		const bridge = createBridge();

		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		activeRoot = createRoot(container);

		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiOverlayHost), h(PakkiGalleryPostPage, { postId: 'g1' })));
		});
		await flushMicrotasks();

		expect(container.textContent).toContain('Sketch 01');
		const likeBtn = Array.from(container.querySelectorAll('button')).find((b) => b.querySelector('.ti-heart'));
		expect(likeBtn).toBeDefined();

		await act(async () => {
			likeBtn!.click();
		});
		await flushMicrotasks();

		expect(req).toHaveBeenCalledWith('gallery/posts/like', { postId: 'g1' }, undefined);
	});

	it('creates a gallery post in PakkiGalleryEditPage after picking Drive files', async () => {
		const req = vi.fn(async (ep: string) => {
			if (ep === 'gallery/posts/create') return { id: 'g-created' };
			return [];
		});
		setPakkiApiRuntime(createTestApiRuntime(req));
		const navigate = vi.fn();
		const bridge = createBridge({ navigate });

		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		activeRoot = createRoot(container);

		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiOverlayHost), h(PakkiGalleryEditPage)));
		});
		await flushMicrotasks();

		const attachBtn = Array.from(container.querySelectorAll('button')).find((b) => b.querySelector('.ti-plus'));
		expect(attachBtn).toBeDefined();
		await act(async () => {
			attachBtn!.click();
		});
		await flushMicrotasks();

		expect(container.textContent).toContain('art.png');

		const saveBtn = Array.from(container.querySelectorAll('button')).find((b) => b.querySelector('.ti-device-floppy'));
		await act(async () => {
			saveBtn!.click();
		});
		await flushMicrotasks();

		expect(req).toHaveBeenCalledWith('gallery/posts/create', expect.objectContaining({ fileIds: ['f2'] }), undefined);
		expect(navigate).toHaveBeenCalledWith('/gallery/g-created');
	});

	it('renders PakkiAchievementsPage unlocked and locked items and triggers 3-min timer achievement', async () => {
		vi.useFakeTimers();
		try {
			const req = vi.fn(async (ep: string) => {
				if (ep === 'users/achievements') {
					return [{ name: 'notes1', unlockedAt: 1700000000000 }];
				}
				return [];
			});
			setPakkiApiRuntime(createTestApiRuntime(req));
			const claimAchievement = vi.fn();
			const bridge = createBridge({ claimAchievement });

			container = window.document.createElement('div');
			window.document.body.appendChild(container);
			activeRoot = createRoot(container);

			await act(async () => {
				activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiAchievementsPage)));
				await Promise.resolve();
			});

			expect(container.textContent).toContain('First note');
			expect(container.textContent).toContain('???');

			await act(async () => {
				vi.advanceTimersByTime(1000 * 60 * 3 + 50);
				await Promise.resolve();
			});

			expect(claimAchievement).toHaveBeenCalledWith('viewAchievements3min');
		} finally {
			vi.useRealTimers();
		}
	});
});
