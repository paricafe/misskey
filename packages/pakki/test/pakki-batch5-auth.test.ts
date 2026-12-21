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
	PakkiHostProvider,
	PakkiSettingsProvider,
	clearPakkiEntityStore,
	clearPakkiOverlaysForTest,
	clearPakkiReactRoutes,
	matchPakkiReactRoute,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { serializeEditorDom } from '../src/composer/post-form-emoji-editor.js';
import { resetPakkiInstanceMetaCache } from '../src/pages/shared/use-pakki-instance-meta.js';
import {
	PakkiCaptcha,
	PakkiLegacyAuthPage,
	PakkiMiAuthPage,
	PakkiOAuthAuthorizePage,
	PakkiResetPasswordPage,
	PakkiSharePage,
	PakkiSigninForm,
	PakkiSignupCompletePage,
	PakkiSignupPage,
	PakkiVerifyEmailPage,
	PakkiWelcomePage,
	registerPakkiAuthRoutes,
} from '../src/pages/auth/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiSettingsHostBridge } from '../src/core/settings-context.js';
import type { PakkiBridge, PakkiBridgeActions, PakkiSnapshot } from '../src/core/types.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/', isTimelineRoute: false, pageNeedWideArea: false, darkMode: false, animation: false,
		viewport: 'desktop', uiMode: 'pakki', user: null, instanceName: 'Misskey', instanceIconUrl: '/favicon.ico',
		localHost: 'example.com', federation: 'all', noteSearchableScope: 'local',
		notesSearchAvailable: true, usersSearchAvailable: true, ltlAvailable: true, gtlAvailable: true,
		maxNoteTextLength: 3000, timelineSrc: 'home', timelineTabs: [], pinnedListIds: [], pinnedAntennaIds: [],
		timelineFilter: { withRenotes: true, withReplies: false, withSensitive: true, onlyFiles: false },
		canFilterReplies: false, defaultVisibility: 'public', defaultLocalOnly: false, realtimeMode: false,
		pollingInterval: 60_000, enablePullToRefresh: false, enableInfiniteScroll: false, enableHorizontalSwipe: false,
		useGroupedNotifications: true, useStickyIcons: false, chatSendOnEnter: true, chatShowSenderName: true,
		navPrimary: [], navSecondary: [], navMobileDrawer: [], hasSecondaryUnread: false, themePreviewMode: false,
		allowSignup: true, pakkiFont: 'sans', pakkiContrast: 'medium', instanceVersion: '2026.1.0',
		requireSetup: false, entrancePageStyle: 'classic', showActivitiesForVisitor: true, showTimelineForVisitor: true,
		enableEmail: true, emailRequiredForSignup: false, approvalRequiredForSignup: false,
		serverRules: [], captcha: {}, ...overrides,
	};
}

function createBridge(snapshot: PakkiSnapshot, actionOverrides: Partial<PakkiBridgeActions> = {}): PakkiBridge {
	const actions: PakkiBridgeActions = {
		navigate: vi.fn(), goBack: vi.fn(), openCompose: vi.fn(async () => {}),
		publishQuickNote: vi.fn(async () => true), uploadFiles: vi.fn(async () => []),
		pickDriveFiles: vi.fn(async () => []), toggleFileSensitive: vi.fn(async () => true),
		editFileCaption: vi.fn(async () => null), pickEmoji: vi.fn(), pickUser: vi.fn(async () => null),
		switchUi: vi.fn(), toggleDarkMode: vi.fn(async () => {}), setPakkiContrast: vi.fn(),
		toggleTimelineFilter: vi.fn(), setTimelineSrc: vi.fn(), reloadTimeline: vi.fn(),
		loadTimelineSources: vi.fn(async () => ({ lists: [], antennas: [] })),
		togglePinnedList: vi.fn(async () => {}), togglePinnedAntenna: vi.fn(async () => {}),
		openListsMenu: vi.fn(async () => {}), openAntennasMenu: vi.fn(async () => {}),
		loadStoredAccounts: vi.fn(async () => []), switchStoredAccount: vi.fn(async () => {}),
		addExistingAccount: vi.fn(async () => {}), createAdditionalAccount: vi.fn(async () => {}),
		openInstanceMenu: vi.fn(), clearCache: vi.fn(async () => {}),
		openSignin: vi.fn(async () => {}), openSignup: vi.fn(async () => {}),
		loadTrends: vi.fn(async () => []), reorderNavPrimary: vi.fn(), addNavPrimaryItem: vi.fn(),
		removeNavPrimaryItem: vi.fn(), reorderDrawerNav: vi.fn(), loginWithToken: vi.fn(async () => {}),
		refreshInstanceMeta: vi.fn(async () => ({}) as Misskey.entities.MetaDetailed),
		loadAuthAccounts: vi.fn(async () => []), addAccountWithSignin: vi.fn(async () => null),
		addAccountWithSignup: vi.fn(async () => null), openSigninWithDone: vi.fn(async () => {}),
		openPleaseLogin: vi.fn(async () => false), showSuspendedDialog: vi.fn(async () => {}),
		displayUnicodeHost: (host) => host, ...actionOverrides,
	};
	return { subscribe: () => () => {}, getSnapshot: () => snapshot, actions, dispose: () => {} };
}

