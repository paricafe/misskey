/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiHostProvider,
	applyNoteUpdatedEvent,
	clearPakkiEntityStore,
	getPakkiNote,
	ingestPakkiNotes,
	resetPakkiApiRuntime,
	setPakkiApiRuntime,
} from '../src/index.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { pakkiI18n, setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import {
	buildPakkiMorphFrame,
	checkPakkiNoteWordMute,
	testPakkiNoteWordMute,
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
	PakkiNoteSub,
	PakkiThreadCard,
	PakkiThreadFold,
	resetPakkiRenoteTracker,
	smallerPakkiRenoteVisibility,
	writePakkiMorphSlotsToDom,
} from '../src/note/index.js';
import { clearPakkiOverlaysForTest, PakkiOverlayHost } from '../src/overlays/PakkiOverlayHost.js';
import { PakkiVirtualList } from '../src/ui/PakkiVirtualList.js';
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
		expect(checkPakkiNoteWordMute(
			makeNote({ id: 'n-null-user', userId: 'other', text: 'spoiler' }),
			null,
			[['spoiler']],
		)).toBe(false);
		expect(testPakkiNoteWordMute(
			makeNote({ id: 'n-null-user', userId: 'other', text: 'spoiler' }),
			null,
			[['spoiler']],
		)).toBe(false);
		expect(testPakkiNoteWordMute(
			makeNote({
				id: 'n-reply-mute',
				userId: 'other',
				text: 'ok',
				reply: makeNote({ id: 'r1', userId: 'other', text: 'contains spoiler word' }),
			}),
			mutedMe,
			[['spoiler']],
		)).toBe(true);
		expect(checkPakkiSensitiveSoftMute(
			makeNote({
				files: [{ id: 'f1', isSensitive: true } as unknown as Misskey.entities.DriveFile],
			}),
			true,
		)).toBe('sensitiveMute');
	});

	it('caches unified conversation note IDs, hydrates live entity-store notes, caps LRU at 64, and invalidates deleted notes', async () => {
		const { clearPakkiEntityStore, getPakkiNote, ingestPakkiNotes } = await import('../src/core/entity-store.js');
		const { fetchThreadConversationCached, getCachedThreadConversation } = await import('../src/host/media-and-emoji-helpers.js');
		const { resetPakkiApiRuntime, setPakkiApiRuntime } = await import('../src/core/api-client.js');

		clearPakkiEntityStore();
		clearPakkiThreadConversationCache();
		const fetchSpy = vi.fn().mockResolvedValue([
			makeNote({ id: 'mid-2', text: 'Middle 2' }),
			makeNote({ id: 'mid-1', text: 'Middle 1' }),
			makeNote({ id: 'mid-1', text: 'Middle 1 dup' }),
		]);

		const first = await fetchPakkiThreadConversation('target-1', fetchSpy);
		const second = await fetchPakkiThreadConversation('target-1', fetchSpy);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		expect(first.map((n) => n.id)).toEqual(['mid-1', 'mid-2']);
		expect(second).toEqual(first);
		expect(second[0]).toBe(getPakkiNote('mid-1'));
		expect(getPakkiThreadConversation('target-1')?.map((n) => n.id)).toEqual(['mid-1', 'mid-2']);
		expect(getCachedThreadConversation('target-1')?.map((n) => n.id)).toEqual(['mid-1', 'mid-2']);

		ingestPakkiNotes([makeNote({ id: 'mid-1', text: 'Middle 1 edited', updatedAt: '2026-12-29T10:00:00.000Z' })]);
		expect(getPakkiThreadConversation('target-1')?.[0]?.text).toBe('Middle 1 edited');
		expect(getCachedThreadConversation('target-1')?.[0]?.text).toBe('Middle 1 edited');

		invalidatePakkiThreadConversationNote('mid-2');
		expect(getPakkiThreadConversation('target-1')).toBeNull();
		expect(getCachedThreadConversation('target-1')).toBeNull();

		const apiSpy = vi.fn(async (_ep: string, params: Record<string, unknown>) => {
			const id = String(params.noteId);
			return [
				makeNote({ id: `anc-${id}-b`, text: `B ${id}` }),
				makeNote({ id: `anc-${id}-a`, text: `A ${id}` }),
			];
		});
		setPakkiApiRuntime({
			request: apiSpy as never,
			requestGet: vi.fn(async () => []) as never,
			connectChannel: () => ({ on: () => {}, off: () => {}, send: () => {}, dispose: () => {} }),
			subscribeNote: () => () => {},
		});
		try {
			const rawOrder = await fetchThreadConversationCached('shared-1');
			expect(rawOrder.map((n) => n.id)).toEqual(['anc-shared-1-b', 'anc-shared-1-a']);
			expect(getPakkiThreadConversation('shared-1')?.map((n) => n.id)).toEqual(['anc-shared-1-a', 'anc-shared-1-b']);
			const foldHit = await fetchPakkiThreadConversation('shared-1', fetchThreadConversationCached);
			expect(foldHit.map((n) => n.id)).toEqual(['anc-shared-1-a', 'anc-shared-1-b']);
			expect(apiSpy).toHaveBeenCalledTimes(1);

			clearPakkiEntityStore();
			expect(getPakkiThreadConversation('shared-1')).toBeNull();

			for (let i = 0; i < 65; i++) {
				await fetchPakkiThreadConversation(`lru-${i}`, async () => [makeNote({ id: `lru-anc-${i}`, text: `L${i}` })]);
			}
			expect(getPakkiThreadConversation('lru-0')).toBeNull();
			expect(getPakkiThreadConversation('lru-64')?.[0]?.id).toBe('lru-anc-64');
		} finally {
			resetPakkiApiRuntime();
			clearPakkiEntityStore();
		}
	});

	it.each([1, 2, 3])('extends the thread line into each dot before revealing %i replies', count => {
		const plan: PakkiMeasuredDotsPlan = {
			foldRowHeight: 60,
			totalHeight: 120 * count,
			dotCenters: [23.5, 30, 36.5].map(y => ({ x: 42, y })),
			targets: Array.from({ length: count }, (_, i) => ({ x: 42, centerY: 80 + 120 * i, size: 40, avatarUrl: TINY_IMG_DATA })),
			lineTargets: [],
		};
		const sample = (t: number) => evaluatePakkiThreadFoldTimeline(t, plan);
		const midway = sample(0.12);
		expect(midway.rootLineScale).toBeGreaterThan(0);
		expect(midway.rootLineScale).toBeLessThan(1);
		expect(midway.foldSpineScale).toBe(0);
		const hit = [false, false, false];
		for (let frame = 0; frame <= 60; frame++) {
			const state = sample(frame / 60);
			const tip = state.foldSpineScale * plan.foldRowHeight;
			if (tip > 0) expect(state.rootLineScale).toBe(1);
			if (state.curH > 0) expect(tip).toBeGreaterThanOrEqual(plan.dotCenters[2].y);
			for (const item of state.items) {
				const size = item.kind === 'line' ? item.width : item.targetSize * item.scale;
				if (tip <= plan.dotCenters[item.index].y) expect(size).toBeCloseTo(3.5);
				if (size > 4 && !hit[item.index]) {
					if (item.index > 0) expect(hit[item.index - 1]).toBe(true);
					if (item.index < 2) expect(state.curH).toBe(0);
					hit[item.index] = true;
				}
			}
		}
		expect(hit).toEqual([true, true, true]);
		expect(sample(1).curH).toBe(plan.totalHeight);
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

	it.each([true, false])('opens the note menu on a completed hold with Vibration API support = %s', canVibrate => {
		vi.useFakeTimers();
		vi.stubGlobal('navigator', { vibrate: canVibrate ? vi.fn() : undefined });
		try {
			const bridge = makeBridge();
			bridge.actions.triggerHaptic = vi.fn();
			const onOpenNoteDrawer = vi.fn();
			const el = mount(withProviders(createElement(PakkiNote, { note: makeNote({ id: 'hold-menu' }) }), {
				bridge, noteCtx: { onOpenNoteDrawer },
			}));
			const article = el.querySelector('article')!;
			article.parentElement!.getBoundingClientRect = () => new DOMRect(20, 120, 390, 150);
			expect(article.querySelector('input[type="checkbox"]')).toBeNull();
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
			expect(article.querySelector('input[type="checkbox"]')).toBeNull();
			if (canVibrate) expect(bridge.actions.triggerHaptic).toHaveBeenCalledExactlyOnceWith('hold');
			else expect(bridge.actions.triggerHaptic).not.toHaveBeenCalled();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it.each([['pointerup', 0], ['pointercancel', 0], ['pointerup', 900]] as const)('finishes the first hold on %s even after %i ms', (endType, delay) => {
		vi.useFakeTimers();
		const activation = { hasBeenActive: false };
		vi.stubGlobal('navigator', { vibrate: vi.fn(), userActivation: activation });
		try {
			const bridge = makeBridge();
			bridge.actions.triggerHaptic = vi.fn();
			const onOpenNoteDrawer = vi.fn();
			const el = mount(withProviders(createElement(PakkiNote, { note: makeNote({ id: 'first-hold' }) }), {
				bridge, noteCtx: { onOpenNoteDrawer },
			}));
			const article = el.querySelector('article')!;
			article.parentElement!.getBoundingClientRect = () => new DOMRect(20, 120, 390, 150);
			const pointer = (type: string, pointerId = 1) => new window.PointerEvent(type, {
				pointerType: 'touch', bubbles: true, cancelable: true, pointerId, isPrimary: true, clientX: 42, clientY: 130,
			});
			act(() => {
				article.dispatchEvent(pointer('pointerdown'));
				vi.advanceTimersByTime(380);
				article.dispatchEvent(pointer('pointerup', 2));
			});
			expect(onOpenNoteDrawer).toHaveBeenCalledOnce();
			expect(bridge.actions.triggerHaptic).not.toHaveBeenCalled();
			act(() => { vi.advanceTimersByTime(delay); });
			activation.hasBeenActive = true;
			const end = pointer(endType);
			act(() => {
				article.dispatchEvent(end);
				article.dispatchEvent(pointer('pointerup'));
			});
			if (endType === 'pointerup') {
				expect(end.defaultPrevented).toBe(true);
				const click = () => article.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
				expect(click()).toBe(false);
				if (delay) window.dispatchEvent(pointer('pointerdown', 3));
				else act(() => { vi.advanceTimersByTime(500); });
				expect(click()).toBe(true);
			}
			expect(vi.mocked(bridge.actions.triggerHaptic).mock.calls).toEqual(endType === 'pointerup' ? [['hold']] : []);
		} finally {
			vi.unstubAllGlobals();
		}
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

	it('animates the reaction pill row and footer merge atomically once an async reaction settles', async () => {
		let resolveToggle!: () => void;
		const onToggleReaction = vi.fn(() => new Promise<void>((resolve) => {
			resolveToggle = resolve;
		}));
		const bridge = makeBridge();
		const snap = makeSnapshot({ animation: true });
		bridge.getSnapshot = () => snap;
		const el = mount(withProviders(createElement(PakkiNote, { note: makeNote({ id: 'async-atomic-react' }) }), {
			bridge,
			noteCtx: { currentUser: makeUser({ id: 'me' }), onToggleReaction },
		}));
		const bar = el.querySelector('footer')!;
		const viewer = el.querySelector<HTMLElement>('[data-pakki-reactions]')!;
		const react = bar.querySelector<HTMLButtonElement>('[data-pakki-react-button]')!;
		const pick = bar.querySelector<HTMLButtonElement>('[data-pakki-reaction-picker-button]')!;
		const calls: { target: HTMLElement; frames: Keyframe[]; onfinish: (() => void) | null; cancel: () => void }[] = [];
		const spy = vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
			const result = { target: this, frames: frames as Keyframe[], onfinish: null, cancel: vi.fn() };
			calls.push(result);
			return result as unknown as Animation;
		});
		setPakkiMotionEnabledGetter(() => true);
		try {
			Object.defineProperty(bar, 'offsetWidth', { value: 300 });
			Object.defineProperty(viewer, 'offsetHeight', {
				get: () => (viewer.querySelectorAll('button').length > 0 ? 32 : 0),
			});
			for (const b of bar.querySelectorAll('button')) {
				b.getBoundingClientRect = () => {
					const buttons = [...bar.querySelectorAll('button')];
					const width = 300 / buttons.length;
					return new DOMRect(width * buttons.indexOf(b), 0, width, 34);
				};
			}

			act(() => { react.click(); });
			expect(onToggleReaction).toHaveBeenCalledOnce();
			expect(viewer.querySelectorAll('button')).toHaveLength(0);
			expect(pick.isConnected).toBe(true);
			expect(calls).toHaveLength(0);

			await act(async () => {
				resolveToggle();
			});

			expect(viewer.querySelectorAll('button')).toHaveLength(1);
			expect(pick.isConnected).toBe(false);
			expect(bar.querySelectorAll(':scope > [aria-hidden="true"]')).toHaveLength(2);
			const viewerAnim = calls.find(c => c.target === viewer);
			expect(viewerAnim?.frames[0]).toMatchObject({ height: '0px' });
			expect(viewerAnim?.frames[1]).toMatchObject({ height: '32px' });
		} finally {
			spy.mockRestore();
			setPakkiMotionEnabledGetter(() => false);
		}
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

	it('restores the compact renote and unmounts its CW body after folding', () => {
		const inner = makeNote({ id: 'inner', text: 'Private body', cw: 'Read warning' });
		const note = makeNote({ id: 'outer', text: null, files: [], renoteId: inner.id, renote: inner });
		const el = mount(withProviders(createElement(PakkiNote, { note, mock: true }), {
			noteCtx: { alwaysCollapseRenotes: true },
		}));
		const toggle = el.querySelector<HTMLButtonElement>('[data-pakki-renote-toggle]')!;
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
		expect(el.querySelector('article')).toBeNull();
		act(() => toggle.click());
		expect(toggle.getAttribute('aria-expanded')).toBe('true');
		expect(el.textContent).not.toContain('Private body');
		const cw = el.querySelector<HTMLButtonElement>('[data-pakki-note-body] p button')!;
		act(() => cw.click());
		expect(el.textContent).toContain('Private body');
		act(() => cw.click());
		expect(el.textContent).not.toContain('Private body');
		act(() => toggle.click());
		expect(el.querySelector('article')).toBeNull();
		expect(toggle.getAttribute('aria-expanded')).toBe('false');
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
	it('pins the thread body while measuring the expanded text', () => {
		const bridge = makeBridge();
		const snapshot = makeSnapshot({ animation: true });
		bridge.getSnapshot = () => snapshot;
		const note = makeNote({ text: 'A line\n'.repeat(20) });
		const el = mount(withProviders(createElement(PakkiNoteSub, { note, threadContinue: true, mock: true }), { bridge }));
		const more = el.querySelector<HTMLButtonElement>('[data-pakki-long-toggle="more"]')!;
		const body = more.parentElement!;
		body.getBoundingClientRect = () => new DOMRect(0, 0, 320, 148.5);
		const measured: string[] = [];
		Object.defineProperty(body, 'scrollHeight', {
			get() {
				measured.push(body.style.height);
				return 600;
			},
		});
		setPakkiMotionEnabledGetter(() => true);
		try {
			act(() => more.click());
			expect(measured).toEqual(['148.5px']);
			expect(body.style.maxHeight).toBe('none');
			expect(body.className).not.toContain('collapsed');
		} finally {
			setPakkiMotionEnabledGetter(() => false);
		}
	});

	it('keeps a thread CW open across reaction updates and resets it on a new warning', () => {
		const note = makeNote({ cw: 'Warning', text: 'Hidden text' });
		const render = (value: Misskey.entities.Note) => withProviders(createElement(PakkiNoteSub, {
			note: value, threadContinue: true, mock: true,
		}));
		const el = mount(render(note));
		const root = roots.at(-1)!;
		act(() => el.querySelector<HTMLButtonElement>('p button')!.click());
		const body = el.querySelector('[data-pakki-disclosure]')!;
		expect(body.textContent).toContain('Hidden text');
		act(() => root.render(render({ ...note, reactions: { '🎉': 1 } })));
		expect(el.querySelector('[data-pakki-disclosure]')).toBe(body);
		act(() => root.render(render({ ...note, cw: 'New warning' })));
		expect(el.textContent).not.toContain('Hidden text');
	});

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
		expect(foldBtn.textContent?.trim()).toBe(pakkiI18n.tsx._pakki.expandCollapsedNotes({ n: 2 }));
		expect(middleWrap.getAttribute('data-expanded')).toBe('false');
		expect(middleWrap.hasAttribute('inert')).toBe(true);
		act(() => {
			foldBtn.click();
		});
		expect(foldBtn.textContent?.trim()).toBe(pakkiI18n.tsx._pakki.collapseCollapsedNotes({ n: 2 }));
		expect(middleWrap.getAttribute('data-expanded')).toBe('true');
		expect(middleWrap.hasAttribute('inert')).toBe(false);
		expect(el.textContent).toContain('Step 2');
		expect(el.textContent).toContain('Step 3');

		// Parallel collapsed sibling branch toggle
		const sibBtn = el.querySelector<HTMLButtonElement>('[data-pakki-thread-siblings-toggle="true"]')!;
		expect(sibBtn.querySelector('.ti-git-branch')).not.toBeNull();
		expect(sibBtn.textContent?.trim()).toBe(pakkiI18n.ts._pakki.expandMoreBranchesOne);
		expect(sibBtn.getAttribute('aria-expanded')).toBe('false');
		act(() => {
			sibBtn.click();
		});
		expect(sibBtn.getAttribute('aria-expanded')).toBe('true');
		expect(sibBtn.textContent?.trim()).toBe(pakkiI18n.ts._pakki.collapseMoreBranchesOne);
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

		expect(el.querySelector('[data-pakki-thread-full-discussion]')?.textContent).toBe(pakkiI18n.tsx._pakki.viewBranchReplies({ n: 2 }));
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
		expect(toggleBtn.textContent).toBe(pakkiI18n.ts._pakki.expandThread);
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

	it('prepares only eligible text on press without expanding, fetching a conversation or moving focus', () => {
		const doc = window.document;
		const saved = Object.getOwnPropertyDescriptor(doc, 'fonts');
		const load = vi.fn().mockResolvedValue([]);
		const check = vi.fn().mockReturnValue(false);
		const fetchThreadConversation = vi.fn();
		const inlineNotes = [
			makeNote({ id: 'first', text: '初次展开' }),
			makeNote({ id: 'hidden', text: '私密', isHidden: true }),
			makeNote({ id: 'cw', text: '剧透', cw: '注意' }),
		];
		const renderFold = (opts: PakkiNoteContextValue, remote = false) => mount(withProviders(
			createElement(PakkiThreadFold, {
				lowerBoundId: 'end',
				inlineNotes: remote ? undefined : inlineNotes,
				fetchNoteId: remote ? 'end' : undefined,
			}),
			{ noteCtx: { fetchThreadConversation, ...opts } },
		));
		const press = (el: HTMLElement) => {
			const button = el.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle]')!;
			act(() => {
				button.dispatchEvent(new window.PointerEvent('pointerdown', { isPrimary: true, button: 0, pointerType: 'touch', bubbles: true }));
			});
			expect(button.getAttribute('aria-expanded')).toBe('false');
			expect(el.querySelector('[data-pakki-thread-middle-note]')).toBeNull();
		};
		Object.defineProperty(doc, 'fonts', { value: { check, load }, configurable: true });
		try {
			press(renderFold({ dataSaverMedia: true }));
			press(renderFold({ mutedWords: ['初次'] }));
			press(renderFold({}, true));
			expect(fetchThreadConversation).not.toHaveBeenCalled();
			expect(load).not.toHaveBeenCalled();
			const el = renderFold({});
			const active = doc.activeElement;
			press(el);
			expect(doc.activeElement).toBe(active);
			expect(load).toHaveBeenCalledExactlyOnceWith('16px PakkiCJK', 'Alice初次展开');
			check.mockReturnValue(true);
			press(el);
			expect(load).toHaveBeenCalledTimes(1);
		} finally {
			if (saved) Object.defineProperty(doc, 'fonts', saved);
			else Reflect.deleteProperty(doc, 'fonts');
		}
	});

	it('shares one in-flight desktop font batch with a visible fold and leaves other rows for explicit presses', () => {
		const doc = window.document;
		const saved = Object.getOwnPropertyDescriptor(doc, 'fonts');
		const fonts = { check: vi.fn(() => false), load: vi.fn().mockResolvedValue([]), status: 'loading', ready: Promise.resolve() };
		const media = window.matchMedia('(hover: hover) and (pointer: fine)');
		const matches = vi.spyOn(media, 'matches', 'get').mockReturnValue(true);
		const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue(media);
		const hover = vi.spyOn(doc.documentElement, 'matches').mockReturnValue(true);
		const original = window.IntersectionObserver;
		const samples = new Map<Element, (visible: boolean) => void>();
		window.IntersectionObserver = class {
			private row?: Element;
			constructor(private callback: IntersectionObserverCallback) {}
			observe(row: Element) {
				this.row = row;
				samples.set(row, isIntersecting => this.callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
			}
			disconnect() {
				if (this.row) samples.delete(this.row);
			}
		} as unknown as typeof IntersectionObserver;
		Object.defineProperty(doc, 'fonts', { value: fonts, configurable: true });
		const fold = (text: string, visible = true, noteCtx: PakkiNoteContextValue = {}) => {
			const el = mount(withProviders(createElement(PakkiThreadFold, {
				lowerBoundId: 'end',
				inlineNotes: [makeNote({ text })],
			}), { noteCtx }));
			const row = el.querySelector<HTMLElement>('[data-pakki-thread-fold]')!;
			samples.get(row)?.(visible);
			expect(samples.has(row)).toBe(false);
			expect(el.querySelector('[data-pakki-thread-middle-note]')).toBeNull();
			return row.querySelector('button')!;
		};
		try {
			matches.mockReturnValue(false);
			fold('触屏');
			matches.mockReturnValue(true);
			hover.mockReturnValue(false);
			fold('指针在页面外');
			hover.mockReturnValue(true);
			fold('屏外', false);
			fold('节流', true, { dataSaverAvatar: true });
			fold('静音', true, { hardMutedWords: ['静音'] });
			fonts.status = 'loaded';
			fold('字体已到齐');
			expect(fonts.load).not.toHaveBeenCalled();

			fonts.status = 'loading';
			fold('首条');
			const second = fold('次条');
			expect(fonts.load).toHaveBeenCalledExactlyOnceWith('16px PakkiCJK', 'Alice首条');
			act(() => {
				second.dispatchEvent(new window.PointerEvent('pointerdown', { isPrimary: true, button: 0, pointerType: 'mouse', bubbles: true }));
			});
			expect(fonts.load).toHaveBeenLastCalledWith('16px PakkiCJK', 'Alice次条');
			expect(second.getAttribute('aria-expanded')).toBe('false');

			fonts.ready = Promise.resolve();
			fold('新一批');
			expect(fonts.load).toHaveBeenLastCalledWith('16px PakkiCJK', 'Alice新一批');
		} finally {
			if (saved) Object.defineProperty(doc, 'fonts', saved);
			else Reflect.deleteProperty(doc, 'fonts');
			window.IntersectionObserver = original;
			hover.mockRestore();
			matchMedia.mockRestore();
			matches.mockRestore();
		}
	});

	it('ignores a cancelled load and reuses the conversation only after a new request to expand', async () => {
		const pending = Promise.withResolvers<Misskey.entities.Note[]>();
		const fetchThreadConversation = vi.fn(() => pending.promise);
		const el = mount(withProviders(
			createElement(PakkiThreadFold, { fetchNoteId: 'late', lowerBoundId: 'late' }),
			{ noteCtx: { fetchThreadConversation } },
		));
		const button = el.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle]')!;
		act(() => button.click());
		expect(button.getAttribute('aria-busy')).toBe('true');
		act(() => button.click());
		await act(async () => {
			pending.resolve([makeNote({ id: 'earlier', text: 'Earlier post' })]);
			await pending.promise;
		});
		expect(button.getAttribute('aria-expanded')).toBe('false');
		expect(el.querySelector('[data-pakki-thread-middle-note]')).toBeNull();
		await act(async () => button.click());
		expect(fetchThreadConversation).toHaveBeenCalledTimes(1);
		expect(el.textContent).toContain('Earlier post');
	});

	it('restores only open replies in the same timeline when a virtual row is remounted', () => {
		const expandedThreads = new Set<string>();
		const show = (id: string) => mount(withProviders(
			createElement(PakkiThreadFold, { lowerBoundId: id, inlineNotes: [makeNote({ id: 'middle' })] }),
			{ noteCtx: { expandedThreads } },
		)).querySelector<HTMLButtonElement>('[data-pakki-thread-toggle]')!;
		const button = show('first');
		act(() => button.click());
		expect(show('second').getAttribute('aria-expanded')).toBe('false');
		const restored = show('first');
		expect(restored.getAttribute('aria-expanded')).toBe('true');
		act(() => restored.click());
		expect(show('first').getAttribute('aria-expanded')).toBe('false');
	});

	it('keeps the entrance clear of the footer and respects a later manual scroll without motion', () => {
		const el = mount(withProviders(createElement(PakkiThreadFold, {
			lowerBoundId: 'last',
			inlineNotes: [makeNote({ id: 'middle' })],
		})));
		el.style.overflowY = 'auto';
		el.dataset.stickyContainerFooterHeight = '70';
		const button = el.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle]')!;
		const rect = vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === el) return new DOMRect(0, 0, 360, 500);
			if (this.hasAttribute('data-pakki-thread-fold')) return new DOMRect(20, 360 - el.scrollTop, 320, 44);
			return new DOMRect(20, 404 - el.scrollTop, 320, 96);
		});
		try {
			act(() => button.click());
			expect(el.scrollTop).toBe(70);
			act(() => button.click());
			expect(el.scrollTop).toBe(0);
			act(() => button.click());
			el.scrollTop += 40;
			act(() => button.click());
			expect(el.scrollTop).toBe(110);
		} finally {
			rect.mockRestore();
		}
	});

	it('expands long remote gaps in PakkiThreadFold in steps of 10 and keeps the root line disconnected until complete', async () => {
		const rootNote = makeNote({ id: 'g-root', replyId: null, text: 'Root note' });
		const middle = Array.from({ length: 24 }, (_, idx) => {
			const num = idx + 1;
			return makeNote({
				id: `g-${String(num).padStart(2, '0')}`,
				replyId: num === 1 ? 'g-root' : `g-${String(num - 1).padStart(2, '0')}`,
				text: `Gap ${num}`,
			});
		});
		const leafNote = makeNote({ id: 'g-leaf', replyId: 'g-24', text: 'Leaf note' });
		const fetchThreadConversation = vi.fn().mockResolvedValue([leafNote, ...[...middle].reverse(), rootNote]);
		const onLineProgress = vi.fn();

		const el = mount(withProviders(
			createElement(PakkiThreadFold, {
				fetchNoteId: 'g-leaf',
				upperBoundId: 'g-root',
				lowerBoundId: 'g-leaf',
				onLineProgress,
			}),
			{ noteCtx: { fetchThreadConversation } },
		));

		const toggleBtn = el.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle="true"]')!;
		await act(async () => {
			toggleBtn.click();
		});

		expect(fetchThreadConversation).toHaveBeenCalledTimes(1);
		expect(el.querySelectorAll('[data-pakki-thread-middle-note="true"]')).toHaveLength(10);
		expect(el.textContent).toContain('Gap 15');
		expect(el.textContent).toContain('Gap 24');
		expect(el.textContent).not.toContain('Gap 14');
		expect(onLineProgress).toHaveBeenLastCalledWith({ connected: false, scale: 0 });

		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-pakki-thread-load-more="true"]')!.click();
		});
		expect(el.querySelectorAll('[data-pakki-thread-middle-note="true"]')).toHaveLength(20);
		expect(el.textContent).toContain('Gap 5');
		expect(el.textContent).not.toContain('Gap 4');
		expect(onLineProgress).toHaveBeenLastCalledWith({ connected: false, scale: 0 });

		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-pakki-thread-load-more="true"]')!.click();
		});
		expect(el.querySelectorAll('[data-pakki-thread-middle-note="true"]')).toHaveLength(24);
		expect(el.textContent).toContain('Gap 1');
		expect(el.querySelector('[data-pakki-thread-load-more="true"]')).toBeNull();
		expect(onLineProgress).toHaveBeenLastCalledWith({ connected: true, scale: 1 });
	});

	it('hides PakkiThreadFold cleanly when remote gap fetch returns empty or only lower bound', async () => {
		const fetchThreadConversation = vi.fn().mockResolvedValue([]);
		const onLineProgress = vi.fn();
		const expandedThreads = new Set<string>();
		const el = mount(withProviders(
			createElement(PakkiThreadFold, {
				fetchNoteId: 'empty-leaf',
				lowerBoundId: 'empty-leaf',
				onLineProgress,
			}),
			{ noteCtx: { fetchThreadConversation, expandedThreads } },
		));

		await act(async () => {
			el.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle="true"]')!.click();
		});

		expect(fetchThreadConversation).toHaveBeenCalledTimes(1);
		expect(el.querySelector('[data-pakki-thread-fold="true"]')).toBeNull();
		expect(onLineProgress).toHaveBeenLastCalledWith({ connected: false, scale: 0 });
		expect(expandedThreads.size).toBe(0);

		const parentOnly = makeNote({ id: 'parent-only', replyId: 'deleted-gp', text: 'Direct parent' });
		const fetchParentOnly = vi.fn().mockResolvedValue([parentOnly]);
		const onLineProgress2 = vi.fn();
		const el2 = mount(withProviders(
			createElement(PakkiThreadFold, {
				fetchNoteId: 'standalone-leaf',
				lowerBoundId: 'parent-only',
				onLineProgress: onLineProgress2,
			}),
			{ noteCtx: { fetchThreadConversation: fetchParentOnly, expandedThreads } },
		));

		await act(async () => {
			el2.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle="true"]')!.click();
		});

		expect(fetchParentOnly).toHaveBeenCalledTimes(1);
		expect(el2.querySelector('[data-pakki-thread-fold="true"]')).toBeNull();
		expect(onLineProgress2).toHaveBeenLastCalledWith({ connected: false, scale: 0 });
		expect(expandedThreads.size).toBe(0);
	});

	it('anchors upward PakkiThreadFold expansion inside PakkiVirtualList without double shifting scrollTop', async () => {
		const middle = Array.from({ length: 20 }, (_, idx) => {
			const num = idx + 1;
			return makeNote({
				id: `v-${String(num).padStart(2, '0')}`,
				replyId: num === 1 ? 'v-root' : `v-${String(num - 1).padStart(2, '0')}`,
				text: `Virtual gap ${num}`,
			});
		});
		const items = [{ id: 'row-fold', note: makeNote({ id: 'v-leaf', text: 'Leaf' }) }];

		const scroller = window.document.createElement('div');
		scroller.style.overflowY = 'auto';
		scroller.style.height = '600px';
		Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true });
		scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 600);
		window.document.body.appendChild(scroller);
		containers.push(scroller);
		const root = createRoot(scroller);
		roots.push(root);

		const rowHeight = 100;
		const rectSpy = vi.spyOn(window.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			if (this === scroller) return new DOMRect(0, 0, 600, 600);
			if (this.hasAttribute('data-virtual-list')) {
				const count = scroller.querySelectorAll('[data-pakki-thread-middle-note="true"]').length;
				return new DOMRect(0, -scroller.scrollTop, 600, Math.max(100, count * rowHeight));
			}
			if (this.hasAttribute('data-virtual-item')) {
				const count = scroller.querySelectorAll('[data-pakki-thread-middle-note="true"]').length;
				return new DOMRect(0, -scroller.scrollTop, 600, Math.max(100, count * rowHeight));
			}
			if (this.hasAttribute('data-scroll-anchor')) {
				const anchors = Array.from(scroller.querySelectorAll<HTMLElement>('[data-pakki-thread-middle-note="true"] [data-scroll-anchor]'));
				const idx = anchors.indexOf(this);
				if (idx >= 0) {
					return new DOMRect(0, idx * rowHeight - scroller.scrollTop, 600, rowHeight);
				}
			}
			return new DOMRect(0, 0, 600, 40);
		});

		try {
			await act(async () => {
				root.render(withProviders(createElement(PakkiVirtualList<(typeof items)[number]>, {
					items,
					estimatedHeight: 100,
					overscan: 200,
					renderItem: () => createElement(PakkiThreadFold, {
						lowerBoundId: 'v-leaf',
						inlineNotes: middle,
					}),
				})));
			});

			await act(async () => {
				scroller.querySelector<HTMLButtonElement>('[data-pakki-thread-toggle="true"]')!.click();
			});
			expect(scroller.querySelectorAll('[data-pakki-thread-middle-note="true"]')).toHaveLength(10);

			scroller.scrollTop = 600;
			const loadMoreBtn = scroller.querySelector<HTMLButtonElement>('[data-pakki-thread-load-more="true"]')!;
			await act(async () => {
				loadMoreBtn.click();
			});

			expect(scroller.querySelectorAll('[data-pakki-thread-middle-note="true"]')).toHaveLength(20);
			expect(scroller.scrollTop).toBe(1600);
		} finally {
			rectSpy.mockRestore();
		}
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
			expect(el.querySelector(`${pillSelector} img[alt="👍"]`)).not.toBeNull();
			expect(getPakkiNote('react-sync-1')?.reactionCount).toBe(4);

			await act(async () => {
				notify!('reacted', { userId: 'u-bob', reaction: '🔥' });
			});
			const pills = Array.from(el.querySelectorAll(pillSelector));
			expect(pills.some((b) => b.querySelector('img[alt="👍"]'))).toBe(false);
			expect(pills.find((b) => b.querySelector('img[alt="🔥"]'))?.textContent).toContain('1');
			expect(getPakkiNote('react-sync-1')?.reactions['👍']).toBeUndefined();
			expect(getPakkiNote('react-sync-1')?.reactions['🔥']).toBe(1);
			expect(getPakkiNote('react-sync-1')?.reactionCount).toBe(4);
		} finally {
			resetPakkiApiRuntime();
		}
	});

	it('updates reactions optimistically at 0ms, coalesces rapid in-flight switch/undo intents via persistent outbox, and isolates across store resets', async () => {
		const createFireDeferred = Promise.withResolvers<unknown>();
		const deleteDeferred = Promise.withResolvers<unknown>();
		const requestMock = vi.fn(async (endpoint: string, params?: Record<string, unknown>) => {
			if (endpoint === 'notes/reactions/create' && params?.noteId === 'react-lock-1' && params?.reaction === '🔥') {
				return createFireDeferred.promise;
			}
			if (endpoint === 'notes/reactions/delete' && params?.noteId === 'react-lock-1') {
				return deleteDeferred.promise;
			}
			return {};
		});
		setPakkiApiRuntime({
			request: requestMock as unknown as NonNullable<Parameters<typeof setPakkiApiRuntime>[0]>['request'],
			requestGet: async () => ([] as never),
			connectChannel: () => ({
				on: () => {},
				off: () => {},
				send: () => {},
				dispose: () => {},
			}),
			subscribeNote: () => () => {},
		});

		try {
			const note = makeNote({
				id: 'react-lock-1',
				reactions: { '👍': 1, '🔥': 2 },
				myReaction: '👍',
				reactionCount: 3,
			});
			const otherNote = makeNote({
				id: 'react-lock-2',
				reactions: { '👍': 1 },
				myReaction: null,
				reactionCount: 1,
			});
			ingestPakkiNotes([note, otherNote]);

			const el = mount(withProviders(
				createElement('div', null,
					createElement(PakkiNote, { note }),
					createElement(PakkiNote, { note: otherNote }),
				),
				{
					noteCtx: {
						currentUser: makeUser({ id: 'me' }),
						onOpenReactionPicker: (_anchor, _note, pick) => { pick('🎉'); },
					},
				},
			));

			const noteArticles = el.querySelectorAll('article');
			const firstNote = noteArticles[0]!;
			const secondNote = noteArticles[1]!;

			// Click 🔥 pill on first note to switch 👍 -> 🔥: updates optimistically at 0ms and sends ONLY notes/reactions/create with Idempotency-Key.
			const firePill = Array.from(firstNote.querySelectorAll<HTMLButtonElement>('[class*="viewerRoot"] button._button'))
				.find((b) => b.querySelector('img[alt="🔥"]') || b.textContent?.includes('🔥'))!;
			act(() => { firePill.click(); });
			expect(getPakkiNote('react-lock-1')?.myReaction).toBe('🔥');
			expect(getPakkiNote('react-lock-1')?.reactions).toEqual({ '🔥': 3 });
			expect(requestMock).toHaveBeenCalledTimes(1);
			expect(requestMock).toHaveBeenLastCalledWith(
				'notes/reactions/create',
				{ noteId: 'react-lock-1', reaction: '🔥' },
				expect.any(AbortSignal),
				undefined,
				expect.objectContaining({ idempotencyKey: expect.any(String), keepalive: false }),
			);

			// While first note's create('🔥') is still in flight, clicking first note's react/undo button
			// optimistically clears myReaction to null at 0ms and queues delete behind the in-flight create.
			const firstReactBtn = firstNote.querySelector<HTMLButtonElement>('[data-pakki-react-button]')!;
			act(() => { firstReactBtn.click(); });
			expect(getPakkiNote('react-lock-1')?.myReaction).toBeNull();
			expect(getPakkiNote('react-lock-1')?.reactions).toEqual({ '🔥': 2 });
			expect(requestMock).toHaveBeenCalledTimes(1);

			// Stale server re-ingest while outbox entry is pending must preserve optimistic desired=null on frame 0.
			act(() => {
				ingestPakkiNotes([makeNote({
					id: 'react-lock-1',
					reactions: { '👍': 1, '🔥': 2 },
					myReaction: '👍',
					reactionCount: 3,
				})]);
			});
			expect(getPakkiNote('react-lock-1')?.myReaction).toBeNull();

			// Meanwhile a different note ('react-lock-2') dispatches independently in parallel.
			const secondPill = secondNote.querySelector<HTMLButtonElement>('[class*="viewerRoot"] button._button')!;
			act(() => { secondPill.click(); });
			expect(getPakkiNote('react-lock-2')?.myReaction).toBe('👍');
			expect(requestMock).toHaveBeenCalledTimes(2);
			expect(requestMock).toHaveBeenLastCalledWith(
				'notes/reactions/create',
				{ noteId: 'react-lock-2', reaction: '👍' },
				expect.any(AbortSignal),
				undefined,
				expect.objectContaining({ idempotencyKey: expect.any(String) }),
			);

			// Resolve in-flight create('🔥'): outbox automatically chains notes/reactions/delete for the coalesced undo intent.
			await act(async () => {
				createFireDeferred.resolve({});
				await Promise.resolve();
			});
			expect(requestMock).toHaveBeenCalledTimes(3);
			expect(requestMock).toHaveBeenLastCalledWith(
				'notes/reactions/delete',
				{ noteId: 'react-lock-1' },
				expect.any(AbortSignal),
				undefined,
				expect.objectContaining({ idempotencyKey: expect.any(String) }),
			);

			await act(async () => {
				deleteDeferred.resolve({});
				await Promise.resolve();
			});
			expect(getPakkiNote('react-lock-1')?.myReaction).toBeNull();

			// Subsequent picker reaction creates 🎉 optimistically in 1 create call.
			const firstPickerBtn = firstNote.querySelector<HTMLButtonElement>('[data-pakki-reaction-picker-button]')!;
			await act(async () => {
				firstPickerBtn.click();
				await Promise.resolve();
			});
			expect(requestMock).toHaveBeenCalledTimes(4);
			expect(requestMock).toHaveBeenLastCalledWith(
				'notes/reactions/create',
				{ noteId: 'react-lock-1', reaction: '🎉' },
				expect.any(AbortSignal),
				undefined,
				expect.objectContaining({ idempotencyKey: expect.any(String) }),
			);
			expect(getPakkiNote('react-lock-1')?.myReaction).toBe('🎉');

			// Late response from a request started before session/entity-store reset must NOT overwrite new session's note state.
			const staleDeferred = Promise.withResolvers<unknown>();
			requestMock.mockImplementationOnce(async () => staleDeferred.promise);
			act(() => { firstReactBtn.click(); });
			expect(requestMock).toHaveBeenCalledTimes(5);
			act(() => {
				clearPakkiEntityStore();
				ingestPakkiNotes([makeNote({
					id: 'react-lock-1',
					reactions: { '🎉': 5 },
					myReaction: '🎉',
					reactionCount: 5,
				})]);
			});
			await act(async () => {
				staleDeferred.resolve({});
				await Promise.resolve();
			});
			expect(getPakkiNote('react-lock-1')?.myReaction).toBe('🎉');
			expect(getPakkiNote('react-lock-1')?.reactionCount).toBe(5);

			// Terminal 4xx rejection reconciles entityStore back to confirmed baseline instead of leaving stuck optimistic state
			requestMock.mockRejectedValueOnce({
				code: 'YOU_HAVE_BEEN_BLOCKED',
				httpStatus: 400,
				kind: 'client',
			});
			await act(async () => {
				firstReactBtn.click();
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(getPakkiNote('react-lock-1')?.myReaction).toBe('🎉');
			expect(getPakkiNote('react-lock-1')?.reactionCount).toBe(5);
		} finally {
			resetPakkiApiRuntime();
		}
	});

	it('mounts edited poll choices from entity-store over stale props and persists local poll votes across remounts without double-counting WS echoes', async () => {
		let noteListener: ((type: string, body: Record<string, unknown>) => void) | null = null;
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
			subscribeNote: (_noteId, handler) => {
				noteListener = handler;
				return () => {
					if (noteListener === handler) noteListener = null;
				};
			},
		});

		try {
			clearPakkiEntityStore();
			const stalePropNote = makeNote({
				id: 'poll-edit-mount-1',
				createdAt: '2025-01-01T00:00:00.000Z',
				text: 'Which drink?',
				poll: {
					multiple: false,
					expiresAt: null,
					choices: [
						{ text: 'Old Tea', votes: 0, isVoted: false },
						{ text: 'Old Coffee', votes: 0, isVoted: false },
					],
				},
			});
			ingestPakkiNotes([stalePropNote]);
			applyNoteUpdatedEvent({
				id: 'poll-edit-mount-1',
				type: 'updated',
				body: {
					cw: null,
					text: 'Which drink?',
					updatedAt: '2026-04-01T00:00:00.000Z',
					tags: [],
					emojis: {},
					fileIds: [],
					files: [],
					pollVotesReset: true,
					poll: {
						multiple: false,
						expiresAt: null,
						choices: [
							{ text: 'Matcha', votes: 2, isVoted: false },
							{ text: 'Espresso', votes: 1, isVoted: false },
						],
					},
				},
			}, 'me');

			const firstMount = mount(withProviders(
				createElement(PakkiNote, { note: stalePropNote }),
				{ noteCtx: { currentUser: makeUser({ id: 'me' }) } },
			));
			expect(firstMount.textContent).toContain('Matcha');
			expect(firstMount.textContent).not.toContain('Old Tea');

			const firstChoice = firstMount.querySelector('li');
			expect(firstChoice).not.toBeNull();
			await act(async () => {
				firstChoice!.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
				await Promise.resolve();
			});
			const okBtn = window.document.body.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]');
			expect(okBtn).not.toBeNull();
			await act(async () => {
				okBtn!.click();
				await Promise.resolve();
				await Promise.resolve();
			});

			expect(requestMock).toHaveBeenCalledWith(
				'notes/polls/vote',
				{ noteId: 'poll-edit-mount-1', choice: 0, choiceText: 'Matcha' },
				undefined,
			);
			expect(firstMount.textContent).toContain('Voted');
			expect(firstMount.textContent).toContain('(3)');

			act(() => {
				applyNoteUpdatedEvent({
					id: 'poll-edit-mount-1',
					type: 'pollVoted',
					body: { choice: 0, userId: 'me' },
				}, 'me');
				noteListener?.('pollVoted', { choice: 0, userId: 'me' });
			});
			expect(firstMount.textContent).toContain('(3)');
			expect(getPakkiNote('poll-edit-mount-1')?.poll?.choices[0]).toEqual({
				text: 'Matcha',
				votes: 3,
				isVoted: true,
			});

			const firstRoot = roots.pop()!;
			act(() => {
				firstRoot.unmount();
			});
			containers.pop()!.remove();

			const secondMount = mount(withProviders(
				createElement(PakkiNote, { note: stalePropNote }),
				{ noteCtx: { currentUser: makeUser({ id: 'me' }) } },
			));
			expect(secondMount.textContent).toContain('Matcha');
			expect(secondMount.textContent).toContain('Voted');
			expect(secondMount.textContent).toContain('(3)');

			const secondRoot = roots.pop()!;
			act(() => {
				secondRoot.unmount();
			});
			containers.pop()!.remove();

			const uneditedPollNote = makeNote({
				id: 'poll-unedited-1',
				createdAt: new Date(Date.now() - 30_000).toISOString(),
				text: 'Unedited poll',
				poll: {
					multiple: false,
					expiresAt: null,
					choices: [
						{ text: 'Alpha', votes: 0, isVoted: false },
						{ text: 'Beta', votes: 1, isVoted: false },
					],
				},
			});
			ingestPakkiNotes([uneditedPollNote]);
			const voteDeferred = Promise.withResolvers<Record<string, never>>();
			requestMock.mockImplementationOnce(async () => voteDeferred.promise);

			const uneditedMount = mount(withProviders(
				createElement(PakkiNote, { note: uneditedPollNote }),
				{ noteCtx: { currentUser: makeUser({ id: 'me' }) } },
			));

			act(() => {
				applyNoteUpdatedEvent({
					id: 'poll-unedited-1',
					type: 'pollVoted',
					body: { choice: 1, userId: 'bob' },
				}, 'me');
				noteListener?.('pollVoted', { choice: 1, userId: 'bob' });
			});
			expect(uneditedMount.textContent).toContain('2 votes');

			const alphaChoice = uneditedMount.querySelector('li')!;
			await act(async () => {
				alphaChoice.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
				await Promise.resolve();
			});
			const confirmVoteBtn = window.document.body.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]')!;
			act(() => {
				confirmVoteBtn.click();
			});
			await act(async () => {
				await Promise.resolve();
			});

			act(() => {
				applyNoteUpdatedEvent({
					id: 'poll-unedited-1',
					type: 'pollVoted',
					body: { choice: 0, userId: 'me' },
				}, 'me');
				noteListener?.('pollVoted', { choice: 0, userId: 'me' });
			});
			expect(uneditedMount.textContent).toContain('Voted');

			act(() => {
				applyNoteUpdatedEvent({
					id: 'poll-unedited-1',
					type: 'updated',
					body: {
						cw: null,
						text: 'Unedited poll revised',
						updatedAt: '2026-04-02T00:00:00.000Z',
						tags: [],
						emojis: {},
						fileIds: [],
						files: [],
						pollVotesReset: true,
						poll: {
							multiple: false,
							expiresAt: null,
							choices: [
								{ text: 'Alpha', votes: 0, isVoted: false },
								{ text: 'Gamma', votes: 0, isVoted: false },
							],
						},
					},
				}, 'me');
			});
			await act(async () => {
				await Promise.resolve();
			});
			expect(uneditedMount.textContent).toContain('0 votes');
			expect(uneditedMount.textContent).not.toContain('Voted');

			await act(async () => {
				voteDeferred.resolve({});
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(uneditedMount.textContent).toContain('0 votes');
			expect(uneditedMount.textContent).not.toContain('Voted');

			act(() => {
				ingestPakkiNotes([makeNote({
					id: 'poll-unedited-1',
					createdAt: uneditedPollNote.createdAt,
					updatedAt: '2026-04-02T00:00:00.000Z',
					text: 'Unedited poll revised',
					poll: {
						multiple: false,
						expiresAt: null,
						choices: [
							{ text: 'Alpha', votes: 0, isVoted: false },
							{ text: 'Gamma', votes: 0, isVoted: false },
						],
					},
				})]);
			});
			expect(getPakkiNote('poll-unedited-1')?.poll?.choices[0]).toEqual({
				text: 'Alpha',
				votes: 0,
				isVoted: false,
			});

			const uneditedRoot = roots.pop()!;
			act(() => {
				uneditedRoot.unmount();
			});
			containers.pop()!.remove();

			const multiModeNote = makeNote({
				id: 'poll-mode-flip-1',
				createdAt: '2025-01-01T00:00:00.000Z',
				text: 'Multi to single',
				poll: {
					multiple: true,
					expiresAt: null,
					choices: [
						{ text: 'Choice A', votes: 0, isVoted: false },
						{ text: 'Choice B', votes: 0, isVoted: false },
					],
				},
			});
			ingestPakkiNotes([multiModeNote]);
			const modeFlipVoteDeferred = Promise.withResolvers<Record<string, never>>();
			requestMock.mockImplementationOnce(async () => modeFlipVoteDeferred.promise);

			const modeFlipMount = mount(withProviders(
				createElement(PakkiNote, { note: multiModeNote }),
				{ noteCtx: { currentUser: makeUser({ id: 'me' }) } },
			));

			const modeChoiceA = modeFlipMount.querySelector('li')!;
			await act(async () => {
				modeChoiceA.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
				await Promise.resolve();
			});
			const confirmModeVoteBtn = window.document.body.querySelector<HTMLButtonElement>('[data-testid="modal-dialog-ok"]')!;
			act(() => {
				confirmModeVoteBtn.click();
			});
			await act(async () => {
				await Promise.resolve();
			});

			act(() => {
				ingestPakkiNotes([makeNote({
					id: 'poll-mode-flip-1',
					createdAt: multiModeNote.createdAt,
					updatedAt: '2026-04-03T00:00:00.000Z',
					text: 'Multi to single',
					poll: {
						multiple: false,
						expiresAt: null,
						choices: [
							{ text: 'Choice A', votes: 0, isVoted: false },
							{ text: 'Choice B', votes: 0, isVoted: false },
						],
					},
				})]);
			});
			await act(async () => {
				await Promise.resolve();
			});

			await act(async () => {
				modeFlipVoteDeferred.resolve({});
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(modeFlipMount.textContent).not.toContain('Voted');
			expect(getPakkiNote('poll-mode-flip-1')?.poll?.choices[0]).toEqual({
				text: 'Choice A',
				votes: 0,
				isVoted: false,
			});
		} finally {
			clearPakkiEntityStore();
			resetPakkiApiRuntime();
		}
	});
});
