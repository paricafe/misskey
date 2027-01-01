/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { getPakkiNote, isPakkiNoteDeleted } from '../core/entity-store.js';
import {
	PAKKI_EASING,
	initPakkiEdgeSwipeTracker,
	isPakkiUAVisualTransition,
	onPakkiMotionInterrupt,
	shouldAnimatePakki,
} from '../core/pakki-motion.js';
import { measurePopoverSafeArea } from '../mfm/morph-popover-portal.js';
import { PAKKI_CONVERSATION_STEP_LIMIT } from '../note/pakki-note-actions.js';
import { historyKey } from './pakki-profile-origin.js';
import { getPakkiScrollContainer } from './shared-gesture-state.js';
import type { entities } from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export const PAKKI_NOTE_ENTRY_MAX_DELAY_MS = 420;

const parts = ['avatar', 'author', 'body', 'line'] as const;
type Part = typeof parts[number];
type Boxes = Partial<Record<Part, DOMRect>>;
type Geometry = { rect: DOMRect; parts: Boxes; ancestors?: Map<string, Boxes> };
type DiscussionPreview = { note: entities.Note; ancestors: entities.Note[] };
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
	focusLink: 'time' | 'discussion' | null;
	discussion?: string[];
	completeDiscussion?: boolean;
};
let pending: { origin: Origin; preview?: DiscussionPreview } | null = null;
let timelineDetail: { history: string; origin: Origin } | null = null;

function partElement(article: HTMLElement, part: Part) {
	if (part === 'avatar') return article.querySelector<HTMLElement>('[data-pakki-profile-part="avatar"]');
	if (part === 'author') return article.querySelector<HTMLElement>('[data-pakki-note-byline]') ?? article.querySelector('header');
	if (part === 'line') return article.querySelector<HTMLElement>('[data-pakki-thread-line]');
	return article.querySelector<HTMLElement>('[data-pakki-note-body], [data-pakki-thread-body]');
}

function measureParts(article: HTMLElement) {
	const boxes: Boxes = {};
	for (const part of parts) {
		const el = partElement(article, part);
		const box = el?.getBoundingClientRect();
		if (box?.width && box.height) boxes[part] = box;
	}
	return boxes;
}

function threadNote(scope: Element, id: string) {
	return scope.querySelector<HTMLElement>(`[data-pakki-profile-note="${CSS.escape(id)}"]`);
}

function measure(article: HTMLElement, discussion?: string[]): Geometry | null {
	const rect = article.getBoundingClientRect();
	if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= window.innerHeight) return null;
	const geometry: Geometry = { rect, parts: measureParts(article) };
	const scope = discussion && article.closest('[data-pakki-thread-card], [data-pakki-thread-stack]');
	if (scope && discussion) {
		geometry.ancestors = new Map();
		for (const id of discussion) {
			const ancestor = threadNote(scope, id);
			if (ancestor) geometry.ancestors.set(id, measureParts(ancestor));
		}
	}
	return geometry;
}

