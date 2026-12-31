/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { runPakkiTween } from '../core/pakki-motion.js';
import { measurePopoverSafeArea } from '../mfm/morph-popover-portal.js';
import { getPakkiScrollContainer, getPakkiStickyBottom, getPakkiStickyTop } from '../ui/shared-gesture-state.js';
import { usePakkiNoteContext, usePakkiShouldAnimate } from './note-context.js';
import { PAKKI_THREAD_COLLAPSE_MS, PAKKI_THREAD_EXPAND_MS } from './pakki-thread-morph.js';
import type * as Misskey from 'misskey-js';
import type { FocusEvent, PointerEvent } from 'react';

export type PakkiThreadReveal = {
	expandMs?: number;
	frame: (progress: number, height: number) => number;
	clear: () => void;
};

function captureReadingPosition(row: HTMLElement) {
	const container = getPakkiScrollContainer(row);
	const scroller = container ?? window.document.scrollingElement;
	if (!scroller) return null;

	const start = scroller.scrollTop;
	const initialTop = row.getBoundingClientRect().top;
	let expected = start;
	let distance = 0;
	let cancelled = false;

	return {
		measure(inner: HTMLElement) {
			const rect = row.getBoundingClientRect();
			const bounds = container?.getBoundingClientRect();
			const safe = measurePopoverSafeArea(row);
			const top = Math.max(safe.top, (bounds?.top ?? 0) + getPakkiStickyTop(row, container));
			let bottom = Math.min(safe.bottom, (bounds?.bottom ?? window.innerHeight) - getPakkiStickyBottom(row, container));
			if (safe.fabRect && safe.fabRect.left < rect.right && safe.fabRect.right > rect.left) {
				bottom = Math.min(bottom, safe.fabRect.top - 8);
			}
			const firstEl = inner.querySelector('[data-pakki-profile-note]') ?? inner.firstElementChild;
			const first = firstEl?.getBoundingClientRect();
			if (!first || rect.top < top || rect.top >= safe.bottom || Math.abs(rect.top - initialTop) > 1) return;
			distance = Math.max(0, Math.min(first.bottom - bottom, rect.top - top));
		},
		check() {
			if (!distance || cancelled) return;
			// A user scroll or a virtual-list correction takes precedence over the saved position.
			if (Math.abs(scroller.scrollTop - expected) > 1) {
				cancelled = true;
			}
		},
		move(fraction: number) {
			if (!distance || cancelled) return;
			expected = start + distance * fraction;
			scroller.scrollTop = expected;
		},
	};
}

// New CJK ranges can invalidate the whole feed's text layout as their fonts arrive.
function prepareThreadText(notes: readonly Misskey.entities.Note[]) {
	const { fonts, documentElement } = window.document;
	const family = documentElement.dataset.pakkiFont;
	if (!notes.length || !fonts?.load || family === 'system' || family === 'sans') return;
	if (fonts.check('16px PakkiCJKLocal', '漢')) return;

	const font = '16px PakkiCJK';
	const text = notes.slice(0, 4)
		.filter(note => !note.isHidden && !note.deletedAt && note.cw == null && !note.files?.some(file => file.isSensitive))
		.map(note => (note.user.name ?? '') + (note.text ?? ''))
		.join('').slice(0, 128);
	if (!text || fonts.check(font, text)) return;
	void fonts.load(font, text).catch(error => {
		console.warn('Pakki thread font preparation failed', error);
	});
	return true;
}

let preparedFontBatch: FontFaceSet['ready'] | undefined;

const closed = { expanded: false, animating: false };

