/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { shouldAnimatePakki } from '../../core/pakki-motion.js';
import { pakkiI18n } from '../../core/runtime.js';
import { isStreamReconnecting } from '../../runtime/api.js';
import { cx, h } from '../../shell/h.js';
import { PakkiSystemIcon } from '../../overlays/PakkiSystemIcon.js';
import { getPakkiScrollContainer, scrollPakkiToTop } from '../../ui/shared-gesture-state.js';
import styles from '../timeline/pakki-timeline.module.scss';
import type { PakkiPaginatorHandle } from './use-pakki-paginator.js';
import type { RefObject } from 'react';
import type * as Misskey from 'misskey-js';

export function usePakkiTimelineRecovery(
	root: RefObject<HTMLElement | null>,
	page: RefObject<PakkiPaginatorHandle<Misskey.entities.Note>>,
	active: boolean,
	realtime: boolean,
	source: string,
	animate: boolean,
	overrideRecover?: (options?: { keepPosition?: boolean }) => Promise<void> | undefined,
) {
	const [syncing, setSyncing] = useState(false);
	const pending = useRef<Promise<void> | null>(null);
	const holdQueuedAtTop = useRef(false);
	const pendingRecoveryWhileHidden = useRef(false);
	const scroller = useRef<HTMLElement | null>(null);
	const overrideRecoverRef = useRef(overrideRecover);
	overrideRecoverRef.current = overrideRecover;
	const atTop = useCallback(() => (scroller.current?.scrollTop ?? window.scrollY) <= 0, []);
	const paused = useCallback(() => window.document.hidden || pending.current != null || (realtime && isStreamReconnecting()), [realtime]);
	const recover = useCallback((options?: { keepPosition?: boolean }) => {
		const cur = page.current;
		if (!active) return;
		if (window.document.hidden) {
			pendingRecoveryWhileHidden.current = true;
			return;
		}
		if (cur.fetching) return;
		pendingRecoveryWhileHidden.current = false;
		if (cur.error) return cur.reload();
		const keepPosition = options?.keepPosition ?? true;
		holdQueuedAtTop.current = keepPosition && atTop();
		const overridden = overrideRecoverRef.current?.({ keepPosition });
		if (overridden) {
			if (pending.current === overridden) return;
			pending.current = overridden;
			setSyncing(true);
			return overridden.finally(() => {
				if (pending.current !== overridden) return;
				pending.current = null;
				setSyncing(false);
			});
		}
		const task = cur.fetchNewer({
			catchUp: true,
			toQueue: keepPosition ? true : () => !atTop(),
		});
		if (pending.current === task) return;
		pending.current = task;
		setSyncing(true);
		return task.finally(() => {
			if (pending.current !== task) return;
			pending.current = null;
			setSyncing(false);
		});
	}, [active, page, atTop]);

	useEffect(() => {
		if (!active) return;
		scroller.current = getPakkiScrollContainer(root.current);
		const target = scroller.current ?? window;
		const onScroll = () => {
			if (!atTop()) holdQueuedAtTop.current = false;
			else if (!paused() && !holdQueuedAtTop.current && (page.current.aheadQueueCount || page.current.hasCatchUpGap)) page.current.releaseQueue();
		};
		const resume = () => {
			if (window.document.hidden) return;
			const hadPendingHiddenRecovery = pendingRecoveryWhileHidden.current;
			pendingRecoveryWhileHidden.current = false;
			if ((realtime && !isStreamReconnecting() && !page.current.syncError) || hadPendingHiddenRecovery) {
				void recover();
			}
		};
		target.addEventListener('scroll', onScroll, { passive: true });
		window.document.addEventListener('visibilitychange', resume);
		return () => {
			target.removeEventListener('scroll', onScroll);
			window.document.removeEventListener('visibilitychange', resume);
			pending.current = null;
			setSyncing(false);
		};
	}, [active, source, root, page, realtime, atTop, paused, recover]);

	const show = useCallback(() => {
		if (!root.current) return;
		holdQueuedAtTop.current = false;
		const overridden = overrideRecoverRef.current?.();
		if (overridden) {
			scrollPakkiToTop(root.current, { behavior: animate && shouldAnimatePakki() ? 'smooth' : 'instant' });
			if (pending.current !== overridden) {
				pending.current = overridden;
				setSyncing(true);
				void overridden.finally(() => {
					if (pending.current !== overridden) return;
					pending.current = null;
					setSyncing(false);
				});
			}
			return;
		}
		scrollPakkiToTop(root.current, { behavior: animate && shouldAnimatePakki() ? 'smooth' : 'instant' });
		if (atTop()) page.current.releaseQueue();
	}, [animate, atTop, root, page]);

	return { paused, atTop, recover, show, syncing };
}

export function PakkiTimelineQueue({ count, hasGap = false, syncing, show, managed }: {
	count: number; hasGap?: boolean; syncing: boolean; show: () => void; managed?: boolean;
}) {
	const [loading, setLoading] = useState(syncing);
	const started = useRef(0);
	const button = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (!syncing || !shouldAnimatePakki()) return;
		started.current = Date.now();
		setLoading(true);
	}, [syncing]);
	useEffect(() => {
		if (!syncing && loading) {
			const remaining = Math.max(0, 330 - (Date.now() - started.current));
			if (!count && button.current?.animate && shouldAnimatePakki()) {
				const exit = button.current.animate([
					{ opacity: 1, translate: '0 0', scale: 1 },
					{ opacity: 0, translate: '0 -6px', scale: .94 },
				], { delay: remaining, duration: 150, easing: 'ease-in', fill: 'forwards' });
				exit.onfinish = () => setLoading(false);
				return () => {
					exit.onfinish = null;
					exit.cancel();
				};
			}
			const timer = window.setTimeout(() => setLoading(false), remaining);
			return () => window.clearTimeout(timer);
		}
		return undefined;
	}, [syncing, loading, count]);

	const busy = syncing || (loading && shouldAnimatePakki());
	if (!busy && !count && !hasGap) return null;
	const label = count > 0 ? `${pakkiI18n.ts.newNote} (${count})` : pakkiI18n.ts.retry;
	return h('div', {
		className: cx(styles.newWrap, managed && styles.newWrapManaged),
		'data-pakki-timeline-queue': 'true',
		'aria-live': 'polite',
	},
	h('button', {
		ref: button, type: 'button', className: cx('_button', styles.newButton), disabled: busy,
		'aria-busy': busy, 'aria-label': busy ? pakkiI18n.ts.loading : label, onClick: show,
	},
	h('span', { className: styles.newIcon, 'aria-hidden': true },
		busy ? h(PakkiSystemIcon, { type: 'waiting', inline: true }) : h('i', { className: 'ti ti-circle-arrow-up' }),
	),
	h('span', { className: styles.newLabel }, h('span', null, busy ? null : label)),
	));
}
