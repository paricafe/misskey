/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiHostProvider,
	getPakkiNote,
	ingestPakkiNotes,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
} from '../src/index.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import {
	buildPakkiMorphFrame,
	checkPakkiNoteWordMute,
	checkPakkiSensitiveSoftMute,
	clearPakkiThreadConversationCache,
	clearPakkiUrlPreviewCacheForTest,
	evaluatePakkiThreadFoldTimeline,
	fetchPakkiThreadConversation,
	getPakkiAppearNote,
	getPakkiNoteSummary,
	getPakkiThreadConversation,
	invalidatePakkiThreadConversationNote,
	isPakkiHeartReaction,
	PakkiNote,
	PakkiNoteProvider,
	PakkiThreadCard,
	PakkiThreadFold,
	resetPakkiRenoteTracker,
	smallerPakkiRenoteVisibility,
	writePakkiMorphSlotsToDom,
} from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiBridge, PakkiSnapshot } from '../src/core/types.js';
import type { PakkiMfmContextValue } from '../src/mfm/index.js';
import type { PakkiMeasuredDotsPlan, PakkiNoteContextValue } from '../src/note/index.js';
import type { PakkiThreadNode } from '../src/timeline/timeline-thread.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TINY_IMG_DATA = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

function makeSnapshot(overrides: Partial<PakkiSnapshot> = {}): PakkiSnapshot {
	return {
		fullPath: '/',
		isTimelineRoute: true,
		pageNeedWideArea: false,
		darkMode: false,
		animation: false,
		viewport: 'desktop',
		uiMode: 'pakki',
		user: null,
		instanceName: 'Local Test',
		instanceIconUrl: '/favicon.ico',
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: false,
			onlyFiles: false,
		},
		canFilterReplies: true,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: false,
		pakkiFont: 'serif',
		pakkiContrast: 'high',
		...overrides,
	};
}

function makeBridge(navigateSpy = vi.fn()): PakkiBridge {
	const snap = makeSnapshot();
	return {
		subscribe: () => () => {},
		getSnapshot: () => snap,
		actions: {
			navigate: navigateSpy,
		} as unknown as PakkiBridge['actions'],
		dispose: () => {},
	};
}

function makeUser(overrides: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id: 'u1',
		username: 'alice',
		name: 'Alice',
		host: null,
		avatarUrl: TINY_IMG_DATA,
		avatarBlurhash: null,
		avatarDecorations: [],
		emojis: {},
		onlineStatus: 'online',
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'n1',
		createdAt: '2026-01-01T00:00:00.000Z',
		text: 'Hello Pakki world',
		userId: 'u1',
		user: makeUser(),
		visibility: 'public',
		reactionAcceptance: null,
		reactionEmojis: {},
		reactions: {},
		reactionCount: 0,
		renoteCount: 0,
		repliesCount: 0,
		...overrides,
	};
}

function withProviders(
	node: React.ReactElement,
	opts: {
		noteCtx?: PakkiNoteContextValue;
		mfmCtx?: PakkiMfmContextValue;
		bridge?: PakkiBridge;
	} = {},
) {
	return createElement(
		PakkiHostProvider,
		{ bridge: opts.bridge ?? makeBridge() },
		createElement(
			PakkiMfmProvider,
			{
				value: {
					localHost: 'example.com',
					localUrl: 'https://example.com',
					...opts.mfmCtx,
				},
			},
			createElement(
				PakkiNoteProvider,
				{
					value: {
						localHost: 'example.com',
						enableUrlPreview: false,
						...opts.noteCtx,
					},
				},
				node,
				createElement(PakkiOverlayHost),
			),
		),
	);
}

beforeEach(() => {
	setPakkiI18n(createTestPakkiI18n());
	setPakkiMotionEnabledGetter(() => false);
	clearPakkiOverlaysForTest();
	clearPakkiUrlPreviewCacheForTest();
	clearPakkiThreadConversationCache();
	resetPakkiRenoteTracker();
	window.document.body.setAttribute('data-ui', 'pakki');
});

afterEach(() => {
	while (roots.length > 0) {
		const root = roots.pop()!;
		act(() => {
			root.unmount();
		});
	}
	while (containers.length > 0) {
		containers.pop()!.remove();
	}
	clearPakkiOverlaysForTest();
	clearPakkiUrlPreviewCacheForTest();
	clearPakkiThreadConversationCache();
	resetPakkiRenoteTracker();
	vi.useRealTimers();
});

