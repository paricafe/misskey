/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import MkPushNotificationAllowButton from '@/components/MkPushNotificationAllowButton.vue';

const mocks = vi.hoisted(() => ({
	misskeyApi: vi.fn(),
	instance: { swPublickey: 'public-key' },
	account: { id: 'u1', token: 'token-1' },
}));

vi.mock('@@/js/config.js', () => ({ instanceName: 'Test' }));
vi.mock('@/i.js', () => ({ $i: mocks.account }));
vi.mock('@/instance.js', () => ({ instance: mocks.instance }));
vi.mock('@/os.js', () => ({
	apiWithDialog: vi.fn(),
	promiseDialog: vi.fn(),
	alert: vi.fn(),
}));
vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: mocks.misskeyApi,
}));
vi.mock('@/i18n.js', () => ({
	i18n: {
		ts: {
			subscribePushNotification: 'Subscribe',
			unsubscribePushNotification: 'Unsubscribe',
			pushNotificationAlreadySubscribed: 'Already subscribed',
			pushNotificationNotSupported: 'Not supported',
			pleaseAllowPushNotification: 'Allow',
			browserPushNotificationDisabled: 'Disabled',
		},
		tsx: {
			browserPushNotificationDisabledDescription: () => 'Disabled description',
		},
	},
}));
vi.mock('@/accounts.js', () => ({ getAccounts: vi.fn().mockResolvedValue([]) }));
vi.mock('@/components/MkButton.vue', () => ({
	default: {
		props: ['disabled'],
		template: '<button :disabled="disabled"><slot /></button>',
	},
}));

describe('MkPushNotificationAllowButton', () => {
	const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
	const originalPushManager = Object.getOwnPropertyDescriptor(window, 'PushManager');

	beforeEach(() => {
		mocks.misskeyApi.mockReset();
	});

	afterEach(() => {
		cleanup();
		if (originalServiceWorker) Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
		else Reflect.deleteProperty(navigator, 'serviceWorker');
		if (originalPushManager) Object.defineProperty(window, 'PushManager', originalPushManager);
		else Reflect.deleteProperty(window, 'PushManager');
	});

	test('stays unsupported without throwing when PushManager is absent', async () => {
		Reflect.deleteProperty(window, 'PushManager');
		const ready = Promise.resolve({ pushManager: undefined });
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: { ready },
		});
		const rejections: unknown[] = [];
		const onUnhandled = (ev: PromiseRejectionEvent) => { rejections.push(ev.reason); };
		window.addEventListener('unhandledrejection', onUnhandled);
		try {
			const { getByText } = render(MkPushNotificationAllowButton);
			await ready;
			await new Promise(resolve => setTimeout(resolve, 10));
			const button = getByText('Not supported') as HTMLButtonElement;
			expect(button.disabled).toBe(true);
			expect(rejections).toEqual([]);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandled);
		}
	});

	test('stays unsupported without throwing when registration.pushManager is undefined even if PushManager exists', async () => {
		Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
		const ready = Promise.resolve({ pushManager: undefined });
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: { ready },
		});
		const rejections: unknown[] = [];
		const onUnhandled = (ev: PromiseRejectionEvent) => { rejections.push(ev.reason); };
		window.addEventListener('unhandledrejection', onUnhandled);
		try {
			const { getByText } = render(MkPushNotificationAllowButton);
			await ready;
			await new Promise(resolve => setTimeout(resolve, 10));
			const button = getByText('Not supported') as HTMLButtonElement;
			expect(button.disabled).toBe(true);
			expect(rejections).toEqual([]);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandled);
		}
	});

	test('loads existing server registration when pushManager is available', async () => {
		Object.defineProperty(window, 'PushManager', { configurable: true, value: class {} });
		const getSubscription = vi.fn().mockResolvedValue({ endpoint: 'https://push.example/sub' });
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: { ready: Promise.resolve({ pushManager: { getSubscription } }) },
		});
		mocks.misskeyApi.mockResolvedValueOnce({
			userId: 'u1',
			endpoint: 'https://push.example/sub',
			sendReadMessage: false,
		});

		const { getByText } = render(MkPushNotificationAllowButton);
		await waitFor(() => expect(getByText('Unsubscribe')).toBeTruthy());
		expect(getSubscription).toHaveBeenCalledTimes(1);
		expect(mocks.misskeyApi).toHaveBeenCalledWith('sw/show-registration', { endpoint: 'https://push.example/sub' });
	});
});