export function capturePakkiNote(ev: ReactMouseEvent<HTMLElement>, source: string | entities.Note, openByClick: boolean) {
	if (ev.button !== 0 || ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
	const noteObj = typeof source === 'string' ? null : source;
	const noteId = typeof source === 'string' ? source : source.id;
	const article = ev.currentTarget;
	const isSubNote = article.localName !== 'article';
	const target = ev.target;
	if (!(target instanceof Element) || target.closest(isSubNote ? '[data-pakki-profile-note]' : 'article') !== article) return;
	const link = target.closest('a');
	if (link) {
		if (!link.closest('header') || link.getAttribute('href') !== `/notes/${noteId}`) return;
	} else {
		const openOwner = target.closest<HTMLElement>('[data-pakki-note-open-id]');
		if (openOwner?.dataset.pakkiNoteOpenId && openOwner.dataset.pakkiNoteOpenId !== noteId) return;
		if (!openByClick || !target.closest(isSubNote ? '[data-pakki-thread-body]' : '[data-pakki-note-body]')
			|| target.closest('button, [role="button"], input, textarea, summary, label') || window.getSelection()?.toString()) return;
	}
	const keyboard = link != null && ev.detail === 0;
	const preview = noteObj ? discussionPreview(noteObj) : undefined;
	rememberNote(article, noteId, keyboard ? 'time' : null, preview);
}

export function capturePakkiThreadDiscussion(source: HTMLAnchorElement, note: entities.Note, keyboard: boolean) {
	const branch = source.closest('[data-pakki-thread-node]');
	const article = branch && threadNote(branch, note.id);
	if (!article || isPakkiNoteDeleted(note.id)) return;
	rememberNote(article, note.id, keyboard ? 'discussion' : null, discussionPreview(note));
}

function discussionPreview(note: entities.Note): DiscussionPreview {
	// The thread already knows the visible path. Render it before notes/conversation resolves.
	const ancestors: entities.Note[] = [];
	const seen = new Set([note.id]);
	let child = note;
	while (child.replyId && ancestors.length < PAKKI_CONVERSATION_STEP_LIMIT && !seen.has(child.replyId) && !isPakkiNoteDeleted(child.replyId)) {
		const parent = getPakkiNote(child.replyId) ?? child.reply ?? (note.threadRoot?.id === child.replyId ? note.threadRoot : null);
		if (!parent || parent.id !== child.replyId) break;
		ancestors.push(parent);
		seen.add(parent.id);
		child = parent;
	}
	return { note, ancestors: ancestors.reverse() };
}

export function getPakkiDiscussionPreview(noteId: string) {
	return pending?.origin.noteId === noteId ? pending.preview : undefined;
}

function rememberNote(article: HTMLElement, noteId: string, focusLink: Origin['focusLink'], preview?: DiscussionPreview) {
	const row = article.closest<HTMLElement>('[data-virtual-item], [data-pakki-note-detailed]');
	const rawId = article.dataset.pakkiProfileNote;
	const attribute = row?.hasAttribute('data-virtual-item') ? 'data-virtual-item' : 'data-pakki-note-detailed';
	const scopeId = row?.getAttribute(attribute);
	if (!scopeId || !rawId) return;
	const pane = row?.closest<HTMLElement>('[data-pakki-timeline-pane]')?.dataset.pakkiTimelinePane;
	const discussion = preview && preview.ancestors.length > 0
		? preview.ancestors.slice(-2).map(item => item.id)
		: undefined;
	const completeDiscussion = preview != null
		? (preview.ancestors.length > 0 ? preview.ancestors[0]!.replyId == null : preview.note.replyId == null)
		: undefined;
	const from = typeof article.animate === 'function' && shouldAnimatePakki() ? measure(article, discussion) : null;
	if (!pane && !from && !preview) return;
	const origin = {
		noteId,
		selector: `[${attribute}="${CSS.escape(scopeId)}"] ${article.localName}[data-pakki-profile-note="${CSS.escape(rawId)}"]`,
		pane,
		history: historyKey(),
		scrollTop: article.closest('[data-pakki-shell]')?.scrollTop ?? 0,
		width: window.innerWidth,
		height: window.innerHeight,
		time: performance.now(),
		from,
		focusLink,
		discussion,
		completeDiscussion,
	};
	pending = { origin, preview };
	window.requestAnimationFrame(() => { if (pending?.origin === origin) pending = null; });
}

function moveNote(article: HTMLElement, from: Geometry | null) {
	const thread = from?.ancestors && article.closest<HTMLElement>('[data-pakki-thread-card], [data-pakki-thread-stack]');
	const surface = thread ?? article.parentElement;
	if (!surface?.animate || !shouldAnimatePakki()) return;
	const to = measure(article, from?.ancestors && [...from.ancestors.keys()]);
	if (!to) return;
	const row = article.closest<HTMLElement>('[data-virtual-item]');
	const deck = row?.closest<HTMLElement>('[data-pakki-timeline-deck], [data-pakki-user-deck]');
	const dx = from && !thread ? from.rect.left - to.rect.left : 0;
	const dy = from ? from.rect.top - to.rect.top : 0;
	const timing = { duration: from ? 380 : 190, easing: PAKKI_EASING.handoff };
	const clipping = article.closest<HTMLElement>('[data-pakki-note-detailed], [data-pakki-thread-card]');
	const swipers: HTMLElement[] = [];
	for (let el = (deck ?? clipping ?? article).parentElement; el; el = el.parentElement) {
		if (el.hasAttribute('data-pakki-swiper')) swipers.push(el);
	}
	if (clipping) clipping.dataset.pakkiNoteMoving = '';
	if (deck) deck.dataset.pakkiNoteMoving = '';
	for (const swiper of swipers) swiper.dataset.pakkiNoteMoving = '';
	// Translate the card inside the measured virtual row, then correct each part's local offset.
	const animations = [surface.animate([
		{ translate: `${dx}px ${dy}px`, opacity: !from ? 0.3 : 1, zIndex: 2 },
		{ translate: '0 0', opacity: 1, zIndex: 2 },
	], timing)];
	const moveParts = (node: HTMLElement, before: Boxes, after: Boxes) => {
		for (const part of parts) {
			const start = before[part];
			const end = after[part];
			if (!start || !end) continue;
			const el = partElement(node, part);
			if (!el) continue;
			const x = start.left - end.left - dx;
			const y = start.top - end.top - dy;
			const scale = part === 'avatar' ? start.width / end.width : part === 'line' ? `1 ${start.height / end.height}` : 1;
			animations.push(el.animate([
				{ translate: `${x}px ${y}px`, scale, transformOrigin: 'left top', opacity: part === 'body' ? 0.88 : 1 },
				{ translate: '0 0', scale: 1, transformOrigin: 'left top', opacity: 1 },
			], timing));
		}
	};
	if (from) moveParts(article, from.parts, to.parts);
	if (thread && from?.ancestors) {
		for (const [id, before] of from.ancestors) {
			const ancestor = threadNote(thread, id);
			const after = to.ancestors?.get(id);
			if (ancestor && after) moveParts(ancestor, before, after);
		}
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
		for (const swiper of swipers) delete swiper.dataset.pakkiNoteMoving;
	};
	animations[0].addEventListener('finish', finish, { once: true });
	animations[0].addEventListener('cancel', finish, { once: true });
	onPakkiMotionInterrupt(finish, abort.signal);
	return finish;
}

function returnToNote(article: HTMLElement, origin: Origin, animation: boolean) {
	const resized = origin.pane && (origin.width !== window.innerWidth || origin.height !== window.innerHeight);
	const animate = animation && origin.from != null && shouldAnimatePakki();
	if (historyKey() !== origin.history || (!animate && !resized && !origin.focusLink)) return;
	const from = animate ? measure(article, origin.discussion) : null;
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
		const target = article.isConnected
			? null
			: (Array.from(scope?.querySelectorAll<HTMLElement>(origin.selector) ?? []).find(
				(candidate) => !candidate.closest('[inert], [aria-hidden="true"]'),
			) ?? null);
		const shell = target?.closest<HTMLElement>('[data-pakki-shell]');
		const restoring = shell?.dataset.pakkiScrollRestoring === 'true';
		const top = shell?.clientHeight ? Math.min(origin.scrollTop, Math.max(0, shell.scrollHeight - shell.clientHeight)) : origin.scrollTop;
		if (!target || target.closest('[inert], [aria-hidden="true"]') || restoring || Math.abs((shell?.scrollTop ?? 0) - top) > 2) {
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
			const link = origin.focusLink === 'discussion'
				? target.closest(`[data-pakki-thread-node="${CSS.escape(origin.noteId)}"]`)?.querySelector<HTMLElement>('[data-pakki-thread-full-discussion]')
				: target.querySelector<HTMLElement>(`header a[href="/notes/${CSS.escape(origin.noteId)}"]`);
			link?.focus({ preventScroll: true });
		}
		if (animate) moveNote(target, from);
	};
	// The router restores scroll as the virtual list fills, after the history event.
	const observer = new MutationObserver(() => queueMicrotask(land));
	const shell = article.closest('[data-pakki-shell]');
	if (shell) observer.observe(shell, { childList: true, subtree: true });
	window.addEventListener('pakki:scroll-restored', land, { signal: abort.signal });
	onPakkiMotionInterrupt(stop, abort.signal);
	frame = window.requestAnimationFrame(land);
}

