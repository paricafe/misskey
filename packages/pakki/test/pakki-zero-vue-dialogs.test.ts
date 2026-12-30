/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	PakkiAbuseReportDialog,
	PakkiAuthenticateDialog,
	PakkiEmbedCodeDialog,
	PakkiGlobalChrome,
	PakkiHostProvider,
	PakkiImageFrameEditorDialog,
	PakkiNotFoundPage,
	PakkiOverlayHost,
	PakkiPageWindowDialog,
	clearPakkiOverlaysForTest,
	clearPakkiReactRoutes,
	getPakkiEmbedCode,
	interpolateImageFrameText,
	pakkiOpenAuthenticateDialog,
	pakkiOpenPageWindow,
	registerPakkiNotFoundRoute,
	registerPakkiReactRoute,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';

function createMockBridge(fullPath = '/'): { bridge: PakkiBridge; actions: PakkiBridgeActions } {
	const actions = {
		navigate: vi.fn(),
		goBack: vi.fn(),
		openCompose: vi.fn().mockResolvedValue(undefined),
		publishQuickNote: vi.fn().mockResolvedValue(true),
		uploadFiles: vi.fn().mockResolvedValue([]),
		pickDriveFiles: vi.fn().mockResolvedValue([]),
		toggleFileSensitive: vi.fn().mockResolvedValue(true),
		editFileCaption: vi.fn().mockResolvedValue(null),
		pickEmoji: vi.fn(),
		pickUser: vi.fn().mockResolvedValue(null),
		switchUi: vi.fn(),
		toggleDarkMode: vi.fn().mockResolvedValue(undefined),
		setPakkiContrast: vi.fn(),
		toggleTimelineFilter: vi.fn(),
		setTimelineSrc: vi.fn(),
		reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn().mockResolvedValue({ pinnedLists: [], pinnedAntennas: [] }),
		togglePinnedList: vi.fn().mockResolvedValue(undefined),
		togglePinnedAntenna: vi.fn().mockResolvedValue(undefined),
		openListsMenu: vi.fn().mockResolvedValue(undefined),
		openAntennasMenu: vi.fn().mockResolvedValue(undefined),
		loadStoredAccounts: vi.fn().mockResolvedValue([]),
		switchStoredAccount: vi.fn().mockResolvedValue(undefined),
		addExistingAccount: vi.fn().mockResolvedValue(undefined),
		createAdditionalAccount: vi.fn().mockResolvedValue(undefined),
		openInstanceMenu: vi.fn(),
		clearCache: vi.fn().mockResolvedValue(undefined),
		openSignin: vi.fn().mockResolvedValue(undefined),
		openSignup: vi.fn().mockResolvedValue(undefined),
		loadTrends: vi.fn().mockResolvedValue([]),
		reorderNavPrimary: vi.fn(),
		addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(),
		reorderDrawerNav: vi.fn(),
	} satisfies PakkiBridgeActions;

	const snapshot = {
		fullPath,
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
			avatarUrl: '/avatar.png',
			followingCount: 1,
			followersCount: 2,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Misskey',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
		noteSearchableScope: 'local',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: true,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		realtimeMode: true,
		enablePullToRefresh: true,
		enableInfiniteScroll: true,
		enableHorizontalSwipe: true,
		useGroupedNotifications: true,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
	} satisfies PakkiSnapshot;

	return {
		actions,
		bridge: {
			subscribe: () => () => {},
			getSnapshot: () => snapshot,
			actions,
			dispose: () => {},
		},
	};
}

