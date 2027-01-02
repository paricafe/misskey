/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp, defineComponent, h } from 'vue';
import type { TelemetryIngestPayload } from '@@/js/telemetry/buffer.js';
import {
	disposeExperienceTelemetry,
	initExperienceTelemetry,
	recordUiBoundaryCrash,
} from '@@/js/telemetry/index.js';
import { createVueAppErrorHandler } from '@/utility/api-dialog-error.js';

const mocks = vi.hoisted(() => ({
	misskeyApi: vi.fn(),
	resetCaptcha: vi.fn(),
	showSuspendedDialog: vi.fn(),
	login: vi.fn(),
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: mocks.misskeyApi,
}));

vi.mock('@/utility/show-suspended-dialog.js', () => ({
	showSuspendedDialog: mocks.showSuspendedDialog,
}));

vi.mock('@/accounts.js', () => ({
	login: mocks.login,
}));

vi.mock('@/components/MkSignin.input.vue', () => ({
	default: {
		name: 'MkSigninInput',
		emits: ['usernameSubmitted', 'passkeyClick', 'signupClick'],
		template: '<button data-testid="submit-username" @click="$emit(\'usernameSubmitted\', \'alice\')">next</button>',
	},
}));
vi.mock('@/components/MkSignin.password.vue', () => ({
	default: {
		name: 'MkSigninPassword',
		emits: ['passwordSubmitted'],
		methods: {
			resetCaptcha() {
				mocks.resetCaptcha();
			},
		},
		template: '<button data-testid="submit-password" @click="$emit(\'passwordSubmitted\', { password: \'pw\', captcha: { hCaptchaResponse: null, mCaptchaResponse: null, reCaptchaResponse: null, turnstileResponse: null, testcaptchaResponse: null } })">login</button>',
	},
}));
vi.mock('@/components/MkSignin.totp.vue', () => ({ default: { name: 'MkSigninTotp', template: '<div />' } }));
vi.mock('@/components/MkSignin.passkey.vue', () => ({ default: { name: 'MkSigninPasskey', template: '<div />' } }));

vi.mock('@/utility/interactive-components.js', () => ({
	getPostForm: vi.fn(),
	loadPostForm: vi.fn(),
	loadUploaderDialog: vi.fn(),
}));

vi.mock('@/components/MkWaitingDialog.vue', () => ({ default: { name: 'MkWaitingDialog', template: '<div />' } }));
vi.mock('@/components/MkPageWindow.vue', () => ({ default: { name: 'MkPageWindow', template: '<div />' } }));
vi.mock('@/components/MkToast.vue', () => ({ default: { name: 'MkToast', template: '<div />' } }));
vi.mock('@/components/MkDialog.vue', () => ({ default: { name: 'MkDialog', template: '<div />' } }));
vi.mock('@/components/MkPopupMenu.vue', () => ({ default: { name: 'MkPopupMenu', template: '<div />' } }));
vi.mock('@/components/MkContextMenu.vue', () => ({ default: { name: 'MkContextMenu', template: '<div />' } }));

const os = await import('@/os.js');
const { default: MkSignin } = await import('@/components/MkSignin.vue');

function collectBeacons() {
	const beacons: Blob[] = [];
	vi.stubGlobal('__PARI_TELEMETRY_ROLL__', 0.1);
	vi.spyOn(navigator, 'sendBeacon').mockImplementation((_url, data) => {
		if (data instanceof Blob) beacons.push(data);
		return true;
	});
	return async () => {
		disposeExperienceTelemetry({ flush: true });
		return await Promise.all(beacons.map(async b => JSON.parse(await b.text()) as TelemetryIngestPayload));
	};
}

async function clickComponentWithAction(action: () => Promise<void> | void, name: string) {
	const prevErrorHandler = vi.fn();
	const root = document.createElement('div');
	document.body.appendChild(root);
	const app = createApp(defineComponent({
		name,
		setup() {
			return () => h('button', { onClick: action }, 'run');
		},
	}));
	app.config.errorHandler = createVueAppErrorHandler(recordUiBoundaryCrash, prevErrorHandler);
	app.mount(root);
	root.querySelector('button')!.click();
	await new Promise(resolve => setTimeout(resolve, 25));
	app.unmount();
	root.remove();
	return { prevErrorHandler };
}