async function submitForm(rootEl: ParentNode, selector = 'form'): Promise<void> {
	await act(async () => {
		rootEl.querySelector(selector)?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
	});
	await flushMicrotasks();
}

function passTestcaptcha(rootEl: ParentNode): void {
	act(() => setInputValue(rootEl.querySelector('[data-testid="testcaptcha-input"]') as HTMLInputElement, 'ai-chan-kawaii'));
	act(() => (rootEl.querySelector('[data-testid="testcaptcha-submit"]') as HTMLButtonElement).click());
}

function createSettingsBridge(webauthnOverrides: Partial<PakkiSettingsHostBridge['webauthn']> = {}): PakkiSettingsHostBridge {
	return {
		webauthn: {
			isSupported: () => true,
			startRegistration: vi.fn(async () => ({})),
			startAuthentication: vi.fn(async () => ({ id: 'cred-1' })),
			...webauthnOverrides,
		},
	} as unknown as PakkiSettingsHostBridge;
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
	const proto = input instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
	setter?.call(input, value);
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
	input.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function makeRuntime(
	requestImpl: PakkiApiRuntime['request'],
	requestGetImpl: PakkiApiRuntime['requestGet'] = vi.fn(async () => []) as unknown as PakkiApiRuntime['requestGet'],
): PakkiApiRuntime {
	return {
		request: requestImpl,
		requestGet: requestGetImpl,
		connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
		subscribeNote: () => () => {},
	};
}

async function flushMicrotasks(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe('Pakki Batch 5.3 Auth, Welcome, OAuth/MiAuth & Share', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		clearPakkiReactRoutes();
		clearPakkiEntityStore();
		clearPakkiOverlaysForTest();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		window.localStorage.clear();
		window.document.head.querySelectorAll('meta[name^="misskey:oauth:"], script[id^="script-"]').forEach((el) => el.remove());
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		clearPakkiReactRoutes();
		clearPakkiEntityStore();
		clearPakkiOverlaysForTest();
		resetPakkiInstanceMetaCache();
		resetPakkiApiRuntime();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('registers all Batch 5.3 routes as chromeless and renders in PakkiApp without shell chrome', async () => {
		let signedIn = false;
		const dispose = registerPakkiAuthRoutes({ isSignedIn: () => signedIn });

		for (const path of ['/signup', '/signup-complete/c1', '/verify-email/v1', '/reset-password', '/reset-password/r1', '/auth/t1', '/miauth/s1?name=App', '/oauth/authorize', '/share?text=hi']) {
			const matched = matchPakkiReactRoute(path);
			expect(matched?.entry.chromeless).toBe(true);
		}
		expect(matchPakkiReactRoute('/')?.entry.id).toBe('pakki-batch5-welcome');
		signedIn = true;
		expect(matchPakkiReactRoute('/')).toBeNull();

		const bridge = createBridge(createSnapshot({ fullPath: '/verify-email/abc' }));
		act(() => {
			root.render(createElement(PakkiApp, { bridge }));
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-pakki-chromeless="true"]')).not.toBeNull();
		await vi.waitFor(() => {
			expect(container.querySelector('[data-pakki-auth-page="verify-email"]')).not.toBeNull();
		});
		expect(container.querySelector('[data-pakki-nav-rail="true"]')).toBeNull();
		dispose();
	});

	it('supports hCaptcha dark theme/reset, mCaptcha origin check, and testcaptcha in PakkiCaptcha', async () => {
		const renderSpy = vi.fn(() => 'w1');
		const resetSpy = vi.fn();
		const removeSpy = vi.fn();
		(window as unknown as Record<string, unknown>).hcaptcha = { render: renderSpy, reset: resetSpy, remove: removeSpy };

		const onH = vi.fn();
		const hBridge = createBridge(createSnapshot({ darkMode: true }));
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: hBridge },
				createElement(PakkiCaptcha, { provider: 'hcaptcha', sitekey: 'hc-key', onChange: onH, resetKey: 0 }),
			));
		});
		expect(renderSpy).toHaveBeenCalledWith(expect.any(window.HTMLElement), expect.objectContaining({
			sitekey: 'hc-key',
			theme: 'dark',
		}));
		const renderOpts = (renderSpy.mock.calls[0] as unknown[] | undefined)?.[1] as { callback?: (t: string) => void };
		act(() => renderOpts.callback?.('hc-tok'));
		expect(onH).toHaveBeenCalledWith('hc-tok');
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: hBridge },
				createElement(PakkiCaptcha, { provider: 'hcaptcha', sitekey: 'hc-key', onChange: onH, resetKey: 1 }),
			));
		});
		expect(resetSpy).toHaveBeenCalledWith('w1');
		delete (window as unknown as Record<string, unknown>).hcaptcha;

		const destroySpy = vi.fn();
		const createMcaptchaReceiver = vi.fn(async () => ({ destroy: destroySpy }));
		const mBridge = createBridge(createSnapshot(), { createMcaptchaReceiver });
		const onM = vi.fn();
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: mBridge },
				createElement(PakkiCaptcha, {
					key: 'mcaptcha',
					provider: 'mcaptcha',
					sitekey: 'mc-key',
					instanceUrl: 'https://mcaptcha.example',
					onChange: onM,
				}),
			));
		});
		await flushMicrotasks();
		expect(createMcaptchaReceiver).toHaveBeenCalledWith(expect.objectContaining({ siteKey: 'mc-key', instanceUrl: 'https://mcaptcha.example' }));
		expect(container.querySelector('iframe')?.getAttribute('src')).toBe('https://mcaptcha.example/widget?sitekey=mc-key');
		act(() => {
			window.dispatchEvent(new window.MessageEvent('message', { origin: 'https://evil.example', data: { token: 'bad' } }));
			window.dispatchEvent(new window.MessageEvent('message', { origin: 'https://mcaptcha.example', data: { token: 'good-mc' } }));
		});
		expect(onM).toHaveBeenCalledTimes(1);
		expect(onM).toHaveBeenCalledWith('good-mc');

		const onT = vi.fn();
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: mBridge },
				createElement(PakkiCaptcha, { key: 'testcaptcha', provider: 'testcaptcha', sitekey: null, onChange: onT }),
			));
		});
		expect(container.querySelector('img')?.getAttribute('src')).toBe('/client-assets/testcaptcha.png');
		const input = container.querySelector('[data-testid="testcaptcha-input"]') as HTMLInputElement;
		act(() => setInputValue(input, 'ai-chan-kawaii'));
		act(() => {
			(container.querySelector('[data-testid="testcaptcha-submit"]') as HTMLButtonElement).click();
		});
		expect(onT).toHaveBeenLastCalledWith('testcaptcha-passed');
	});

	it('completes multi-step signin-flow, passwordless passkey, forgot-password, and suspended dialog in PakkiSigninForm', async () => {
		const request = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'meta') return { enableEmail: true, enableTestcaptcha: true };
			if (endpoint === 'users/show') return { id: 'u1', username: 'alice', name: 'Alice', avatarUrl: '/a.png' };
			if (endpoint === 'signin-flow') {
				if (!params?.password) return { finished: false, next: 'captcha' };
				if (!params?.token) return { finished: false, next: 'totp' };
				return { finished: true, id: 'u1', i: 'tok-final' };
			}
			if (endpoint === 'request-reset-password') return {};
			return {};
		});
		setPakkiApiRuntime(makeRuntime(request as unknown as PakkiApiRuntime['request']));

		const bridge = createBridge(createSnapshot({ captcha: { enableTestcaptcha: true } }));
		const settingsBridge = createSettingsBridge();
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: settingsBridge },
					createElement(PakkiSigninForm, { autoSet: true }),
				),
			));
		});

		act(() => setInputValue(container.querySelector('input[name="username"]') as HTMLInputElement, 'alice'));
		await act(async () => {
			container.querySelector('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();

		expect(container.querySelector('[data-testid="signin-page-password"]')).not.toBeNull();
		act(() => {
			(container.querySelector('[data-testid="signin-forgot-password"]') as HTMLButtonElement).click();
		});
		expect(window.document.querySelector('[data-testid="forgot-password-form"]')).not.toBeNull();
		const resetUser = window.document.querySelector('[data-testid="forgot-password-form"] input[name="username"]') as HTMLInputElement;
		const resetEmail = window.document.querySelector('[data-testid="forgot-password-form"] input[name="email"]') as HTMLInputElement;
		act(() => {
			setInputValue(resetUser, 'alice');
			setInputValue(resetEmail, 'alice@example.com');
		});
		await act(async () => {
			window.document.querySelector('[data-testid="forgot-password-form"]')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('request-reset-password', { username: 'alice', email: 'alice@example.com' }, undefined);

		act(() => setInputValue(container.querySelector('[data-testid="testcaptcha-input"]') as HTMLInputElement, 'ai-chan-kawaii'));
		act(() => (container.querySelector('[data-testid="testcaptcha-submit"]') as HTMLButtonElement).click());
		act(() => setInputValue(container.querySelector('input[type="password"]') as HTMLInputElement, 'secret123'));
		await act(async () => {
			container.querySelector('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();

		expect(container.querySelector('[data-testid="signin-page-totp"]')).not.toBeNull();
		act(() => setInputValue(container.querySelector('input') as HTMLInputElement, '123456'));
		await act(async () => {
			container.querySelector('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		expect(bridge.actions.loginWithToken).toHaveBeenCalledWith('tok-final');

		// Passwordless passkey + suspended dialog check
		const passkeyReq = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'meta') return {};
			if (endpoint === 'signin-with-passkey' && !params?.credential) return { context: 'ctx-1', option: { challenge: 'abc' } };
			if (endpoint === 'signin-with-passkey' && params?.credential) return { signinResponse: { finished: true, id: 'u2', i: 'pk-tok' } };
			if (endpoint === 'users/show') return null;
			if (endpoint === 'signin-flow') throw Object.assign(new Error('suspended'), { id: 'e03a5f46-d309-4865-9b69-56282d94e1eb' });
			return {};
		});
		setPakkiApiRuntime(makeRuntime(passkeyReq as unknown as PakkiApiRuntime['request']));
		const startAuthentication = vi.fn(async () => ({ id: 'pk-cred' }));
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: createSettingsBridge({ startAuthentication }) },
					createElement(PakkiSigninForm, { key: 'passkey-signin', autoSet: true }),
				),
			));
		});
		await act(async () => {
			(container.querySelector('[data-testid="signin-passkey-button"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(startAuthentication).toHaveBeenCalledWith({ challenge: 'abc' });
		expect(bridge.actions.loginWithToken).toHaveBeenCalledWith('pk-tok');

		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge },
				createElement(PakkiSettingsProvider, { value: createSettingsBridge({ startAuthentication }) },
					createElement(PakkiSigninForm, { key: 'suspended-signin', autoSet: true }),
				),
			));
		});
		act(() => setInputValue(container.querySelector('input[name="username"]') as HTMLInputElement, 'suspended'));
		await act(async () => {
			container.querySelector('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		expect(bridge.actions.showSuspendedDialog).toHaveBeenCalled();
	});

	it('renders PakkiWelcomePage setup wizard with tokenOverride and switches classic/simple layouts', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'meta') return { requireSetup: true };
			if (endpoint === 'admin/accounts/create') return { token: 'admin-tok' };
			if (endpoint === 'stats') return { originalUsersCount: 42, originalNotesCount: 900 };
			if (endpoint === 'charts/active-users') return { read: [2, 5, 8], write: [1, 2, 3] };
			if (endpoint === 'notes/local-timeline') return [];
			return {};
		});
		setPakkiApiRuntime(makeRuntime(request as unknown as PakkiApiRuntime['request'], vi.fn(async () => []) as unknown as PakkiApiRuntime['requestGet']));

		const setupBridge = createBridge(createSnapshot({ requireSetup: true }), {
			refreshInstanceMeta: vi.fn(async () => ({ requireSetup: true }) as unknown as Misskey.entities.MetaDetailed),
		});
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: setupBridge }, createElement(PakkiWelcomePage)));
		});
		await flushMicrotasks();

		act(() => {
			setInputValue(container.querySelector('input[name="adminUsername"]') as HTMLInputElement, 'admin');
			setInputValue(container.querySelector('input[name="adminPassword"]') as HTMLInputElement, 'adminpass');
		});
		await act(async () => {
			container.querySelector('[data-testid="setup-account-form"]')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
		});
		await flushMicrotasks();
		act(() => (container.querySelector('[data-testid="setup-step0-next"]') as HTMLButtonElement).click());
		await act(async () => {
			(container.querySelector('[data-testid="server-setup-wizard-apply"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();

		expect(request).toHaveBeenCalledWith('admin/update-meta', expect.any(Object), undefined, 'admin-tok');
		expect(request).toHaveBeenCalledWith('admin/roles/update-default-policies', expect.any(Object), undefined, 'admin-tok');
		act(() => (container.querySelector('[data-testid="setup-finish"]') as HTMLButtonElement).click());
		expect(setupBridge.actions.loginWithToken).toHaveBeenCalledWith('admin-tok');

		// Entrance classic -> simple layout switching
		const classicBridge = createBridge(createSnapshot({
			requireSetup: false,
			entrancePageStyle: 'classic',
			showActivitiesForVisitor: true,
			showTimelineForVisitor: true,
		}), {
			refreshInstanceMeta: vi.fn(async () => ({
				requireSetup: false,
				clientOptions: { entrancePageStyle: 'classic', showActivitiesForVisitor: true, showTimelineForVisitor: true },
				policies: { ltlAvailable: true },
			}) as unknown as Misskey.entities.MetaDetailed),
		});
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: classicBridge }, createElement(PakkiWelcomePage)));
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-pakki-entrance-style="classic"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="welcome-stats"]')?.textContent).toContain('42');
		expect(container.querySelector('a[href="/about"]')).not.toBeNull();
		expect(container.querySelector('a[href="/about-misskey"]')).not.toBeNull();

		const simpleBridge = createBridge(createSnapshot({ requireSetup: false, entrancePageStyle: 'simple' }), {
			refreshInstanceMeta: vi.fn(async () => ({
				requireSetup: false,
				clientOptions: { entrancePageStyle: 'simple', showActivitiesForVisitor: false, showTimelineForVisitor: false },
			}) as unknown as Misskey.entities.MetaDetailed),
		});
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: simpleBridge }, createElement(PakkiWelcomePage)));
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-pakki-entrance-style="simple"]')).not.toBeNull();
	});

	it('handles signup rules, availability checks, 200/204/error reset, and Sign in instead in PakkiSignupPage', async () => {
		vi.useFakeTimers();
		let failNextSignup = true;
		let return204 = false;
		let metaResponse: Record<string, unknown> = {
			disableRegistration: true,
			emailRequiredForSignup: true,
			enableTestcaptcha: true,
			serverRules: ['<b>Be kind</b>'],
		};
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'meta') {
				return metaResponse;
			}
			if (endpoint === 'username/available') return { available: true };
			if (endpoint === 'email-address/available') return { available: true };
			if (endpoint === 'signup') {
				if (failNextSignup) {
					failNextSignup = false;
					throw Object.assign(new Error('CAPTCHA_FAILED'), { code: 'CAPTCHA_FAILED' });
				}
				return return204 ? undefined : { id: 'new-u', token: 'signup-tok' };
			}
			return {};
		});
		setPakkiApiRuntime(makeRuntime(request as unknown as PakkiApiRuntime['request']));

		// Part A: emailRequiredForSignup=true -> Sign in instead + rules + email/username checks + CAPTCHA reset + emailPending
		const emailBridge = createBridge(createSnapshot({
			allowSignup: false,
			emailRequiredForSignup: true,
			serverRules: ['<b>Be kind</b>'],
			captcha: { enableTestcaptcha: true },
		}), {
			openSigninWithDone: vi.fn(async (cb) => {
				await cb({ finished: true, id: 'u9', i: 'signin-instead-tok' });
			}),
		});

		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: emailBridge },
				createElement(PakkiSignupPage, { key: 'signup-email-req', query: new URLSearchParams('invite=INVITE99') }),
			));
		});
		await flushMicrotasks();

		await act(async () => {
			(container.querySelector('[data-testid="signup-signin-instead"]') as HTMLButtonElement).click();
		});
		expect(emailBridge.actions.loginWithToken).toHaveBeenCalledWith('signin-instead-tok', '/');

		const switchesA = container.querySelectorAll('[data-testid="switch-toggle"]');
		expect(switchesA.length).toBe(2);
		act(() => {
			switchesA.forEach((sw) => (sw as HTMLElement).click());
		});
		act(() => {
			(container.querySelector('[data-testid="signup-rules-continue"]') as HTMLButtonElement).click();
		});

		expect((container.querySelector('input[name="invitationCode"]') as HTMLInputElement).value).toBe('INVITE99');
		act(() => {
			setInputValue(container.querySelector('input[name="username"]') as HTMLInputElement, 'newuser');
			setInputValue(container.querySelector('input[name="email"]') as HTMLInputElement, 'new@example.com');
			setInputValue(container.querySelector('input[name="password"]') as HTMLInputElement, 'StrongPass123!');
			setInputValue(container.querySelector('input[name="retypedPassword"]') as HTMLInputElement, 'StrongPass123!');
		});
		await act(async () => {
			vi.advanceTimersByTime(300);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(request).toHaveBeenCalledWith('username/available', { username: 'newuser' }, expect.any(AbortSignal));
		expect(request).toHaveBeenCalledWith('email-address/available', { emailAddress: 'new@example.com' }, expect.any(AbortSignal));

		passTestcaptcha(container);
		expect(container.querySelector('[data-testid="testcaptcha-passed"]')).not.toBeNull();

		await submitForm(container);
		expect(container.querySelector('[data-testid="testcaptcha-input"]')).not.toBeNull();

		// Pass testcaptcha again with emailRequiredForSignup=true -> emailSent view
		passTestcaptcha(container);
		await submitForm(container);
		expect(container.querySelector('a[href="/"]')).not.toBeNull();

		// Part B: emailRequiredForSignup=false -> 200 SignupResponse calls loginWithToken, 204 enters emailPending
		resetPakkiInstanceMetaCache();
		metaResponse = {
			disableRegistration: false,
			emailRequiredForSignup: false,
			enableEmail: true,
			enableTestcaptcha: true,
			serverRules: [],
		};
		const directBridge = createBridge(createSnapshot({
			allowSignup: true,
			emailRequiredForSignup: false,
			enableEmail: true,
			serverRules: [],
			captcha: { enableTestcaptcha: true },
		}));
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: directBridge },
				createElement(PakkiSignupPage, { key: 'signup-direct' }),
			));
		});
		await flushMicrotasks();
		act(() => {
			(container.querySelector('[data-testid="switch-toggle"]') as HTMLElement).click();
		});
		act(() => {
			(container.querySelector('[data-testid="signup-rules-continue"]') as HTMLButtonElement).click();
		});
		act(() => {
			setInputValue(container.querySelector('input[name="username"]') as HTMLInputElement, 'directuser');
			setInputValue(container.querySelector('input[name="password"]') as HTMLInputElement, 'StrongPass123!');
			setInputValue(container.querySelector('input[name="retypedPassword"]') as HTMLInputElement, 'StrongPass123!');
		});
		await act(async () => {
			vi.advanceTimersByTime(300);
			await Promise.resolve();
			await Promise.resolve();
		});
		passTestcaptcha(container);
		await submitForm(container);
		expect(directBridge.actions.loginWithToken).toHaveBeenCalledWith('signup-tok', '/');

		return204 = true;
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: directBridge },
				createElement(PakkiSignupPage, { key: 'signup-204' }),
			));
		});
		await flushMicrotasks();
		act(() => (container.querySelector('[data-testid="switch-toggle"]') as HTMLElement).click());
		act(() => (container.querySelector('[data-testid="signup-rules-continue"]') as HTMLButtonElement).click());
		act(() => {
			setInputValue(container.querySelector('input[name="username"]') as HTMLInputElement, 'directuser2');
			setInputValue(container.querySelector('input[name="password"]') as HTMLInputElement, 'StrongPass123!');
			setInputValue(container.querySelector('input[name="retypedPassword"]') as HTMLInputElement, 'StrongPass123!');
		});
		await act(async () => {
			vi.advanceTimersByTime(300);
			await Promise.resolve();
			await Promise.resolve();
		});
		passTestcaptcha(container);
		await submitForm(container);
		expect(container.querySelector('a[href="/"]')).not.toBeNull();
	});

	it('covers PakkiSignupCompletePage, PakkiVerifyEmailPage, and PakkiResetPasswordPage', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'signup-pending') return { finished: true, id: 'u5', i: 'complete-tok' };
			if (endpoint === 'verify-email') return {};
			if (endpoint === 'request-reset-password') return {};
			if (endpoint === 'reset-password') return {};
			return {};
		});
		setPakkiApiRuntime(makeRuntime(request as unknown as PakkiApiRuntime['request']));
		const bridge = createBridge(createSnapshot());

		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge }, createElement(PakkiSignupCompletePage, { code: 'sc-123' })));
		});
		await submitForm(container);
		expect(request).toHaveBeenCalledWith('signup-pending', { code: 'sc-123' }, undefined);
		expect(bridge.actions.loginWithToken).toHaveBeenCalledWith('complete-tok', '/');

		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge }, createElement(PakkiVerifyEmailPage, { code: 've-456' })));
		});
		await submitForm(container);
		expect(request).toHaveBeenCalledWith('verify-email', { code: 've-456' }, undefined);
		expect(container.querySelector('[data-testid="verify-email-success"]')).not.toBeNull();

		// Reset password without token
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge }, createElement(PakkiResetPasswordPage, {})));
		});
		await flushMicrotasks();
		act(() => {
			setInputValue(container.querySelector('input[name="username"]') as HTMLInputElement, 'bob');
			setInputValue(container.querySelector('input[name="email"]') as HTMLInputElement, 'bob@example.com');
		});
		await submitForm(container);
		expect(request).toHaveBeenCalledWith('request-reset-password', { username: 'bob', email: 'bob@example.com' }, undefined);

		// Reset password with token
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge }, createElement(PakkiResetPasswordPage, { token: 'rp-tok' })));
		});
		act(() => {
			setInputValue(container.querySelector('input[type="password"]') as HTMLInputElement, 'brand-new-pw');
		});
		await submitForm(container);
		expect(request).toHaveBeenCalledWith('reset-password', { token: 'rp-tok', password: 'brand-new-pw' }, undefined);
		expect(bridge.actions.navigate).toHaveBeenCalledWith('/');
	});

	it('covers PakkiLegacyAuthPage, PakkiMiAuthPage, and PakkiOAuthAuthorizePage SSR meta removal + form POST', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'users/show') {
				return [
					{ id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: '/a.png', emojis: {} },
					{ id: 'u2', username: 'bob', name: 'Bob', host: null, avatarUrl: '/b.png', emojis: {} },
				];
			}
			if (endpoint === 'auth/session/show') {
				return {
					id: 'sess1',
					token: 'legacy-tok',
					app: { id: 'app1', name: 'DemoApp', callbackUrl: '', permission: ['read:account'], isAuthorized: false },
				};
			}
			if (endpoint === 'auth/accept' || endpoint === 'miauth/gen-token') return {};
			return {};
		});
		setPakkiApiRuntime(makeRuntime(request as unknown as PakkiApiRuntime['request']));

		// Legacy Auth (signed in)
		const authBridge = createBridge(createSnapshot({
			user: {
				id: 'u1', username: 'alice', name: 'Alice', avatarUrl: '/a.png',
				followingCount: 0, followersCount: 0, chatAvailable: false,
				hasUnreadNotification: false, unreadNotificationsCount: 0, hasUnreadChatMessages: false,
			},
		}));
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: authBridge }, createElement(PakkiLegacyAuthPage, { token: 'legacy-tok' })));
		});
		await flushMicrotasks();
		expect(container.querySelector('[data-testid="legacy-auth-form"]')).not.toBeNull();
		await act(async () => {
			(container.querySelector('[data-testid="legacy-auth-accept"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('auth/accept', { token: 'legacy-tok' }, undefined);
		expect(container.querySelector('[data-testid="legacy-auth-accepted"]')).not.toBeNull();

		// MiAuth with multi-account selection & tokenOverride
		const miBridge = createBridge(createSnapshot(), {
			loadAuthAccounts: vi.fn(async () => [
				{ id: 'u1', host: 'example.com', username: 'alice', token: 'tok-u1' },
				{ id: 'u2', host: 'example.com', username: 'bob', token: 'tok-u2' },
			]),
		});
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: miBridge },
				createElement(PakkiMiAuthPage, {
					session: 'mi-sess',
					name: 'CoolClient',
					permission: 'read:account,write:notes,invalid:perm',
				}),
			));
		});
		await flushMicrotasks();
		act(() => (container.querySelector('[data-testid="auth-account-u2"]') as HTMLElement).click());
		act(() => (container.querySelector('[data-testid="auth-choose-account"]') as HTMLButtonElement).click());
		expect(container.querySelector('[data-testid="auth-permissions"]')?.textContent).not.toContain('invalid:perm');
		await act(async () => {
			(container.querySelector('[data-testid="auth-accept"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith('miauth/gen-token', {
			session: 'mi-sess',
			name: 'CoolClient',
			iconUrl: undefined,
			permission: ['read:account', 'write:notes'],
		}, undefined, 'tok-u2');
		expect(container.querySelector('[data-testid="auth-success"]')).not.toBeNull();

		// OAuth SSR meta tags + transaction-id removal + hidden POST form submit
		const addMeta = (name: string, content: string) => {
			const m = window.document.createElement('meta');
			m.setAttribute('name', name);
			m.setAttribute('content', content);
			window.document.head.appendChild(m);
		};
		addMeta('misskey:oauth:transaction-id', 'tx-999');
		addMeta('misskey:oauth:client-name', 'OAuthApp');
		addMeta('misskey:oauth:scope', 'read:account write:notes');

		const submitSpy = vi.spyOn(window.HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: miBridge }, createElement(PakkiOAuthAuthorizePage)));
		});
		await flushMicrotasks();
		expect(window.document.querySelector('meta[name="misskey:oauth:transaction-id"]')).toBeNull();
		act(() => (container.querySelector('[data-testid="auth-account-u2"]') as HTMLElement).click());
		act(() => (container.querySelector('[data-testid="auth-choose-account"]') as HTMLButtonElement).click());
		act(() => (container.querySelector('[data-testid="auth-accept"]') as HTMLButtonElement).click());

		const postedForm = window.document.body.querySelector('form[action="/oauth/decision"]') as HTMLFormElement;
		expect(postedForm).not.toBeNull();
		expect(submitSpy).toHaveBeenCalled();
		expect((postedForm.querySelector('input[name="login_token"]') as HTMLInputElement).value).toBe('tok-u2');
		expect((postedForm.querySelector('input[name="transaction_id"]') as HTMLInputElement).value).toBe('tx-999');
		expect(postedForm.querySelector('input[name="cancel"]')).toBeNull();
		postedForm.remove();
	});

	it('gates unauthenticated PakkiSharePage and mounts PakkiPostForm + posts postMessage when signed in', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/create') return { createdNote: { id: 'n1' } };
			return {};
		});
		setPakkiApiRuntime(makeRuntime(request as unknown as PakkiApiRuntime['request']));

		const guestBridge = createBridge(createSnapshot({ user: null, fullPath: '/share?text=hello' }));
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: guestBridge },
				createElement(PakkiSharePage, {
					query: new URLSearchParams('text=hello'),
					fullPath: '/share?text=hello',
				}),
			));
		});
		await flushMicrotasks();
		expect(guestBridge.actions.openPleaseLogin).toHaveBeenCalledWith({ path: '/share?text=hello' });
		expect(container.querySelector('[data-pakki-auth-page="share-signin-gate"]')).not.toBeNull();
		expect(container.querySelector('[data-pakki-post-form="true"]')).toBeNull();

		const postMsgSpy = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {});
		const authedBridge = createBridge(createSnapshot({
			user: {
				id: 'u1', username: 'alice', name: 'Alice', avatarUrl: '/a.png',
				followingCount: 0, followersCount: 0, chatAvailable: false,
				hasUnreadNotification: false, unreadNotificationsCount: 0, hasUnreadChatMessages: false,
			},
		}));
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: authedBridge },
				createElement(PakkiSharePage, {
					query: new URLSearchParams('title=Page&text=**Snippet**&url=https://example.org/p&visibility=home&localOnly=1'),
				}),
			));
		});
		await flushMicrotasks();
		const editor = container.querySelector<HTMLElement>('[data-testid="post-form-text"]')!;
		expect(editor.querySelector('[data-pakki-editor-mfm]')?.textContent).toBe('Snippet');
		const text = serializeEditorDom(editor);
		expect(text).toContain('[ Page ]');
		expect(text).toContain('**Snippet**');
		expect(text).toContain('https://example.org/p');

		const submitBtn = container.querySelector('[data-pakki-post-form="true"] [data-testid="post-form-submit"]') as HTMLButtonElement;
		await act(async () => submitBtn.click());
		await flushMicrotasks();
		expect(request).toHaveBeenCalledWith(
			'notes/create',
			expect.objectContaining({ text, visibility: 'home', localOnly: true }),
			undefined,
			undefined,
			{ idempotencyKey: expect.any(String) },
		);
		expect(postMsgSpy).toHaveBeenCalledWith({ type: 'misskey:shareForm:shareCompleted', payload: undefined }, '*');
		expect(container.querySelector('[data-testid="share-posted"]')).not.toBeNull();
	});

	it('rejects unsafe MiAuth and LegacyAuth callback URLs before issuing authorization requests', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'users/show') {
				return [{ id: 'u1', username: 'alice', name: 'Alice', host: null, avatarUrl: '/a.png', emojis: {} }];
			}
			if (endpoint === 'auth/session/show') {
				return {
					id: 'sess-unsafe',
					token: 'legacy-unsafe',
					app: {
						id: 'app-evil',
						name: 'EvilApp',
						callbackUrl: 'javascript:alert(1)',
						permission: ['read:account'],
						isAuthorized: true,
					},
				};
			}
			if (endpoint === 'auth/accept' || endpoint === 'miauth/gen-token') return {};
			return {};
		});
		setPakkiApiRuntime(makeRuntime(request as unknown as PakkiApiRuntime['request']));

		const miBridge = createBridge(createSnapshot(), {
			loadAuthAccounts: vi.fn(async () => [
				{ id: 'u1', host: 'example.com', username: 'alice', token: 'tok-u1' },
			]),
		});
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: miBridge },
				createElement(PakkiMiAuthPage, {
					session: 'mi-evil',
					name: 'EvilClient',
					callback: 'javascript:alert(1)',
					permission: 'read:account',
				}),
			));
		});
		await flushMicrotasks();
		act(() => (container.querySelector('[data-testid="auth-account-u1"]') as HTMLElement).click());
		act(() => (container.querySelector('[data-testid="auth-choose-account"]') as HTMLButtonElement).click());
		await act(async () => {
			(container.querySelector('[data-testid="auth-accept"]') as HTMLButtonElement).click();
		});
		await flushMicrotasks();
		const miCalls = request.mock.calls.filter(([ep]) => ep === 'miauth/gen-token');
		expect(miCalls).toHaveLength(0);

		const authBridge = createBridge(createSnapshot({
			user: {
				id: 'u1', username: 'alice', name: 'Alice', avatarUrl: '/a.png',
				followingCount: 0, followersCount: 0, chatAvailable: false,
				hasUnreadNotification: false, unreadNotificationsCount: 0, hasUnreadChatMessages: false,
			},
		}));
		act(() => {
			root.render(createElement(PakkiHostProvider, { bridge: authBridge },
				createElement(PakkiLegacyAuthPage, { token: 'legacy-unsafe' }),
			));
		});
		await flushMicrotasks();
		const legacyCalls = request.mock.calls.filter(([ep]) => ep === 'auth/accept');
		expect(legacyCalls).toHaveLength(0);
	});
});
