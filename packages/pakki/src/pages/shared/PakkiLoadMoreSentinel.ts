/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef } from 'react';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import type { PakkiPaginatorHandle } from './use-pakki-paginator.js';

type Props = {
	paginator: Pick<PakkiPaginatorHandle, 'items' | 'fetching' | 'moreFetching' | 'canFetchOlder' | 'canFetchNewer'
		| 'autoFetchOlderPaused' | 'autoFetchNewerPaused' | 'fetchOlder' | 'fetchNewer'>;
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
	const loadMore = newer ? paginator.fetchNewer : paginator.fetchOlder;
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

	if (!canFetch) return null;
	if (paginator.moreFetching) {
		return h('div', { className: loadingClassName ?? className }, h(PakkiLoading, { mini }));
	}
	return h('div', { ref: sentinel, className, 'data-pakki-infinite-sentinel': 'true' },
		h(PakkiButton, {
			primary: true,
			rounded: true,
			className: buttonClassName,
			onClick: () => { void loadMore(); },
		}, paused ? pakkiI18n.ts.retry : pakkiI18n.ts.loadMore),
	);
}
