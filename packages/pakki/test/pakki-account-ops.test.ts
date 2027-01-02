/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { signoutPakki } from '@/runtime/account-ops.js';

describe('signoutPakki pushManager guard', () => {
	const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

	afterEach(() => {
		if (originalServiceWorker) Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
		else Reflect.deleteProperty(navigator, 'serviceWorker');
	});

	it('still unregisters service workers when registration.pushManager is undefined', async () => {
		const unregister = vi.fn().mockResolvedValue(true);
		Object.defineProperty(navigator, 'serviceWorker', {
			configurable: true,
			value: {
				controller: {},
				ready: Promise.resolve({ pushManager: undefined }),
				getRegistrations: vi.fn().mockResolvedValue([{ unregister }]),
			},
		});

		await signoutPakki();
		expect(unregister).toHaveBeenCalledTimes(1);
	});
});
