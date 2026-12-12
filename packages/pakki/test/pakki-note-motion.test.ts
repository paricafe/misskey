/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPakkiApiRuntime, setPakkiApiRuntime } from '../src/core/api-client.js';
import { clearPakkiEntityStore, ingestPakkiNotes } from '../src/core/entity-store.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { PakkiNote, PakkiNoteProvider } from '../src/note/index.js';
import { PakkiNotePage } from '../src/pages/note/PakkiNotePage.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiApiRuntime } from '../src/core/api-client.js';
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
	window.history.replaceState(state, '');
	vi.restoreAllMocks();
});

function setup(cached = true, post = note, conversation: entities.Note[] = []) {
	const response = Promise.withResolvers<entities.Note>();
	setPakkiApiRuntime({
		request: vi.fn(async (endpoint: string) => {
			if (endpoint === 'notes/show') return response.promise;
			return endpoint === 'notes/conversation' ? conversation : [];
		}) as PakkiApiRuntime['request'],
		requestGet: vi.fn(), connectChannel: vi.fn(), subscribeNote: () => () => {},
	});
	if (cached) ingestPakkiNotes([post]);
	const moves: { el: HTMLElement; frames: Keyframe[]; animation: Animation }[] = [];
	const raf: FrameRequestCallback[] = [];
	vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => raf.push(cb));
	vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
		const animation = Object.assign(new EventTarget(), { cancel: vi.fn() }) as unknown as Animation;
		moves.push({ el: this, frames: frames as Keyframe[], animation });
		return animation;
	});
	let feedTop = 350;
	const rect = window.HTMLElement.prototype.getBoundingClientRect;
	vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
		const article = this.closest('article');
		if (!article) return rect.call(this);
		const detail = article.hasAttribute('data-pakki-note-article');
		const top = detail ? 100 - shell.scrollTop : feedTop;
		if (this === article) return new DOMRect(0, top, 360, 160);
		if (this.dataset.pakkiProfilePart === 'avatar') return new DOMRect(20, top + 20, detail ? 44 : 40, 40);
		if (this.hasAttribute('data-pakki-note-body')) return new DOMRect(detail ? 20 : 76, top + (detail ? 80 : 60), 230, 40);
		return new DOMRect(detail ? 78 : 76, top + 20, 180, 36);
	});
	const render = (page: ReactElement) => root.render(h(PakkiMfmProvider, {
		value: { localHost: 'example.com', localUrl: 'https://example.com' },
	}, h(PakkiNoteProvider, { value: { localHost: 'example.com', noteClickToOpen: true, onNavigate: navigate } }, page)));
	const navigate = vi.fn((path: string) => {
		if (path !== '/notes/main') return;
		window.history.replaceState({ pakkiKey: 'detail' }, '');
		shell.scrollTop = 0;
		render(h(PakkiNotePage, { noteId: note.id }));
	});
	const feed = (row: string) => h('div', { 'data-virtual-item': row }, h(PakkiNote, { note: post }));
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

describe('timeline note handoff', () => {
	it('moves the real card and its contents once, and lands back at the remeasured row after scroll restoration', async () => {
		const { open, back, tick, moves, response, navigate } = setup();
		await open();
		expect(navigate).toHaveBeenCalledWith('/notes/main');
		expect(shell.querySelectorAll('[data-pakki-note-article]')).toHaveLength(1);
		expect(moves[0].frames[0].translate).toBe('0px 250px');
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
		expect(shell.scrollTop).toBe(240);
		window.dispatchEvent(new Event('pointerdown'));
		for (const move of moves) expect(move.animation.cancel).toHaveBeenCalledOnce();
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

	it('does not animate a delayed response or change where the user scrolled', async () => {
		let time = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => time);
		const { open, moves, response } = setup(false);
		await open();
		shell.scrollTop = 60;
		time += 1000;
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
});
