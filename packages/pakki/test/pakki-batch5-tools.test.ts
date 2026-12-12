/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as mfm from 'mfm-js';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiSettingsProvider } from '../src/core/settings-context.js';
import { PakkiMfmProvider } from '../src/mfm/mfm-context.js';
import { PakkiNoteProvider } from '../src/note/note-context.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/use-pakki-instance-meta.js';
import {
	PakkiApiConsolePage,
	PakkiAuthorizeFollowPage,
	PakkiLookupPage,
	PakkiNotFoundPage,
	PakkiQrPage,
	PakkiRegistryKeysPage,
	PakkiRegistryPage,
	PakkiRegistryValuePage,
	buildRegistryKeysPath,
	buildRegistryValuePath,
	extractUrlFromMfm,
	isSafeHttpUrl,
	normalizeRegistryScope,
	parseJson5WithFallback,
	parseRegistryValuePath,
	stringifyJson5WithFallback,
} from '../src/pages/tools/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';
import type {
	PakkiAccountDetails,
	PakkiQrScannerHandle,
	PakkiSettingsHostBridge,
} from '../src/core/settings-context.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

async function flushMicrotasks(rounds = 5): Promise<void> {
	for (let i = 0; i < rounds; i++) {
		await act(async () => {
			await Promise.resolve();
		});
	}
	await act(async () => {
		await new Promise((resolve) => window.setTimeout(resolve, 0));
	});
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto = el instanceof window.HTMLTextAreaElement
		? window.HTMLTextAreaElement.prototype
		: window.HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
	act(() => {
		setter.call(el, value);
		el.dispatchEvent(new window.Event('input', { bubbles: true }));
		el.dispatchEvent(new window.Event('change', { bubbles: true }));
	});
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/lookup',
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
			avatarUrl: TINY_IMG,
			followingCount: 5,
			followersCount: 10,
			isAdmin: false,
			chatAvailable: true,
			hasUnreadNotification: false,
			unreadNotificationsCount: 0,
			hasUnreadChatMessages: false,
		},
		instanceName: 'Example',
		instanceIconUrl: '/favicon.ico',
		localHost: 'example.com',
		federation: 'all',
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
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'sans',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function createHostBridge(
	snapshotOverrides: Partial<PakkiSnapshot> = {},
	actionOverrides: Partial<PakkiBridgeActions> = {},
) {
	const snapshot = makeSnapshot(snapshotOverrides);
	const navigate = vi.fn();
	const goBack = vi.fn();
	const setPageMetadata = vi.fn();
	const openSignin = vi.fn(async () => {});
	const openPleaseLogin = vi.fn(async () => false);
	const actions = {
		navigate,
		goBack,
		setPageMetadata,
		openSignin,
		openPleaseLogin,
		...actionOverrides,
	} as unknown as PakkiBridgeActions;

	const bridge: PakkiBridge = {
		subscribe: () => () => {},
		getSnapshot: () => snapshot,
		actions,
		dispose: () => {},
	};

	return { bridge, navigate, goBack, setPageMetadata, openSignin, openPleaseLogin };
}