describe('apiWithDialog business error isolation', () => {
	afterEach(() => {
		mocks.misskeyApi.mockReset();
		os.popups.value = [];
		disposeExperienceTelemetry();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test.each([
		{ id: 'err-dup', code: 'DUPLICATE_NAME', message: 'Duplicate name', kind: 'client', httpStatus: 400 },
		{ id: 'err-perm', code: 'ROLE_PERMISSION_DENIED', message: 'Permission denied', kind: 'permission', httpStatus: 403 },
		{ id: 'err-rate', code: 'RATE_LIMIT_EXCEEDED', message: 'Rate limited', kind: 'client', httpStatus: 429 },
	])('does not report $code displayed by apiWithDialog as RenderBoundary crash', async (apiErr) => {
		const finish = collectBeacons();
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '1.2.3', deferCollectors: true });
		mocks.misskeyApi.mockRejectedValueOnce(apiErr);

		const { prevErrorHandler } = await clickComponentWithAction(async () => {
			await os.apiWithDialog('admin/emoji/copy', { emojiId: '1' } as never);
		}, 'EmojiCopyDialog');

		const packets = await finish();
		expect(prevErrorHandler).not.toHaveBeenCalled();
		expect(os.popups.value.length).toBeGreaterThan(0);
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([]);
		expect(packets.flatMap(p => p.counters).filter(c => c.name === 'ui_crash')).toEqual([]);
	});

	test('still reports unhandled 4xx ApiError from direct misskeyApi calls', async () => {
		const finish = collectBeacons();
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '1.2.3', deferCollectors: true });
		mocks.misskeyApi.mockRejectedValueOnce({
			id: 'err-dup',
			code: 'DUPLICATE_NAME',
			message: 'Duplicate name',
			kind: 'client',
			httpStatus: 400,
		});

		const { prevErrorHandler } = await clickComponentWithAction(async () => {
			await mocks.misskeyApi('admin/emoji/copy', { emojiId: '1' });
		}, 'DirectApiCaller');

		const packets = await finish();
		expect(prevErrorHandler).toHaveBeenCalledTimes(1);
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([
			expect.objectContaining({
				errorType: 'RenderBoundary',
				message: 'DUPLICATE_NAME: Duplicate name',
				topFrame: expect.stringContaining('DirectApiCaller'),
			}),
		]);
	});

	test.each([
		{
			label: '500 INTERNAL_ERROR',
			error: { id: 'err-500', code: 'INTERNAL_ERROR', message: 'Internal error', kind: 'server', httpStatus: 500 },
			expectedType: 'RenderBoundary',
		},
		{
			label: '502 PROXY_GATEWAY_ERROR',
			error: { id: 'err-502', code: 'PROXY_GATEWAY_ERROR', message: 'Gateway error', kind: 'server', httpStatus: 502 },
			expectedType: 'RenderBoundary',
		},
		{
			label: 'TypeError from apiWithDialog',
			error: new TypeError('network broke'),
			expectedType: 'TypeError',
		},
	])('still reports $label from apiWithDialog', async ({ error, expectedType }) => {
		const finish = collectBeacons();
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '1.2.3', deferCollectors: true });
		mocks.misskeyApi.mockRejectedValueOnce(error);

		const { prevErrorHandler } = await clickComponentWithAction(async () => {
			await os.apiWithDialog('admin/emoji/copy', { emojiId: '1' } as never);
		}, 'ServerFailCaller');

		const packets = await finish();
		expect(prevErrorHandler).toHaveBeenCalledTimes(1);
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([
			expect.objectContaining({
				errorType: expectedType,
				topFrame: expect.stringContaining('ServerFailCaller'),
			}),
		]);
	});

	test('still reports real component runtime crashes with component hint', async () => {
		const finish = collectBeacons();
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '1.2.3', deferCollectors: true });

		const { prevErrorHandler } = await clickComponentWithAction(() => {
			throw new TypeError('Cannot read properties of undefined');
		}, 'BrokenWidget');

		const packets = await finish();
		expect(prevErrorHandler).toHaveBeenCalledTimes(1);
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([
			expect.objectContaining({
				errorType: 'TypeError',
				topFrame: expect.stringContaining('BrokenWidget'),
			}),
		]);
	});
});

