/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { PakkiHostProvider } from '../src/core/host-context.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiOverlayHost, clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import {
	PakkiDebugPage,
	PakkiInstallExtensionsPage,
	PakkiInstallExtensionsRedirect,
	PakkiPreviewPage,
	PakkiRedirectTestPage,
	PakkiScratchpadPage,
	PakkiThemeEditorPage,
} from '../src/pages/creative/index.js';
import { h } from '../src/shell/h.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type {
	PakkiBridge,
	PakkiScratchpadSession,
	PakkiSnapshot,
	PakkiThemeHostBridge,
	PakkiThemeJson,
} from '../src/core/types.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';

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

function makeSnapshot(signedIn = true): PakkiSnapshot {
	return {
		fullPath: '/theme-editor',
		isTimelineRoute: false,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: signedIn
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
		aiscriptVersion: '0.19.0',
	};
}

function createThemeBridge(overrides: Partial<PakkiThemeHostBridge> = {}): PakkiThemeHostBridge {
	const initial: PakkiThemeJson = {
		id: 't1',
		name: 'untitled',
		author: '@alice@example.com',
		base: 'light',
		props: { bg: '#f5f5f5', fg: '#5f5f5f', accent: '#34a1c9' },
	};
	return {
		createInitialTheme: vi.fn(() => initial),
		getBaseThemeProps: vi.fn((base) => ({
			bg: base === 'dark' ? '#191919' : '#f5f5f5',
			fg: base === 'dark' ? '#dadada' : '#5f5f5f',
			accent: '#34a1c9',
		})),
		colorsEqual: (a, b) => a.toLowerCase() === b.toLowerCase(),
		stringifyThemeCode: (theme) => JSON.stringify(theme, null, '\t'),
		parseThemeCodeLoose: (code) => JSON.parse(code) as PakkiThemeJson,
		previewTheme: vi.fn(),
		clearPreview: vi.fn(),
		parsePluginMeta: vi.fn(async () => ({
			name: 'Sample Plugin',
			version: '1.0.0',
			author: 'alice',
			description: 'Does things',
			permissions: ['read:account'],
		})),
		installPluginCode: vi.fn(async () => {}),
		unisonReload: vi.fn(),
		...overrides,
	};
}