describe('Batch 1.5 pure logic & helpers', () => {
	it('computes appearNote, summary, visibility clamping, and mute guards', () => {
		const base = makeNote({
			id: 'inner',
			text: 'Origin text',
			poll: {
				multiple: false,
				expiresAt: null,
				choices: [{ text: 'A', votes: 1, isVoted: false }],
			},
		});
		const pureRenote = makeNote({
			id: 'outer-rn',
			text: null,
			files: [],
			renoteId: 'inner',
			renote: base,
		});
		const quote = makeNote({
			id: 'outer-qt',
			text: 'Comment',
			renoteId: 'inner',
			renote: base,
		});

		expect(getPakkiAppearNote(pureRenote).id).toBe('inner');
		expect(getPakkiAppearNote(quote).id).toBe('outer-qt');
		expect(getPakkiNoteSummary(quote)).toContain('Comment');
		expect(getPakkiNoteSummary(quote)).toContain('RN: Origin text (Poll)');

		expect(smallerPakkiRenoteVisibility('public', 'home')).toBe('home');
		expect(smallerPakkiRenoteVisibility('followers', 'home')).toBe('followers');
		expect(smallerPakkiRenoteVisibility('specified', 'public')).toBe('specified');

		expect(isPakkiHeartReaction('❤')).toBe(true);
		expect(isPakkiHeartReaction('❤️')).toBe(true);
		expect(isPakkiHeartReaction('👍')).toBe(false);

		const mutedMe = makeUser({ id: 'me' });
		expect(checkPakkiNoteWordMute(
			makeNote({
				id: 'n-reply-mute',
				userId: 'other',
				text: 'ok',
				reply: makeNote({ id: 'r1', userId: 'other', text: 'contains spoiler word' }),
			}),
			mutedMe,
			[['spoiler']],
		)).toEqual([['spoiler']]);
		expect(checkPakkiNoteWordMute(
			makeNote({ id: 'n-self', userId: 'me', text: 'spoiler' }),
			mutedMe,
			[['spoiler']],
		)).toBe(false);
		expect(checkPakkiSensitiveSoftMute(
			makeNote({
				files: [{ id: 'f1', isSensitive: true } as unknown as Misskey.entities.DriveFile],
			}),
			true,
		)).toBe('sensitiveMute');
	});

	it('caches and reverses thread conversations and invalidates deleted notes', async () => {
		const fetchSpy = vi.fn().mockResolvedValue([
			makeNote({ id: 'mid-2', text: 'Middle 2' }),
			makeNote({ id: 'mid-1', text: 'Middle 1' }),
			makeNote({ id: 'mid-1', text: 'Middle 1 dup' }),
		]);

		const first = await fetchPakkiThreadConversation('target-1', fetchSpy);
		const second = await fetchPakkiThreadConversation('target-1', fetchSpy);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(first.map((n) => n.id)).toEqual(['mid-1', 'mid-2']);
		expect(second).toBe(first);
		expect(getPakkiThreadConversation('target-1')?.map((n) => n.id)).toEqual(['mid-1', 'mid-2']);

		invalidatePakkiThreadConversationNote('mid-2');
		expect(getPakkiThreadConversation('target-1')).toBeNull();
	});

	it('builds morph frames for dot-to-avatar and spine transitions', () => {
		const plan: PakkiMeasuredDotsPlan = {
			foldRowHeight: 24,
			totalHeight: 160,
			dotCenters: [
				{ x: 42, y: 6 },
				{ x: 42, y: 12 },
				{ x: 42, y: 18 },
			],
			targets: [
				{ x: 42, centerY: 44, size: 40, avatarUrl: TINY_IMG_DATA },
			],
			lineTargets: [
				{ top: 70, height: 48 },
				{ top: 118, height: 50 },
			],
		};

		const frame = buildPakkiMorphFrame(plan, 0.5, 80);
		expect(frame).toHaveLength(3);
		expect(frame[0]?.kind).toBe('avatar');
		expect(frame[1]?.kind).toBe('line');
		expect(frame[2]?.kind).toBe('line');
	});
});

