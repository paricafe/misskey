/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	pakkiApi,
	pakkiIntentPrefetchStore,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
} from '../src/core/api-client.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import {
	cancelPakkiRouteOnHover,
	disposePakkiWarmup,
	fetchPakkiNoteDetailWithIntent,
	fetchPakkiUserDetailWithIntent,
	prefetchPakkiRoute,
	prefetchPakkiRouteOnHover,
} from '../src/core/pakki-warmup.js';

describe('Pakki intent data prefetch', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		Object.defineProperty(window.document, 'visibilityState', {
			value: 'visible',
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'onLine', {
			value: true,
			configurable: true,
		});
		Object.defineProperty(window.navigator, 'connection', {
			value: { saveData: false, effectiveType: '4g' },
			configurable: true,
		});
	});

	afterEach(() => {
		disposePakkiWarmup();
		resetPakkiApiRuntime();
		vi.useRealTimers();
	});

	it('cancels hover < 120ms, shares single notes/detail call after 120ms hover, and clears cache on mutations', async () => {
		const request = vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/detail') {
				return {
					note: { id: 'n-pakki-1' },
					conversation: [],
					children: [],
					childrenPreviews: {},
					hasChildrenNoteIds: [],
					clips: [],
					state: null,
				};
			}
			if (endpoint === 'users/detail') {
				return {
					user: { id: 'u-pakki-1' },
					notes: [],
					mediaNotes: null,
					featuredNotes: null,
				};
			}
			return {};
		});
		setPakkiApiRuntime({ request } as unknown as PakkiApiRuntime);

		prefetchPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(119);
		cancelPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(200);
		expect(request).not.toHaveBeenCalled();

		prefetchPakkiRouteOnHover('/notes/npakki1');
		await vi.advanceTimersByTimeAsync(120);
		expect(request).toHaveBeenCalledTimes(1);
		expect(request).toHaveBeenCalledWith(
			'notes/detail',
			{ noteId: 'npakki1', forceClips: false },
			undefined,
			undefined,
			{ silent: true, deferIngest: true },
		);

		const res = await fetchPakkiNoteDetailWithIntent({ noteId: 'npakki1', forceClips: false });
		expect(res.note.id).toBe('n-pakki-1');
		expect(request).toHaveBeenCalledTimes(1);

		prefetchPakkiRoute('/@alice');
		await Promise.resolve();
		expect(request).toHaveBeenCalledTimes(2);
		expect(request).toHaveBeenLastCalledWith(
			'users/detail',
			{ username: 'alice', host: null, notesLimit: 10, filesLimit: 0, skipViewCount: true },
			undefined,
			undefined,
			{ silent: true },
		);
		expect(pakkiIntentPrefetchStore.size).toBe(1);

		await pakkiApi('notes/reactions/create', { noteId: 'npakki1', reaction: '👍' });
		expect(pakkiIntentPrefetchStore.size).toBe(0);

		const userRes = await fetchPakkiUserDetailWithIntent({
			username: 'alice',
			host: null,
			notesLimit: 10,
			filesLimit: 0,
		});
		expect(userRes.user.id).toBe('u-pakki-1');
		expect(request.mock.calls.filter(call => call[0] === 'users/detail')).toHaveLength(2);
	});
});
