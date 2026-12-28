/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import { runTimelineRetry } from '@@/js/telemetry/flows.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import type { PakkiPaginatorHandle } from './use-pakki-paginator.js';

type Props = {
	paginator: Pick<PakkiPaginatorHandle, 'items' | 'fetching' | 'moreFetching' | 'canFetchOlder' | 'canFetchNewer'
		| 'autoFetchOlderPaused' | 'autoFetchNewerPaused' | 'fetchOlder' | 'fetchNewer'
		| 'canSpeculativePrefetchOlder' | 'prefetchOlder' | 'timelineTelemetry'>;
	newer?: boolean;
	automatic?: boolean;
	throttled?: boolean;
	className: string;
	buttonClassName?: string;
	loadingClassName?: string;
	mini?: boolean;
	lead?: number;
};

export function PakkiLoadMoreSentinel({
	paginator, newer = false, automatic = true, throttled = false, className, buttonClassName, loadingClassName, mini, lead = 0,
}: Props) {
	const sentinel = useRef<HTMLDivElement>(null);
	const lastTrigger = useRef<number | null>(null);
	const canFetch = newer ? paginator.canFetchNewer : paginator.canFetchOlder;
	const paused = newer ? paginator.autoFetchNewerPaused : paginator.autoFetchOlderPaused;
	const { fetchNewer, fetchOlder } = paginator;
	const loadMore = useCallback(() => (newer ? fetchNewer({ directional: true }) : fetchOlder()), [fetchNewer, fetchOlder, newer]);
	const observe = automatic && canFetch && !paused && !paginator.fetching && !paginator.moreFetching;

	useEffect(() => {
		const el = sentinel.current;
		if (!el || !observe || typeof window.IntersectionObserver !== 'function') return;
		let timer: number | undefined;
		let disposed = false;
		const trigger = () => {
			timer = undefined;
			lastTrigger.current = Date.now();
			void loadMore();
		};
		const observer = new window.IntersectionObserver(entries => {
			if (disposed) return;
			if (!entries.some(entry => entry.isIntersecting)) {
				window.clearTimeout(timer);
				timer = undefined;
				return;
			}
			if (timer != null) return;
			const delay = throttled && lastTrigger.current != null ? lastTrigger.current + 500 - Date.now() : 0;
			if (delay > 0) timer = window.setTimeout(trigger, delay);
			else trigger();
		}, { root: getPakkiScrollContainer(el), rootMargin: `${lead}px 0px` });
		observer.observe(el);
		return () => {
			disposed = true;
			window.clearTimeout(timer);
			observer.disconnect();
		};
	}, [observe, loadMore, throttled, paginator.items.length, lead]);

	const observeLookahead = !newer && observe && Boolean(paginator.canSpeculativePrefetchOlder?.());
	useEffect(() => {
		const el = sentinel.current;
		if (!el || !observeLookahead || typeof window.IntersectionObserver !== 'function') return;
		const observer = new window.IntersectionObserver(entries => {
			if (entries.some(entry => entry.isIntersecting)) {
				paginator.prefetchOlder?.();
			}
		}, { root: getPakkiScrollContainer(el), rootMargin: '1400px 0px' });
		observer.observe(el);
		return () => {
			observer.disconnect();
		};
	}, [observeLookahead, paginator.prefetchOlder, paginator.items.length]);

	if (!canFetch) return null;
	const waiting = Boolean(paginator.moreFetching);
	return h('div', {
		ref: sentinel,
		className: waiting && loadingClassName ? loadingClassName : className,
		'data-pakki-infinite-sentinel': waiting ? undefined : 'true',
		style: { overflowAnchor: 'none' },
	},
	h(PakkiButton, {
		primary: true,
		rounded: true,
		wait: waiting,
		className: buttonClassName,
		style: { position: 'relative' },
		onClick: () => {
			if (paused) runTimelineRetry(paginator.timelineTelemetry, loadMore);
			else void loadMore();
		},
	},
	h('span', { style: waiting ? { visibility: 'hidden' } : undefined }, paused ? pakkiI18n.ts.retry : pakkiI18n.ts.loadMore),
	waiting && h('span', {
		style: {
			position: 'absolute',
			inset: 0,
			display: 'flex',
			alignItems: 'center',
			justifyContent: 'center',
			pointerEvents: 'none',
		},
	}, h(PakkiLoading, { em: true, colored: false, mini })),
	));
}
