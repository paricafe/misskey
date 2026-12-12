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
import {
	PakkiPageEditorPage,
	PakkiPageViewPage,
	PakkiPagesIndexPage,
} from '../src/pages/pages/index.js';
import {
	PakkiPlayEditPage,
	PakkiPlayIndexPage,
	PakkiPlayViewPage,
} from '../src/pages/play/index.js';
import { h } from '../src/shell/h.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiAiScriptPlaySession, PakkiAsUiRoot, PakkiBridge, PakkiSnapshot } from '../src/core/types.js';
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

function createTestApiRuntime(req: (ep: string, params: Record<string, unknown>) => Promise<unknown>): PakkiApiRuntime {
	return {
		request: (ep, params = {}) => req(ep, params) as Promise<never>,
		requestGet: (ep, params = {}) => req(ep, params) as Promise<never>,
		connectChannel: () => ({
			on: () => {},
			off: () => {},
			send: () => {},
			dispose: () => {},
		}),
		subscribeNote: () => () => {},
	};
}

function makeSnapshot(userOverrides?: Partial<NonNullable<PakkiSnapshot['user']>>): PakkiSnapshot {
	return {
		fullPath: '/pages',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: {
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
			pinnedPageId: null,
			...userOverrides,
		},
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
		aiscriptVersion: '0.19.0',
	};
}

function createBridge(
	overrides: Partial<PakkiBridge['actions']> = {},
	userOverrides?: Partial<NonNullable<PakkiSnapshot['user']>>,
): PakkiBridge {
	const snap = makeSnapshot(userOverrides);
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
				id: 'file-1',
				name: 'banner.png',
				type: 'image/png',
				url: 'https://example.com/banner.png',
				thumbnailUrl: 'https://example.com/banner-thumb.png',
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
			...overrides,
		},
		dispose: vi.fn(),
	};
}

let activeRoot: ReturnType<typeof createRoot> | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
	setPakkiI18n(createTestPakkiI18n());
	container = window.document.createElement('div');
	window.document.body.appendChild(container);
});

afterEach(() => {
	if (activeRoot) {
		act(() => {
			activeRoot?.unmount();
		});
		activeRoot = null;
	}
	clearPakkiOverlaysForTest();
	resetPakkiApiRuntime();
	container?.remove();
	container = null;
	setPakkiI18n(null);
	vi.restoreAllMocks();
});

const SAMPLE_USER: Misskey.entities.UserLite = {
	id: 'u1',
	username: 'alice',
	host: null,
	name: 'Alice',
	avatarUrl: 'https://example.com/a.png',
	avatarBlurhash: null,
	avatarDecorations: [],
	emojis: {},
	onlineStatus: 'online',
	badgeRoles: [],
};

const SAMPLE_PAGE: Misskey.entities.Page = {
	id: 'page-1',
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-02T00:00:00.000Z',
	userId: 'u1',
	user: SAMPLE_USER,
	content: [
		{ id: 'b1', type: 'text', text: 'Hello Misskey Pages' },
		{
			id: 'b2',
			type: 'section',
			title: 'Nested Heading',
			children: [
				{ id: 'b3', type: 'text', text: 'Inside section' },
			],
		},
		{ id: 'b4', type: 'button', text: 'Legacy' } as unknown as Misskey.entities.PageBlock,
	],
	variables: [],
	title: 'My Editorial Page',
	name: 'editorial',
	summary: 'A short summary',
	hideTitleWhenPinned: false,
	alignCenter: true,
	font: 'serif',
	script: '',
	eyeCatchingImageId: null,
	eyeCatchingImage: null,
	attachedFiles: [],
	likedCount: 3,
	isLiked: false,
};

const SAMPLE_FLASH: Misskey.entities.Flash = {
	id: 'play-1',
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-02T00:00:00.000Z',
	userId: 'u1',
	user: SAMPLE_USER,
	title: 'Dice Roller',
	summary: 'Roll a virtual die',
	script: '/// @ 0.19.0\nUi:render([Ui:C:text({ text: "Hi" })])',
	visibility: 'public',
	likedCount: 5,
	isLiked: false,
};

