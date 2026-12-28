/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp, nextTick, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import { Paginator } from '@/utility/paginator.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const channel = { on: vi.fn(), dispose: vi.fn() };
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn().mockResolvedValue([]) }));
vi.mock('@/stream.js', () => ({ useStream: () => ({ useChannel: () => channel }) }));
vi.mock('@/store.js', () => ({ store: { s: { realtimeMode: true }, r: { realtimeMode: ref(true) } } }));
vi.mock('@/instance.js', () => ({ instance: { notesPerOneAd: 0 } }));
vi.mock('@/i.js', () => ({ $i: { id: 'me' } }));
vi.mock('@/utility/sound.js', () => ({}));
vi.mock('@/components/MkButton.vue', () => ({ default: () => null }));
vi.mock('@/components/MkNote.vue', () => ({ default: () => null }));
vi.mock('@/components/MkSkeletonNote.vue', () => ({ default: () => null }));
vi.mock('@/components/MkPullToRefresh.vue', () => ({ default: () => null }));
vi.mock('@/components/MkVirtualList.vue', () => ({ default: () => null }));

const { default: MkStreamingNotesTimeline } = await import('@/components/MkStreamingNotesTimeline.vue');

describe('direct notes and mentions', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.clearAllMocks();
		vi.useRealTimers();
	});

	test.each(['mentions', 'directs'] as const)('%s matches the received history when streaming', async src => {
		vi.useFakeTimers();
		const prepend = vi.spyOn(Paginator.prototype, 'unshiftItems').mockImplementation(() => {});
		const app = createApp(MkStreamingNotesTimeline, { src });
		app.component('MkError', () => null);
		app.component('MkResult', () => null);
		app.component('MkAd', () => null);
		app.component('MkLoading', () => null);
		app.directive('appear', {});
		const host = document.createElement('div');
		document.body.appendChild(host);
		app.mount(host);
		try {
			await vi.advanceTimersByTimeAsync(0);
			await nextTick();
			const mention = channel.on.mock.calls.find(([event]) => event === 'mention')![1];
			const notes = [
				{ id: 'public', userId: 'user', visibility: 'public' },
				{ id: 'self-only', userId: 'me', visibility: 'specified', visibleUserIds: ['me'] },
				{ id: 'received', userId: 'user', visibility: 'specified', visibleUserIds: ['me'] },
				{ id: 'group', userId: 'user', visibility: 'specified', visibleUserIds: ['user', 'other', 'me'] },
				{ id: 'sent', userId: 'me', visibility: 'specified', visibleUserIds: ['me', 'user'] },
				{ id: 'unrelated', userId: 'user', visibility: 'specified', visibleUserIds: ['other'] },
			] satisfies Partial<Misskey.entities.Note>[];
			notes.forEach(note => mention(note));
			await vi.advanceTimersByTimeAsync(30);
			expect(prepend.mock.calls.flatMap(([batch]) => batch.map(note => note.id))).toEqual(
				src === 'directs' ? ['group', 'received'] : ['self-only', 'public'],
			);
			const [endpoint, params] = vi.mocked(misskeyApi).mock.calls[0];
			expect(endpoint).toBe(src === 'directs' ? 'notes/direct-messages' : 'notes/mentions');
			if (src === 'directs') expect(params).toMatchObject({ receivedOnly: true });
			else expect(params).toMatchObject({ excludeDirectMessages: true });
		} finally {
			app.unmount();
			host.remove();
		}
	});
});
