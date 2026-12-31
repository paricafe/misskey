/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import ResetPasswordPage from '@/pages/reset-password.vue';

const mocks = vi.hoisted(() => ({
	apiWithDialog: vi.fn(),
	popupAsyncWithDialog: vi.fn(),
	routerPush: vi.fn(),
}));

vi.mock('@/os.js', () => ({
	apiWithDialog: mocks.apiWithDialog,
	popupAsyncWithDialog: mocks.popupAsyncWithDialog,
}));

vi.mock('@/router.js', () => ({
	mainRouter: {
		push: mocks.routerPush,
	},
}));

vi.mock('@/page.js', () => ({
	definePage: vi.fn(),
}));

vi.mock('@/components/global/PageWithHeader.vue', () => ({
	default: { template: '<div><slot /></div>' },
}));

vi.mock('@/components/MkInput.vue', () => ({
	default: {
		props: ['modelValue', 'type'],
		emits: ['update:modelValue'],
		template: '<input :type="type" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
	},
}));

vi.mock('@/components/MkButton.vue', () => ({
	default: {
		emits: ['click'],
		template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
	},
}));

describe('reset-password.vue', () => {
	beforeEach(() => {
		mocks.apiWithDialog.mockReset();
		mocks.popupAsyncWithDialog.mockReset();
		mocks.routerPush.mockReset();
	});

	afterEach(() => {
		cleanup();
	});

	test.each([
		{ id: '64b6f368-7a7e-4e92-9218-3c816f170174', code: 'INVALID_TOKEN', message: 'Invalid token' },
		{ id: '8c54607b-4f9e-49b0-a824-d48c01494a1f', code: 'EXPIRED_TOKEN', message: 'Expired token' },
	])('passes custom errors, stays on page, and avoids Vue errorHandler on $code', async (apiErr) => {
		const errorHandler = vi.fn();
		mocks.apiWithDialog.mockRejectedValueOnce({ ...apiErr, kind: 'client' });

		const { container, getByRole } = render(ResetPasswordPage, {
			props: { token: 'bad-token' },
			global: {
				components: {
					PageWithHeader: { template: '<div><slot /></div>' },
				},
				config: {
					errorHandler,
				},
			},
		});

		await fireEvent.update(container.querySelector('input')!, 'new-password');
		await fireEvent.click(getByRole('button'));

		await waitFor(() => expect(mocks.apiWithDialog).toHaveBeenCalledTimes(1));
		expect(mocks.apiWithDialog).toHaveBeenCalledWith(
			'reset-password',
			{ token: 'bad-token', password: 'new-password' },
			undefined,
			expect.objectContaining({
				'64b6f368-7a7e-4e92-9218-3c816f170174': expect.objectContaining({ text: expect.any(String) }),
				'8c54607b-4f9e-49b0-a824-d48c01494a1f': expect.objectContaining({ text: expect.any(String) }),
			}),
		);
		expect(mocks.routerPush).not.toHaveBeenCalled();
		expect(errorHandler).not.toHaveBeenCalled();
	});

	test('navigates home when reset-password succeeds', async () => {
		mocks.apiWithDialog.mockResolvedValueOnce(undefined);

		const { container, getByRole } = render(ResetPasswordPage, {
			props: { token: 'good-token' },
			global: {
				components: {
					PageWithHeader: { template: '<div><slot /></div>' },
				},
			},
		});

		await fireEvent.update(container.querySelector('input')!, 'new-password');
		await fireEvent.click(getByRole('button'));

		await waitFor(() => expect(mocks.routerPush).toHaveBeenCalledWith('/'));
	});
});