export function usePakkiNoteMotion(noteId: string, note: entities.Note | null, enabled: boolean, animation: boolean, conversationReady: boolean) {
	const page = useRef<HTMLDivElement>(null);
	const [origin] = useState(() => {
		if (!enabled) return null;
		if (pending?.origin.noteId === noteId) return pending.origin;
		// A reply can open another detail, then return to this history entry before the feed.
		return timelineDetail?.history === historyKey() && timelineDetail.origin.noteId === noteId ? timelineDetail.origin : null;
	});
	const entering = useRef(origin != null && origin === pending?.origin);
	const ready = note != null;
	const anchor = useRef<{ offset: number; scrollTop: number } | null>(null);
	const discussion = enabled && ready && Boolean(origin?.discussion);
	const shouldAnchor = enabled && ready && (Boolean(origin?.discussion) || Boolean(note.replyId) || Boolean(note.renote?.replyId));
	useLayoutEffect(() => {
		if (!shouldAnchor) return;
		const article = page.current?.querySelector<HTMLElement>('[data-pakki-note-article]');
		const shell = article?.closest<HTMLElement>('[data-pakki-shell]') ?? getPakkiScrollContainer(article ?? null);
		if (!article || !shell) return;
		if (conversationReady) {
			// offsetTop ignores the card's animated translation while the server fills a missing ancestor.
			const previous = anchor.current;
			anchor.current = null;
			if (previous && shell.scrollTop === previous.scrollTop && article.offsetTop !== previous.offset) {
				shell.scrollTop += article.offsetTop - previous.offset;
			}
			return;
		}
		if (origin != null && !entering.current) return;
		let disposed = false;
		const abort = new AbortController();
		const stop = () => {
			anchor.current = null;
			abort.abort();
		};
		// Wait for parent PakkiApp's useLayoutEffect (commitRouteScroll) to reset scrollTop before anchoring.
		queueMicrotask(() => {
			if (disposed || !article.isConnected || !shell.isConnected) return;
			if (discussion) {
				const rect = article.getBoundingClientRect();
				const area = measurePopoverSafeArea(article);
				if (rect.bottom > area.bottom && rect.top > area.top) {
					shell.scrollTop += Math.min(rect.top - area.top, rect.bottom - area.bottom);
				}
			}
			anchor.current = { offset: article.offsetTop, scrollTop: shell.scrollTop };
			const onScroll = () => {
				if (anchor.current && shell.scrollTop !== anchor.current.scrollTop) stop();
			};
			shell.addEventListener('scroll', onScroll, { passive: true, signal: abort.signal });
			onPakkiMotionInterrupt(stop, abort.signal);
		});
		return () => {
			disposed = true;
			abort.abort();
		};
	}, [conversationReady, discussion, origin, shouldAnchor]);
	const nestedRef = useRef(false);
	nestedRef.current = Boolean(note?.reply?.replyId && !origin?.completeDiscussion);
	useLayoutEffect(() => {
		if (!origin || !enabled || !entering.current) return;
		const abort = new AbortController();
		onPakkiMotionInterrupt(() => {
			entering.current = false;
			abort.abort();
		}, abort.signal);
		return () => abort.abort();
	}, [enabled, origin]);
	useLayoutEffect(() => {
		if (origin && pending?.origin === origin) {
			pending = null;
			if (origin.pane) timelineDetail = { history: historyKey(), origin };
		}
		if (!origin || !enabled || !ready) return;
		initPakkiEdgeSwipeTracker();
		const article = page.current?.querySelector<HTMLElement>(`article[data-pakki-note-article="${CSS.escape(noteId)}"]`);
		if (!article) return;
		let disposed = false;
		let cancel: (() => void) | undefined;
		const onBack = (ev: Event) => {
			returnToNote(article, origin, animation && !isPakkiUAVisualTransition(ev));
			cancel?.();
		};
		window.addEventListener('pakki:before-history-restore', onBack, true);
		if (animation && origin.from && entering.current && !nestedRef.current) queueMicrotask(() => {
			if (disposed || !entering.current || !article.isConnected || performance.now() - origin.time >= PAKKI_NOTE_ENTRY_MAX_DELAY_MS) return;
			const shell = article.closest<HTMLElement>('[data-pakki-shell]') ?? getPakkiScrollContainer(article);
			if (!discussion && (shell?.scrollTop ?? 0) > 2) return;
			entering.current = false;
			cancel = moveNote(article, origin.from);
		});
		return () => {
			disposed = true;
			cancel?.();
			window.removeEventListener('pakki:before-history-restore', onBack, true);
		};
	}, [animation, enabled, noteId, origin, ready]);
	return page;
}
