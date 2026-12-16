/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/vue';
import { reactive, nextTick } from 'vue';
import type * as Misskey from 'misskey-js';

const mockState = vi.hoisted(() => ({
	account: null as null | Record<string, unknown>,
	apiDeferred: null as null | Promise<unknown>,
}));

vi.mock('@/i.js', () => ({
	get $i() {
		return mockState.account;
	},
}));

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(() => mockState.apiDeferred ?? new Promise(() => {})),
}));

vi.mock('@/router.js', () => ({
	useRouter: () => ({
		replace: vi.fn(),
		push: vi.fn(),
	}),
}));

vi.mock('@/page.js', () => ({
	definePage: vi.fn(),
}));

import UserRaw from '@/pages/user/raw.vue';
import UserIndex from '@/pages/user/index.vue';

function createSelfAccount(): Record<string, unknown> {
	return reactive({
		id: 'u1',
		name: 'Alice',
		username: 'alice',
		host: null,
		avatarUrl: null,
		avatarBlurhash: null,
		avatarDecorations: [],
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		createdAt: '2026-01-01T00:00:00.000Z',
		token: 'super-secret-session-token',
	});
}

describe('pages/user token sanitization', () => {
	afterEach(() => {
		mockState.account = null;
		mockState.apiDeferred = null;
		cleanup();
	});

	test('raw.vue strips account token before rendering MkObjectView', () => {
		const accountWithToken = createSelfAccount() as unknown as Misskey.entities.UserDetailed;

		const rendered = render(UserRaw, {
			props: {
				user: accountWithToken,
			},
			global: {
				stubs: {
					MkAvatar: true,
					MkUserName: true,
					MkKeyValue: { template: '<div><slot name="key"/><slot name="value"/></div>' },
					MkTime: true,
					FormSection: { template: '<section><slot/></section>' },
					MkObjectView: {
						props: ['value'],
						template: '<pre data-testid="raw-json">{{ JSON.stringify(value) }}</pre>',
					},
				},
			},
		});

		const rawText = rendered.getByTestId('raw-json').textContent ?? '';
		expect(rawText).toContain('"username":"alice"');
		expect(rawText).not.toContain('super-secret-session-token');
		expect(rawText).not.toContain('"token"');
		expect((accountWithToken as unknown as { token?: string }).token).toBe('super-secret-session-token');
	});

	test('user/index.vue strips token from $i self-match before passing user to child tabs', async () => {
		mockState.account = createSelfAccount();

		const rendered = render(UserIndex, {
			props: {
				acct: 'alice',
				page: 'home',
			},
			global: {
				stubs: {
					PageWithHeader: { template: '<div><slot/></div>' },
					XHome: {
						props: ['user'],
						template: '<pre data-testid="child-user">{{ JSON.stringify(user) }}</pre>',
					},
					MkError: true,
					MkLoading: true,
				},
			},
		});

		await nextTick();
		const childText = rendered.getByTestId('child-user').textContent ?? '';
		expect(childText).toContain('"username":"alice"');
		expect(childText).not.toContain('super-secret-session-token');
		expect(childText).not.toContain('"token"');
		expect(mockState.account.token).toBe('super-secret-session-token');
	});
});
