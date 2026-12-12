/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiApi, PakkiApiError } from '@/runtime/api.js';
import { subscribeGlobalEvent } from '@/runtime/global-events.js';
import { getAccount, subscribeSession } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';

type RegistrySession<T> = {
	id: string;
	current: () => boolean;
	stale: () => boolean;
	schedule: (delay?: number) => void;
	save: (key: string, value: T) => Promise<void>;
};

type RegistryHandler<T> = {
	reconcile: (record: T) => Promise<void>;
	refresh?: () => void;
	ignoreUpdate?: (key: string, value: unknown) => boolean;
	dispose: () => void;
};

type RegistrySetup<T> = (session: RegistrySession<T>) => RegistryHandler<Record<string, T>>;

function syncAccount<T>(scope: string[], accepts: (key: string) => boolean, setup: RegistrySetup<T>, id: string, token: string) {
	const controller = new window.AbortController();
	const { signal } = controller;
	let running = false;
	let rerun = false;
	let timer: number | undefined;
	let retryMs = 1000;

	function current() {
		if (signal.aborted || getAccount()?.id !== id || getAccount()?.token !== token) return false;
		const storedAccount = pakkiStorage.getItemAsJson<{ id: string; token: string }>('account');
		return storedAccount?.id === id && storedAccount.token === token;
	}

	function schedule(delay = 0) {
		if (signal.aborted || window.navigator.onLine === false) return;
		if (running) {
			rerun = true;
			return;
		}
		window.clearTimeout(timer);
		timer = window.setTimeout(run, delay);
	}

	const handler = setup({
		id,
		current,
		stale: () => !current() || rerun,
		schedule,
		save: (key, value) => pakkiApi<void>('i/registry/set', { scope, key, value }, token, signal),
	});

	async function reconcile() {
		const registry = await pakkiApi<Record<string, T>>('i/registry/get-all', { scope }, token, signal);
		if (!current() || rerun) return;
		if (!registry || typeof registry !== 'object' || Array.isArray(registry)) throw new Error('Invalid registry response');
		await handler.reconcile(registry);
	}

	async function run() {
		if (!current() || window.navigator.onLine === false) return;
		running = true;
		let failed = false;
		try {
			await reconcile();
			retryMs = 1000;
		} catch (error) {
			if (!current()) return;
			if (error instanceof PakkiApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
				console.warn('[pakki] Registry sync unavailable', error);
				return;
			}
			failed = true;
			if (retryMs === 1000) console.warn('[pakki] Registry sync failed, will retry', error);
		} finally {
			running = false;
			if (rerun || failed) schedule(rerun ? 0 : retryMs);
			if (failed) retryMs = Math.min(retryMs * 2, 60000);
			rerun = false;
		}
	}

	const refresh = () => {
		handler.refresh?.();
		schedule();
	};
	const connected = subscribeGlobalEvent('mainStreamConnected', refresh);
	const updated = subscribeGlobalEvent('registryUpdated', event => {
		if (!accepts(event.key) || event.scope?.length !== scope.length || !event.scope.every((part, i) => part === scope[i])) return;
		if (!current() || handler.ignoreUpdate?.(event.key, event.value)) return;
		schedule();
	});
	window.addEventListener('online', refresh, { signal });
	window.addEventListener('pageshow', ev => { if (ev.persisted) refresh(); }, { signal });
	window.document.addEventListener('visibilitychange', () => {
		if (!window.document.hidden) schedule();
	}, { signal });
	schedule();

	return () => {
		controller.abort();
		window.clearTimeout(timer);
		handler.dispose();
		connected();
		updated();
	};
}

export function startPakkiRegistrySync<T>(scope: string[], accepts: (key: string) => boolean, setup: RegistrySetup<T>) {
	let account = getAccount();
	const start = () => account?.token ? syncAccount(scope, accepts, setup, account.id, account.token) : undefined;
	let stop = start();
	const unsubscribe = subscribeSession(() => {
		const next = getAccount();
		if (next?.id === account?.id && next?.token === account?.token) return;
		stop?.();
		account = next;
		stop = start();
	});
	return () => {
		unsubscribe();
		stop?.();
	};
}

export type LayoutSession<T> = Omit<RegistrySession<T>, 'save'> & { save: (value: T) => Promise<void> };

export function startPakkiLayoutSync<T>(scope: string[], key: string, setup: (session: LayoutSession<T>) => RegistryHandler<T | undefined>) {
	return startPakkiRegistrySync<T>(scope, name => name === key, session => {
		const handler = setup({ ...session, save: value => session.save(key, value) });
		return { ...handler, reconcile: registry => handler.reconcile(registry[key]) };
	});
}
