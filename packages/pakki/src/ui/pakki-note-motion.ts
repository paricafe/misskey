/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { measurePopoverSafeArea } from '../mfm/morph-popover-portal.js';
import { historyKey } from './pakki-profile-origin.js';
import type { entities } from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

const parts = ['avatar', 'author', 'body'] as const;
type Part = typeof parts[number];
type Geometry = { rect: DOMRect; parts: Partial<Record<Part, DOMRect>> };
type Origin = {
	noteId: string;
	selector: string;
	pane?: string;
	history: string;
	scrollTop: number;
	width: number;
	height: number;
	time: number;
	from: Geometry | null;
	focusLink: boolean;
};
let pending: Origin | null = null;
let timelineDetail: { history: string; origin: Origin } | null = null;

function partElement(article: HTMLElement, part: Part) {
	if (part === 'avatar') return article.querySelector<HTMLElement>('[data-pakki-profile-part="avatar"]');
	if (part === 'author') return article.querySelector<HTMLElement>('[data-pakki-note-byline]') ?? article.querySelector('header');
	return article.querySelector<HTMLElement>('[data-pakki-note-body]');
}

function measure(article: HTMLElement): Geometry | null {
	const rect = article.getBoundingClientRect();
	if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= window.innerHeight) return null;
	const geometry: Geometry = { rect, parts: {} };
	for (const part of parts) {
		const el = partElement(article, part);
		const box = el?.getBoundingClientRect();
		if (box?.width && box.height) geometry.parts[part] = box;
	}
	return geometry;
}

