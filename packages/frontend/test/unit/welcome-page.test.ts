/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import { reactive } from 'vue';
import WelcomePage from '@/pages/welcome.vue';

const mocks = vi.hoisted(() => ({
	fetchInstance: vi.fn(),
	cachedInstance: {} as Record<string, unknown>,
}));

vi.mock('@/instance.js', () => ({
	get instance() {
		return mocks.cachedInstance;
	},
	fetchInstance: mocks.fetchInstance,
}));

vi.mock('@/page.js', () => ({
	definePage: vi.fn(),
}));

vi.mock('@/pages/welcome.setup.vue', () => ({
	default: { template: '<div data-testid="welcome-setup">setup</div>' },
}));

vi.mock('@/pages/welcome.entrance.classic.vue', () => ({
	default: { template: '<div data-testid="welcome-classic">classic</div>' },
}));

vi.mock('@/pages/welcome.entrance.simple.vue', () => ({
	default: { template: '<div data-testid="welcome-simple">simple</div>' },
}));

describe('welcome.vue', () => {
	beforeEach(() => {
		mocks.fetchInstance.mockReset();
		mocks.cachedInstance = reactive({
			requireSetup: false,
			clientOptions: { entrancePageStyle: 'classic' },
		});
	});

	afterEach(() => {
		cleanup();
	});

	test('keeps inline meta fallback rendered and emits no unhandledrejection when fetchInstance rejects with HTTP 403', async () => {
		const rejections: unknown[] = [];
		const onUnhandledRejection = (event: PromiseRejectionEvent) => {
			rejections.push(event.reason);
		};
		window.addEventListener('unhandledrejection', onUnhandledRejection);
		mocks.fetchInstance.mockRejectedValueOnce({
			code: 'HTTP_403',
			message: 'HTTP error 403',
			kind: 'client',
			httpStatus: 403,
		});

		try {
			const { getByTestId } = render(WelcomePage);
			expect(getByTestId('welcome-classic')).toBeTruthy();

			await waitFor(() => expect(mocks.fetchInstance).toHaveBeenCalledTimes(1));
			await new Promise(resolve => setTimeout(resolve, 20));
			expect(getByTestId('welcome-classic')).toBeTruthy();
			expect(rejections).toEqual([]);
		} finally {
			window.removeEventListener('unhandledrejection', onUnhandledRejection);
		}
	});

	test('updates rendered view when fetchInstance resolves with newer meta', async () => {
		mocks.fetchInstance.mockResolvedValueOnce({
			requireSetup: false,
			clientOptions: { entrancePageStyle: 'simple' },
		});

		const { getByTestId } = render(WelcomePage);
		await waitFor(() => expect(getByTestId('welcome-simple')).toBeTruthy());
	});
});
