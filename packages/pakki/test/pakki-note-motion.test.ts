/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement as h, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore, ingestPakkiNotes } from '../src/core/entity-store.js';
import { PakkiShownRouteProvider } from '../src/core/host-context.js';
import {
	PAKKI_EASING,
	PAKKI_EDGE_SWIPE_HIJACK_WINDOW_MS,
	clearPakkiEdgeSwipeNavigation,
	onPakkiMotionInterrupt,
	setPakkiMotionEnabledGetter,
} from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { initRouter, navigateTo } from '../src/runtime/router.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNote, PakkiNoteProvider, PakkiThreadCard } from '../src/note/index.js';
import { PakkiNotePage } from '../src/pages/note/PakkiNotePage.js';
import { PAKKI_NOTE_ENTRY_MAX_DELAY_MS, capturePakkiNote, getPakkiDiscussionPreview } from '../src/ui/pakki-note-motion.js';
import { PakkiSubNoteContent } from '../src/note/PakkiSubNoteContent.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
import type { PakkiThreadNode } from '../src/timeline/timeline-thread.js';
import type { entities } from 'misskey-js';
import type { ReactElement } from 'react';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note: entities.Note = {
	id: 'main', createdAt: '2026-01-01T00:00:00.000Z', userId: 'u', text: 'A timeline post',
	user: {
		id: 'u', username: 'alice', name: 'Alice', host: null, avatarUrl: '/avatar.png', avatarBlurhash: null,
		avatarDecorations: [], emojis: {}, onlineStatus: 'online',
	},
	visibility: 'public', reactionAcceptance: null, reactionEmojis: {}, reactions: {},
	renoteCount: 0, reactionCount: 0, repliesCount: 0, files: [], fileIds: [],
};

let root: Root;
let shell: HTMLDivElement;
const state = window.history.state;

beforeEach(() => {
	setPakkiI18n(createTestPakkiI18n());
	setPakkiMotionEnabledGetter(() => true);
	shell = window.document.createElement('div');
	shell.dataset.pakkiShell = 'true';
	window.document.body.append(shell);
	root = createRoot(shell);
	window.history.replaceState({ pakkiKey: 'feed' }, '');
});

afterEach(() => {
	window.dispatchEvent(new Event('pointerdown'));
	act(() => root.unmount());
	shell.remove();
	resetPakkiApiRuntime();
	clearPakkiEntityStore();
	setPakkiMotionEnabledGetter(null);
	clearPakkiEdgeSwipeNavigation();
	window.history.replaceState(state, '');
	vi.restoreAllMocks();
});

function setup(cached = true, post = note, conversation: entities.Note[] = [], tree?: PakkiThreadNode, beforeRoute?: () => void) {
	const response = Promise.withResolvers<entities.Note>();
	setPakkiApiRuntime({
		request: vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/detail') {
				const resolved = await response.promise;
				return { note: resolved, conversation, children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null };
			}
			return endpoint === 'notes/conversation' ? conversation : [];
		}) as PakkiApiRuntime['request'],
		requestGet: vi.fn(), connectChannel: vi.fn(), subscribeNote: () => () => {},
	});
	if (cached) ingestPakkiNotes([post]);
	const moves: { el: HTMLElement; frames: Keyframe[]; options?: KeyframeAnimationOptions; animation: Animation }[] = [];
	const raf: FrameRequestCallback[] = [];
	vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => raf.push(cb));
	vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames, options) {
		const animation = Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
		moves.push({
			el: this,
			frames: frames as Keyframe[],
			options: typeof options === 'object' ? options : undefined,
			animation,
		});
		return animation;
	});
	let feedTop = 350;
	const rect = window.HTMLElement.prototype.getBoundingClientRect;
	vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
		const article = this.closest('article, [data-pakki-profile-note]');
		if (!article) return rect.call(this);
		const detail = Boolean(article.closest('[data-pakki-thread-stack]'));
		const top = detail ? 100 - shell.scrollTop : feedTop;
		if (this === article) return new DOMRect(0, top, 360, 160);
		if (this.dataset.pakkiProfilePart === 'avatar') return new DOMRect(20, top + 20, detail ? 44 : 40, 40);
		if (this.hasAttribute('data-pakki-thread-line')) return new DOMRect(detail ? 42 : 72, top + 64, 2, detail ? 32 : 40);
		if (this.matches('[data-pakki-note-body], [data-pakki-thread-body]')) return new DOMRect(detail ? 20 : 76, top + (detail ? 80 : 60), 230, 40);
		return new DOMRect(detail ? 78 : 76, top + 20, 180, 36);
	});
	const render = (page: ReactElement) => root.render(h(PakkiMfmProvider, {
		value: { localHost: 'example.com', localUrl: 'https://example.com' },
	}, h(PakkiNoteProvider, { value: { localHost: 'example.com', noteClickToOpen: true, onNavigate: navigate } }, page)));
	const navigate = vi.fn((path: string) => {
		if (path !== '/notes/main') return;
		window.history.replaceState({ pakkiKey: 'detail' }, '');
		shell.scrollTop = 0;
		beforeRoute?.();
		render(h(PakkiShownRouteProvider, {
			value: { fullPath: '/notes/main', isTimelineRoute: false },
		}, h(PakkiNotePage, { noteId: note.id })));
	});
	const feed = (row: string) => h('div', { 'data-virtual-item': row }, tree ? h(PakkiThreadCard, { tree }) : h(PakkiNote, { note: post }));
	shell.scrollTop = 240;
	act(() => render(feed('original')));
	const open = async (selector = '[data-pakki-note-body]', ctrlKey = false) => {
		await act(async () => {
			shell.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey }));
		});
	};
	const back = async (key = 'feed') => {
		moves.length = 0;
		feedTop = 260;
		window.history.replaceState({ pakkiKey: key }, '');
		await act(async () => {
			window.dispatchEvent(new Event('pakki:before-history-restore'));
			render(h('div', null, feed('other'), feed('original')));
		});
	};
	const tick = () => act(() => { for (const cb of raf.splice(0)) cb(performance.now()); });
	return { moves, response, open, back, tick, navigate };
}

