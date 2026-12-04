/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	adjustNoteRenoteCount,
	applyNoteUpdatedEvent,
	getNoteEntity,
	ingestNote,
	markNoteUnrenoted,
	subscribeNoteUnrenoted,
} from '@/core/entity-store.js';
import { getPref, getStoreVal, setStoreVal } from '@/core/preferences.js';
import { getHistoryDepth, getRouteMatch, initRouter, navigateTo, parsePakkiRoute } from '@/core/router.js';
import { setAccount, type AccountWithToken } from '@/core/session.js';
import {
	buildCustomEmojiFolderTree,
	emojilist,
	recordRecentlyUsedEmoji,
	searchEmojiCatalog,
	unicodeEmojiCategories,
	type CustomEmojiEntry,
} from '@/modals/emoji-catalog.js';
import { pakkiFrameLoop } from '@/motion/frame-loop.js';
import { SwipeableView } from '@/motion/gestures.js';
import { Spring1D } from '@/motion/spring.js';
import { NoteReactions } from '@/note/NoteReactions.js';
import { PakkiComposerToolbar } from '@/shell/PakkiComposerToolbar.js';
import { buildTimelineTabs } from '@/shell/nav-model.js';
import { resolvePakkiTimelineSrc } from '@/shell/timeline-sources.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mountedContainers: HTMLDivElement[] = [];

function mountNode() {
	const container = window.document.createElement('div');
	window.document.body.appendChild(container);
	mountedContainers.push(container);
	const root = createRoot(container);
	return { container, root };
}

afterEach(() => {
	while (mountedContainers.length > 0) {
		mountedContainers.pop()?.remove();
	}
	vi.restoreAllMocks();
});

