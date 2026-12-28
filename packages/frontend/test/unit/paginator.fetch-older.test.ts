/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { afterEach, expect, test, vi } from 'vitest';
import { computed, ref } from 'vue';
import type { DirectiveBinding } from 'vue';
import * as telemetry from '@@/js/telemetry/index.js';
import type { MisskeyEntity } from '@/utility/paginator.js';
import MkPagination from '@/components/MkPagination.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { Paginator } from '@/utility/paginator.js';

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn() }));
vi.mock('@/preferences.js', () => ({ prefer: { s: {}, r: { enableInfiniteScroll: { value: true } } } }));
vi.mock('@/os.js', () => ({}));
vi.mock('@/components/MkPaginationControl.vue', () => ({ default: {} }));
vi.mock('@/components/MkPullToRefresh.vue', () => ({ default: {} }));
vi.mock('@/components/MkButton.vue', async () => {
	const { defineComponent, h } = await import('vue');
	return {
		default: defineComponent({
			props: { wait: Boolean },
			setup: (props, { slots }) => () => h('button', { disabled: props.wait }, slots.default?.()),
		}),
	};
});

const api = vi.mocked(misskeyApi);
const rateLimitError = { status: 429, code: 'RATE_LIMIT_EXCEEDED' };

function page(id: string): MisskeyEntity[] {
	return [{ id, createdAt: '2026-01-01T00:00:00Z' }];
}

afterEach(() => {
	cleanup();
	api.mockReset();
});

test.each(['newest', 'oldest'] as const)('MkPagination ignores a queued appearance callback after 429 and resumes after a manual retry (%s first)', async (order) => {
	api.mockResolvedValueOnce(page('04')).mockRejectedValueOnce(rateLimitError).mockResolvedValueOnce(page('03')).mockResolvedValueOnce(page('02'));
	const paginator = new Paginator('notes/search-by-tag', { order, params: { tag: 'test' } });
	const appear = vi.fn<(_element: HTMLElement, binding: DirectiveBinding<(() => void) | null>) => void>();
	const view = render(MkPagination, {
		props: { paginator, direction: order === 'oldest' ? 'up' : 'down' },
		global: {
			directives: { appear: { mounted: appear } },
			stubs: { MkLoading: true, MkError: true, MkResult: true },
		},
	});

	await view.findByRole('button');
	const loadOnAppear = appear.mock.lastCall?.[1].value;
	expect(loadOnAppear).toBeTypeOf('function');
	loadOnAppear?.();

	await waitFor(() => {
		expect(paginator.fetchOlderFailed.value).toBe(true);
		expect(appear.mock.lastCall?.[1].value).toBeNull();
	});
	// The throttled directive can still invoke the callback from the unmounted button.
	loadOnAppear?.();
	expect(api).toHaveBeenCalledTimes(2);
	await fireEvent.click(view.getByRole('button'));

	await waitFor(() => {
		expect(paginator.fetchOlderFailed.value).toBe(false);
		expect(appear.mock.lastCall?.[1].value).toBeTypeOf('function');
	});
	expect(api).toHaveBeenNthCalledWith(3, 'notes/search-by-tag', expect.objectContaining({ untilId: '04' }), undefined, expect.any(AbortSignal));
	appear.mock.lastCall?.[1].value?.();
	await waitFor(() => expect(paginator.items.value.map(item => item.id)).toEqual(
		order === 'oldest' ? ['02', '03', '04'] : ['04', '03', '02'],
	));
	expect(api).toHaveBeenNthCalledWith(4, 'notes/search-by-tag', expect.objectContaining({ untilId: '03' }), undefined, expect.any(AbortSignal));
});

test.each([
	{ method: 'fetchOlder', direction: 'older', loading: 'fetchingOlder', canFetch: 'canFetchOlder' },
	{ method: 'fetchNewer', direction: 'newer', loading: 'fetchingNewer', canFetch: 'canFetchNewer' },
] as const)('ignores a previous tab’s late 429 from $method', async ({ method, direction, loading, canFetch }) => {
	const tag = ref('old');
	const paginator = new Paginator('notes/search-by-tag', {
		computedParams: computed(() => ({ tag: tag.value })),
		initialDirection: direction,
	});
	const previousPage = Promise.withResolvers<MisskeyEntity[]>();
	const currentPage = Promise.withResolvers<MisskeyEntity[]>();
	api.mockResolvedValueOnce(page('02')).mockReturnValueOnce(previousPage.promise)
		.mockResolvedValueOnce(page('04')).mockReturnValueOnce(currentPage.promise);
	await paginator.init();
	const previousFetch = paginator[method]();

	tag.value = 'new';
	await paginator.reload();
	expect(paginator[loading].value).toBe(false);
	const currentFetch = paginator[method]();
	expect(api).toHaveBeenNthCalledWith(4, 'notes/search-by-tag', expect.objectContaining({ tag: 'new' }), undefined, expect.any(AbortSignal));

	previousPage.reject(rateLimitError);
	await previousFetch;
	expect(paginator.fetchOlderFailed.value).toBe(false);
	expect(paginator[loading].value).toBe(true);
	expect(paginator[canFetch].value).toBe(true);
	expect(paginator.items.value).toEqual(page('04'));

	currentPage.resolve(page(direction === 'older' ? '03' : '05'));
	await currentFetch;
	expect(paginator[loading].value).toBe(false);
	expect(paginator.items.value.map(item => item.id)).toEqual(direction === 'older' ? ['04', '03'] : ['05', '04']);
});