function setupDiscussion() {
	const first = { ...note, id: 'first', text: 'Earlier ancestor' };
	const parent = { ...note, id: 'parent', text: 'Direct parent', replyId: first.id };
	const reply = { ...note, replyId: parent.id, reply: parent, threadRoot: first };
	const branch = (post: entities.Note, children: PakkiThreadNode[] = []): PakkiThreadNode => ({
		note: post, children, isPageReply: children.length === 0,
		hasCollapsedGapAbove: false, gapFetchNoteId: null, gapUpperBoundId: null,
	});
	const sibling = (id: string) => branch({ ...note, id });
	const deep = branch(reply, [sibling('child-1'), sibling('child-2')]);
	const tree = branch(first, [branch(parent, [deep, sibling('sibling')]), sibling('other')]);
	return { ...setup(false, reply, [parent, first], tree), reply };
}

describe('timeline note handoff', () => {
	it('shares the wheel listener and drops interrupted handoffs', () => {
		const listen = vi.spyOn(window, 'addEventListener');
		const first = new AbortController();
		const next = new AbortController();
		const stale = vi.fn();
		const stop = vi.fn(() => next.abort());
		onPakkiMotionInterrupt(stale, first.signal);
		first.abort();
		onPakkiMotionInterrupt(stop, next.signal);
		expect(listen.mock.calls.filter(([type]) => type === 'wheel').length).toBeLessThanOrEqual(1);
		window.dispatchEvent(new window.WheelEvent('wheel'));
		window.dispatchEvent(new window.WheelEvent('wheel'));
		expect(stale).not.toHaveBeenCalled();
		expect(stop).toHaveBeenCalledOnce();
	});

	it('keeps the visible discussion path through hydration and moves the same branch and lines both ways', async () => {
		const { open, moves, back, tick, response, reply } = setupDiscussion();
		await open('[data-pakki-thread-full-discussion]');
		expect(shell.textContent).toContain('Earlier ancestor');
		expect(shell.querySelector('[data-pakki-note-article="main"]')).not.toBeNull();
		expect(moves.find(m => m.el.hasAttribute('data-pakki-note-body'))?.frames[0].translate).toBe('56px -20px');
		const lines = () => moves.filter(m => m.el.hasAttribute('data-pakki-thread-line'));
		expect(lines()).toHaveLength(2);
		expect(lines()[0].frames[0]).toMatchObject({ translate: '30px 0px', scale: '1 1.25' });
		const initialCount = moves.length;
		await act(async () => { response.resolve(reply); });
		expect(moves).toHaveLength(initialCount);
		expect(moves[0].animation.cancel).not.toHaveBeenCalled();
		await back();
		shell.scrollTop = 240;
		tick();
		expect(lines()[0].frames[0]).toMatchObject({ translate: '-30px 0px', scale: '1 0.8' });
		expect(moves.find(m => m.el.hasAttribute('data-pakki-thread-body'))?.frames[0].translate).toBe('-56px 20px');
		const link = shell.querySelector('[data-virtual-item="original"] [data-pakki-thread-full-discussion]');
		expect(window.document.activeElement).toBe(link);
		expect(shell.scrollTop).toBe(240);
	});

	it('keeps keyboard focus and scroll on discussion return with motion disabled', async () => {
		setPakkiMotionEnabledGetter(() => false);
		const { open, moves, back, tick } = setupDiscussion();
		await open('[data-pakki-thread-full-discussion]');
		expect(shell.querySelector('[data-pakki-note-article]')).not.toBeNull();
		expect(moves).toHaveLength(0);
		await back();
		shell.scrollTop = 240;
		tick();
		expect(moves).toHaveLength(0);
		expect(shell.scrollTop).toBe(240);
		expect(window.document.activeElement?.hasAttribute('data-pakki-thread-full-discussion')).toBe(true);
	});

	it.each([false, true])('compensates for late ancestors until the user interacts (interrupted = %s)', async interrupted => {
		const { open, response, reply } = setupDiscussion();
		await open('[data-pakki-thread-full-discussion]');
		const article = shell.querySelector<HTMLElement>('[data-pakki-note-article]')!;
		if (interrupted) window.dispatchEvent(new Event('wheel'));
		Object.defineProperty(article, 'offsetTop', { value: article.offsetTop + 94, configurable: true });
		await act(async () => { response.resolve(reply); });
		expect(shell.scrollTop).toBe(interrupted ? 0 : 94);
	});

	it('moves the real card and its contents once, and lands back at the remeasured row after scroll restoration', async () => {
		const { open, back, tick, moves, response, navigate } = setup();
		await open();
		expect(navigate).toHaveBeenCalledWith('/notes/main');
		expect(shell.querySelectorAll('[data-pakki-note-article]')).toHaveLength(1);
		expect(moves[0].frames[0].translate).toBe('0px 250px');
		expect(moves[0].frames[0].opacity).toBe(1);
		expect(moves[0].options).toMatchObject({ duration: 380, easing: PAKKI_EASING.handoff });
		expect(moves.find(m => m.el.dataset.pakkiProfilePart === 'avatar')?.frames[0].scale).toBeCloseTo(40 / 44);
		expect(moves.find(m => m.el.hasAttribute('data-pakki-note-byline'))?.frames[0].translate).toBe('-2px 0px');
		expect(moves.find(m => m.el.hasAttribute('data-pakki-note-body'))?.frames[0].translate).toBe('56px -20px');
		await act(async () => { response.resolve(note); });
		expect(moves).toHaveLength(4);
		moves[0].animation.dispatchEvent(new Event('finish'));
		expect(shell.querySelector('[data-pakki-note-moving]')).toBeNull();
		await back();
		tick();
		expect(moves).toHaveLength(0);
		shell.scrollTop = 240;
		tick();
		expect(moves[0].el.closest('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('original');
		expect(moves[0].frames[0].translate).toBe('0px -160px');
		expect(moves[0].options).toMatchObject({ duration: 380, easing: PAKKI_EASING.handoff });
		expect(shell.scrollTop).toBe(240);
		window.dispatchEvent(new Event('pointerdown'));
		for (const move of moves) expect(move.animation.cancel).toHaveBeenCalledOnce();
	});

	it('opens the parent from its own preview before loading and returns to the same row', async () => {
		const reply = { ...note, id: 'child', replyId: note.id, reply: note };
		const { moves, open, back, tick, response } = setup(false, reply);
		await open('[data-pakki-thread-body] ._textAutoSpacing');
		expect(shell.querySelector('[data-pakki-note-article="main"]')).not.toBeNull();
		expect(moves.some(m => m.el.hasAttribute('data-pakki-note-body'))).toBe(true);
		await act(async () => { response.resolve(note); });
		await back();
		shell.scrollTop = 240;
		tick();
		const body = moves.find(m => m.el.hasAttribute('data-pakki-thread-body'));
		expect(body?.el.closest('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('original');
		expect(body?.el.closest('[data-pakki-profile-note]')?.getAttribute('data-pakki-profile-note')).toBe(note.id);
	});

	it('accepts the timestamp link and ignores a different history entry', async () => {
		const { open, back, tick, moves } = setup();
		await open('header a[href="/notes/main"]');
		expect(moves.length).toBeGreaterThan(0);
		await back('different');
		shell.scrollTop = 240;
		tick();
		expect(moves).toHaveLength(0);
	});

	it('reveals the row in place after the original article scrolls out of the detail viewport', async () => {
		const { open, back, tick, moves } = setup();
		await open();
		shell.scrollTop = 500;
		await back();
		shell.scrollTop = 240;
		tick();
		expect(moves).toHaveLength(1);
		expect(moves[0].frames[0]).toMatchObject({ translate: '0px 0px', opacity: 0.3 });
		expect(moves[0].frames[1].opacity).toBe(1);
	});

	it('abandons a pending return if the user starts scrolling before the route settles', async () => {
		const { open, back, tick, moves } = setup();
		await open();
		await back();
		window.dispatchEvent(new Event('wheel'));
		shell.scrollTop = 240;
		tick();
		expect(moves).toHaveLength(0);
	});

	it('skips entry when older ancestors will shift the article, but still returns from its final position', async () => {
		const first = { ...note, id: 'first', text: 'Earlier ancestor' };
		const parent = { ...note, id: 'parent', replyId: first.id };
		const reply = { ...note, replyId: parent.id, reply: parent };
		const { open, moves, response, back, tick } = setup(true, reply, [parent, first]);
		await open();
		expect(shell.textContent).not.toContain(first.text);
		await act(async () => { response.resolve(reply); });
		expect(shell.textContent).toContain(first.text);
		expect(moves).toHaveLength(0);
		await back();
		shell.scrollTop = 240;
		tick();
		expect(moves[0].el.closest('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('original');
	});

	it('animates a 260ms delayed response when unscrolled', async () => {
		expect(PAKKI_NOTE_ENTRY_MAX_DELAY_MS).toBe(420);
		let time = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => time);
		const unscrolled = setup(false, note, [], undefined, () => {
			time += 260;
		});
		await unscrolled.open();
		await act(async () => { unscrolled.response.resolve(note); });
		expect(unscrolled.moves.length).toBeGreaterThan(0);
	});

	it('aborts a 260ms delayed entry when scrolled during the wait', async () => {
		let time = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => time);
		const response = Promise.withResolvers<entities.Note>();
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'notes/detail') {
					return { note: await response.promise, conversation: [], children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null };
				}
				return [];
			}) as PakkiApiRuntime['request'],
			requestGet: vi.fn(), connectChannel: vi.fn(), subscribeNote: () => () => {},
		});
		const moves: Animation[] = [];
		vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function () {
			const animation = Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
			moves.push(animation);
			return animation;
		});
		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this.closest('article')) return new DOMRect(0, 120, 360, 140);
			return new DOMRect(0, 0, 360, 800);
		});
		const navigate = (path: string) => {
			if (path !== '/notes/main') return;
			window.history.replaceState({ pakkiKey: 'detail' }, '');
			shell.scrollTop = 0;
			time += 260;
			root.render(h(PakkiMfmProvider, { value: { localHost: 'example.com', localUrl: 'https://example.com' } },
				h(PakkiNoteProvider, { value: { localHost: 'example.com', noteClickToOpen: true, onNavigate: navigate } },
					h(PakkiShownRouteProvider, { value: { fullPath: '/notes/main', isTimelineRoute: false } },
						h(PakkiNotePage, { noteId: note.id }),
					),
				),
			));
		};
		act(() => root.render(h('div', { 'data-virtual-item': 'original' },
			h('article', {
				'data-pakki-profile-note': note.id,
				onClickCapture: (ev) => {
					capturePakkiNote(ev, note.id, true);
					navigate('/notes/main');
				},
			}, h('div', { 'data-pakki-note-body': '' }, 'Body')),
		)));
		await act(async () => {
			shell.querySelector('[data-pakki-note-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		});
		shell.scrollTop = 60;
		await act(async () => { response.resolve(note); });
		expect(moves).toHaveLength(0);
		expect(shell.scrollTop).toBe(60);
	});

	it('aborts a 260ms delayed entry when interrupted by wheel during the wait', async () => {
		let time = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => time);
		const response = Promise.withResolvers<entities.Note>();
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'notes/detail') {
					return { note: await response.promise, conversation: [], children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null };
				}
				return [];
			}) as PakkiApiRuntime['request'],
			requestGet: vi.fn(), connectChannel: vi.fn(), subscribeNote: () => () => {},
		});
		const moves: Animation[] = [];
		vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function () {
			const animation = Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
			moves.push(animation);
			return animation;
		});
		vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this.closest('article')) return new DOMRect(0, 120, 360, 140);
			return new DOMRect(0, 0, 360, 800);
		});
		const navigate = (path: string) => {
			if (path !== '/notes/main') return;
			window.history.replaceState({ pakkiKey: 'detail' }, '');
			shell.scrollTop = 0;
			time += 260;
			root.render(h(PakkiMfmProvider, { value: { localHost: 'example.com', localUrl: 'https://example.com' } },
				h(PakkiNoteProvider, { value: { localHost: 'example.com', noteClickToOpen: true, onNavigate: navigate } },
					h(PakkiShownRouteProvider, { value: { fullPath: '/notes/main', isTimelineRoute: false } },
						h(PakkiNotePage, { noteId: note.id }),
					),
				),
			));
		};
		act(() => root.render(h('div', { 'data-virtual-item': 'original' },
			h('article', {
				'data-pakki-profile-note': note.id,
				onClickCapture: (ev) => {
					capturePakkiNote(ev, note.id, true);
					navigate('/notes/main');
				},
			}, h('div', { 'data-pakki-note-body': '' }, 'Body')),
		)));
		await act(async () => {
			shell.querySelector('[data-pakki-note-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		});
		window.dispatchEvent(new Event('wheel'));
		await act(async () => { response.resolve(note); });
		expect(moves).toHaveLength(0);
	});

	it('skips entry animation at or past PAKKI_NOTE_ENTRY_MAX_DELAY_MS', async () => {
		let time = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => time);
		const expired = setup(false, note, [], undefined, () => {
			time += PAKKI_NOTE_ENTRY_MAX_DELAY_MS;
		});
		await expired.open();
		await act(async () => { expired.response.resolve(note); });
		expect(expired.moves).toHaveLength(0);
	});

	it('does not animate a delayed response or change where the user scrolled', async () => {
		let time = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => time);
		const { open, moves, response } = setup(false, note, [], undefined, () => {
			time += 1000;
		});
		await open();
		shell.scrollTop = 60;
		await act(async () => { response.resolve(note); });
		expect(shell.querySelector('[data-pakki-note-article]')).not.toBeNull();
		expect(moves).toHaveLength(0);
		expect(shell.scrollTop).toBe(60);
	});

	it('leaves profile links alone and respects reduced motion', async () => {
		const { open, moves, navigate } = setup();
		await open('[data-pakki-profile-part="name"]');
		expect(navigate).toHaveBeenCalledWith('/@alice');
		setPakkiMotionEnabledGetter(() => false);
		await open();
		expect(shell.querySelector('[data-pakki-note-article]')).not.toBeNull();
		expect(moves).toHaveLength(0);
	});

	it('reverses smoothly from the live mid-flight visual position on quick back without snapping on back-button pointerdown', async () => {
		const { open, back, tick, moves } = setup();
		await open();
		expect(moves.length).toBeGreaterThan(0);
		const entryAnim = moves[0].animation;

		// Simulate live mid-flight WAAPI geometry (y = 290 while active; snaps to resting y = 100 once cancelled).
		let entryCancelled = false;
		vi.spyOn(entryAnim, 'cancel').mockImplementation(() => {
			entryCancelled = true;
		});
		const prevGetRect = vi.mocked(window.HTMLElement.prototype.getBoundingClientRect).getMockImplementation()!;
		vi.mocked(window.HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
			const r = prevGetRect.call(this);
			const article = this.closest('article, [data-pakki-profile-note]');
			if (article && article.closest('[data-pakki-thread-stack]') && !entryCancelled) {
				return new DOMRect(r.x, r.y + 190, r.width, r.height);
			}
			return r;
		});

		const backBtn = shell.querySelector<HTMLElement>('[data-pakki-back-btn]')!;
		expect(backBtn).not.toBeNull();
		backBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
		expect(entryCancelled).toBe(false);

		await back();
		expect(entryCancelled).toBe(true);
		shell.scrollTop = 240;
		tick();
		expect(moves.length).toBeGreaterThan(0);
		// Live mid-flight top was 100 + 190 = 290; timeline resting top is 260 -> dy = +30px (not snapped -160px).
		expect(moves[0].frames[0].translate).toBe('0px 30px');
	});

	it('waits while data-pakki-scroll-restoring is active and lands synchronously before paint on pakki:scroll-restored', async () => {
		const { open, back, tick, moves } = setup();
		await open();
		moves[0].animation.dispatchEvent(new Event('finish'));

		let currentScrollHeight = 400;
		Object.defineProperty(shell, 'clientHeight', { get: () => 800, configurable: true });
		Object.defineProperty(shell, 'scrollHeight', { get: () => currentScrollHeight, configurable: true });
		shell.dataset.pakkiScrollRestoring = 'true';
		shell.scrollTop = 0;

		await back();
		tick();
		expect(moves).toHaveLength(0);

		currentScrollHeight = 2000;
		delete shell.dataset.pakkiScrollRestoring;
		shell.scrollTop = 240;
		act(() => {
			window.dispatchEvent(new Event('pakki:scroll-restored'));
		});
		// Must launch synchronously on pakki:scroll-restored without waiting an extra animation frame.
		expect(moves.length).toBeGreaterThan(0);
		expect(moves[0].el.closest('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('original');
	});

	it('does not cancel an already-running entry handoff when notes/show hydrates nested reply.replyId', async () => {
		const partialReply = { ...note, replyId: 'parent', reply: { ...note, id: 'parent' } };
		const hydratedReply = {
			...partialReply,
			reply: { ...note, id: 'parent', replyId: 'grandparent' },
		};
		const { open, moves, response } = setup(true, partialReply);
		await open();
		expect(moves.length).toBeGreaterThan(0);
		const entryAnim = moves[0].animation;

		await act(async () => {
			response.resolve(hydratedReply);
		});
		expect(entryAnim.cancel).not.toHaveBeenCalled();
	});

	it.each(['none', 'wheel', 'scroll'] as const)('compensates scrollTop when opening a nested reply from a regular note card until user scrolls (interrupt = %s)', async (interrupt) => {
		const first = { ...note, id: 'first', text: 'Earlier ancestor' };
		const parent = { ...note, id: 'parent', text: 'Direct parent', replyId: first.id };
		const nestedReply = { ...note, replyId: parent.id, reply: parent };
		const { open } = setup(true, nestedReply, []);
		const conversationResponse = Promise.withResolvers<entities.Note[]>();
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'notes/detail') {
					return { note: nestedReply, conversation: await conversationResponse.promise, children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null };
				}
				return [];
			}) as PakkiApiRuntime['request'],
			requestGet: vi.fn(), connectChannel: vi.fn(), subscribeNote: () => () => {},
		});

		await open();
		const article = shell.querySelector<HTMLElement>('[data-pakki-note-article]')!;
		expect(article).not.toBeNull();
		expect(shell.scrollTop).toBe(0);

		if (interrupt === 'wheel') {
			window.dispatchEvent(new Event('wheel'));
		} else if (interrupt === 'scroll') {
			shell.scrollTop = 40;
			shell.dispatchEvent(new Event('scroll'));
		}

		Object.defineProperty(article, 'offsetTop', { value: article.offsetTop + 360, configurable: true });
		await act(async () => {
			conversationResponse.resolve([parent, first]);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(shell.scrollTop).toBe(interrupt === 'none' ? 360 : interrupt === 'scroll' ? 40 : 0);
	});

	it('anchors after parent route commit resets scrollTop from a scrolled timeline', async () => {
		const first = { ...note, id: 'first', text: 'Earlier ancestor' };
		const parent = { ...note, id: 'parent', text: 'Direct parent', replyId: first.id };
		const nestedReply = { ...note, replyId: parent.id, reply: parent };
		const conversationResponse = Promise.withResolvers<entities.Note[]>();
		setPakkiApiRuntime({
			request: vi.fn(async (endpoint: string) => {
				if (endpoint === 'notes/detail') {
					return { note: nestedReply, conversation: await conversationResponse.promise, children: [], childrenPreviews: {}, hasChildrenNoteIds: [], clips: [], state: null };
				}
				return [];
			}) as PakkiApiRuntime['request'],
			requestGet: vi.fn(), connectChannel: vi.fn(), subscribeNote: () => () => {},
		});
		ingestPakkiNotes([nestedReply]);

		let setRoute!: (path: string) => void;
		function RouterHost() {
			const [path, setPath] = useState('/timeline');
			setRoute = setPath;
			useLayoutEffect(() => {
				if (path === '/notes/main') {
					shell.scrollTop = 0;
					shell.dispatchEvent(new Event('scroll'));
				}
			}, [path]);
			const content = path === '/notes/main'
				? h(PakkiShownRouteProvider, { value: { fullPath: '/notes/main', isTimelineRoute: false } }, h(PakkiNotePage, { noteId: nestedReply.id }))
				: h('div', { 'data-virtual-item': 'original' }, h(PakkiNote, { note: nestedReply }));
			return h(PakkiMfmProvider, { value: { localHost: 'example.com', localUrl: 'https://example.com' } },
				h(PakkiNoteProvider, { value: { localHost: 'example.com', noteClickToOpen: true, onNavigate: (next) => { window.history.replaceState({ pakkiKey: 'detail' }, ''); setRoute(next); } } }, content),
			);
		}

		shell.scrollTop = 240;
		act(() => { root.render(h(RouterHost)); });
		await act(async () => {
			shell.querySelector('[data-pakki-note-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		});

		const article = shell.querySelector<HTMLElement>('[data-pakki-note-article]')!;
		expect(article).not.toBeNull();
		expect(shell.scrollTop).toBe(0);

		Object.defineProperty(article, 'offsetTop', { value: article.offsetTop + 360, configurable: true });
		await act(async () => {
			conversationResponse.resolve([parent, first]);
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(shell.scrollTop).toBe(360);
	});

	it('captures full note entity from PakkiNoteBody for frame-0 ancestor preview and isolates nested quote clicks', async () => {
		const rootParent = { ...note, id: 'p-root', text: 'Root ancestor', replyId: null };
		const replyNote = { ...note, id: 'n-child', text: 'Child reply', replyId: rootParent.id, reply: rootParent };
		const quoted = { ...note, id: 'n-quoted', text: 'Quoted note', replyId: null };
		const quoting = { ...note, id: 'n-outer', text: 'Outer note', renoteId: null, replyId: null };
		ingestPakkiNotes([rootParent, replyNote, quoted, quoting]);

		const onNavigate = vi.fn();
		let outerCaptured = false;
		act(() => {
			root.render(
				h(PakkiMfmProvider, { value: { localHost: 'example.com', localUrl: 'https://example.com' } },
					h(PakkiNoteProvider, { value: { localHost: 'example.com', noteClickToOpen: true, onNavigate } },
						h('div', { 'data-virtual-item': 'row-reply' }, h(PakkiNote, { note: replyNote })),
						h('div', { 'data-virtual-item': 'row-quote' },
							h('article', {
								'data-pakki-profile-note': quoting.id,
								onClickCapture: (ev) => {
									outerCaptured = true;
									capturePakkiNote(ev, quoting, true);
								},
							},
							h('div', { 'data-pakki-note-body': '' },
								h(PakkiSubNoteContent, { note: quoted }),
							),
							),
						),
					),
				),
			);
		});

		const replyBody = shell.querySelector('[data-virtual-item="row-reply"] [data-pakki-note-body]')!;
		act(() => {
			replyBody.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		});
		const preview = getPakkiDiscussionPreview(replyNote.id);
		expect(preview?.note.id).toBe(replyNote.id);
		expect(preview?.ancestors.map((x) => x.id)).toEqual([rootParent.id]);

		const nestedQuote = shell.querySelector<HTMLElement>(`[data-virtual-item="row-quote"] [data-pakki-note-open-id="${quoted.id}"]`)!;
		expect(nestedQuote).not.toBeNull();
		act(() => {
			nestedQuote.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		});
		expect(outerCaptured).toBe(true);
		expect(getPakkiDiscussionPreview(quoting.id)).toBeUndefined();
	});
});

function dispatchEdgeTouch(
	type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
	touches: Array<{ identifier: number; clientX: number; clientY: number; screenX?: number; screenY?: number }>,
	changedTouches = touches,
) {
	const ev = new window.Event(type, { bubbles: true, cancelable: true });
	Object.defineProperty(ev, 'touches', { value: touches, configurable: true });
	Object.defineProperty(ev, 'changedTouches', { value: changedTouches, configurable: true });
	window.dispatchEvent(ev);
}

function dispatchTouchPointer(
	type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
	coords: { clientX: number; clientY: number; pointerId?: number; isPrimary?: boolean; pointerType?: string },
) {
	const ev = new window.PointerEvent(type, {
		bubbles: true,
		cancelable: true,
		pointerId: coords.pointerId ?? 1,
		isPrimary: coords.isPrimary ?? true,
		pointerType: coords.pointerType ?? 'touch',
		clientX: coords.clientX,
		clientY: coords.clientY,
	});
	window.dispatchEvent(ev);
}

function setupRouterNoteFlow(opts?: {
	post?: entities.Note;
	reply?: entities.Note;
	startPath?: string;
}) {
	const post = opts?.post ?? note;
	const reply = opts?.reply;
	initRouter();
	navigateTo(opts?.startPath ?? '/', { mode: 'replace' });
	const feedState = window.history.state as { pakkiKey: string; pakkiNavIdx: number };
	let noteAState: { pakkiKey: string; pakkiNavIdx: number } | null = null;
	let replyBState: { pakkiKey: string; pakkiNavIdx: number } | null = null;
	const detailNotes = new Map<string, entities.Note>([[post.id, post]]);
	if (reply) detailNotes.set(reply.id, reply);
	setPakkiApiRuntime({
		request: vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'notes/detail') {
				const targetId = String(params?.noteId ?? post.id);
				const targetNote = detailNotes.get(targetId) ?? post;
				return {
					note: targetNote,
					conversation: [],
					children: targetId === post.id && reply ? [reply] : [],
					childrenPreviews: {},
					hasChildrenNoteIds: [],
					clips: [],
					state: null,
				};
			}
			return [];
		}) as PakkiApiRuntime['request'],
		requestGet: vi.fn(),
		connectChannel: vi.fn(),
		subscribeNote: () => () => {},
	});
	ingestPakkiNotes(reply ? [post, reply] : [post]);
	const moves: { el: HTMLElement; frames: Keyframe[]; options?: KeyframeAnimationOptions; animation: Animation }[] = [];
	const raf: FrameRequestCallback[] = [];
	vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => raf.push(cb));
	vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames, options) {
		const animation = Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
		moves.push({
			el: this,
			frames: frames as Keyframe[],
			options: typeof options === 'object' ? options : undefined,
			animation,
		});
		return animation;
	});
	let feedTop = 350;
	const rect = window.HTMLElement.prototype.getBoundingClientRect;
	vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
		const article = this.closest('article, [data-pakki-profile-note]');
		if (!article) return rect.call(this);
		const detail = Boolean(article.closest('[data-pakki-thread-stack]'));
		const top = detail ? 100 - shell.scrollTop : feedTop;
		if (this === article) return new DOMRect(0, top, 360, 160);
		if (this.dataset.pakkiProfilePart === 'avatar') return new DOMRect(20, top + 20, detail ? 44 : 40, 40);
		if (this.matches('[data-pakki-note-body], [data-pakki-thread-body]')) return new DOMRect(detail ? 20 : 76, top + (detail ? 80 : 60), 230, 40);
		return new DOMRect(detail ? 78 : 76, top + 20, 180, 36);
	});
	const feedNode = () => h('div', { 'data-pakki-timeline-pane': 'home', 'data-current': 'true' },
		h('div', { 'data-virtual-item': 'other' }, h('div', null, 'other')),
		h('div', { 'data-virtual-item': 'original' }, h(PakkiNote, { note: post })),
	);
	const renderPath = (path: string, node: ReactElement) => root.render(h(PakkiMfmProvider, {
		value: { localHost: 'example.com', localUrl: 'https://example.com' },
	}, h(PakkiNoteProvider, {
		value: { localHost: 'example.com', noteClickToOpen: true, onNavigate: navigate },
	}, h(PakkiShownRouteProvider, {
		value: { fullPath: path, isTimelineRoute: path === '/' },
	}, node))));
	const navigate = vi.fn((path: string) => {
		navigateTo(path, { mode: 'push' });
		shell.scrollTop = 0;
		if (path === `/notes/${post.id}`) {
			noteAState = window.history.state as { pakkiKey: string; pakkiNavIdx: number };
			renderPath(path, h(PakkiNotePage, { noteId: post.id }));
		} else if (reply && path === `/notes/${reply.id}`) {
			replyBState = window.history.state as { pakkiKey: string; pakkiNavIdx: number };
			renderPath(path, h(PakkiNotePage, { noteId: reply.id }));
		}
	});
	shell.scrollTop = 240;
	act(() => renderPath('/', feedNode()));
	const tick = () => act(() => { for (const cb of raf.splice(0)) cb(window.performance.now()); });
	const openNote = async (selector = '[data-pakki-note-body]') => {
		await act(async () => {
			shell.querySelector(selector)!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
		});
	};
	const popTo = async (
		targetState: { pakkiKey: string; pakkiNavIdx: number },
		targetPath: string,
		node: ReactElement,
		hasUAVisualTransition = false,
	) => {
		moves.length = 0;
		feedTop = 260;
		window.history.replaceState(targetState, '', targetPath);
		await act(async () => {
			window.dispatchEvent(new window.PopStateEvent('popstate', { state: targetState, hasUAVisualTransition }));
			renderPath(targetPath, node);
		});
	};
	const finishAtRoot = () => {
		if ((window.history.state as { pakkiNavIdx?: number } | null)?.pakkiNavIdx !== 0) {
			window.history.replaceState(feedState, '', '/');
			window.dispatchEvent(new window.PopStateEvent('popstate', { state: feedState, hasUAVisualTransition: false }));
		}
		navigateTo('/', { mode: 'replace' });
		clearPakkiEdgeSwipeNavigation();
	};
	return {
		moves,
		tick,
		openNote,
		popTo,
		finishAtRoot,
		feedNode,
		getFeedState: () => feedState,
		getNoteAState: () => noteAState!,
		getReplyBState: () => replyBState!,
	};
}