describe('pakki pari.29 UX regressions', () => {
	test('emoji catalog exposes all 9 Unicode categories, full custom categories without 72-cap, search, and recents', () => {
		expect(unicodeEmojiCategories.length).toBe(9);
		expect(emojilist.length).toBeGreaterThan(1500);

		const manyCustom: CustomEmojiEntry[] = Array.from({ length: 100 }, (_, i) => ({
			name: `custom_${i}`,
			category: i < 50 ? 'Cats' : i < 80 ? 'Memes' : null,
			url: `/emoji/${i}.png`,
			aliases: i === 42 ? ['nyan_special'] : [],
		}));

		const groups = buildCustomEmojiFolderTree(manyCustom, 'Other');
		expect(groups.map((g) => g.label)).toEqual(['Cats', 'Memes', 'Other']);
		expect(groups.reduce((sum, g) => sum + g.totalCount, 0)).toBe(100);

		const hitAlias = searchEmojiCatalog('nyan_special', manyCustom);
		expect(hitAlias.custom[0]?.name).toBe('custom_42');

		const hitUnicode = searchEmojiCatalog('cat', manyCustom);
		expect(hitUnicode.unicode.length).toBeGreaterThan(0);

		setStoreVal('recentlyUsedEmojis', []);
		recordRecentlyUsedEmoji('🚀', ['👍']);
		recordRecentlyUsedEmoji('🔥', ['👍']);
		recordRecentlyUsedEmoji('👍', ['👍']);
		expect(getStoreVal('recentlyUsedEmojis')).toEqual(['🔥', '🚀']);
	});

	test('visibility trigger opens direct 4-option popover + localOnly toggle instead of click-to-cycle', () => {
		const onChangeVisibility = vi.fn();
		const onToggleLocalOnly = vi.fn();
		const { container, root } = mountNode();

		act(() => {
			root.render(
				<PakkiComposerToolbar
					submitting={false}
					hasPoll={false}
					cwOpen={false}
					showAdvancedTools={false}
					visibility="public"
					localOnly={false}
					reactionAcceptance={null}
					maxLength={3000}
					textLength={12}
					canSubmit
					onClickUpload={vi.fn()}
					onPickDrive={vi.fn()}
					onTogglePoll={vi.fn()}
					onPickEmoji={vi.fn()}
					onToggleCw={vi.fn()}
					onToggleAdvancedTools={vi.fn()}
					onChangeVisibility={onChangeVisibility}
					onToggleLocalOnly={onToggleLocalOnly}
					onChangeReactionAcceptance={vi.fn()}
					onSubmit={vi.fn()}
				/>,
			);
		});

		const trigger = container.querySelector<HTMLButtonElement>('[data-pakki-visibility-trigger="true"]');
		expect(trigger).not.toBeNull();
		act(() => {
			trigger?.click();
		});

		expect(onChangeVisibility).not.toHaveBeenCalled();
		const popover = window.document.querySelector('[data-pakki-visibility-popover="true"]');
		expect(popover).not.toBeNull();
		const options = popover?.querySelectorAll('[data-pakki-visibility-option]');
		expect(options?.length).toBe(4);

		const homeOption = popover?.querySelector<HTMLButtonElement>('[data-pakki-visibility-option="home"]');
		act(() => {
			homeOption?.click();
		});
		expect(onChangeVisibility).toHaveBeenCalledWith('home');

		act(() => {
			trigger?.click();
		});
		const localToggle = window.document.querySelector<HTMLButtonElement>('[data-pakki-local-only-toggle="true"]');
		expect(localToggle).not.toBeNull();
		act(() => {
			localToggle?.click();
		});
		expect(onToggleLocalOnly).toHaveBeenCalledTimes(1);

		act(() => {
			root.unmount();
		});
	});

	test('router unwinds SPA history to depth 0 on peer navigation and preserves /notes/:id/:tab and /explore/:tab', () => {
		expect(parsePakkiRoute('/notes/abc/reactions')).toMatchObject({ name: 'note', noteId: 'abc', tab: 'reactions' });
		expect(parsePakkiRoute('/explore/users')).toMatchObject({ name: 'explore', tab: 'users' });

		initRouter();
		navigateTo('/', { mode: 'replace' });
		const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {});
		const replaceSpy = vi.spyOn(window.history, 'replaceState');

		navigateTo('/notes/n1', { mode: 'push' });
		navigateTo('/@alice', { mode: 'push' });
		expect(getHistoryDepth()).toBe(2);

		navigateTo('/explore', { mode: 'peer' });
		expect(getHistoryDepth()).toBe(0);
		expect(getRouteMatch().name).toBe('explore');
		expect(goSpy).toHaveBeenCalledWith(-2);

		replaceSpy.mockClear();
		goSpy.mockClear();
		const pushSpy = vi.spyOn(window.history, 'pushState');
		pushSpy.mockClear();

		// Rapid peer switch + push while history.go(-2) popstate is still in flight
		navigateTo('/my/notifications', { mode: 'peer' });
		navigateTo('/notes/n2', { mode: 'push' });
		expect(getHistoryDepth()).toBe(1);
		expect(getRouteMatch()).toMatchObject({ name: 'note', noteId: 'n2' });
		expect(goSpy).not.toHaveBeenCalled();

		// Simulate delayed popstate from the initial history.go(-2)
		window.dispatchEvent(new PopStateEvent('popstate'));
		expect(getRouteMatch()).toMatchObject({ name: 'note', noteId: 'n2' });
		expect(getHistoryDepth()).toBe(1);
		expect(replaceSpy).toHaveBeenCalledWith(expect.objectContaining({ pakkiNavIdx: 0 }), '', '/my/notifications');
		expect(pushSpy).toHaveBeenCalledWith(expect.objectContaining({ pakkiNavIdx: 1 }), '', '/notes/n2');
	});

	test('buildCustomEmojiFolderTree nests slash categories with recursive counts and preview icons', () => {
		const emojis: CustomEmojiEntry[] = [
			{ name: 'cat_1', category: 'Anime/Cats', url: '/e/1.png', aliases: [] },
			{ name: 'cat_2', category: 'Anime/Cats', url: '/e/2.png', aliases: [] },
			{ name: 'face_1', category: 'Anime/Faces', url: '/e/3.png', aliases: [] },
			{ name: 'burger', category: 'Food', url: '/e/4.png', aliases: [] },
			{ name: 'misc', category: null, url: '/e/5.png', aliases: [] },
		];
		const tree = buildCustomEmojiFolderTree(emojis, 'Other');
		expect(tree.map((n) => n.label)).toEqual(['Anime', 'Food', 'Other']);
		expect(tree[0].totalCount).toBe(3);
		expect(tree[0].preview?.name).toBe('cat_1');
		expect(tree[0].children.map((c) => c.label)).toEqual(['Cats', 'Faces']);
		expect(tree[0].children[0].totalCount).toBe(2);
		expect(tree[2].totalCount).toBe(1);
	});

	test('NoteReactions does not render unauthorized + add-reaction button', () => {
		const fakeUser = {
			id: 'u1',
			username: 'alice',
			policies: { ltlAvailable: true, gtlAvailable: true },
		} as unknown as AccountWithToken;
		setAccount(fakeUser);
		const { container, root } = mountNode();

		act(() => {
			root.render(
				<NoteReactions
					noteId="n1"
					reactions={{ '👍': 2 }}
					myReaction={null}
				/>,
			);
		});
		expect(container.querySelector('[data-pakki-add-reaction="true"]')).toBeNull();

		act(() => {
			root.unmount();
		});
		setAccount(null);
	});

	test('pakkiFrameLoop caps newly added task first frame dt to prevent post-commit teleport', () => {
		const dts: number[] = [];
		const rafQueue: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			rafQueue.push(cb);
			return rafQueue.length;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

		const stop = pakkiFrameLoop.add({
			step: (dtSec) => {
				dts.push(dtSec);
				return dts.length < 2;
			},
		});

		// Simulate 60ms React commit stall before first RAF arrives
		const cb1 = rafQueue.shift();
		cb1?.(1060);
		const cb2 = rafQueue.shift();
		cb2?.(1076);
		stop();

		expect(dts[0]).toBeLessThanOrEqual(1 / 120 + 1e-6);
		expect(dts[1]).toBeCloseTo(0.016, 2);
	});

	test('pakkiFrameLoop prevents double rAF and preserves lastNow on reentrant add during tick', () => {
		const rafQueue: FrameRequestCallback[] = [];
		const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			rafQueue.push(cb);
			return rafQueue.length;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

		const firstDts: number[] = [];
		let spawned = false;
		const stops: (() => void)[] = [];
		stops.push(pakkiFrameLoop.add({
			step: (dtSec) => {
				firstDts.push(dtSec);
				return firstDts.length < 3;
			},
			write: () => {
				if (!spawned) {
					spawned = true;
					stops.push(pakkiFrameLoop.add({
						step: () => false,
					}));
				}
			},
		}));

		expect(rafSpy).toHaveBeenCalledTimes(1);
		rafQueue.shift()?.(1000);
		// Only one follow-up rAF should be scheduled despite reentrant add() inside write()
		expect(rafQueue.length).toBe(1);
		rafQueue.shift()?.(1016);
		expect(firstDts[1]).toBeCloseTo(0.016, 3);
		for (const fn of stops) fn();
	});

	test('Spring1D.stop() inside onWrite prevents duplicate onComplete on the same frame', () => {
		const rafQueue: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			rafQueue.push(cb);
			return rafQueue.length;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

		const sp = new Spring1D(0);
		let writes = 0;
		let completes = 0;
		sp.animateTo({
			to: 1,
			config: { stiffness: 600, damping: 40, precision: 0.5 },
			onWrite: () => {
				writes++;
				sp.stop();
			},
			onComplete: () => {
				completes++;
			},
		});

		let now = 1000;
		for (let i = 0; i < 6 && rafQueue.length > 0; i++) {
			now += 16;
			rafQueue.shift()?.(now);
		}
		expect(writes).toBe(1);
		expect(completes).toBe(0);
	});

	test('SwipeableView animates track directionally on programmatic tab switch (top-bar click)', () => {
		const { container, root } = mountNode();
		const tabs = ['home', 'local', 'global'] as const;

		act(() => {
			root.render(
				<SwipeableView tabs={tabs} activeTab="home" onChangeTab={() => {}}>
					<div>content</div>
				</SwipeableView>,
			);
		});
		const track = container.querySelector<HTMLElement>('[data-pakki-swipe-track="true"]');
		expect(track).not.toBeNull();
		expect(track?.style.transform).toBe('');

		act(() => {
			root.render(
				<SwipeableView tabs={tabs} activeTab="local" onChangeTab={() => {}}>
					<div>content</div>
				</SwipeableView>,
			);
		});
		expect(track?.style.transform).toContain('translate3d(42.00px');

		act(() => {
			root.render(
				<SwipeableView tabs={tabs} activeTab="home" onChangeTab={() => {}}>
					<div>content</div>
				</SwipeableView>,
			);
		});
		expect(track?.style.transform).toContain('translate3d(-42.00px');

		// Tapping the pane mid-transition must not stop the spring and strand opacity/transform
		const rootEl = container.firstElementChild as HTMLElement;
		rootEl.dispatchEvent(new PointerEvent('pointerdown', {
			bubbles: true,
			pointerId: 1,
			pointerType: 'touch',
			isPrimary: true,
			clientX: 120,
			clientY: 200,
		}));
		window.dispatchEvent(new PointerEvent('pointerup', {
			bubbles: true,
			pointerId: 1,
			pointerType: 'touch',
			isPrimary: true,
			clientX: 120,
			clientY: 200,
		}));
		expect(pakkiFrameLoop.activeCount()).toBeGreaterThan(0);

		act(() => {
			root.unmount();
		});
		expect(pakkiFrameLoop.activeCount()).toBe(0);
		expect(track?.style.opacity).toBe('');
		expect(track?.style.transform).toBe('');
	});

	test('timeline tabs exclude social and resolvePakkiTimelineSrc aligns fallback cleanly', () => {
		const fakeUser = {
			id: 'u1',
			username: 'alice',
			policies: { ltlAvailable: true, gtlAvailable: true },
		} as unknown as AccountWithToken;
		setAccount(fakeUser);
		const keys = buildTimelineTabs(fakeUser).map((t) => t.key);
		expect(keys).toEqual(['home', 'local', 'global']);
		expect(keys).not.toContain('social');
		expect(resolvePakkiTimelineSrc('social')).toBe('home');
		expect(resolvePakkiTimelineSrc('local')).toBe('local');
		setAccount(null);
	});

	test('pari.31 parity: reactionCount and renoteCount stay in sync, unrenote notifies feeds, realtime/sounds/plugins stay locked', () => {
		const sampleNote = {
			id: 'note-pari31-1',
			createdAt: '2026-12-01T00:00:00.000Z',
			userId: 'u-alice',
			user: { id: 'u-alice', username: 'alice', host: null, name: 'Alice', avatarUrl: null, avatarBlurhash: null },
			text: 'hello',
			cw: null,
			visibility: 'public',
			localOnly: false,
			renoteCount: 1,
			repliesCount: 0,
			reactionCount: 2,
			reactions: { '❤️': 2 },
			reactionEmojis: {},
			fileIds: [],
			files: [],
			replyId: null,
			renoteId: null,
		} as unknown as NonNullable<Parameters<typeof ingestNote>[0]>;
		ingestNote(sampleNote);

		applyNoteUpdatedEvent({ id: 'note-pari31-1', type: 'reacted', body: { reaction: '🔥', emoji: null, userId: 'u-bob' } });
		expect(getNoteEntity('note-pari31-1')?.reactionCount).toBe(3);

		applyNoteUpdatedEvent({ id: 'note-pari31-1', type: 'unreacted', body: { reaction: '🔥', userId: 'u-bob' } });
		expect(getNoteEntity('note-pari31-1')?.reactionCount).toBe(2);

		adjustNoteRenoteCount('note-pari31-1', 1);
		expect(getNoteEntity('note-pari31-1')?.renoteCount).toBe(2);
		adjustNoteRenoteCount('note-pari31-1', -1);
		expect(getNoteEntity('note-pari31-1')?.renoteCount).toBe(1);

		const unrenotedEvents: Array<[string, string]> = [];
		const unsub = subscribeNoteUnrenoted((targetId, uid) => unrenotedEvents.push([targetId, uid]));
		markNoteUnrenoted('note-pari31-1', 'u-me');
		unsub();
		expect(unrenotedEvents).toEqual([['note-pari31-1', 'u-me']]);

		setStoreVal('realtimeMode', false);
		expect(getStoreVal('realtimeMode')).toBe(true);
		expect(getPref('pakkiSoundEnabled')).toBe(false);
		expect(getPref('pakkiSoundMasterVolume')).toBe(0);
		expect(getPref('pakkiPlugins')).toEqual([]);
	});
});