describe('PakkiNote & PakkiNoteBody UI and interactions', () => {
	it('keeps the avatar and byline in a separate row above the full-width body', () => {
		const el = mount(withProviders(createElement(PakkiNote, { note: makeNote() })));
		const article = el.querySelector('article[data-pakki-profile-note]')!;
		const avatar = article.querySelector('[data-pakki-profile-part="avatar"]')!;
		const header = article.querySelector('header')!;
		const body = article.querySelector('[data-pakki-note-body]')!;
		expect(avatar.nextElementSibling).toBe(header);
		expect(header.nextElementSibling).toBe(body.parentElement);
		expect(body.parentElement?.parentElement).toBe(article);
	});

	it('starts both renote arrows and the stroke together only on motion-enabled hover', () => {
		const el = mount(withProviders(createElement(PakkiNote, { note: makeNote(), mock: true }), {
			noteCtx: { currentUser: makeUser({ id: 'me' }) },
		}));
		const button = el.querySelector<HTMLButtonElement>('[data-pakki-renote-button]')!;
		const parts = [...button.querySelectorAll<SVGAnimationElement>('svg [begin="indefinite"]')];
		expect(parts.map(part => part.tagName.toLowerCase())).toEqual(['animate', 'animatemotion', 'animatemotion']);
		const starts = parts.map(part => (part.beginElement = vi.fn()));
		const enter = (pointerType: string) => {
			act(() => { button.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, pointerType })); });
		};
		const media = window.matchMedia('(hover: hover) and (pointer: fine)');
		const matches = vi.spyOn(media, 'matches', 'get').mockReturnValue(true);
		const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue(media);
		try {
			enter('mouse');
			setPakkiMotionEnabledGetter(() => true);
			enter('touch');
			matches.mockReturnValue(false);
			enter('mouse');
			for (const start of starts) expect(start).not.toHaveBeenCalled();
			matches.mockReturnValue(true);
			enter('mouse');
			for (const start of starts) expect(start).toHaveBeenCalledOnce();
			expect(button.getAttribute('aria-pressed')).toBe('false');
		} finally {
			matchMedia.mockRestore();
			matches.mockRestore();
			setPakkiMotionEnabledGetter(() => false);
		}
	});

	it('renders loading gate until pluginsReady and toggles CW, renote, quick-heart, and long-press picker', async () => {
		const me = makeUser({ id: 'me', username: 'meuser' });
		const note = makeNote({
			id: 'note-1',
			userId: 'other',
			user: makeUser({ id: 'other', username: 'bob', name: 'Bob' }),
			cw: 'Read warning',
			text: 'Note body after CW',
			renoteCount: 1,
			repliesCount: 2,
			reactions: { '👍': 2 },
			reactionCount: 2,
			renoteId: 'q1',
			renote: makeNote({ id: 'q1', text: 'Quoted content' }),
		});

		const loadingEl = mount(withProviders(
			createElement(PakkiNote, { note, pluginsReady: false, mock: true }),
		));
		expect(loadingEl.querySelector('[role="status"]')).not.toBeNull();

		const pickerSpy = vi.fn((_anchor, _n, onPick) => onPick('🎉'));
		const onReaction = vi.fn();
		const onRemoveReaction = vi.fn();
		const el1 = mount(withProviders(
			createElement(PakkiNote, {
				note,
				mock: true,
				onReaction,
				onRemoveReaction,
			}),
			{
				noteCtx: {
					currentUser: me,
					enableUrlPreview: false,
					onOpenReactionPicker: pickerSpy,
				},
			},
		));
		const el2 = mount(withProviders(
			createElement(PakkiNote, { note, mock: true }),
			{ noteCtx: { currentUser: me, enableUrlPreview: false } },
		));

		// Expand CW
		expect(el1.textContent).not.toContain('Note body after CW');
		act(() => {
			el1.querySelector('button')!.click();
		});
		expect(el1.textContent).toContain('Note body after CW');
		expect(el1.textContent).toContain('Quoted content');

		// Renote toggle syncs across cards
		const rnBtn1 = el1.querySelector<HTMLButtonElement>('[data-pakki-renote-button="true"]')!;
		const rnBtn2 = el2.querySelector<HTMLButtonElement>('[data-pakki-renote-button="true"]')!;
		expect(rnBtn1.getAttribute('data-pakki-renote-active')).toBe('false');
		await act(async () => {
			rnBtn1.click();
		});
		expect(rnBtn1.getAttribute('data-pakki-renote-active')).toBe('true');
		expect(rnBtn1.getAttribute('aria-pressed')).toBe('true');
		expect(rnBtn2.getAttribute('data-pakki-renote-active')).toBe('true');

		// Quick heart click + undo
		const reactBtn = el1.querySelector<HTMLButtonElement>('[data-pakki-react-button="true"]')!;
		const expectOneBeat = () => {
			const pulse = reactBtn.querySelector('svg animate[attributeName="d"]')!;
			const outline = pulse.parentElement!.getAttribute('d');
			const frames = pulse.getAttribute('values')?.split(';');
			expect(frames).toEqual([outline, expect.stringMatching(/^M/), outline]);
			expect(frames?.[1]).not.toBe(outline);
		};
		expect(reactBtn.getAttribute('data-pakki-react-state')).toBe('idle');
		expectOneBeat();
		act(() => {
			reactBtn.click();
		});
		expect(reactBtn.getAttribute('data-pakki-react-state')).toBe('heart');
		expect(el1.querySelector('footer [data-pakki-reaction-picker-button]')).toBeNull();
		expect(el1.querySelectorAll('footer > button')).toHaveLength(4);
		expectOneBeat();
		expect(onReaction).toHaveBeenCalledWith('❤️');

		act(() => {
			reactBtn.click();
		});
		expect(reactBtn.getAttribute('data-pakki-react-state')).toBe('idle');
		expect(onRemoveReaction).toHaveBeenCalledWith('❤️');

		// Long-pressing heart button no longer opens picker; dedicated mood-plus footer button opens custom picker
		vi.useFakeTimers();
		act(() => {
			reactBtn.dispatchEvent(new window.PointerEvent('pointerdown', {
				bubbles: true,
				pointerType: 'touch',
				button: 0,
				clientX: 10,
				clientY: 10,
			}));
			vi.advanceTimersByTime(500);
		});
		expect(pickerSpy).not.toHaveBeenCalled();

		const pickerBtn = el1.querySelector<HTMLButtonElement>('[data-pakki-reaction-picker-button="true"]')!;
		expect(pickerBtn).not.toBeNull();
		expect(el1.querySelectorAll('footer > button')).toHaveLength(5);
		act(() => {
			pickerBtn.focus();
			pickerBtn.click();
		});
		expect(pickerSpy).toHaveBeenCalledTimes(1);
		expect(pickerSpy.mock.calls[0]?.[0]).toBe(pickerBtn);
		expect(reactBtn.getAttribute('data-pakki-react-state')).toBe('custom');
		expect(reactBtn.getAttribute('aria-pressed')).toBe('true');
		expect(window.document.activeElement).toBe(reactBtn);
		expect(el1.querySelectorAll('footer > button')).toHaveLength(4);
		expect(el1.querySelector('footer > [aria-hidden]')).toBeNull();
		expect(onReaction).toHaveBeenCalledWith('🎉');
		act(() => reactBtn.click());
		expect(onRemoveReaction).toHaveBeenCalledWith('🎉');
		expect(el1.querySelectorAll('footer > button')).toHaveLength(5);
	});

	it('meets at the midpoint, reflows the clip button and removes temporary glyphs on fast undo', () => {
		const bridge = makeBridge();
		const snap = makeSnapshot({ animation: true });
		bridge.getSnapshot = () => snap;
		const effect = vi.fn();
		const el = mount(withProviders(createElement(PakkiNote, { note: makeNote(), mock: true }), {
			bridge,
			noteCtx: {
				currentUser: makeUser({ id: 'me' }),
				showClipButtonInNoteFooter: true,
				onOpenReactionPicker: (_anchor, _note, onPick) => onPick('🎉'),
				onPlayReactionEffect: effect,
			},
		}));
		const bar = el.querySelector('footer')!;
		const pick = bar.querySelector<HTMLButtonElement>('[data-pakki-reaction-picker-button]')!;
		const react = bar.querySelector<HTMLButtonElement>('[data-pakki-react-button]')!;
		const clip = bar.lastElementChild!;
		const calls: { target: HTMLElement; frames: Keyframe[]; onfinish: (() => void) | null; cancel: () => void }[] = [];
		const spy = vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
			const result = { target: this, frames: frames as Keyframe[], onfinish: null, cancel: vi.fn() };
			calls.push(result);
			return result as unknown as Animation;
		});
		setPakkiMotionEnabledGetter(() => true);
		try {
			Object.defineProperty(bar, 'offsetWidth', { value: 300 });
			for (const b of bar.querySelectorAll('button')) {
				b.getBoundingClientRect = () => {
					const buttons = [...bar.querySelectorAll('button')];
					const width = 300 / buttons.length;
					return new DOMRect(width * buttons.indexOf(b), 0, width, 34);
				};
			}
			expect(react.nextElementSibling).toBe(pick);
			act(() => pick.click());
			expect(effect).not.toHaveBeenCalled();
			expect(bar.querySelectorAll('button')).toHaveLength(5);
			const ghosts = bar.querySelectorAll<HTMLElement>(':scope > [aria-hidden="true"]');
			expect(ghosts).toHaveLength(2);
			expect(calls.find(c => c.target === ghosts[0])?.frames.at(-1)?.transform).toContain('translateX(25px)');
			expect(calls.find(c => c.target === ghosts[1])?.frames.at(-1)?.transform).toContain('translateX(-25px)');
			expect(calls.find(c => c.target === react)?.frames[0].transform).toContain('translateX(-10px)');
			expect(calls.find(c => c.target === clip)?.frames[0].transform).toContain('translateX(5px)');
			const initial = calls.splice(0);
			act(() => react.click());
			expect(bar.querySelectorAll('button')).toHaveLength(6);
			expect(initial.every(c => c.onfinish == null)).toBe(true);
			expect(ghosts[0].isConnected).toBe(false);
			expect(bar.querySelectorAll(':scope > [aria-hidden]')).toHaveLength(1);
			calls.find(c => c.onfinish)?.onfinish?.();
			expect(bar.querySelector(':scope > [aria-hidden]')).toBeNull();
		} finally {
			spy.mockRestore();
			setPakkiMotionEnabledGetter(() => false);
		}
	});

	it('confirms a touch heart once and leaves a picker selection to its own feedback', async () => {
		const onReactFeedback = vi.fn();
		const onToggleReaction = vi.fn();
		const el = mount(withProviders(createElement(PakkiNote, { note: makeNote({ id: 'touch-heart' }) }), {
			noteCtx: {
				currentUser: makeUser({ id: 'me' }), onToggleReaction, onReactFeedback,
				onOpenReactionPicker: (_anchor, _note, pick) => pick('🎉'),
			},
		}));
		const tap = async (selector: string, pointerType = 'touch') => {
			await act(async () => {
				el.querySelector(selector)!.dispatchEvent(new window.PointerEvent('click', { bubbles: true, pointerType }));
			});
		};
		await tap('[data-pakki-react-button]');
		expect(onReactFeedback).toHaveBeenCalledOnce();
		await tap('[data-pakki-react-button]');
		await tap('[data-pakki-react-button]', 'mouse');
		await tap('[data-pakki-react-button]', 'mouse');
		await tap('[data-pakki-reaction-picker-button]');
		expect(onToggleReaction).toHaveBeenCalledTimes(5);
		expect(onReactFeedback).toHaveBeenCalledOnce();
	});

	it('signals a touch menu only on completing the hold, never on scroll, hint or desktop context menu', () => {
		vi.useFakeTimers();
		const bridge = makeBridge();
		bridge.actions.triggerHaptic = vi.fn();
		const onOpenNoteDrawer = vi.fn();
		const el = mount(withProviders(createElement(PakkiNote, { note: makeNote({ id: 'hold-menu' }) }), {
			bridge, noteCtx: { onOpenNoteDrawer },
		}));
		const article = el.querySelector('article')!;
		article.parentElement!.getBoundingClientRect = () => new DOMRect(20, 120, 390, 150);
		const touch = () => article.dispatchEvent(new window.PointerEvent('pointerdown', {
			pointerType: 'touch', bubbles: true, pointerId: 1, isPrimary: true, clientX: 42, clientY: 130,
		}));
		act(() => {
			article.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
			touch();
			window.dispatchEvent(new Event('scroll'));
			vi.advanceTimersByTime(400);
			touch();
			vi.advanceTimersByTime(379);
		});
		expect(onOpenNoteDrawer).toHaveBeenCalledOnce();
		expect(bridge.actions.triggerHaptic).not.toHaveBeenCalled();
		act(() => { vi.advanceTimersByTime(1); });
		expect(onOpenNoteDrawer).toHaveBeenCalledTimes(2);
		expect(bridge.actions.triggerHaptic).toHaveBeenCalledExactlyOnceWith('hold');
	});

	it('leaves the footer unchanged on picker dismissal or a failed reaction request', async () => {
		const onToggleReaction = vi.fn().mockRejectedValue(new Error('Reaction not accepted'));
		const onOpenReactionPicker = vi.fn<NonNullable<PakkiNoteContextValue['onOpenReactionPicker']>>();
		const el = mount(withProviders(createElement(PakkiNote, { note: makeNote({ id: 'failed-pick' }) }), {
			noteCtx: { currentUser: makeUser({ id: 'me' }), onToggleReaction, onOpenReactionPicker },
		}));
		const picker = el.querySelector<HTMLButtonElement>('[data-pakki-reaction-picker-button]')!;
		act(() => picker.click());
		expect(onToggleReaction).not.toHaveBeenCalled();
		onOpenReactionPicker.mockImplementationOnce((_anchor, _note, pick) => pick('😄'));
		await act(async () => { picker.click(); });
		expect(onToggleReaction).toHaveBeenCalledOnce();
		expect(picker.isConnected).toBe(true);
		expect(el.querySelectorAll('footer > button')).toHaveLength(5);
		expect(el.querySelector('[data-pakki-react-state="idle"]')).not.toBeNull();
	});

	it('keeps one reaction action for like-only notes and never animates an existing selection on mount', () => {
		for (const note of [makeNote({ reactionAcceptance: 'likeOnly' }), makeNote({ myReaction: '👍', reactions: { '👍': 1 } })]) {
			const el = mount(withProviders(createElement(PakkiNote, { note, mock: true })));
			const bar = el.querySelector('footer')!;
			expect(bar.querySelector('[data-pakki-reaction-picker-button]')).toBeNull();
			expect(bar.querySelector(':scope > [aria-hidden]')).toBeNull();
			act(() => bar.querySelector<HTMLButtonElement>('[data-pakki-react-button]')!.click());
			expect(bar.querySelectorAll('button')).toHaveLength(note.myReaction ? 5 : 4);
		}
	});

	it('handles pure renotes, deleted targets, pinned tips, soft/hard mutes, and standalone thread mode', () => {
		const me = makeUser({ id: 'me', username: 'me' });
		const rootNote = makeNote({ id: 'root-n', text: 'Root note' });
		const parentNote = makeNote({
			id: 'parent-n',
			replyId: 'missing-mid',
			text: 'Parent note',
		});
		const mainReply = makeNote({
			id: 'child-n',
			replyId: 'parent-n',
			reply: parentNote,
			threadRoot: rootNote,
			text: 'Reply body',
		});

		const threadEl = mount(withProviders(
			createElement(PakkiNote, { note: mainReply, mock: true }),
			{ noteCtx: { currentUser: me } },
		));
		expect(threadEl.querySelector('[data-pakki-thread-root="true"]')).not.toBeNull();
		expect(threadEl.querySelector('[data-pakki-thread-fold="true"]')).not.toBeNull();
		expect(threadEl.querySelector('[data-pakki-thread-parent="true"]')).not.toBeNull();

		const deletedRn = mount(withProviders(
			createElement(PakkiNote, {
				note: makeNote({
					id: 'rn-del',
					user: makeUser({ id: 'u2', username: 'bob', name: 'Bob' }),
					text: null,
					files: [],
					renoteId: 'gone',
					renote: null,
				}),
				pinned: true,
				mock: true,
			}),
		));
		expect(deletedRn.textContent).toContain('Pinned note');
		expect(deletedRn.textContent).toContain('Renoted by Bob');
		expect(deletedRn.textContent).toContain('Deleted note');

		const mutedEl = mount(withProviders(
			createElement(PakkiNote, {
				note: makeNote({ id: 'muted-n', userId: 'u2', text: 'spoiler alert' }),
				mock: true,
			}),
			{
				noteCtx: {
					currentUser: me,
					mutedWords: [['spoiler']],
					showSoftWordMutedWord: true,
				},
			},
		));
		expect(mutedEl.textContent).toContain('spoiler');
		act(() => {
			(mutedEl.firstElementChild as HTMLElement).click();
		});
		expect(mutedEl.textContent).toContain('spoiler alert');

		const hardMutedEl = mount(withProviders(
			createElement(PakkiNote, {
				note: makeNote({ id: 'hard-muted-n', userId: 'u2', text: 'forbidden phrase' }),
				withHardMute: true,
				mock: true,
			}),
			{
				noteCtx: {
					currentUser: me,
					hardMutedWords: [['forbidden']],
				},
			},
		));
		expect(hardMutedEl.textContent).toBe('');
	});

	it('triggers keyboard hotkeys for reply, quote, and long collapse toggle', () => {
		const onReply = vi.fn();
		const onQuote = vi.fn();
		const longText = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join('\n');
		const el = mount(withProviders(
			createElement(PakkiNote, {
				note: makeNote({ id: 'hk-note', text: longText }),
			}),
			{
				noteCtx: {
					onReply,
					onQuote,
				},
			},
		));

		const rootCard = el.firstElementChild as HTMLElement;
		expect(el.querySelector('[data-pakki-long-toggle="more"]')).not.toBeNull();
		act(() => {
			rootCard.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'r', bubbles: true }));
			rootCard.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'q', bubbles: true }));
			rootCard.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'v', bubbles: true }));
		});

		expect(onReply).toHaveBeenCalledTimes(1);
		expect(onQuote).toHaveBeenCalledTimes(1);
		expect(el.querySelector('[data-pakki-long-toggle="less"]')).not.toBeNull();
	});
});