function createSettingsBridge(overrides: Partial<PakkiSettingsHostBridge> = {}): PakkiSettingsHostBridge {
	const account: PakkiAccountDetails = {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'online',
		isBot: false,
		isCat: false,
		followingCount: 5,
		followersCount: 10,
		notesCount: 12,
		mutedWords: [],
		hardMutedWords: [],
	} as unknown as PakkiAccountDetails;

	return {
		prefs: {
			get: () => undefined as never,
			commit: vi.fn(),
			reset: vi.fn(),
			getDefault: () => undefined as never,
			subscribe: () => () => {},
			isLocked: () => false,
			getMeta: () => ({ isAccountOverrided: false, isSyncEnabled: false }),
			setAccountOverride: vi.fn(),
			setSyncEnabled: vi.fn(async () => false),
			openPerPrefMenu: vi.fn(),
			openProfileMenu: vi.fn(),
			enableAutoBackup: vi.fn(async () => {}),
			forceCloudBackup: vi.fn(async () => {}),
			listCloudBackups: vi.fn(async () => []),
			deleteCloudBackup: vi.fn(async () => {}),
		},
		store: {
			get: () => undefined as never,
			set: vi.fn(async () => {}),
			subscribe: () => () => {},
		},
		account: {
			get: () => account,
			subscribe: () => () => {},
			updateLocally: vi.fn(),
			replaceLocally: vi.fn(),
		},
		instanceInfo: {
			name: 'Example',
			hostname: 'example.com',
			port: '',
			enableEmail: false,
			enableUrlPreview: true,
			federation: 'all',
			swPublickey: null,
		},
		isPakkiUi: true,
		isSafeMode: false,
		langs: [['en-US', 'English']],
		loadSettingsSearchIndex: vi.fn(async () => []),
		suggestReload: vi.fn(),
		unisonReload: vi.fn(),
		signout: vi.fn(async () => {}),
		authenticate: vi.fn(async () => ({ canceled: true as const })),
		cropImageFile: vi.fn(async (file) => file),
		renderQrCodeSvg: vi.fn(async () => '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>'),
		webauthn: {
			isSupported: () => false,
			startRegistration: vi.fn(async () => ({})),
		},
		triggerConfetti: vi.fn(),
		claimAchievement: vi.fn(),
		storagePersistence: {
			supported: false,
			getPersisted: vi.fn(async () => false),
			enable: vi.fn(async () => false),
			skip: vi.fn(),
		},
		downloadEmojiIndex: vi.fn(async () => {}),
		removeEmojiIndex: vi.fn(async () => {}),
		triggerTestNotification: vi.fn(),
		accounts: {
			listStored: vi.fn(async () => []),
			switchAccount: vi.fn(async () => {}),
			removeAccount: vi.fn(async () => {}),
			addExisting: vi.fn(async () => {}),
			createNew: vi.fn(async () => {}),
		},
		pushNotification: {
			getStatus: vi.fn(async () => ({
				supported: false,
				permission: 'unsupported' as const,
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			})),
			subscribe: vi.fn(async () => false),
			unsubscribe: vi.fn(async () => false),
			updateSendReadMessage: vi.fn(async () => false),
		},
		drivePresets: {
			editWatermarkPreset: vi.fn(async () => null),
			editImageFramePreset: vi.fn(async () => null),
		},
		...overrides,
	};
}

function makeUser(overrides: Partial<Misskey.entities.UserDetailed> = {}): Misskey.entities.UserDetailed {
	return {
		id: 'u-remote-1',
		username: 'bob',
		host: 'remote.example',
		name: 'Bob Remote',
		avatarUrl: TINY_IMG,
		avatarBlurhash: null,
		avatarDecorations: [],
		bannerUrl: null,
		bannerBlurhash: null,
		description: 'Hello from remote',
		emojis: {},
		onlineStatus: 'online',
		isBot: false,
		isCat: false,
		isLocked: false,
		isFollowing: false,
		isFollowed: false,
		hasPendingFollowRequestFromYou: false,
		hasPendingFollowRequestToYou: false,
		followersCount: 12,
		followingCount: 3,
		notesCount: 42,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		followingVisibility: 'public',
		followersVisibility: 'public',
		...overrides,
	} as unknown as Misskey.entities.UserDetailed;
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'note-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		text: 'Federated note body',
		cw: null,
		userId: 'u-remote-1',
		user: makeUser(),
		visibility: 'public',
		localOnly: false,
		renoteCount: 0,
		repliesCount: 0,
		reactions: {},
		reactionEmojis: {},
		emojis: {},
		files: [],
		tags: [],
		...overrides,
	} as unknown as Misskey.entities.Note;
}

function installApiMock(handler: (endpoint: string, params?: Record<string, unknown>, tokenOverride?: string | null) => unknown | Promise<unknown>) {
	const request = vi.fn(async (
		endpoint: string,
		params?: Record<string, unknown>,
		_signal?: AbortSignal,
		tokenOverride?: string | null,
	) => handler(endpoint, params, tokenOverride));
	const runtime: PakkiApiRuntime = {
		request: request as unknown as PakkiApiRuntime['request'],
		requestGet: vi.fn(async () => ({})) as unknown as PakkiApiRuntime['requestGet'],
		connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		subscribeNote: () => () => {},
	};
	setPakkiApiRuntime(runtime);
	return request;
}

