/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef } from 'react';
import { PAKKI_EASING, shouldAnimatePakki } from '../../core/pakki-motion.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import { captureTimelineRemoval, playTimelineRemoval } from './pakki-timeline-removal.js';
import styles from './pakki-pages-shared.module.scss';
import type { TimelineRemoval } from './pakki-timeline-removal.js';

const easing = PAKKI_EASING.move;

function reveal(root: HTMLElement, head: string, count: number, posted: boolean, running: Map<Element, Animation>) {
	const rows = root.querySelectorAll<HTMLElement>('[data-virtual-list] > [data-virtual-item], :scope > [data-pakki-timeline-item]');
	const first = rows[0];
	if ((first?.dataset.virtualItem ?? first?.dataset.pakkiTimelineItem) !== head) return;
	const scroller = getPakkiScrollContainer(root);
	const viewport = scroller?.getBoundingClientRect();
	const top = Math.max(0, viewport?.top ?? 0);
	const bottom = Math.min(window.innerHeight, viewport?.bottom ?? window.innerHeight);
	if (!first || !first.firstElementChild?.animate) return;
	const start = first.getBoundingClientRect();
	if (!start.height || !start.width || start.top < top - 1 || start.top >= bottom ||
		start.right <= 0 || start.left >= window.innerWidth) return;

	// Move the contents, never the virtual rows used for scroll anchoring.
	const distance = rows[count]?.getBoundingClientRect().top ?? rows[rows.length - 1].getBoundingClientRect().bottom;
	const height = distance - start.top;
	const shortReveal = height > bottom - start.top || rows.length < count;
	const moves: { card: Element; from: Keyframe; to: Keyframe }[] = [];
	for (const [index, row] of rows.entries()) {
		const card = row.firstElementChild;
		if (!card?.animate) continue;
		const rect = row.getBoundingClientRect();
		const incoming = index < count;
		const move = shortReveal ? 18 : incoming ? rect.top - start.top : height;
		const ongoing = running.has(card) ? window.getComputedStyle(card) : null;
		const offset = parseFloat(ongoing?.translate?.split(' ')[1] ?? '') || 0;
		if (rect.top + offset - move >= bottom) break;
		const from: Keyframe = { translate: `0 ${offset - move}px` };
		const to: Keyframe = { translate: '0 0' };
		if (incoming || ongoing) {
			from.opacity = incoming ? .48 : ongoing?.opacity || 1;
			to.opacity = 1;
			const clip = incoming ? (shortReveal ? null : 'inset(0 0 100% 0)') : ongoing?.clipPath;
			if (clip && clip !== 'none') {
				from.clipPath = clip;
				to.clipPath = 'inset(0)';
			}
		}
		moves.push({ card, from, to });
	}
	for (const [card, animation] of running) {
		if (card.hasAttribute('data-pakki-timeline-exit')) continue;
		animation.cancel();
		running.delete(card);
	}
	const duration = posted ? 240 : shortReveal ? 260 : 360;
	for (const { card, from, to } of moves) {
		const animation = card.animate([from, to], { duration, easing });
		running.set(card, animation);
		animation.onfinish = animation.oncancel = () => {
			if (running.get(card) === animation) running.delete(card);
		};
	}
}