describe('PakkiThreadCard, PakkiThreadBranch & PakkiThreadFold', () => {
	it('compacts long serial chains, reveals parallel collapsed siblings, and links full discussion on depth cap', () => {
		const n1 = makeNote({ id: 't1', text: 'Step 1' });
		const n2 = makeNote({ id: 't2', replyId: 't1', text: 'Step 2' });
		const n3 = makeNote({ id: 't3', replyId: 't2', text: 'Step 3' });
		const n4 = makeNote({ id: 't4', replyId: 't3', text: 'Step 4' });
		const b1 = makeNote({ id: 'b1', replyId: 't4', text: 'Branch 1', createdAt: '2026-01-01T00:01:00.000Z' });
		const b2 = makeNote({ id: 'b2', replyId: 't4', text: 'Branch 2', createdAt: '2026-01-01T00:02:00.000Z' });
		const b3 = makeNote({ id: 'b3', replyId: 't4', text: 'Branch 3', createdAt: '2026-01-01T00:03:00.000Z' });

		// Add depth > DEFAULT_MAX_BRANCH_DEPTH under b1 -> d1 -> d2 -> d3 -> [l1, l2]
		const tree: PakkiThreadNode = {
			note: n1,
			isPageReply: false,
			hasCollapsedGapAbove: false,
			gapFetchNoteId: null,
			gapUpperBoundId: null,
			children: [{
				note: n2,
				isPageReply: false,
				hasCollapsedGapAbove: false,
				gapFetchNoteId: null,
				gapUpperBoundId: null,
				children: [{
					note: n3,
					isPageReply: false,
					hasCollapsedGapAbove: false,
					gapFetchNoteId: null,
					gapUpperBoundId: null,
					children: [{
						note: n4,
						isPageReply: false,
						hasCollapsedGapAbove: false,
						gapFetchNoteId: null,
						gapUpperBoundId: null,
						children: [
							{
								note: b1,
								isPageReply: false,
								hasCollapsedGapAbove: false,
								gapFetchNoteId: null,
								gapUpperBoundId: null,
								children: [{
									note: makeNote({ id: 'deep-parent', replyId: 'b1', text: 'Deep branch' }),
									isPageReply: false,
									hasCollapsedGapAbove: false,
									gapFetchNoteId: null,
									gapUpperBoundId: null,
									children: [
										{
											note: makeNote({ id: 'deep-1', replyId: 'deep-parent', text: 'Deep leaf 1' }),
											isPageReply: false,
											hasCollapsedGapAbove: false,
											gapFetchNoteId: null,
											gapUpperBoundId: null,
											children: [
												{
													note: makeNote({ id: 'deep-cap-a', text: 'Cap A' }),
													isPageReply: false,
													hasCollapsedGapAbove: false,
													gapFetchNoteId: null,
													gapUpperBoundId: null,
													children: [
														{
															note: makeNote({ id: 'cap-leaf-1', text: 'Leaf 1' }),
															isPageReply: false,
															hasCollapsedGapAbove: false,
															gapFetchNoteId: null,
															gapUpperBoundId: null,
															children: [],
														},
														{
															note: makeNote({ id: 'cap-leaf-2', text: 'Leaf 2' }),
															isPageReply: false,
															hasCollapsedGapAbove: false,
															gapFetchNoteId: null,
															gapUpperBoundId: null,
															children: [],
														},
													],
												},
												{
													note: makeNote({ id: 'deep-cap-b', text: 'Cap B' }),
													isPageReply: false,
													hasCollapsedGapAbove: false,
													gapFetchNoteId: null,
													gapUpperBoundId: null,
													children: [],
												},
											],
										},
									],
								}],
							},
							{
								note: b2,
								isPageReply: true,
								hasCollapsedGapAbove: false,
								gapFetchNoteId: null,
								gapUpperBoundId: null,
								children: [],
							},
							{
								note: b3,
								isPageReply: false,
								hasCollapsedGapAbove: false,
								gapFetchNoteId: null,
								gapUpperBoundId: null,
								children: [],
							},
						],
					}],
				}],
			}],
		};

		const el = mount(withProviders(createElement(PakkiThreadCard, { tree, mock: true })));
		expect(el.querySelector('[data-pakki-thread-card="true"]')?.getAttribute('data-pakki-thread-root-id')).toBe('t1');

		// Serial compaction folds t2 & t3 into inline fold
		const middleWrap = el.querySelector('[data-pakki-thread-middle="true"]')!;
		const foldBtn = el.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle="true"]')!;
		expect(foldBtn.querySelector('.ti-chevrons-down')).not.toBeNull();
		expect(foldBtn.textContent?.trim()).toBe('2');
		expect(foldBtn.getAttribute('aria-label')).toContain('2');
		expect(middleWrap.getAttribute('data-expanded')).toBe('false');
		expect(middleWrap.hasAttribute('inert')).toBe(true);
		act(() => {
			foldBtn.click();
		});
		expect(foldBtn.querySelector('.ti-chevrons-up')).not.toBeNull();
		expect(middleWrap.getAttribute('data-expanded')).toBe('true');
		expect(middleWrap.hasAttribute('inert')).toBe(false);
		expect(el.textContent).toContain('Step 2');
		expect(el.textContent).toContain('Step 3');

		// Parallel collapsed sibling branch toggle
		const sibBtn = el.querySelector<HTMLButtonElement>('[data-pakki-thread-siblings-toggle="true"]')!;
		expect(sibBtn.querySelector('.ti-git-branch')).not.toBeNull();
		expect(sibBtn.textContent?.trim()).toBe('1');
		expect(sibBtn.getAttribute('aria-label')).toBeTruthy();
		expect(sibBtn.getAttribute('aria-expanded')).toBe('false');
		act(() => {
			sibBtn.click();
		});
		expect(sibBtn.getAttribute('aria-expanded')).toBe('true');
		expect(el.querySelector('[data-pakki-thread-collapsed-siblings="true"]')?.getAttribute('data-expanded')).toBe('true');

		const plan: PakkiMeasuredDotsPlan = {
			foldRowHeight: 24,
			totalHeight: 160,
			dotCenters: [
				{ x: 42, y: 6 },
				{ x: 42, y: 12 },
				{ x: 42, y: 18 },
			],
			targets: [{ x: 42, centerY: 48, size: 40, avatarUrl: TINY_IMG_DATA }],
			lineTargets: [{ top: 72, height: 40 }, { top: 116, height: 40 }],
		};
		const cuePhase = evaluatePakkiThreadFoldTimeline(0.12, plan);
		expect(cuePhase.rootLineScale).toBeGreaterThan(0);
		expect(cuePhase.breakT).toBe(0);
		expect(cuePhase.curH).toBe(0);

		const scatterPhase = evaluatePakkiThreadFoldTimeline(0.6, plan);
		expect(scatterPhase.rootLineScale).toBe(1);
		expect(scatterPhase.breakT).toBeGreaterThan(0);
		expect(scatterPhase.curH).toBeGreaterThan(0);

		// Depth cap shows View full discussion link
		expect(el.querySelector('[data-pakki-thread-full-discussion="true"]')).not.toBeNull();
	});

	it('fetches and slices remote conversation gap notes in PakkiThreadFold', async () => {
		const fetchThreadConversation = vi.fn().mockResolvedValue([
			makeNote({ id: 'n4', text: 'Child' }),
			makeNote({ id: 'n3', text: 'Middle B' }),
			makeNote({ id: 'n2', text: 'Middle A' }),
			makeNote({ id: 'n1', text: 'Root' }),
		]);
		const lineProgress = vi.fn();

		const el = mount(withProviders(
			createElement(PakkiThreadFold, {
				fetchNoteId: 'n4',
				upperBoundId: 'n1',
				lowerBoundId: 'n4',
				onLineProgress: lineProgress,
			}),
			{ noteCtx: { fetchThreadConversation } },
		));

		const toggleBtn = el.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle="true"]')!;
		await act(async () => {
			toggleBtn.click();
		});

		expect(fetchThreadConversation).toHaveBeenCalledWith('n4');
		expect(lineProgress).toHaveBeenCalledWith({ connected: true, scale: 1 });
		const middleNotes = Array.from(el.querySelectorAll('[data-pakki-thread-middle-note="true"]'));
		expect(middleNotes).toHaveLength(2);
		expect(el.textContent).toContain('Middle A');
		expect(el.textContent).toContain('Middle B');
	});

	it('writes compositor transforms for thread morph avatars and real pill geometry for morph lines', () => {
		const morphLayerEl = window.document.createElement('div');
		const morphAvEls = [0, 1, 2].map(() => window.document.createElement('div'));
		const morphDotEls = [0, 1, 2].map(() => window.document.createElement('span'));
		const morphImgEls = [0, 1, 2].map(() => window.document.createElement('img'));
		const morphLnEls = [0, 1, 2].map(() => window.document.createElement('div'));

		const plan: PakkiMeasuredDotsPlan = {
			foldRowHeight: 24,
			totalHeight: 160,
			dotCenters: [
				{ x: 42, y: 6 },
				{ x: 42, y: 12 },
				{ x: 42, y: 18 },
			],
			targets: [{ x: 42, centerY: 48, size: 40, avatarUrl: TINY_IMG_DATA }],
			lineTargets: [{ top: 72, height: 24 }],
		};

		writePakkiMorphSlotsToDom({
			morphLayerEl,
			morphAvEls,
			morphDotEls,
			morphImgEls,
			morphLnEls,
			plan,
			curP: 0,
			curH: 0,
			precomputedItems: [{
				kind: 'line',
				index: 0,
				centerX: 42,
				top: 10,
				width: 3.5,
				height: 3.5,
				opacity: 1,
			}],
		});
		const ln0 = morphLnEls[0]!;
		expect(ln0.style.display).toBe('block');
		expect(morphLnEls[1]!.style.display).toBe('none');
		expect(ln0.style.borderRadius).toBe('');
		expect(Number.parseFloat(ln0.style.left)).toBeCloseTo(40.25, 2);
		expect(Number.parseFloat(ln0.style.width)).toBeCloseTo(3.5, 2);
		expect(Number.parseFloat(ln0.style.height)).toBeCloseTo(3.5, 2);
		expect(ln0.style.transform).toContain('translate3d(');
		expect(ln0.style.transform).not.toContain('scale(');

		writePakkiMorphSlotsToDom({
			morphLayerEl,
			morphAvEls,
			morphDotEls,
			morphImgEls,
			morphLnEls,
			plan,
			curP: 0.6,
			curH: 160,
			precomputedItems: [
				{
					kind: 'avatar',
					index: 0,
					centerX: 42,
					currentCenterY: 48,
					targetSize: 40,
					scale: 0.85,
					borderRadius: '26%',
					dotOpacity: 0.2,
					imgOpacity: 0.8,
					avatarUrl: TINY_IMG_DATA,
				},
				{
					kind: 'line',
					index: 0,
					centerX: 42,
					top: 72,
					width: 2,
					height: 40,
					opacity: 0.9,
				},
			],
		});
		expect(ln0.style.display).toBe('block');
		expect(ln0.style.borderRadius).toBe('');
		expect(Number.parseFloat(ln0.style.left)).toBeCloseTo(40.25, 2);
		expect(Number.parseFloat(ln0.style.width)).toBeCloseTo(2, 2);
		expect(Number.parseFloat(ln0.style.height)).toBeCloseTo(40, 2);
		expect(ln0.style.transform).toContain('translate3d(');
		expect(ln0.style.transform).not.toContain('scale(');
		expect(morphAvEls[0]!.style.left).toBe('');
		expect(morphAvEls[0]!.style.transform).toContain('translate3d(');
		expect(morphAvEls[0]!.style.transform).toContain('scale(0.8500)');
	});

	it('preserves expanded CW when the same note receives reaction or count updates', () => {
		const container = window.document.createElement('div');
		window.document.body.appendChild(container);
		const root = createRoot(container);
		roots.push(root);
		containers.push(container);

		const note = makeNote({
			id: 'cw-keep-1',
			cw: 'Warning header',
			text: 'Revealed CW body text',
			reactions: { '👍': 1 },
			reactionCount: 1,
		});

		act(() => {
			root.render(withProviders(createElement(PakkiNote, { note, mock: true })));
		});
		expect(container.textContent).not.toContain('Revealed CW body text');

		const cwBtn = container.querySelector<HTMLButtonElement>('button')!;
		act(() => {
			cwBtn.click();
		});
		expect(container.textContent).toContain('Revealed CW body text');

		act(() => {
			root.render(withProviders(createElement(PakkiNote, {
				note: {
					...note,
					reactions: { '👍': 2 },
					reactionCount: 2,
				},
				mock: true,
			})));
		});
		expect(container.textContent).toContain('Revealed CW body text');
	});

	it('deduplicates custom reaction echo, switches captured user reaction, and syncs entity store without double-counting', async () => {
		const me = makeUser({ id: 'me', username: 'me' });
		const capturedListeners = new Map<string, (type: string, body: unknown) => void>();
		const requestMock = vi.fn(async () => ({}));
		setPakkiApiRuntime({
			request: requestMock as unknown as NonNullable<Parameters<typeof setPakkiApiRuntime>[0]>['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({
				on: () => {},
				off: () => {},
				send: () => {},
				dispose: () => {},
			}),
			subscribeNote: (noteId, cb) => {
				capturedListeners.set(noteId, cb);
				return () => {
					capturedListeners.delete(noteId);
				};
			},
		});

		try {
			const note = makeNote({
				id: 'react-sync-1',
				createdAt: new Date().toISOString(),
				reactions: { ':blobcat@.:': 2 },
				reactionEmojis: { blobcat: TINY_IMG_DATA },
				reactionCount: 2,
				myReaction: null,
			});
			ingestPakkiNotes([note]);

			const el = mount(withProviders(
				createElement(PakkiNote, { note }),
				{
					bridge: makeBridge(),
					mfmCtx: {
						currentUser: me,
						hasLocalEmoji: () => true,
						getLocalCustomEmojiUrl: () => TINY_IMG_DATA,
					},
					noteCtx: {
						currentUser: me,
						confirmOnReact: false,
						enableUrlPreview: false,
						isLocalEmojiAvailable: () => true,
						onOpenReactionPicker: (_anchor, _n, onPick) => {
							onPick(':blobcat:');
						},
					},
				},
			));

			const pickerBtn = el.querySelector<HTMLButtonElement>('[data-pakki-reaction-picker-button="true"]')!;
			await act(async () => {
				pickerBtn.click();
				await Promise.resolve();
			});

			// Same emoji :blobcat: matches existing :blobcat@.: pill and updates entity store without duplicate pill
			const pillSelector = '[class*="viewerRoot"] button._button';
			expect(el.querySelectorAll(pillSelector)).toHaveLength(1);
			expect(el.querySelector(pillSelector)?.textContent).toContain('3');
			expect(getPakkiNote('react-sync-1')?.reactions).toEqual({ ':blobcat@.:': 3 });

			// Server echoes own reaction over streaming subNote: must not double-count to 4
			const notify = capturedListeners.get('react-sync-1');
			expect(notify).toBeDefined();
			await act(async () => {
				notify!('reacted', { userId: 'me', reaction: ':blobcat:' });
			});
			expect(el.querySelectorAll(pillSelector)).toHaveLength(1);
			expect(el.querySelector(pillSelector)?.textContent).toContain('3');

			// Another user reacts 👍 then switches directly to 🔥 without unreacted
			await act(async () => {
				notify!('reacted', { userId: 'u-bob', reaction: '👍' });
			});
			expect(el.querySelectorAll(pillSelector)).toHaveLength(2);
			expect(getPakkiNote('react-sync-1')?.reactionCount).toBe(4);

			await act(async () => {
				notify!('reacted', { userId: 'u-bob', reaction: '🔥' });
			});
			const pills = Array.from(el.querySelectorAll(pillSelector));
			expect(pills.some((b) => b.textContent?.includes('👍') || b.querySelector('img[alt="👍"]'))).toBe(false);
			expect(pills.some((b) => (b.textContent?.includes('🔥') || Boolean(b.querySelector('img[alt="🔥"]'))) && b.textContent?.includes('1'))).toBe(true);
			expect(getPakkiNote('react-sync-1')?.reactions['👍']).toBeUndefined();
			expect(getPakkiNote('react-sync-1')?.reactions['🔥']).toBe(1);
			expect(getPakkiNote('react-sync-1')?.reactionCount).toBe(4);
		} finally {
			resetPakkiApiRuntime();
		}
	});
});