export function capturePakkiNote(ev: ReactMouseEvent<HTMLElement>, noteId: string, openByClick: boolean) {
	if (ev.button !== 0 || ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
	const article = ev.currentTarget;
	const target = ev.target;
	if (!(target instanceof Element) || target.closest('article') !== article) return;
	const link = target.closest('a');
	if (link) {
		if (!link.closest('header') || link.getAttribute('href') !== `/notes/${noteId}`) return;
	} else if (!openByClick || !target.closest('[data-pakki-note-body]')
		|| target.closest('button, [role="button"], input, textarea, summary, label') || window.getSelection()?.toString()) return;
	const row = article.closest<HTMLElement>('[data-virtual-item]');
	const rawId = article.dataset.pakkiProfileNote;
	if (!row?.dataset.virtualItem || !rawId) return;
	const pane = row.closest<HTMLElement>('[data-pakki-timeline-pane]')?.dataset.pakkiTimelinePane;
	const from = typeof article.animate === 'function' && shouldAnimatePakki() ? measure(article) : null;
	if (!pane && !from) return;
	const origin = {
		noteId,
		selector: `[data-virtual-item="${CSS.escape(row.dataset.virtualItem)}"] article[data-pakki-profile-note="${CSS.escape(rawId)}"]`,
		pane,
		history: historyKey(),
		scrollTop: row.closest('[data-pakki-shell]')?.scrollTop ?? 0,
		width: window.innerWidth,
		height: window.innerHeight,
		time: performance.now(),
		from,
		focusLink: link != null && ev.detail === 0,
	};
	pending = origin;
	window.requestAnimationFrame(() => { if (pending === origin) pending = null; });
}

function moveNote(article: HTMLElement, from: Geometry | null) {
	const surface = article.parentElement;
	const to = measure(article);
	if (!surface?.animate || !to || !shouldAnimatePakki()) return;
	const row = article.closest<HTMLElement>('[data-virtual-item]');
	const deck = row?.closest<HTMLElement>('[data-pakki-timeline-deck], [data-pakki-user-deck]');
	const dx = from ? from.rect.left - to.rect.left : 0;
	const dy = from ? from.rect.top - to.rect.top : 0;
	const timing = { duration: from ? 360 : 180, easing: 'cubic-bezier(.22,.78,.22,1)' };
	const clipping = article.closest<HTMLElement>('[data-pakki-note-detailed], [data-pakki-thread-card]');
	if (clipping) clipping.dataset.pakkiNoteMoving = '';
	if (deck) deck.dataset.pakkiNoteMoving = '';
	// Translate the card inside the measured virtual row, then correct each part's local offset.
	const animations = [surface.animate([
		{ translate: `${dx}px ${dy}px`, opacity: !from ? 0.3 : row ? 1 : 0.78, zIndex: 2 },
		{ translate: '0 0', opacity: 1, zIndex: 2 },
	], timing)];
	for (const part of parts) {
		const start = from?.parts[part];
		const end = to.parts[part];
		const el = partElement(article, part);
		if (!start || !end || !el) continue;
		const x = start.left - end.left - dx;
		const y = start.top - end.top - dy;
		const scale = part === 'avatar' ? start.width / end.width : 1;
		animations.push(el.animate([
			{ translate: `${x}px ${y}px`, scale, transformOrigin: 'left top', opacity: part === 'body' ? 0.68 : 1 },
			{ translate: '0 0', scale: 1, transformOrigin: 'left top', opacity: 1 },
		], timing));
	}
	if (deck && row?.parentElement) {
		for (const sibling of row.parentElement.children) {
			if (sibling === row || !sibling.hasAttribute('data-virtual-item')) continue;
			animations.push(sibling.animate([{ opacity: 0.18 }, { opacity: 1 }], {
				duration: Math.min(260, timing.duration), easing: 'ease-in-out',
			}));
		}
	}
	const abort = new AbortController();
	const finish = () => {
		if (abort.signal.aborted) return;
		abort.abort();
		for (const animation of animations) animation.cancel();
		if (clipping) delete clipping.dataset.pakkiNoteMoving;
		if (deck) delete deck.dataset.pakkiNoteMoving;
	};
	animations[0].addEventListener('finish', finish, { once: true });
	animations[0].addEventListener('cancel', finish, { once: true });
	for (const type of ['pointerdown', 'touchstart', 'wheel', 'keydown', 'resize', 'pakki:before-history-restore']) {
		window.addEventListener(type, finish, { capture: true, passive: true, signal: abort.signal });
	}
	return finish;
}

function returnToNote(article: HTMLElement, origin: Origin, animation: boolean) {
	const resized = origin.pane && (origin.width !== window.innerWidth || origin.height !== window.innerHeight);
	const animate = animation && origin.from != null && shouldAnimatePakki();
	if (historyKey() !== origin.history || (!animate && !resized)) return;
	const from = animate ? measure(article) : null;
	const deadline = performance.now() + 420;
	const abort = new AbortController();
	let frame = 0;
	const stop = () => {
		abort.abort();
		window.cancelAnimationFrame(frame);
		observer.disconnect();
	};
	const land = () => {
		if (abort.signal.aborted) return;
		window.cancelAnimationFrame(frame);
		if (historyKey() !== origin.history || performance.now() > deadline) return stop();
		const scope = origin.pane
			? window.document.querySelector(`[data-pakki-timeline-pane="${CSS.escape(origin.pane)}"][data-current="true"]`)
			: window.document;
		const target = article.isConnected ? null : scope?.querySelector<HTMLElement>(origin.selector);
		const shell = target?.closest('[data-pakki-shell]');
		const top = shell?.clientHeight ? Math.min(origin.scrollTop, Math.max(0, shell.scrollHeight - shell.clientHeight)) : origin.scrollTop;
		if (!target || target.closest('[inert], [aria-hidden="true"]') || Math.abs((shell?.scrollTop ?? 0) - top) > 2) {
			frame = window.requestAnimationFrame(land);
			return;
		}
		stop();
		if (resized && shell) {
			const rect = target.getBoundingClientRect();
			const area = measurePopoverSafeArea(target);
			if (rect.height && (rect.top >= area.bottom || rect.bottom <= area.top)) {
				const inset = Math.max(0, (area.bottom - area.top - rect.height) / 2);
				shell.scrollTop += rect.top - area.top - inset;
			}
		}
		if (origin.focusLink && window.document.activeElement === window.document.body) {
			target.querySelector<HTMLElement>(`header a[href="/notes/${CSS.escape(origin.noteId)}"]`)?.focus({ preventScroll: true });
		}
		if (animate) moveNote(target, from);
	};
	// The router restores scroll as the virtual list fills, after the history event.
	const observer = new MutationObserver(() => queueMicrotask(land));
	const shell = article.closest('[data-pakki-shell]');
	if (shell) observer.observe(shell, { childList: true, subtree: true });
	for (const type of ['pointerdown', 'touchstart', 'wheel', 'keydown', 'resize', 'pakki:before-history-restore']) {
		window.addEventListener(type, stop, { capture: true, passive: true, signal: abort.signal });
	}
	frame = window.requestAnimationFrame(land);
}

export function usePakkiNoteMotion(noteId: string, note: entities.Note | null, enabled: boolean, animation: boolean) {
	const page = useRef<HTMLDivElement>(null);
	const [origin] = useState(() => {
		if (!enabled) return null;
		if (pending?.noteId === noteId) return pending;
		// A reply can open another detail, then return to this history entry before the feed.
		return timelineDetail?.history === historyKey() && timelineDetail.origin.noteId === noteId ? timelineDetail.origin : null;
	});
	const entering = useRef(origin != null && origin === pending);
	const ready = note != null;
	// A conversation fetch can still insert older ancestors above a nested reply.
	const nested = Boolean(note?.reply?.replyId);
	useLayoutEffect(() => {
		if (origin && pending === origin) {
			pending = null;
			if (origin.pane) timelineDetail = { history: historyKey(), origin };
		}
		if (!origin || !enabled || !ready) return;
		const article = page.current?.querySelector<HTMLElement>(`article[data-pakki-note-article="${CSS.escape(noteId)}"]`);
		if (!article) return;
		const onBack = () => returnToNote(article, origin, animation);
		window.addEventListener('pakki:before-history-restore', onBack);
		let disposed = false;
		let cancel: (() => void) | undefined;
		if (animation && origin.from && entering.current && !nested) queueMicrotask(() => {
			if (disposed || !article.isConnected || performance.now() - origin.time >= 180) return;
			entering.current = false;
			cancel = moveNote(article, origin.from);
		});
		return () => {
			disposed = true;
			cancel?.();
			window.removeEventListener('pakki:before-history-restore', onBack);
		};
	}, [animation, enabled, nested, noteId, origin, ready]);
	return page;
}
