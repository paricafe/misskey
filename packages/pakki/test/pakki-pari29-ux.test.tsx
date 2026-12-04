/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { getStoreVal, setStoreVal } from '@/core/preferences.js';
import { getHistoryDepth, getRouteMatch, initRouter, navigateTo, parsePakkiRoute } from '@/core/router.js';
import { setAccount, type AccountWithToken } from '@/core/session.js';
import {
	emojilist,
	groupCustomEmojisByCategory,
	recordRecentlyUsedEmoji,
	searchEmojiCatalog,
	unicodeEmojiCategories,
	type CustomEmojiEntry,
} from '@/modals/emoji-catalog.js';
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

		const groups = groupCustomEmojisByCategory(manyCustom, 'Other');
		expect(groups.map((g) => g.category)).toEqual(['Cats', 'Memes', 'Other']);
		expect(groups.reduce((sum, g) => sum + g.emojis.length, 0)).toBe(100);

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

	test('NoteReactions hides add-reaction button when canAddReaction is false (likeOnly)', () => {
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
					canAddReaction={false}
				/>,
			);
		});
		expect(container.querySelector('[data-pakki-add-reaction="true"]')).toBeNull();

		act(() => {
			root.render(
				<NoteReactions
					noteId="n1"
					reactions={{ '👍': 2 }}
					myReaction={null}
					canAddReaction
				/>,
			);
		});
		expect(container.querySelector('[data-pakki-add-reaction="true"]')).not.toBeNull();

		act(() => {
			root.unmount();
		});
		setAccount(null);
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
});