describe('MkSignin 4xx business error isolation', () => {
	async function mountSignin() {
		const prevErrorHandler = vi.fn();
		const rejections: unknown[] = [];
		const onUnhandled = (ev: PromiseRejectionEvent) => { rejections.push(ev.reason); };
		window.addEventListener('unhandledrejection', onUnhandled);
		const root = document.createElement('div');
		document.body.appendChild(root);
		const app = createApp(defineComponent({
			name: 'SigninHost',
			setup() {
				return () => h(MkSignin);
			},
		}));
		app.component('MkLoading', { template: '<div data-testid="signin-loading" />' });
		app.config.errorHandler = createVueAppErrorHandler(recordUiBoundaryCrash, prevErrorHandler);
		app.mount(root);
		return {
			root,
			prevErrorHandler,
			rejections,
			unmount: () => {
				window.removeEventListener('unhandledrejection', onUnhandled);
				app.unmount();
				root.remove();
			},
		};
	}

	afterEach(() => {
		mocks.misskeyApi.mockReset();
		mocks.resetCaptcha.mockReset();
		os.popups.value = [];
		disposeExperienceTelemetry();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	test('isolates 404 HTTP_404 from RenderBoundary while still showing alert and clearing waiting state', async () => {
		const finish = collectBeacons();
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '1.2.3', deferCollectors: true });
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'users/show') return Promise.reject({ code: 'NO_SUCH_USER', httpStatus: 404, kind: 'client' });
			return Promise.reject({
				id: '6cc579cc-885d-43d8-95c2-b8c7fc963280',
				code: 'HTTP_404',
				message: 'HTTP 404',
				kind: 'client',
				httpStatus: 404,
			});
		});

		const { root, prevErrorHandler, rejections, unmount } = await mountSignin();
		try {
			(root.querySelector('[data-testid="submit-username"]') as HTMLButtonElement).click();
			await new Promise(resolve => setTimeout(resolve, 30));
			expect(root.querySelector('[data-testid="signin-loading"]')).toBeNull();
			expect(os.popups.value.length).toBeGreaterThan(0);
			expect(prevErrorHandler).not.toHaveBeenCalled();
			expect(rejections).toEqual([]);
		} finally {
			unmount();
		}

		const packets = await finish();
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([]);
		expect(packets.flatMap(p => p.counters).filter(c => c.name === 'ui_crash')).toEqual([]);
	});

	test('isolates 403 NOT_APPROVED on password submit while resetting captcha and waiting state', async () => {
		const finish = collectBeacons();
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '1.2.3', deferCollectors: true });
		mocks.misskeyApi.mockImplementation((endpoint: string, req?: { password?: string }) => {
			if (endpoint === 'users/show') return Promise.resolve({ username: 'alice' });
			if (endpoint === 'signin-flow' && !req?.password) return Promise.resolve({ finished: false, next: 'password' });
			return Promise.reject({
				id: '5d1c0b3e-8f2a-4c6d-9e7b-3a4f1b2c8d90',
				code: 'NOT_APPROVED',
				message: 'The account has not been approved by an admin yet. Try again later.',
				kind: 'client',
				httpStatus: 403,
			});
		});

		const { root, prevErrorHandler, rejections, unmount } = await mountSignin();
		try {
			(root.querySelector('[data-testid="submit-username"]') as HTMLButtonElement).click();
			await new Promise(resolve => setTimeout(resolve, 30));
			const pwBtn = root.querySelector('[data-testid="submit-password"]') as HTMLButtonElement;
			expect(pwBtn).toBeTruthy();
			mocks.resetCaptcha.mockClear();
			pwBtn.click();
			await new Promise(resolve => setTimeout(resolve, 30));
			expect(mocks.resetCaptcha).toHaveBeenCalledTimes(1);
			expect(root.querySelector('[data-testid="signin-loading"]')).toBeNull();
			expect(os.popups.value.length).toBeGreaterThan(0);
			expect(prevErrorHandler).not.toHaveBeenCalled();
			expect(rejections).toEqual([]);
		} finally {
			unmount();
		}

		const packets = await finish();
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([]);
		expect(packets.flatMap(p => p.counters).filter(c => c.name === 'ui_crash')).toEqual([]);
	});

	test('still reports 500 INTERNAL_ERROR from MkSignin to RenderBoundary', async () => {
		const finish = collectBeacons();
		initExperienceTelemetry({ ui: 'classic', apiUrl: '/api', version: '1.2.3', deferCollectors: true });
		mocks.misskeyApi.mockImplementation((endpoint: string) => {
			if (endpoint === 'users/show') return Promise.reject({ code: 'NO_SUCH_USER', httpStatus: 404, kind: 'client' });
			return Promise.reject({
				id: 'err-500',
				code: 'INTERNAL_ERROR',
				message: 'Internal error',
				kind: 'server',
				httpStatus: 500,
			});
		});

		const { root, prevErrorHandler, unmount } = await mountSignin();
		try {
			(root.querySelector('[data-testid="submit-username"]') as HTMLButtonElement).click();
			await new Promise(resolve => setTimeout(resolve, 30));
			expect(root.querySelector('[data-testid="signin-loading"]')).toBeNull();
			expect(os.popups.value.length).toBeGreaterThan(0);
			expect(prevErrorHandler).toHaveBeenCalledTimes(1);
		} finally {
			unmount();
		}

		const packets = await finish();
		expect(packets.flatMap(p => p.crashSamples ?? [])).toEqual([
			expect.objectContaining({
				errorType: 'RenderBoundary',
				message: 'INTERNAL_ERROR: Internal error',
			}),
		]);
	});
});