test('counts manual timeline retries after a failed page and ignores normal load-more clicks', async () => {
	const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
	const histogram = vi.spyOn(telemetry, 'recordTelemetryHistogram');
	try {
		api.mockResolvedValueOnce(page('04')).mockRejectedValueOnce(rateLimitError)
			.mockRejectedValueOnce(rateLimitError).mockResolvedValueOnce(page('03'));
		const paginator = new Paginator('notes/timeline', {});
		const view = render(MkPagination, {
			props: { paginator, direction: 'down' },
			global: {
				directives: { appear: {} },
				stubs: { MkLoading: true, MkError: true, MkResult: true },
			},
		});
		const more = await view.findByRole('button');
		await fireEvent.click(more);
		await waitFor(() => expect(paginator.fetchOlderFailed.value).toBe(true));
		await fireEvent.click(more);
		await waitFor(() => expect(counter).toHaveBeenCalledWith('tl_retry_fail', 'global'));
		await fireEvent.click(more);
		await waitFor(() => expect(counter).toHaveBeenCalledWith('tl_retry_ok', 'global'));
		expect(counter.mock.calls).toEqual([['tl_sync_fail', 'global'], ['tl_retry_fail', 'global'], ['tl_retry_ok', 'global']]);
		expect(histogram).toHaveBeenCalledExactlyOnceWith('tl_sync_recover_ms', 'global', expect.any(Number));
		expect(api).toHaveBeenCalledTimes(4);
	} finally {
		counter.mockRestore();
		histogram.mockRestore();
	}
});

test('MkPagination keeps the load-more button mounted in-place while fetchingOlder is in flight', async () => {
	const olderPage = Promise.withResolvers<MisskeyEntity[]>();
	api.mockResolvedValueOnce(page('04')).mockReturnValueOnce(olderPage.promise);
	const paginator = new Paginator('users/notes', { params: { userId: 'u1' } });
	const appear = vi.fn<(_element: HTMLElement, binding: DirectiveBinding<(() => void) | null>) => void>();
	const view = render(MkPagination, {
		props: { paginator, direction: 'down' },
		global: {
			directives: { appear: { mounted: appear } },
			stubs: { MkLoading: true, MkError: true, MkResult: true },
		},
	});

	const buttonBefore = await view.findByRole('button');
	expect((buttonBefore as HTMLButtonElement).disabled).toBe(false);
	expect(appear).toHaveBeenCalledTimes(1);

	appear.mock.lastCall?.[1].value?.();
	await waitFor(() => expect(paginator.fetchingOlder.value).toBe(true));

	const buttonDuring = view.getByRole('button') as HTMLButtonElement;
	expect(buttonDuring).toBe(buttonBefore);
	expect(buttonDuring.disabled).toBe(true);

	olderPage.resolve(page('03'));
	await waitFor(() => expect(paginator.fetchingOlder.value).toBe(false));
	expect(view.getByRole('button')).toBe(buttonBefore);
	expect((view.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
	expect(appear).toHaveBeenCalledTimes(2);
});

test('MkPagination pauses downward order=oldest fetchNewer on 429 or duplicate stalled cursor instead of infinite looping', async () => {
	api.mockResolvedValueOnce(page('01'))
		.mockRejectedValueOnce(rateLimitError)
		.mockResolvedValueOnce(page('01'))
		.mockResolvedValueOnce(page('02'));
	const paginator = new Paginator('notes/search-by-tag', {
		order: 'oldest',
		initialDirection: 'newer',
		params: { tag: 'test' },
	});
	const appear = vi.fn<(_element: HTMLElement, binding: DirectiveBinding<(() => void) | null>) => void>();
	const view = render(MkPagination, {
		props: { paginator, direction: 'down' },
		global: {
			directives: { appear: { mounted: appear } },
			stubs: { MkLoading: true, MkError: true, MkResult: true },
		},
	});

	await view.findByRole('button');
	appear.mock.lastCall?.[1].value?.();
	await waitFor(() => {
		expect(paginator.fetchNewerFailed.value).toBe(true);
		expect(appear.mock.lastCall?.[1].value).toBeNull();
	});
	expect(api).toHaveBeenCalledTimes(2);

	await fireEvent.click(view.getByRole('button'));
	await waitFor(() => {
		expect(api).toHaveBeenCalledTimes(3);
		expect(paginator.fetchingNewer.value).toBe(false);
		expect(paginator.fetchNewerFailed.value).toBe(true);
		expect(appear.mock.lastCall?.[1].value).toBeNull();
	});

	await fireEvent.click(view.getByRole('button'));
	await waitFor(() => {
		expect(paginator.fetchNewerFailed.value).toBe(false);
		expect(paginator.items.value.map((x) => x.id)).toEqual(['01', '02']);
	});
});