describe('iOS edge-swipe and router back motion', () => {
	it('plays return motion once for top-left back button tap near the left edge and for browser back', async () => {
		const flow = setupRouterNoteFlow();
		try {
			await flow.openNote();
			expect(flow.moves.length).toBeGreaterThan(0);
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			const backBtn = shell.querySelector<HTMLElement>('[data-pakki-back-btn]')!;
			expect(backBtn).not.toBeNull();
			dispatchTouchPointer('pointerdown', { clientX: 14, clientY: 24 });
			dispatchEdgeTouch('touchstart', [{ identifier: 1, clientX: 14, clientY: 24 }]);
			dispatchTouchPointer('pointerup', { clientX: 14, clientY: 24 });
			dispatchEdgeTouch('touchend', [{ identifier: 1, clientX: 14, clientY: 24 }]);
			const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
			act(() => {
				backBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			});
			expect(backSpy).toHaveBeenCalledOnce();
			backSpy.mockRestore();
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);
			expect(flow.moves[0]!.el.closest('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('original');

			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);
			expect(flow.moves[0]!.el.closest('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('original');
		} finally {
			flow.finishAtRoot();
		}
	});

	it('skips return animation on PopStateEvent.hasUAVisualTransition while cancelling mid-flight entry and restoring focus', async () => {
		const flow = setupRouterNoteFlow();
		try {
			await flow.openNote('header a[href="/notes/main"]');
			expect(flow.moves.length).toBeGreaterThan(0);
			const entryAnim = flow.moves[0]!.animation;
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), true);
			expect(entryAnim.cancel).toHaveBeenCalledOnce();
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves).toHaveLength(0);
			const expectedLink = shell.querySelector('[data-virtual-item="original"] header a[href="/notes/main"]');
			expect(window.document.activeElement).toBe(expectedLink);
		} finally {
			flow.finishAtRoot();
		}
	});

	it.each([
		{ label: 'left-edge touchcancel at clientX 0 with nonzero screenX', mode: 'touch' as const, clientX: 0, screenX: 120 },
		{ label: 'right-edge touchcancel', mode: 'touch' as const, clientX: 382, screenX: 382 },
		{ label: 'left-edge pointercancel', mode: 'pointer' as const, clientX: 10, screenX: 10 },
	])('skips return animation on hijacked $label even when hasUAVisualTransition is false', async ({ mode, clientX, screenX }) => {
		const prevWidth = window.innerWidth;
		Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
		const flow = setupRouterNoteFlow();
		try {
			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			if (mode === 'touch') {
				dispatchEdgeTouch('touchstart', [{ identifier: 7, clientX, clientY: 220, screenX, screenY: 220 }]);
				dispatchEdgeTouch('touchcancel', [{ identifier: 7, clientX: clientX + 18, clientY: 222, screenX: screenX + 18, screenY: 222 }]);
			} else {
				dispatchTouchPointer('pointerdown', { clientX, clientY: 220, pointerId: 3 });
				dispatchTouchPointer('pointercancel', { clientX: clientX + 18, clientY: 222, pointerId: 3 });
			}
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves).toHaveLength(0);
		} finally {
			Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true });
			flow.finishAtRoot();
		}
	});

	it('atomically consumes edge-swipe state across chained returns so the next browser back still animates', async () => {
		const reply: entities.Note = { ...note, id: 'reply', replyId: note.id, text: 'A reply note' };
		const flow = setupRouterNoteFlow({ post: note, reply });
		try {
			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			await act(async () => {
				await Promise.resolve();
			});
			await flow.openNote(`[data-pakki-profile-note="${reply.id}"] [data-pakki-note-open-id="${reply.id}"]`);
			expect(window.location.pathname).toBe(`/notes/${reply.id}`);
			expect(flow.getReplyBState().pakkiNavIdx).toBe(2);
			expect(shell.querySelector(`[data-pakki-note-article="${reply.id}"]`)).not.toBeNull();
			dispatchEdgeTouch('touchstart', [{ identifier: 9, clientX: 8, clientY: 220 }]);
			dispatchEdgeTouch('touchcancel', [{ identifier: 9, clientX: 28, clientY: 220 }]);
			await flow.popTo(flow.getNoteAState(), `/notes/${note.id}`, h(PakkiNotePage, { noteId: note.id }), true);
			flow.tick();
			expect(flow.moves).toHaveLength(0);

			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);
			expect(flow.moves[0]!.el.closest('[data-virtual-item]')?.getAttribute('data-virtual-item')).toBe('original');
		} finally {
			flow.finishAtRoot();
		}
	});

	it('does not poison subsequent normal back returns after a cancelled edge-swipe', async () => {
		let now = 1000;
		vi.spyOn(window.performance, 'now').mockImplementation(() => now);
		const flow = setupRouterNoteFlow();
		try {
			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			dispatchEdgeTouch('touchstart', [{ identifier: 1, clientX: 10, clientY: 220 }]);
			dispatchEdgeTouch('touchcancel', [{ identifier: 1, clientX: 24, clientY: 220 }]);
			const backBtn = shell.querySelector<HTMLElement>('[data-pakki-back-btn]')!;
			dispatchEdgeTouch('touchstart', [{ identifier: 2, clientX: 14, clientY: 24 }]);
			dispatchEdgeTouch('touchend', [{ identifier: 2, clientX: 14, clientY: 24 }]);
			const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
			act(() => {
				backBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
			});
			backSpy.mockRestore();
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);

			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			dispatchEdgeTouch('touchstart', [{ identifier: 3, clientX: 10, clientY: 220 }]);
			dispatchEdgeTouch('touchcancel', [{ identifier: 3, clientX: 24, clientY: 220 }]);
			now += PAKKI_EDGE_SWIPE_HIJACK_WINDOW_MS + 1;
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);

			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			dispatchEdgeTouch('touchstart', [{ identifier: 4, clientX: 10, clientY: 220 }]);
			dispatchEdgeTouch('touchcancel', [{ identifier: 4, clientX: 24, clientY: 220 }]);
			window.dispatchEvent(new window.WheelEvent('wheel'));
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);
		} finally {
			flow.finishAtRoot();
		}
	});

	it('still animates return after vertical scrolling near the edge or a mid-screen touchcancel', async () => {
		const flow = setupRouterNoteFlow();
		try {
			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			dispatchEdgeTouch('touchstart', [{ identifier: 5, clientX: 12, clientY: 120 }]);
			dispatchEdgeTouch('touchmove', [{ identifier: 5, clientX: 14, clientY: 165 }]);
			dispatchEdgeTouch('touchcancel', [{ identifier: 5, clientX: 14, clientY: 165 }]);
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);

			await flow.openNote();
			flow.moves[0]!.animation.dispatchEvent(new window.Event('finish'));
			dispatchEdgeTouch('touchstart', [{ identifier: 6, clientX: 120, clientY: 200 }]);
			dispatchEdgeTouch('touchcancel', [{ identifier: 6, clientX: 140, clientY: 200 }]);
			await flow.popTo(flow.getFeedState(), '/', flow.feedNode(), false);
			shell.scrollTop = 240;
			flow.tick();
			expect(flow.moves.length).toBeGreaterThan(0);
		} finally {
			flow.finishAtRoot();
		}
	});
});