describe('pakki Phase 1 zero-Vue overlays, 404 route & global chrome', () => {
	let container: HTMLDivElement;
	let root: ReturnType<typeof createRoot>;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		clearPakkiReactRoutes();
		clearPakkiOverlaysForTest();
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		clearPakkiOverlaysForTest();
		clearPakkiReactRoutes();
		setPakkiApiRuntime(null);
		vi.restoreAllMocks();
	});

	it('submits password in PakkiAuthenticateDialog via PakkiOverlayHost', async () => {
		await act(async () => {
			root.render(createElement(PakkiOverlayHost));
		});

		const authPromise = pakkiOpenAuthenticateDialog({ twoFactorEnabled: false });
		await act(async () => {});

		const dialog = window.document.querySelector('[data-pakki-auth-dialog="true"]');
		expect(dialog).not.toBeNull();
		const pwdInput = dialog?.querySelector<HTMLInputElement>('input[type="password"]');
		expect(pwdInput).not.toBeNull();

		await act(async () => {
			if (pwdInput) {
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
				setter?.call(pwdInput, 'hunter2');
				pwdInput.dispatchEvent(new Event('input', { bubbles: true }));
			}
		});

		const form = dialog?.querySelector('form');
		await act(async () => {
			form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		});

		const result = await authPromise;
		expect(result).toEqual({ canceled: false, password: 'hunter2', token: null });
	});

	it('sends abuse report via PakkiAbuseReportDialog', async () => {
		const request = vi.fn().mockResolvedValue(undefined);
		setPakkiApiRuntime({
			request,
			requestGet: vi.fn(),
			connectChannel: vi.fn() as never,
			subscribeNote: vi.fn(() => () => {}),
		});

		await act(async () => {
			root.render(
				createElement(PakkiAbuseReportDialog, {
					user: {
						id: 'target-1',
						username: 'spammer',
						host: 'evil.example',
						name: 'Spammer',
						avatarUrl: '/a.png',
						avatarBlurhash: null,
						avatarDecorations: [],
						emojis: {},
						onlineStatus: 'offline',
						badgeRoles: [],
					},
					initialComment: 'spam note',
				}),
			);
		});

		const btn = Array.from(window.document.querySelectorAll('button')).find((b) =>
			b.textContent?.includes('send') || b.textContent?.includes('Send'),
		);
		expect(btn).toBeTruthy();

		await act(async () => {
			btn?.click();
		});

		expect(request).toHaveBeenCalledWith(
			'users/report-abuse',
			{ userId: 'target-1', comment: 'spam note' },
			undefined,
		);
	});

	it('generates embed code in PakkiEmbedCodeDialog and getPakkiEmbedCode', () => {
		const code = getPakkiEmbedCode('/embed/notes/n1', { rounded: false, border: true, colorMode: 'dark' });
		expect(code).toContain('/embed/notes/n1?');
		expect(code).toContain('rounded=false');
		expect(code).toContain('colorMode=dark');
		expect(code).toContain('/embed.js');

		expect(
			interpolateImageFrameText('{filename_without_ext} {camera_mm}mm f/{camera_f}', {
				filename: 'sunset.jpg',
				exif: null,
			}),
		).toBe('sunset 123mm f/1.23');
	});

	it('renders EmbedCodeDialog controls cleanly', async () => {
		await act(async () => {
			root.render(createElement(PakkiEmbedCodeDialog, { entity: 'notes', id: 'n1' }));
		});
		expect(window.document.querySelector('[data-pakki-embed-dialog="n1"]')).not.toBeNull();
	});

	it('renders PakkiPageWindowDialog matched route and expands to main view', async () => {
		const { bridge, actions } = createMockBridge('/');
		registerPakkiReactRoute({
			id: 'test-sample-route',
			match: (p) => (p === '/sample' ? {} : null),
			render: () => createElement('div', { 'data-testid': 'sample-inner' }, 'Inside window'),
		});

		await act(async () => {
			root.render(
				createElement(
					PakkiHostProvider,
					{ bridge },
					createElement(PakkiOverlayHost),
					createElement(PakkiPageWindowDialog, { initialPath: '/sample' }),
				),
			);
		});

		expect(window.document.querySelector('[data-testid="sample-inner"]')?.textContent).toBe('Inside window');
		const openBtn = Array.from(window.document.querySelectorAll('button')).find((b) =>
			b.textContent?.includes('Open in window') || b.textContent?.includes('openInWindow'),
		);
		await act(async () => {
			openBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/sample');

		const handle = pakkiOpenPageWindow('/sample');
		await act(async () => {});
		handle.dispose();
	});

	it('renders PakkiNotFoundPage catch-all route and navigates home', async () => {
		const { bridge, actions } = createMockBridge('/non-existent');
		const disposeNotFound = registerPakkiNotFoundRoute();

		await act(async () => {
			root.render(
				createElement(PakkiHostProvider, { bridge }, createElement(PakkiNotFoundPage, {})),
			);
		});

		const el = container.querySelector('[data-pakki-page="not-found"]');
		expect(el).not.toBeNull();
		const homeBtn = container.querySelector<HTMLButtonElement>('[data-testid="not-found-home"]');
		await act(async () => {
			homeBtn?.click();
		});
		expect(actions.navigate).toHaveBeenCalledWith('/');
		disposeNotFound();
	});

	it('handles PakkiGlobalChrome hotkeys and status tickers', async () => {
		const { bridge, actions } = createMockBridge('/');
		const exitSafeMode = vi.fn();
		await act(async () => {
			root.render(
				createElement(
					PakkiHostProvider,
					{ bridge },
					createElement(PakkiGlobalChrome, {
						isDevBuild: true,
						isBot: true,
						isSafeMode: true,
						streamDisconnected: true,
						onExitSafeMode: exitSafeMode,
						notifications: [{ id: 'n1', title: 'Hi', body: 'New mention' }],
						notificationPosition: 'rightTop',
					}),
				),
			);
		});

		expect(container.textContent).toContain('DEV BUILD');
		expect(window.document.body.textContent).toContain('New mention');

		await act(async () => {
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p' }));
			window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd' }));
		});
		expect(actions.openCompose).toHaveBeenCalledOnce();
		expect(actions.toggleDarkMode).toHaveBeenCalledOnce();

		const turnOffBtn = Array.from(container.querySelectorAll('button')).find((b) =>
			b.textContent?.includes('turnItOff') || b.textContent?.includes('关闭') || b.textContent?.includes('Turn it off'),
		);
		await act(async () => {
			turnOffBtn?.click();
		});
		expect(exitSafeMode).toHaveBeenCalledOnce();
	});

	it('exposes PakkiAuthenticateDialog function', () => {
		expect(PakkiAuthenticateDialog).toBeTypeOf('function');
	});

	it('passes parsed EXIF tags from provided photo to PakkiImageFrameEditorDialog preview', async () => {
		const fillTexts: string[] = [];
		const originalCreateImageBitmap = globalThis.createImageBitmap;
		globalThis.createImageBitmap = vi.fn(async () => ({
			width: 800,
			height: 600,
			close: vi.fn(),
		} as unknown as ImageBitmap));
		const getContextSpy = vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockImplementation((contextId: string) => {
			if (contextId !== '2d') return null;
			return {
				drawImage: vi.fn(),
				fillRect: vi.fn(),
				fillText: (text: string) => { fillTexts.push(text); },
				save: vi.fn(),
				restore: vi.fn(),
				beginPath: vi.fn(),
				roundRect: vi.fn(),
				clip: vi.fn(),
			} as unknown as CanvasRenderingContext2D;
		});

		const encoder = new TextEncoder();
		const model = encoder.encode('PariPreviewCam\0');
		const tiff = new Uint8Array(8 + 2 + 12 + 4 + model.length);
		tiff[0] = 0x49;
		tiff[1] = 0x49;
		const tv = new DataView(tiff.buffer);
		tv.setUint16(2, 0x002a, true);
		tv.setUint32(4, 8, true);
		tv.setUint16(8, 1, true);
		tv.setUint16(10, 0x0110, true);
		tv.setUint16(12, 2, true);
		tv.setUint32(14, model.length, true);
		tv.setUint32(18, 26, true);
		tiff.set(model, 26);

		const exifPrefix = encoder.encode('Exif\0\0');
		const segLen = 2 + exifPrefix.length + tiff.length;
		const jpeg = new Uint8Array(2 + 2 + segLen + 2);
		jpeg[0] = 0xff;
		jpeg[1] = 0xd8;
		jpeg[2] = 0xff;
		jpeg[3] = 0xe1;
		jpeg[4] = (segLen >> 8) & 0xff;
		jpeg[5] = segLen & 0xff;
		jpeg.set(exifPrefix, 6);
		jpeg.set(tiff, 6 + exifPrefix.length);
		jpeg[jpeg.length - 2] = 0xff;
		jpeg[jpeg.length - 1] = 0xda;

		const photo = new File([jpeg], 'preview.jpg', { type: 'image/jpeg' });
		try {
			await act(async () => {
				root.render(
					createElement(PakkiImageFrameEditorDialog, {
						image: photo,
						imageFilename: 'preview.jpg',
						params: {
							borderThickness: 0.05,
							borderRadius: 0,
							labelTop: { enabled: false, scale: 1, padding: 0.1, textBig: '', textSmall: '', centered: false, withQrCode: false },
							labelBottom: { enabled: true, scale: 1, padding: 0.1, textBig: '{camera_model}', textSmall: '{camera_mm}', centered: false, withQrCode: false },
							bgColor: [1, 1, 1],
							fgColor: [0, 0, 0],
							font: 'sans-serif',
						},
					}),
				);
			});
			await vi.waitFor(() => {
				expect(fillTexts).toContain('PariPreviewCam');
			});
			expect(fillTexts).not.toContain('Example camera');
			expect(fillTexts).not.toContain('123');
		} finally {
			getContextSpy.mockRestore();
			if (originalCreateImageBitmap) {
				globalThis.createImageBitmap = originalCreateImageBitmap;
			} else {
				Reflect.deleteProperty(globalThis, 'createImageBitmap');
			}
		}
	});
});