export function usePakkiThreadReveal(
	identity: string,
	getNotes: () => readonly Misskey.entities.Note[],
	prepare: (inner: HTMLDivElement) => PakkiThreadReveal | null,
	onSettled?: (open: boolean) => void,
) {
	const animate = usePakkiShouldAnimate();
	const ctx = usePakkiNoteContext();
	const subscribe = ctx?.subscribeRouteChange;
	const expandedThreads = ctx?.expandedThreads;
	const rowRef = useRef<HTMLDivElement>(null);
	const wrapRef = useRef<HTMLDivElement>(null);
	const innerRef = useRef<HTMLDivElement>(null);
	const position = useRef<ReturnType<typeof captureReadingPosition>>(null);
	const [state, setState] = useState(() => expandedThreads?.has(identity) ? { expanded: true, animating: false } : closed);
	const progress = useRef(state.expanded ? 1 : 0);
	const callbacks = useRef({ prepare, onSettled });
	callbacks.current = { prepare, onSettled };

	const prepareText = () => {
		if (state.expanded || state.animating || ctx?.dataSaverMedia || ctx?.dataSaverAvatar) return;
		if (ctx?.mutedWords?.length || ctx?.hardMutedWords?.length) return;
		return prepareThreadText(getNotes());
	};

	const prepareVisibleText = useEffectEvent(prepareText);
	useLayoutEffect(() => {
		const row = rowRef.current;
		const { fonts, documentElement } = window.document;
		if (!row || !fonts?.load || typeof window.IntersectionObserver !== 'function') return;
		if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
		const { connection } = window.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } };
		if (connection?.saveData || (connection?.effectiveType && connection.effectiveType !== '4g')) return;

		// Only the first intersection sample can join an existing font batch, for one visible fold at most.
		let active = true;
		const observer = new window.IntersectionObserver(([entry]) => {
			observer.disconnect();
			if (!active || !entry?.isIntersecting || fonts.status !== 'loading' || window.document.hidden) return;
			if (!documentElement.matches(':hover') || row.closest('[inert], [aria-hidden="true"]')) return;
			const batch = fonts.ready;
			if (preparedFontBatch === batch) return;
			if (prepareVisibleText()) preparedFontBatch = batch;
		});
		observer.observe(row);
		return () => {
			active = false;
			observer.disconnect();
		};
	}, [identity]);

	const pressProps = {
		onPointerDown: (ev: PointerEvent<HTMLButtonElement>) => {
			if (ev.button === 0 && ev.isPrimary) prepareText();
		},
		onFocus: (ev: FocusEvent<HTMLButtonElement>) => {
			if (ev.currentTarget.matches(':focus-visible')) prepareText();
		},
	};

	const rememberPosition = useCallback(() => {
		position.current = rowRef.current && captureReadingPosition(rowRef.current);
	}, []);

	const toggle = () => {
		if (!state.expanded && !state.animating && !position.current) rememberPosition();
		if (state.expanded) expandedThreads?.delete(identity);
		else expandedThreads?.add(identity);
		setState({ expanded: !state.expanded, animating: true });
	};

	const lastIdentity = useRef(identity);
	useLayoutEffect(() => {
		if (identity !== lastIdentity.current) {
			expandedThreads?.delete(lastIdentity.current);
			lastIdentity.current = identity;
			position.current = null;
			progress.current = 0;
			setState(closed);
			callbacks.current.onSettled?.(false);
			return;
		}
		if (!state.animating) {
			if (state.expanded) callbacks.current.onSettled?.(true);
			return;
		}

		const wrap = wrapRef.current;
		const inner = innerRef.current;
		const target = state.expanded ? 1 : 0;
		const start = progress.current;
		const settle = () => {
			progress.current = target;
			if (!target) position.current = null;
			if (!state.expanded) callbacks.current.onSettled?.(false);
			setState({ expanded: state.expanded, animating: false });
		};

		if (!inner || !wrap) {
			settle();
			return;
		}
		if (state.expanded && start === 0) position.current?.measure(inner);
		let height = inner.getBoundingClientRect().height;
		const plan = animate && height > 0 ? callbacks.current.prepare(inner) : null;
		if (!plan || start === target) {
			position.current?.check();
			position.current?.move(target);
			settle();
			return;
		}

		const paint = (value: number) => {
			position.current?.check();
			progress.current = value;
			const fraction = plan.frame(value, height);
			wrap.style.setProperty('--reveal-fade', `${(Math.min(28, height * (1 - fraction))).toFixed(1)}px`);
			wrap.style.height = `${(fraction * height).toFixed(2)}px`;
			position.current?.move(fraction);
		};
		paint(start);
		const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
			if (entry) height = entry.borderBoxSize?.[0]?.blockSize ?? inner.getBoundingClientRect().height;
		});
		observer?.observe(inner);
		const motion = runPakkiTween({
			from: start,
			to: target,
			durationMs: (target ? plan.expandMs ?? PAKKI_THREAD_EXPAND_MS : PAKKI_THREAD_COLLAPSE_MS) * Math.abs(target - start),
			easing: t => t,
			onUpdate: paint,
			onComplete: settle,
		});
		const unsubscribe = subscribe?.(() => {
			motion.cancel();
			position.current = null;
			settle();
		});
		return () => {
			unsubscribe?.();
			observer?.disconnect();
			motion.cancel();
			plan.clear();
			wrap.style.height = '';
			wrap.style.removeProperty('--reveal-fade');
		};
	}, [animate, expandedThreads, identity, state, subscribe]);

	return { ...state, pressProps, mounted: state.expanded || state.animating, toggle, rememberPosition, rowRef, wrapRef, innerRef };
}
