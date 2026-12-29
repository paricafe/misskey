/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
	setPakkiI18n,
} from '../src/index.js';
import { OverviewStats } from '../src/pages/admin/overview/OverviewStatsWidgets.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type { PakkiApiRuntime } from '../src/core/api-client.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flush(): Promise<void> {
	await act(async () => {
		await Promise.resolve();
		await Promise.resolve();
	});
}

describe('Pakki OverviewStats client & UI distribution card', () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		container = window.document.createElement('div');
		window.document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		resetPakkiApiRuntime();
	});

	it('renders 24h client & UI distribution by default and switches between 10m / 24h / 7d windows', async () => {
		const request: PakkiApiRuntime['request'] = async <T = unknown>(endpoint: string) => {
			if (endpoint === 'stats') {
				return {
					notesCount: 500,
					originalNotesCount: 250,
					usersCount: 100,
					originalUsersCount: 40,
					reactionsCount: 99,
					instances: 12,
					driveUsageLocal: 0,
					driveUsageRemote: 0,
				} as T;
			}
			if (endpoint === 'admin/client-usage-stats') {
				return {
					online: {
						ui: { total: 10, pakki: 8, classic: 2, both: 1 },
						platform: { total: 12, web: 6, pwa: 4, app: 2, multi: 1, pakkiPwa: 3 },
						device: { total: 10, pc: 6, mobile: 4, both: 1 },
						clients: {
							pakkiWebPc: 3, pakkiWebMobile: 2, pakkiPwaPc: 1, pakkiPwaMobile: 2,
							classicWebPc: 1, classicWebMobile: 0, classicPwaPc: 1, classicPwaMobile: 0,
						},
					},
					dau: {
						ui: { total: 100, pakki: 75, classic: 25, both: 6 },
						platform: { total: 120, web: 60, pwa: 36, app: 24, multi: 10, pakkiPwa: 30 },
						device: { total: 100, pc: 60, mobile: 40, both: 12 },
						clients: {
							pakkiWebPc: 30, pakkiWebMobile: 15, pakkiPwaPc: 10, pakkiPwaMobile: 20,
							classicWebPc: 15, classicWebMobile: 4, classicPwaPc: 5, classicPwaMobile: 1,
						},
					},
					wau: {
						ui: { total: 200, pakki: 140, classic: 60, both: 20 },
						platform: { total: 250, web: 125, pwa: 75, app: 50, multi: 35, pakkiPwa: 62 },
						device: { total: 200, pc: 110, mobile: 90, both: 25 },
						clients: {
							pakkiWebPc: 50, pakkiWebMobile: 28, pakkiPwaPc: 22, pakkiPwaMobile: 40,
							classicWebPc: 25, classicWebMobile: 22, classicPwaPc: 8, classicPwaMobile: 5,
						},
					},
				} as T;
			}
			return {} as T;
		};

		const requestGet: PakkiApiRuntime['requestGet'] = async <T = unknown>(endpoint: string) => {
			if (endpoint === 'stats') {
				return {
					notesCount: 500,
					originalNotesCount: 250,
					usersCount: 100,
					originalUsersCount: 40,
					reactionsCount: 99,
					instances: 12,
					driveUsageLocal: 0,
					driveUsageRemote: 0,
				} as T;
			}
			if (endpoint === 'get-online-users-count') return { count: 12 } as T;
			if (endpoint === 'emojis') return { emojis: [] } as T;
			return {} as T;
		};

		setPakkiApiRuntime({
			request,
			requestGet,
			connectChannel: () => ({ on: vi.fn(), off: vi.fn(), send: vi.fn(), dispose: vi.fn() }),
			subscribeNote: () => () => {},
		});

		await act(async () => {
			root.render(createElement(OverviewStats));
		});
		await flush();
		await flush();

		const card = container.querySelector('[data-pakki-client-usage-stats="true"]');
		expect(card).not.toBeNull();
		expect(card?.textContent).toContain('75');
		expect(card?.textContent).toContain('(75%)');
		expect(card?.textContent).toContain('25');
		expect(card?.textContent).toContain('(25%)');
		expect(card?.textContent).toContain('30/36');
		expect(card?.textContent).toContain('(60%)');
		expect(card?.textContent).toContain('(40%)');

		const onlineBtn = card?.querySelector('button[data-client-window="online"]') as HTMLButtonElement;
		await act(async () => {
			onlineBtn.click();
		});
		expect(card?.textContent).toContain('(80%)');
		expect(card?.textContent).toContain('3/4');

		const wauBtn = card?.querySelector('button[data-client-window="wau"]') as HTMLButtonElement;
		await act(async () => {
			wauBtn.click();
		});
		expect(card?.textContent).toContain('140');
		expect(card?.textContent).toContain('(70%)');
		expect(card?.textContent).toContain('62/75');
	});

	it('omits client distribution card cleanly without breaking OverviewStats when admin endpoint is unavailable', async () => {
		const request: PakkiApiRuntime['request'] = async <T = unknown>(endpoint: string) => {
			if (endpoint === 'stats') {
				return {
					notesCount: 100,
					originalNotesCount: 80,
					usersCount: 20,
					originalUsersCount: 15,
					reactionsCount: 10,
					instances: 3,
					driveUsageLocal: 0,
					driveUsageRemote: 0,
				} as T;
			}
			if (endpoint === 'admin/client-usage-stats') {
				throw new Error('PERMISSION_DENIED');
			}
			return {} as T;
		};

		const requestGet: PakkiApiRuntime['requestGet'] = async <T = unknown>(endpoint: string) => {
			if (endpoint === 'stats') {
				return {
					notesCount: 100,
					originalNotesCount: 80,
					usersCount: 20,
					originalUsersCount: 15,
					reactionsCount: 10,
					instances: 3,
					driveUsageLocal: 0,
					driveUsageRemote: 0,
				} as T;
			}
			if (endpoint === 'get-online-users-count') return { count: 4 } as T;
			if (endpoint === 'emojis') return { emojis: [] } as T;
			return {} as T;
		};

		setPakkiApiRuntime({
			request,
			requestGet,
			connectChannel: () => ({ on: vi.fn(), off: vi.fn(), send: vi.fn(), dispose: vi.fn() }),
			subscribeNote: () => () => {},
		});

		await act(async () => {
			root.render(createElement(OverviewStats));
		});
		await flush();
		await flush();

		expect(container.querySelector('[data-pakki-overview-stats="true"]')?.textContent).toContain('15');
		expect(container.querySelector('[data-pakki-client-usage-stats="true"]')).toBeNull();
	});
});