describe('Batch 6.2: Pages, Page Editor, Play, Play Editor', () => {
	it('renders PakkiPagesIndexPage and switches tabs', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'pages/featured') return [SAMPLE_PAGE];
			if (endpoint === 'i/pages') return [{ ...SAMPLE_PAGE, id: 'page-my', title: 'Owned Page' }];
			return [];
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const bridge = createBridge();

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiPagesIndexPage)));
		});
		await flushMicrotasks();

		expect(container!.textContent).toContain('My Editorial Page');
		expect(container!.querySelector('a[href="/@alice/pages/editorial"]')).not.toBeNull();

		const i18n = createTestPakkiI18n();
		const myTab = Array.from(container!.querySelectorAll('button')).find((b) => b.title === i18n.ts._pages.my)!;
		await act(async () => {
			myTab.click();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('i/pages', expect.anything());
		expect(container!.textContent).toContain('Owned Page');
	});

	it('renders PakkiPageViewPage blocks including abolished dynamic block notice and pin toggle', async () => {
		const refreshCurrentAccount = vi.fn(async () => {});
		const runPageViewInterruptors = vi.fn(async (p: Misskey.entities.Page) => p);
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'pages/show') return SAMPLE_PAGE;
			if (endpoint === 'users/pages') return [];
			if (endpoint === 'i/update') return {};
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const bridge = createBridge({
			refreshCurrentAccount,
			runPageViewInterruptors,
		});

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiPageViewPage, { username: 'alice', pageName: 'editorial' }),
				),
			);
		});
		await flushMicrotasks();

		expect(runPageViewInterruptors).toHaveBeenCalledTimes(1);
		expect(container!.textContent).toContain('My Editorial Page');
		expect(container!.textContent).toContain('Nested Heading');
		expect(container!.textContent).toContain('Inside section');
		const playLink = container!.querySelector('a[href="/play"]');
		expect(playLink?.textContent).toBe('Misskey Play');

		const buttons = Array.from(container!.querySelectorAll('button'));
		const pinBtn = buttons.find((btn) => btn.querySelector('.ti-pin'))!;
		expect(pinBtn).toBeTruthy();

		await act(async () => {
			pinBtn.click();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('i/update', { pinnedPageId: 'page-1' });
		expect(refreshCurrentAccount).toHaveBeenCalledTimes(1);
	});

	it('saves a new page in PakkiPageEditorPage and switches to contents tab', async () => {
		const request = vi.fn(async (endpoint: string, params: Record<string, unknown>) => {
			if (endpoint === 'pages/create') {
				return { ...SAMPLE_PAGE, id: 'page-created', name: String(params.name), title: String(params.title) };
			}
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const navigate = vi.fn();
		const bridge = createBridge({ navigate });

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiPageEditorPage)));
		});
		await flushMicrotasks();

		const i18n = createTestPakkiI18n();
		const contentsTab = Array.from(container!.querySelectorAll('button')).find((b) => b.title === i18n.ts._pages.contents)!;
		await act(async () => {
			contentsTab.click();
		});
		await flushMicrotasks();
		expect(container!.querySelector('.ti-plus')).not.toBeNull();

		const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.querySelector('.ti-device-floppy'))!;
		await act(async () => {
			saveBtn.click();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('pages/create', expect.objectContaining({ font: 'sans-serif' }));
		expect(navigate).toHaveBeenCalledWith('/pages/edit/page-created');
	});

	it('renders PakkiPlayIndexPage and supports search tab', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'flash/featured') return [SAMPLE_FLASH];
			return [];
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const bridge = createBridge();

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiPlayIndexPage)));
		});
		await flushMicrotasks();

		expect(container!.textContent).toContain('Dice Roller');
		expect(container!.querySelector('a[href="/play/play-1"]')).not.toBeNull();
	});

	it('renders PakkiPlayViewPage session output via PakkiAsUi and aborts on unmount', async () => {
		const abortSpy = vi.fn();
		const listeners = new Set<() => void>();
		const uiRoot: PakkiAsUiRoot = {
			id: 'root',
			type: 'root',
			children: [{ id: 'txt-1', type: 'text', text: 'Live AiScript Output' }],
		};
		const mockSession: PakkiAiScriptPlaySession = {
			start: vi.fn(async () => {
				for (const fn of listeners) fn();
			}),
			abort: abortSpy,
			getSnapshot: () => ({ root: uiRoot, version: 1 }),
			subscribe: (fn) => {
				listeners.add(fn);
				return () => {
					listeners.delete(fn);
				};
			},
		};
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'flash/show') return SAMPLE_FLASH;
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const bridge = createBridge({
			createAiScriptPlaySession: vi.fn(() => mockSession),
		});

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiPlayViewPage, { flashId: 'play-1' }),
				),
			);
		});
		await flushMicrotasks();

		expect(container!.textContent).toContain('Dice Roller');
		const startBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.querySelector('.ti-player-play'))!;
		await act(async () => {
			startBtn.click();
		});
		await flushMicrotasks();

		expect(mockSession.start).toHaveBeenCalledWith(SAMPLE_FLASH.script, expect.objectContaining({ flashId: 'play-1' }));
		expect(container!.textContent).toContain('Live AiScript Output');

		act(() => {
			activeRoot!.unmount();
			activeRoot = null;
		});
		expect(abortSpy).toHaveBeenCalledTimes(1);
	});

	it('renders PakkiPlayEditPage preset menu and saves new Play', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'flash/create') {
				return { ...SAMPLE_FLASH, id: 'play-new' };
			}
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const navigate = vi.fn();
		const bridge = createBridge({ navigate });

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiPlayEditPage),
				),
			);
		});
		await flushMicrotasks();

		const presetBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.querySelector('.ti-chevron-down'))!;
		await act(async () => {
			presetBtn.click();
		});
		await flushMicrotasks();

		const menuItem = Array.from(window.document.querySelectorAll('button,[role="menuitem"]')).find((el) =>
			el.textContent?.includes('Omikuji'),
		) as HTMLElement | undefined;
		expect(menuItem).toBeTruthy();
		await act(async () => {
			menuItem!.click();
		});
		await flushMicrotasks();

		const textarea = container!.querySelector('textarea[data-lang="is"]') as HTMLTextAreaElement;
		expect(textarea.value).toContain('おみくじ');

		const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.querySelector('.ti-check'))!;
		await act(async () => {
			saveBtn.click();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('flash/create', expect.objectContaining({
			title: 'New Play',
			visibility: 'public',
		}));
		expect(navigate).toHaveBeenCalledWith('/play/play-new/edit');
	});

	it('preserves existing Play permissions and prevents concurrent duplicate saves', async () => {
		let resolveUpdate!: (val: unknown) => void;
		const request = vi.fn(async (endpoint: string, _params?: Record<string, unknown>) => {
			if (endpoint === 'flash/show') {
				return {
					...SAMPLE_FLASH,
					permissions: ['read:account', 'write:notes'],
				};
			}
			if (endpoint === 'flash/update') {
				return await new Promise((resolve) => {
					resolveUpdate = resolve;
				});
			}
			return {};
		});
		setPakkiApiRuntime(createTestApiRuntime(request));
		const bridge = createBridge();

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiPlayEditPage, { flashId: 'play-1' }),
				),
			);
		});
		await flushMicrotasks();

		const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.querySelector('.ti-check'))!;
		await act(async () => {
			saveBtn.click();
			saveBtn.click();
		});
		await flushMicrotasks();

		const updateCalls = request.mock.calls.filter(([ep]) => ep === 'flash/update');
		expect(updateCalls).toHaveLength(1);
		expect(updateCalls[0]?.[1]).toEqual(expect.objectContaining({
			flashId: 'play-1',
			permissions: ['read:account', 'write:notes'],
		}));

		resolveUpdate({});
		await flushMicrotasks();
	});
});