export function usePakkiTimelineMotion(entries: readonly { id: string }[], enabled: boolean, live: boolean, postedId?: string) {
	const rootRef = useRef<HTMLDivElement>(null);
	const previousHead = useRef<string | null | undefined>(undefined);
	const previousPage = useRef(entries);
	const lastAcknowledgement = useRef(postedId);
	const running = useRef(new Map<Element, Animation>());
	const removal = useRef<TimelineRemoval | null>(null);
	const head = entries[0]?.id ?? null;
	const captureRemoval = useCallback((id: string, items: readonly { id: string }[]) => {
		const root = rootRef.current;
		if (!enabled || !root || window.document.hidden || !shouldAnimatePakki()) return;
		removal.current = captureTimelineRemoval(root, id, removal.current, items);
	}, [enabled]);

	useLayoutEffect(() => {
		if (!enabled) {
			previousPage.current = [];
			return;
		}
		const prev = previousPage.current;
		previousPage.current = entries;
		if (!prev.length || entries.length <= prev.length || prev[0].id !== head ||
			prev.at(-1)?.id !== entries[prev.length - 1].id || window.document.hidden || !shouldAnimatePakki()) return;

		// Wait for the virtual window to commit, then reveal only the incoming cards near the fold.
		let cancelled = false;
		queueMicrotask(() => {
			const root = rootRef.current;
			if (!root || cancelled) return;
			const ids = new Set(entries.slice(prev.length, prev.length + 3).map(entry => entry.id));
			const edge = getPakkiScrollContainer(root)?.getBoundingClientRect().bottom ?? window.innerHeight;
			let delay = 0;
			for (const row of root.querySelectorAll<HTMLElement>('[data-virtual-list] > [data-virtual-item]')) {
				if (!ids.has(row.dataset.virtualItem!) || row.getBoundingClientRect().top > edge + 260) continue;
				const card = row.firstElementChild;
				if (!card?.animate) continue;
				const animation = card.animate([
					{ opacity: .18, translate: '0 12px' },
					{ opacity: 1, translate: '0 0' },
				], { duration: 300, delay, easing, fill: 'backwards' });
				delay += 36;
				running.current.set(card, animation);
				animation.onfinish = animation.oncancel = () => {
					if (running.current.get(card) === animation) running.current.delete(card);
				};
			}
		});
		return () => { cancelled = true; };
	}, [enabled, entries, head]);

	useLayoutEffect(() => {
		const motions = running.current;
		return () => {
			removal.current = null;
			for (const [card, animation] of motions) {
				if (card.hasAttribute('data-pakki-timeline-exit')) card.remove();
				animation.cancel();
			}
			motions.clear();
		};
	}, [enabled]);

	useLayoutEffect(() => {
		const previous = previousHead.current;
		if (!enabled || !shouldAnimatePakki() || window.document.hidden) {
			removal.current = null;
			previousHead.current = enabled && live ? head : undefined;
			return;
		}
		if (!removal.current && (!live || previous === undefined || previous === head || !head)) {
			previousHead.current = live ? head : undefined;
			return;
		}
		const count = !live || !head ? 0 : previous === null ? entries.length : entries.findIndex(entry => entry.id === previous);
		// A newly mounted virtual list populates its rows in a nested layout update.
		let cancelled = false;
		queueMicrotask(() => {
			if (cancelled) return;
			previousHead.current = live ? head : undefined;
			const root = rootRef.current;
			const pending = removal.current;
			removal.current = null;
			if (!root) return;
			if (pending) {
				playTimelineRemoval(root, pending, running.current);
			} else if (count > 0 && head) {
				reveal(root, head, count, postedId === head, running.current);
			}
		});
		return () => { cancelled = true; };
	}, [enabled, entries, head, live, postedId]);

	// A local acknowledgement can follow the socket event. Only add the highlight.
	useLayoutEffect(() => {
		const fresh = lastAcknowledgement.current !== postedId;
		lastAcknowledgement.current = postedId;
		if (!fresh || !live || !enabled || !postedId || head !== postedId || !shouldAnimatePakki() || window.document.hidden) return;
		let card: Element | null = null;
		let cancelled = false;
		const clear = () => card?.classList.remove(styles.postedGlow);
		const onEnd = (event: Event) => {
			if (event.target === card) clear();
		};
		queueMicrotask(() => {
			if (cancelled) return;
			const row = rootRef.current?.querySelector<HTMLElement>('[data-virtual-item]');
			if (row?.dataset.virtualItem !== postedId) return;
			card = row.firstElementChild;
			card?.classList.add(styles.postedGlow);
			card?.addEventListener('animationend', onEnd);
		});
		return () => {
			cancelled = true;
			card?.removeEventListener('animationend', onEnd);
			clear();
		};
	}, [enabled, live, postedId, head]);

	return { rootRef, captureRemoval };
}
