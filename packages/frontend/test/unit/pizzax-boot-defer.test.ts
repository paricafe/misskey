/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Pizzax, configurePizzaxRemoteLoadScheduler } from '@/lib/pizzax.js';
import { resetRegistryBulkLoaderForTest } from '@/utility/registry-bulk-loader.js';
import { get, set } from '@/utility/idb-proxy.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const mocks = vi.hoisted(() => ({
	account: { id: 'account-A' } as { id: string } | null,
}));

vi.mock('@/utility/typed-broadcast-channel.js', () => ({
	TypedBroadcastChannel: class {
		addEventListener() {}
		postMessage() {}
	},
}));
vi.mock('@/i.js', () => ({ get $i() { return mocks.account; } }));
vi.mock('@/store.js', () => ({ store: { ready: Promise.resolve() } }));
vi.mock('@/utility/idb-proxy.js', () => ({ get: vi.fn(), set: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));

beforeEach(() => {
	vi.useFakeTimers();
	mocks.account = { id: 'account-A' };
	vi.mocked(get).mockReset().mockResolvedValue(null);
	vi.mocked(set).mockReset().mockResolvedValue(undefined);
	vi.mocked(misskeyApi).mockReset();
	configurePizzaxRemoteLoadScheduler(null);
	resetRegistryBulkLoaderForTest();
});

afterEach(() => {
	configurePizzaxRemoteLoadScheduler(null);
	resetRegistryBulkLoaderForTest();
	vi.useRealTimers();
});

describe('Pizzax deferred remote sync and dirty-key protection', () => {
	test('routes remote registry load through the configured scheduler with low priority', async () => {
		const queued: Array<{ id: string; run: (signal: AbortSignal) => Promise<void> }> = [];
		configurePizzaxRemoteLoadScheduler((id, run) => {
			queued.push({ id, run });
		});
		vi.mocked(misskeyApi).mockResolvedValue({ accountSetupWizard: -1, memo: 'remote-memo' });

		const state = new Pizzax('base', {
			accountSetupWizard: { where: 'account', default: 0 },
			memo: { where: 'account', default: null as string | null },
		});
		await state.ready;
		await vi.advanceTimersByTimeAsync(10);

		expect(queued).toHaveLength(1);
		expect(queued[0]!.id).toBe('boot:pizzax:base');
		expect(misskeyApi).not.toHaveBeenCalled();

		const controller = new AbortController();
		await queued[0]!.run(controller.signal);
		await state.loaded;

		expect(misskeyApi).toHaveBeenCalledWith(
			'i/registry/get-all',
			{ scope: ['client', 'base'] },
			undefined,
			controller.signal,
			{ priority: 'low', silent: true },
		);
		expect(state.remoteSyncState).toBe('confirmed');
		expect(state.isAccountKeyConfirmed('accountSetupWizard')).toBe(true);
		expect(state.s.accountSetupWizard).toBe(-1);
		expect(state.s.memo).toBe('remote-memo');
	});

	test('does not overwrite account keys modified locally before delayed remote sync completes', async () => {
		const queued: Array<(signal: AbortSignal) => Promise<void>> = [];
		configurePizzaxRemoteLoadScheduler((_id, run) => {
			queued.push(run);
		});
		vi.mocked(misskeyApi).mockImplementation(async (endpoint) => {
			if (endpoint === 'i/registry/get-all') {
				return { memo: 'stale-remote', accountSetupWizard: -1 };
			}
			return undefined;
		});

		const state = new Pizzax('dirty-test', {
			accountSetupWizard: { where: 'account', default: 0 },
			memo: { where: 'account', default: null as string | null },
		});
		await state.ready;
		await vi.advanceTimersByTimeAsync(10);

		await state.set('memo', 'fresh-local-edit');
		await queued[0]!(new AbortController().signal);
		await state.loaded;

		expect(state.s.memo).toBe('fresh-local-edit');
		expect(state.s.accountSetupWizard).toBe(-1);
		expect(vi.mocked(set)).toHaveBeenCalledWith(
			'pizzax::dirty-test::cache::account-A',
			expect.objectContaining({ memo: 'fresh-local-edit', accountSetupWizard: -1 }),
		);
	});

	test('settles loaded as unavailable without confirming cold defaults when remote sync fails or times out', async () => {
		configurePizzaxRemoteLoadScheduler(() => {});
		const state = new Pizzax('timeout-test', {
			accountSetupWizard: { where: 'account', default: 0 },
		});
		await state.ready;
		await vi.advanceTimersByTimeAsync(8001);
		await state.loaded;

		expect(state.remoteSyncState).toBe('unavailable');
		expect(state.isAccountKeyConfirmed('accountSetupWizard')).toBe(false);
		expect(state.s.accountSetupWizard).toBe(0);
	});

	test('keeps cached account keys confirmed even when remote sync fails', async () => {
		vi.mocked(get).mockImplementation(async (key) => {
			if (key === 'pizzax::cached-test::cache::account-A') {
				return { accountSetupWizard: 0 };
			}
			return null;
		});
		vi.mocked(misskeyApi).mockRejectedValue(new Error('network error'));

		const state = new Pizzax('cached-test', {
			accountSetupWizard: { where: 'account', default: 0 },
		});
		await state.ready;
		await vi.advanceTimersByTimeAsync(10);
		await state.loaded;

		expect(state.remoteSyncState).toBe('cached');
		expect(state.isAccountKeyConfirmed('accountSetupWizard')).toBe(true);
	});

	test('notifies onRemoteConfirmed when remote sync completes after timeout settlement', async () => {
		const queued: Array<(signal: AbortSignal) => Promise<void>> = [];
		configurePizzaxRemoteLoadScheduler((_id, run) => {
			queued.push(run);
		});
		vi.mocked(misskeyApi).mockResolvedValue({ accountSetupWizard: 0 });

		const state = new Pizzax('late-confirm-test', {
			accountSetupWizard: { where: 'account', default: 0 },
		});
		await state.ready;
		await vi.advanceTimersByTimeAsync(8001);
		await state.loaded;
		expect(state.remoteSyncState).toBe('unavailable');

		const confirmed = vi.fn();
		state.onRemoteConfirmed(confirmed);
		expect(confirmed).not.toHaveBeenCalled();

		await queued[0]!(new AbortController().signal);
		expect(state.remoteSyncState).toBe('confirmed');
		expect(state.isAccountKeyConfirmed('accountSetupWizard')).toBe(true);
		expect(confirmed).toHaveBeenCalledOnce();
	});

	test('coalesces concurrent Pizzax stores into one scheduled get-all-bulk request', async () => {
		const queued: Array<{ id: string; run: (signal: AbortSignal) => Promise<void> }> = [];
		configurePizzaxRemoteLoadScheduler((id, run) => {
			queued.push({ id, run });
		});
		vi.mocked(misskeyApi).mockResolvedValueOnce([
			{ memo: 'base-memo' },
			{ theme: 'dark' },
		]);

		const base = new Pizzax('base', { memo: { where: 'account', default: '' } });
		const deck = new Pizzax('deck', { theme: { where: 'account', default: 'light' } });
		await Promise.all([base.ready, deck.ready]);
		await vi.advanceTimersByTimeAsync(10);

		expect(queued).toHaveLength(1);
		await queued[0]!.run(new AbortController().signal);
		await Promise.all([base.loaded, deck.loaded]);

		expect(misskeyApi).toHaveBeenCalledTimes(1);
		expect(misskeyApi).toHaveBeenCalledWith(
			'i/registry/get-all-bulk',
			{ scopes: [['client', 'base'], ['client', 'deck']] },
			undefined,
			expect.any(AbortSignal),
			{ priority: 'low', silent: true },
		);
		expect(base.s.memo).toBe('base-memo');
		expect(deck.s.theme).toBe('dark');
	});
});