describe('Pakki Batch 5 tools pages', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		clearPakkiOverlaysForTest();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		window.localStorage.clear();
		window.history.replaceState(null, '', '/');
	});

	afterEach(() => {
		while (roots.length > 0) {
			const root = roots.pop();
			act(() => {
				root?.unmount();
			});
		}
		while (containers.length > 0) {
			containers.pop()?.remove();
		}
		clearPakkiOverlaysForTest();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		vi.restoreAllMocks();
	});

	it('normalizes registry paths and handles JSON5 fallbacks safely', () => {
		expect(normalizeRegistryScope('')).toEqual([]);
		expect(normalizeRegistryScope('/')).toEqual([]);
		expect(normalizeRegistryScope('//')).toEqual([]);
		expect(normalizeRegistryScope('/foo//bar/')).toEqual(['foo', 'bar']);

		expect(parseRegistryValuePath('//myKey')).toEqual({ scope: [], key: 'myKey' });
		expect(parseRegistryValuePath('foo/bar/myKey')).toEqual({ scope: ['foo', 'bar'], key: 'myKey' });
		expect(parseRegistryValuePath('/')).toEqual({ scope: [], key: '' });

		expect(buildRegistryKeysPath('@', [])).toBe('/registry/keys/@');
		expect(buildRegistryKeysPath('@', ['foo', 'bar'])).toBe('/registry/keys/@/foo/bar');
		expect(buildRegistryValuePath('@', [], 'myKey')).toBe('/registry/value/@/myKey');
		expect(buildRegistryValuePath('app.example', ['s1'], 'k1')).toBe('/registry/value/app.example/s1/k1');

		expect(parseJson5WithFallback(null, '{"a":1}')).toEqual({ a: 1 });
		expect(stringifyJson5WithFallback(null, new Error('boom'), 2)).toContain('"message": "boom"');

		const customSettings = createSettingsBridge({
			json5: {
				parse: (text) => ({ parsedViaJson5: text }),
				stringify: (val) => `json5:${JSON.stringify(val)}`,
			},
		});
		expect(parseJson5WithFallback(customSettings, '{a:1}')).toEqual({ parsedViaJson5: '{a:1}' });
		expect(stringifyJson5WithFallback(customSettings, { a: 1 })).toBe('json5:{"a":1}');

		expect(extractUrlFromMfm(mfm.parse('https://a.test/1#x https://a.test/1#y https://b.test/2'))).toEqual([
			'https://a.test/1#x',
			'https://b.test/2',
		]);
		expect(isSafeHttpUrl('https://example.com')).toBe(true);
		expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
	});

	it('enforces signed-in guard and confirms remote follow in PakkiAuthorizeFollowPage', async () => {
		const signedOutRequest = installApiMock(() => ({}));
		const { bridge: guestBridge, openPleaseLogin } = createHostBridge({
			fullPath: '/authorize-follow?acct=bob%40remote.example',
			user: null,
		});

		const guestEl = mount(
			createElement(PakkiHostProvider, { bridge: guestBridge },
				createElement(PakkiAuthorizeFollowPage),
			),
		);
		await flushMicrotasks();

		expect(guestEl.querySelector('[data-pakki-authorize-guard="signed-out"]')).not.toBeNull();
		expect(signedOutRequest).not.toHaveBeenCalled();

		const signInBtn = guestEl.querySelector('[data-testid="authorize-follow-signin"]') as HTMLButtonElement;
		act(() => {
			signInBtn.click();
		});
		expect(openPleaseLogin).toHaveBeenCalledWith(expect.objectContaining({
			openOnRemote: { type: 'lookup', url: 'bob@remote.example' },
		}));

		const remoteUser = makeUser();
		const signedInRequest = installApiMock((endpoint) => {
			if (endpoint === 'users/show') return remoteUser;
			if (endpoint === 'following/create') return { ...remoteUser, isFollowing: true };
			return {};
		});
		const { bridge: userBridge, navigate } = createHostBridge({
			fullPath: '/authorize_interaction?acct=%40bob%40remote.example',
		});

		const userEl = mount(
			createElement(PakkiHostProvider, { bridge: userBridge },
				createElement(PakkiOverlayHost),
				createElement(PakkiAuthorizeFollowPage),
			),
		);
		await flushMicrotasks();

		expect(signedInRequest).toHaveBeenCalledWith('users/show', { username: 'bob', host: 'remote.example' }, undefined);
		expect(userEl.querySelector('[data-pakki-user-card="u-remote-1"]')).not.toBeNull();

		const confirmBtn = userEl.querySelector('[data-testid="authorize-follow-confirm"]') as HTMLButtonElement;
		await act(async () => {
			confirmBtn.click();
			await Promise.resolve();
		});
		await flushMicrotasks();

		expect(signedInRequest).toHaveBeenCalledWith('following/create', { userId: 'u-remote-1', withReplies: true }, undefined);
		expect(userEl.querySelector('[data-testid="authorize-follow-confirm"]')).toBeNull();

		const openProfileBtn = userEl.querySelector('[data-testid="authorize-follow-open-profile"]') as HTMLButtonElement;
		act(() => {
			openProfileBtn.click();
		});
		expect(navigate).toHaveBeenCalledWith('/@bob@remote.example', { mode: 'replace' });
	});

	it('looks up URIs via ap/show, renders note/user previews, and auto-handles ?uri= in PakkiLookupPage', async () => {
		const remoteNote = makeNote();
		const remoteUser = makeUser();
		const request = installApiMock((endpoint, params) => {
			if (endpoint === 'ap/show' && params?.uri === 'https://remote.example/notes/note-1') {
				return { type: 'Note', object: remoteNote };
			}
			if (endpoint === 'ap/show' && params?.uri === 'https://remote.example/users/bob') {
				return { type: 'User', object: remoteUser };
			}
			return {};
		});
		const { bridge, navigate } = createHostBridge({ fullPath: '/lookup' });

		const el = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiOverlayHost),
				createElement(PakkiLookupPage),
			),
		);

		const input = el.querySelector('input') as HTMLInputElement;
		setInputValue(input, 'https://remote.example/notes/note-1');
		const submitBtn = el.querySelector('[data-testid="lookup-submit"]') as HTMLButtonElement;
		await act(async () => {
			submitBtn.click();
			await Promise.resolve();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('ap/show', { uri: 'https://remote.example/notes/note-1' }, undefined);
		expect(el.textContent).toContain('Federated note body');
		expect(el.querySelector('[data-pakki-lookup-result="note"]')).not.toBeNull();

		const autoEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiLookupPage, {
					query: new URLSearchParams('uri=https://remote.example/users/bob'),
				}),
			),
		);
		await flushMicrotasks();

		expect(autoEl.querySelector('[data-pakki-lookup-result="user"]')).not.toBeNull();
		expect(navigate).toHaveBeenCalledWith('/@bob@remote.example', { mode: 'replace' });
	});

	it('renders QR show tab, sanitizes SVG, supports share & DeviceOrientation flip, and scans via qrScanner', async () => {
		installApiMock((endpoint) => {
			if (endpoint === 'meta') return { themeColor: '#ff5500' };
			if (endpoint === 'ap/show') return { type: 'Note', object: makeNote() };
			return {};
		});

		const shareSpy = vi.fn(async () => {});
		const canShareSpy = vi.fn(() => true);
		Object.defineProperty(window.navigator, 'share', { configurable: true, value: shareSpy });
		Object.defineProperty(window.navigator, 'canShare', { configurable: true, value: canShareSpy });

		const renderQrCodeSvg = vi.fn(async () => (
			'<svg xmlns="http://www.w3.org/2000/svg"><script>evil()</script><rect width="10" height="10" onload="evil()"/><image href="/icon.png"/></svg>'
		));

		let capturedDecode: ((data: string) => void) | null = null;
		const scannerHandle: PakkiQrScannerHandle = {
			start: vi.fn(async () => {}),
			stop: vi.fn(),
			destroy: vi.fn(),
			setCamera: vi.fn(async () => {}),
			hasFlash: vi.fn(async () => true),
			isFlashOn: vi.fn(() => false),
			turnFlashOn: vi.fn(async () => {}),
			turnFlashOff: vi.fn(async () => {}),
		};
		const qrScanner = {
			create: vi.fn(async (_video, onDecode) => {
				capturedDecode = onDecode;
				return scannerHandle;
			}),
			listCameras: vi.fn(async () => [{ id: 'cam1', label: 'Front Camera' }]),
			scanImage: vi.fn(async () => 'https://remote.example/notes/note-1'),
		};

		const settings = createSettingsBridge({
			renderQrCodeSvg,
			qrScanner,
		});
		const { bridge } = createHostBridge({ fullPath: '/qr' });

		const el = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settings },
					createElement(PakkiMfmProvider, { value: { localUrl: 'https://example.com', localHost: 'example.com' } },
						createElement(PakkiNoteProvider, { value: { fetchUrlPreview: async () => null } },
							createElement(PakkiOverlayHost),
							createElement(PakkiQrPage),
						),
					),
				),
			),
		);
		await flushMicrotasks();

		expect(renderQrCodeSvg).toHaveBeenCalledWith('https://example.com/users/u1', {
			size: 600,
			margin: 3,
			themeColor: '#ff5500',
			logo: {
				useInstanceIcon: true,
				size: 0.25,
				margin: 16,
			},
		});

		const svgHost = el.querySelector('[data-pakki-qr-svg="true"]') as HTMLElement;
		expect(svgHost.querySelector('script')).toBeNull();
		expect(svgHost.querySelector('rect')?.getAttribute('onload')).toBeNull();
		expect(svgHost.querySelector('image')).not.toBeNull();
		expect(el.textContent).toContain('@alice@example.com');
		expect(el.querySelector('img[src="/client-assets/misskey.svg"]')).not.toBeNull();

		const shareBtn = el.querySelector('[data-testid="qr-share-button"]') as HTMLButtonElement;
		act(() => {
			shareBtn.click();
		});
		expect(shareSpy).toHaveBeenCalled();

		act(() => {
			const evt = new window.Event('deviceorientation') as DeviceOrientationEvent;
			Object.defineProperty(evt, 'beta', { value: -45 });
			window.dispatchEvent(evt);
		});
		expect(el.querySelector('[data-pakki-qr-flipped="true"]')).not.toBeNull();

		const tabs = Array.from(el.querySelectorAll('button')).filter((b) => b.textContent?.includes('readTabTitle'));
		expect(tabs.length).toBeGreaterThan(0);
		await act(async () => {
			tabs[0]!.click();
			await Promise.resolve();
		});
		await flushMicrotasks();

		expect(qrScanner.create).toHaveBeenCalled();
		expect(scannerHandle.start).toHaveBeenCalled();
		expect(el.querySelector('[data-testid="qr-read-flash-toggle"]')).not.toBeNull();

		await act(async () => {
			await scannerHandle.turnFlashOn?.();
		});
		const flashBtn = el.querySelector('[data-testid="qr-read-flash-toggle"]') as HTMLButtonElement;
		await act(async () => {
			flashBtn.click();
			await Promise.resolve();
		});
		expect(scannerHandle.turnFlashOn).toHaveBeenCalled();

		await act(async () => {
			capturedDecode?.('https://plain.example/raw-qr\nLine 2');
			await Promise.resolve();
		});
		await flushMicrotasks();

		const allTabBtn = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'All');
		expect(allTabBtn).toBeDefined();
		act(() => {
			allTabBtn!.click();
		});

		const inspectBtn = el.querySelector('[data-testid="qr-raw-inspect"]') as HTMLButtonElement;
		expect(inspectBtn).not.toBeNull();
		act(() => {
			inspectBtn.click();
		});
		await flushMicrotasks();

		const modal = window.document.querySelector('[data-pakki-qr-raw-modal="true"]');
		expect(modal).not.toBeNull();
		expect(modal?.textContent).toContain('https://plain.example/raw-qr');
		expect(window.document.querySelector('[data-testid="qr-raw-copy"]')).not.toBeNull();
		const openLink = modal!.querySelector<HTMLButtonElement>('[data-testid="qr-raw-open-link"]');
		expect(openLink?.textContent).toContain('plain.example');
		act(() => { openLink!.click(); });
		expect(window.document.querySelector('[data-pakki-external="menu"] a')?.getAttribute('href')).toBe('https://plain.example/raw-qr');
		act(() => { window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
		expect(window.document.querySelector('[data-pakki-external]')).toBeNull();
		expect(modal!.isConnected).toBe(true);

		const closeModalBtn = window.document.querySelector('[data-testid="modal-window-close"]') as HTMLButtonElement;
		act(() => {
			closeModalBtn.click();
		});
		await flushMicrotasks();

		const cameraBtn = el.querySelector('[data-testid="qr-read-camera"]') as HTMLButtonElement;
		act(() => {
			cameraBtn.click();
		});
		await flushMicrotasks();
		expect(qrScanner.listCameras).toHaveBeenCalledWith(true);
		const selectOk = window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			selectOk.click();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(scannerHandle.setCamera).toHaveBeenCalledWith('cam1');

		const fileInput = el.querySelector('input[type="file"]') as HTMLInputElement;
		const fakeFile = new window.File(['qr'], 'qr.png', { type: 'image/png' });
		Object.defineProperty(fileInput, 'files', { configurable: true, value: [fakeFile] });
		await act(async () => {
			fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(qrScanner.scanImage).toHaveBeenCalledWith(fakeFile);

		const noScannerEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiQrPage, { initialTab: 'read' }),
			),
		);
		await flushMicrotasks();
		expect(noScannerEl.querySelector('[data-pakki-qr-scanner-unavailable="true"]')).not.toBeNull();

		act(() => {
			roots[0]?.unmount();
		});
		expect(scannerHandle.destroy).toHaveBeenCalled();
	});

	it('fetches endpoints, prefills template, handles credential override and parse errors in PakkiApiConsolePage', async () => {
		const request = installApiMock((endpoint, params) => {
			if (endpoint === 'endpoints') return ['notes/show', 'meta'];
			if (endpoint === 'endpoint' && params?.endpoint === 'notes/show') {
				return {
					params: [
						{ name: 'noteId', type: 'String' },
						{ name: 'limit', type: 'Number' },
						{ name: 'detail', type: 'Boolean' },
					],
				};
			}
			if (endpoint === 'notes/show') {
				return { id: params?.noteId, ok: true };
			}
			return {};
		});

		const settings = createSettingsBridge({
			json5: {
				parse: (text) => JSON.parse(text),
				stringify: (val, space) => JSON.stringify(val, null, space),
			},
		});
		const { bridge } = createHostBridge({ fullPath: '/api-console' });

		const el = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settings },
					createElement(PakkiApiConsolePage),
				),
			),
		);
		await flushMicrotasks();

		expect(el.querySelectorAll('datalist option').length).toBe(2);

		const endpointInput = el.querySelector('input') as HTMLInputElement;
		setInputValue(endpointInput, 'notes/show');
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('endpoint', { endpoint: 'notes/show' }, expect.any(AbortSignal));
		const textareas = el.querySelectorAll('textarea');
		expect((textareas[0] as HTMLTextAreaElement).value).toContain('"noteId": ""');

		const credSwitch = el.querySelector('[data-testid="switch-toggle"]') as HTMLElement;
		act(() => {
			credSwitch.click();
		});

		setInputValue(textareas[0] as HTMLTextAreaElement, '{"noteId": "n99"}');
		const sendBtn = el.querySelector('[data-testid="api-console-send"]') as HTMLButtonElement;
		await act(async () => {
			sendBtn.click();
			await Promise.resolve();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('notes/show', { noteId: 'n99' }, undefined, null);
		expect(el.querySelector('[data-pakki-api-console-response="true"]')?.textContent).toContain('"ok": true');

		setInputValue(textareas[0] as HTMLTextAreaElement, '{"noteId": "n99", "i": "custom-tok"}');
		await act(async () => {
			sendBtn.click();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('notes/show', { noteId: 'n99', i: 'custom-tok' }, undefined, 'custom-tok');

		setInputValue(textareas[0] as HTMLTextAreaElement, '{invalid json');
		await act(async () => {
			sendBtn.click();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(sendBtn.disabled).toBe(false);
		expect(el.querySelector('[data-pakki-api-console-response="true"]')).not.toBeNull();

		const noSettingsEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiApiConsolePage),
			),
		);
		await flushMicrotasks();
		setInputValue(noSettingsEl.querySelector('input') as HTMLInputElement, 'notes/show');
		await flushMicrotasks();
		setInputValue(noSettingsEl.querySelectorAll('textarea')[0] as HTMLTextAreaElement, '{"noteId":"n100"}');
		await act(async () => {
			(noSettingsEl.querySelector('[data-testid="api-console-send"]') as HTMLButtonElement).click();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(noSettingsEl.querySelector('[data-pakki-api-console-response="true"]')?.textContent).toContain('"n100"');
	});

	it('renders registry domains, normalizes root/double-slash scopes, saves and deletes values', async () => {
		const request = installApiMock((endpoint) => {
			if (endpoint === 'i/registry/scopes-with-domain') {
				return [{ domain: null, scopes: [[], ['pakki', 'prefs']] }];
			}
			if (endpoint === 'i/registry/keys-with-type') {
				return { theme: 'string', count: 'number' };
			}
			if (endpoint === 'i/registry/get-detail') {
				return { updatedAt: '2026-01-01T00:00:00.000Z', value: { enabled: true } };
			}
			return {};
		});
		const settings = createSettingsBridge({
			json5: {
				parse: (text) => JSON.parse(text),
				stringify: (val, space) => JSON.stringify(val, null, space),
			},
		});
		const { bridge, navigate, goBack } = createHostBridge({ fullPath: '/registry' });

		const regEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settings },
					createElement(PakkiOverlayHost),
					createElement(PakkiRegistryPage),
				),
			),
		);
		await flushMicrotasks();

		expect(regEl.textContent).toContain('editTheseSettingsMayBreakAccount');
		const rootLink = Array.from(regEl.querySelectorAll('a')).find((a) => a.textContent?.includes('(root)'));
		expect(rootLink?.getAttribute('href')).toBe('/registry/keys/@');
		act(() => {
			rootLink!.click();
		});
		expect(navigate).toHaveBeenCalledWith('/registry/keys/@');

		const keysEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settings },
					createElement(PakkiOverlayHost),
					createElement(PakkiRegistryKeysPage, { domain: '@', path: '/' }),
				),
			),
		);
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('i/registry/keys-with-type', { scope: [], domain: null }, undefined);
		const createKeyBtn = keysEl.querySelector('[data-testid="registry-keys-create"]') as HTMLButtonElement;
		act(() => {
			createKeyBtn.click();
		});
		await flushMicrotasks();

		const dialogInput = window.document.querySelector('[role="dialog"] input') as HTMLInputElement;
		setInputValue(dialogInput, 'newSetting');
		const okBtn = window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			okBtn.click();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(navigate).toHaveBeenCalledWith('/registry/value/@/newSetting');

		const valueEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settings },
					createElement(PakkiOverlayHost),
					createElement(PakkiRegistryValuePage, { domain: '@', path: '//myKey' }),
				),
			),
		);
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('i/registry/get-detail', { scope: [], key: 'myKey', domain: null }, undefined);
		expect(valueEl.querySelector('time')).not.toBeNull();

		const editor = valueEl.querySelector('textarea') as HTMLTextAreaElement;
		setInputValue(editor, '{"enabled":false}');
		const saveBtn = valueEl.querySelector('[data-testid="registry-value-save"]') as HTMLButtonElement;
		act(() => {
			saveBtn.click();
		});
		await flushMicrotasks();

		const saveConfirmOk = window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			saveConfirmOk.click();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('i/registry/set', {
			scope: [],
			key: 'myKey',
			value: { enabled: false },
			domain: null,
		}, undefined);

		const delBtn = valueEl.querySelector('[data-testid="registry-value-delete"]') as HTMLButtonElement;
		act(() => {
			delBtn.click();
		});
		await flushMicrotasks();

		const delConfirmOk = window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		await act(async () => {
			delConfirmOk.click();
			await Promise.resolve();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('i/registry/remove', {
			scope: [],
			key: 'myKey',
			domain: null,
		}, undefined);
		expect(goBack).toHaveBeenCalled();

		installApiMock((endpoint) => {
			if (endpoint === 'i/registry/get-detail') {
				return Promise.reject({ code: 'NO_SUCH_KEY', id: '97a1e8e7-c0f7-47d2-957a-92e61256e01a' });
			}
			return {};
		});
		const newKeyEl = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settings },
					createElement(PakkiOverlayHost),
					createElement(PakkiRegistryValuePage, { domain: '@', path: 'newKey' }),
				),
			),
		);
		await flushMicrotasks();
		expect(newKeyEl.querySelector('[data-testid="registry-value-save"]')).not.toBeNull();
		expect(newKeyEl.querySelector('[data-testid="registry-value-delete"]')).toBeNull();
	});

	it('renders PakkiNotFoundPage with image/title/description and navigates home', async () => {
		const { bridge, navigate, openPleaseLogin } = createHostBridge({
			fullPath: '/missing',
			notFoundImageUrl: 'https://example.com/404.png',
		});

		const el = mount(
			createElement(PakkiHostProvider, { bridge },
				createElement(PakkiNotFoundPage, { showLoginPopup: true }),
			),
		);
		await flushMicrotasks();

		expect(el.querySelector('img')?.getAttribute('src')).toBe('https://example.com/404.png');
		expect(el.textContent).toContain('notFound');
		expect(el.textContent).toContain('notFoundDescription');
		expect(openPleaseLogin).toHaveBeenCalledWith({ path: '/' });

		const homeBtn = el.querySelector('[data-testid="not-found-home"]') as HTMLButtonElement;
		act(() => {
			homeBtn.click();
		});
		expect(navigate).toHaveBeenCalledWith('/');
	});
});