function createBridge(
	overrides: Partial<PakkiBridge['actions']> = {},
	signedIn = true,
): PakkiBridge {
	const snap = makeSnapshot(signedIn);
	return {
		subscribe: () => () => {},
		getSnapshot: () => snap,
		actions: {
			navigate: vi.fn(),
			goBack: vi.fn(),
			openCompose: vi.fn(async () => {}),
			publishQuickNote: vi.fn(async () => true),
			uploadFiles: vi.fn(async () => []),
			pickDriveFiles: vi.fn(async () => []),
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
			theme: createThemeBridge(),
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

describe('Batch 6.3: Creative Tools & Dev Utilities', () => {
	it('renders PakkiPreviewPage showcase components', async () => {
		const bridge = createBridge();
		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiPreviewPage)));
		});
		await flushMicrotasks();

		expect(container!.querySelector('[data-pakki-page="preview"]')).not.toBeNull();
		expect(container!.textContent).toContain('PakkiSwitch');
		expect(container!.textContent).toContain('PakkiInput');
	});

	it('previews theme changes and exports a draft without installing it', async () => {
		const themeBridge = createThemeBridge();
		const bridge = createBridge({ theme: themeBridge });

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiThemeEditorPage),
				),
			);
		});
		await flushMicrotasks();

		const darkBgSwatch = container!.querySelector('button[aria-label="Background #2b2b2b"]') as HTMLButtonElement;
		await act(async () => {
			darkBgSwatch.click();
		});
		await flushMicrotasks();

		expect(themeBridge.previewTheme).toHaveBeenCalledWith(expect.objectContaining({
			base: 'dark',
			props: expect.objectContaining({ bg: '#2b2b2b' }),
		}));

		const i18n = createTestPakkiI18n();
		const editCodeBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.textContent?.includes(i18n.ts.editCode),
		)!;
		await act(async () => {
			editCodeBtn.click();
		});
		await flushMicrotasks();

		const applyBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.textContent?.includes(i18n.ts.apply),
		)!;
		expect(applyBtn).toBeTruthy();

		const download = vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
		const saveAsBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.getAttribute('aria-label') === i18n.ts.saveAs || b.title === i18n.ts.saveAs,
		)!;
		await act(async () => {
			saveAsBtn.click();
		});
		await flushMicrotasks();

		const dialogInput = window.document.body.querySelector('[role="dialog"] input') as HTMLInputElement;
		expect(dialogInput).toBeTruthy();
		await act(async () => {
			const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
			descriptor?.set?.call(dialogInput, 'Monochrome Silk');
			dialogInput.dispatchEvent(new Event('input', { bubbles: true }));
			dialogInput.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await flushMicrotasks();
		const okBtn = window.document.body.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		expect(okBtn).toBeTruthy();
		await act(async () => {
			okBtn.click();
		});
		await flushMicrotasks();

		expect(download).toHaveBeenCalledTimes(1);
		expect(download.mock.contexts[0]).toMatchObject({ download: 'Monochrome Silk.json5' });

		act(() => {
			activeRoot!.unmount();
			activeRoot = null;
		});
		expect(themeBridge.clearPreview).toHaveBeenCalled();
	});

	it('runs PakkiScratchpadPage session, displays logs, UI, inspector items, and aborts on unmount', async () => {
		const abortSpy = vi.fn();
		const listeners = new Set<() => void>();
		const snap = {
			root: {
				id: 'root',
				type: 'root' as const,
				children: [{ id: 't1', type: 'text' as const, text: 'Scratch UI Node' }],
			},
			version: 1,
			logs: [{ id: 'l1', type: 'print' as const, text: 'Hello world!' }],
			inspectorItems: [{ id: 't1', type: 'text', shown: true, propsJson: '{"text":"Scratch UI Node"}' }],
		};
		const mockSession: PakkiScratchpadSession = {
			abort: abortSpy,
			getSnapshot: () => snap,
			subscribe: (fn) => {
				listeners.add(fn);
				return () => listeners.delete(fn);
			},
		};
		const runScratchpadSession = vi.fn(() => mockSession);
		const bridge = createBridge({ runScratchpadSession });

		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge }, h(PakkiScratchpadPage)));
		});
		await flushMicrotasks();

		const startBtn = Array.from(container!.querySelectorAll('button')).find((b) => b.querySelector('.ti-player-play'))!;
		await act(async () => {
			startBtn.click();
		});
		await flushMicrotasks();

		const i18n = createTestPakkiI18n();
		expect(runScratchpadSession).toHaveBeenCalledTimes(1);
		expect(container!.textContent).toContain('Hello world!');
		expect(container!.textContent).toContain('Scratch UI Node');

		const inspectorToggle = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.textContent?.includes(i18n.ts.uiInspector),
		)!;
		await act(async () => {
			inspectorToggle.click();
		});
		await flushMicrotasks();
		expect(container!.textContent).toContain('"text":"Scratch UI Node"');

		act(() => {
			activeRoot!.unmount();
			activeRoot = null;
		});
		expect(abortSpy).toHaveBeenCalledTimes(1);
	});

	it('handles PakkiInstallExtensionsPage invalid params, hash mismatch, plugin installation, unsupported themes and redirect', async () => {
		const i18n = createTestPakkiI18n();
		const bridge = createBridge();

		// 1. Missing hash param
		activeRoot = createRoot(container!);
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiInstallExtensionsPage, { query: new URLSearchParams('url=https://example.com/a.is') }),
				),
			);
		});
		await flushMicrotasks();
		expect(container!.textContent).toContain(i18n.ts._externalResourceInstaller._errors._invalidParams.title);

		// 2. Hash mismatch API error
		const requestMismatch = vi.fn(async () => {
			throw Object.assign(new Error('HASH_UNMATCHED'), {
				id: '693ba8ba-b486-40df-a174-72f8279b56a4',
				code: 'HASH_UNMATCHED',
			});
		});
		setPakkiApiRuntime(createTestApiRuntime(requestMismatch));
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge },
					h(PakkiOverlayHost),
					h(PakkiInstallExtensionsPage, { query: new URLSearchParams('url=https://example.com/a.is&hash=deadbeef') }),
				),
			);
		});
		await flushMicrotasks();
		expect(container!.textContent).toContain(i18n.ts._externalResourceInstaller._errors._hashUnmatched.title);

		// 3. Valid plugin fetch + install
		const themeBridge = createThemeBridge();
		const pluginBridge = createBridge({ theme: themeBridge });
		const requestPlugin = vi.fn(async () => ({
			type: 'plugin',
			data: '/// @0.19.0\n// plugin',
		}));
		setPakkiApiRuntime(createTestApiRuntime(requestPlugin));
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge: pluginBridge },
					h(PakkiOverlayHost),
					h(PakkiInstallExtensionsPage, { query: new URLSearchParams('url=https://example.com/p.is&hash=abc123') }),
				),
			);
		});
		await flushMicrotasks();
		expect(container!.textContent).toContain('Sample Plugin');

		const installBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.textContent === i18n.ts.install,
		)!;
		await act(async () => {
			installBtn.click();
		});
		await flushMicrotasks();
		expect(themeBridge.installPluginCode).toHaveBeenCalledTimes(1);

		setPakkiApiRuntime(createTestApiRuntime(vi.fn(async () => ({ type: 'theme', data: '{}' }))));
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge: pluginBridge },
					h(PakkiInstallExtensionsPage, { query: new URLSearchParams('url=https://example.com/t.json&hash=abcd') }),
				),
			);
		});
		await flushMicrotasks();
		expect(container!.textContent).toContain(i18n.ts._externalResourceInstaller._errors._resourceTypeNotSupported.title);
		expect(themeBridge.installPluginCode).toHaveBeenCalledTimes(1);

		// Redirect preserving query string
		const navigate = vi.fn();
		const redirectBridge = createBridge({ navigate });
		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge: redirectBridge },
					h(PakkiInstallExtensionsRedirect, { query: new URLSearchParams('url=https://example.com/t.json&hash=1234') }),
				),
			);
		});
		expect(navigate).toHaveBeenCalledWith(
			'/install-extensions?url=https%3A%2F%2Fexample.com%2Ft.json&hash=1234',
			{ mode: 'replace' },
		);
	});

	it('renders PakkiDebugPage and PakkiRedirectTestPage properly', async () => {
		const navigate = vi.fn();
		const bridgeSignedIn = createBridge({ navigate }, true);
		activeRoot = createRoot(container!);

		await act(async () => {
			activeRoot!.render(
				h(PakkiHostProvider, { bridge: bridgeSignedIn },
					h(PakkiOverlayHost),
					h(PakkiDebugPage),
				),
			);
		});
		await flushMicrotasks();

		const coneBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
			b.textContent?.includes('select with guard (visualize)'),
		)!;
		await act(async () => {
			coneBtn.click();
		});
		await flushMicrotasks();
		expect(window.document.body.textContent).toContain('Leaf Action');

		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge: bridgeSignedIn }, h(PakkiRedirectTestPage)));
		});
		expect(navigate).toHaveBeenCalledWith('/@alice', { mode: 'replace' });

		const navigateGuest = vi.fn();
		const bridgeGuest = createBridge({ navigate: navigateGuest }, false);
		await act(async () => {
			activeRoot!.render(h(PakkiHostProvider, { bridge: bridgeGuest }, h(PakkiRedirectTestPage)));
		});
		expect(navigateGuest).toHaveBeenCalledWith('/', { mode: 'replace' });
	});
});
