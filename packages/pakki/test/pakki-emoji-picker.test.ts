/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
	PakkiHostProvider,
	PakkiMfmProvider,
	PakkiOverlayHost,
	PakkiReactionIcon,
	clearPakkiOverlaysForTest,
	resetPakkiZIndexesForTest,
	setPakkiI18n,
	setPakkiMotionEnabledGetter,
} from '../src/index.js';
import {
	markEmojiImageLoaded,
	resetKnownLoadedEmojiUrlsForTest,
} from '@@/js/emoji-picker-viewport.js';
import {
	DEFAULT_EMOJIS,
	PakkiEmojiPicker,
	PakkiEmojiPickerDialog,
	PakkiEmojiPickerProvider,
	PakkiReactionEffect,
	PakkiReactionTooltip,
	PakkiRippleEffect,
	buildPakkiCustomEmojiCatalog,
	checkPakkiReactionPermissions,
	pakkiEmojiPicker,
	pakkiPickEmoji,
	pakkiPlayReactionEffect,
	pakkiPlayRippleEffect,
	pakkiReactionPicker,
	resetPakkiEmojiPickerRuntimeForTest,
	resetPakkiEmojiPickersForTest,
	resolvePakkiExactPick,
	searchPakkiEmojis,
	setPakkiEmojiPickerRuntime,
	updatePakkiRecentlyUsedEmojis,
} from '../src/emoji/index.js';
import { PakkiCustomEmoji } from '../src/mfm/PakkiMfmEmojiNodes.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { PakkiBridge, PakkiSnapshot } from '../src/index.js';
import type { PakkiEmojiPickerHandle } from '../src/emoji/index.js';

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

function makeEmoji(overrides: Partial<Misskey.entities.EmojiSimple> & { name: string }): Misskey.entities.EmojiSimple {
	return {
		aliases: [],
		category: null,
		url: TINY_IMG_DATA,
		...overrides,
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
		isBot: false,
		isCat: false,
		emojis: {},
		onlineStatus: 'online',
		badgeRoles: [],
		...overrides,
	};
}

function makeNote(overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id: 'note-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		text: 'hello',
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
		instanceName: 'Misskey',
		instanceIconUrl: TINY_IMG_DATA,
		maxNoteTextLength: 3000,
		timelineSrc: 'home',
		timelineTabs: [],
		pinnedListIds: [],
		pinnedAntennaIds: [],
		timelineFilter: {
			withRenotes: true,
			withReplies: true,
			withSensitive: true,
			onlyFiles: false,
		},
		canFilterReplies: false,
		defaultVisibility: 'public',
		defaultLocalOnly: false,
		navPrimary: [],
		navSecondary: [],
		navMobileDrawer: [],
		hasSecondaryUnread: false,
		themePreviewMode: false,
		allowSignup: true,
		pakkiFont: 'serif',
		pakkiContrast: 'medium',
		...overrides,
	};
}

function makeBridge(overrides: { viewport?: 'desktop' | 'compact' | 'mobile'; animation?: boolean; navigate?: ReturnType<typeof vi.fn> } = {}): {
	bridge: PakkiBridge;
	navigate: ReturnType<typeof vi.fn>;
} {
	const navigate = overrides.navigate ?? vi.fn();
	const snapshot = makeSnapshot({ viewport: overrides.viewport ?? 'desktop', animation: overrides.animation ?? false });
	return {
		navigate,
		bridge: {
			subscribe: () => () => {},
			getSnapshot: () => snapshot,
			actions: {
				navigate,
				goBack: vi.fn(),
			} as unknown as PakkiBridge['actions'],
			dispose: () => {},
		},
	};
}

function makeReactionOrigin() {
	const origin = window.document.body.appendChild(window.document.createElement('article'));
	origin.dataset.pakkiReactionOrigin = 'true';
	vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 380, 374, 220));
	const trigger = origin.appendChild(window.document.createElement('button'));
	trigger.textContent = 'React';
	return { origin, trigger };
}

function mountPickerHost(viewport: 'desktop' | 'mobile', animation = false) {
	setPakkiMotionEnabledGetter(() => animation);
	setPakkiEmojiPickerRuntime({ pinnedEmojisForReaction: ['🎉', '😮'] });
	const { bridge } = makeBridge({ viewport, animation });
	mount(createElement(PakkiHostProvider, { bridge }, createElement(PakkiOverlayHost)));
}

function setInputVal(input: HTMLInputElement, value: string): void {
	const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
	setter.call(input, value);
	input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

describe('Batch 2.1 Pakki emoji & reaction picker suite', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		resetPakkiEmojiPickerRuntimeForTest();
		resetPakkiEmojiPickersForTest();
		window.localStorage?.clear();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		for (const root of roots.splice(0)) {
			act(() => {
				root.unmount();
			});
		}
		clearPakkiOverlaysForTest();
		resetPakkiEmojiPickersForTest();
		resetPakkiEmojiPickerRuntimeForTest();
		resetPakkiZIndexesForTest();
		for (const container of containers.splice(0)) {
			container.remove();
		}
		window.document.body.innerHTML = '';
		window.localStorage?.clear();
		setPakkiMotionEnabledGetter(null);
	});

	it('performs tiered deduplicated search across custom & Unicode emojis and respects 100-result cap', () => {
		const customEmojis: Misskey.entities.EmojiSimple[] = [
			makeEmoji({ name: 'zz_cat_sub', aliases: ['neko'] }),
			makeEmoji({ name: 'alpha_alias', aliases: ['my_cat_sub_alias'] }),
			makeEmoji({ name: 'cat_prefix', aliases: [] }),
			makeEmoji({ name: 'beta_alias_prefix', aliases: ['caterpillar'] }),
			makeEmoji({ name: 'exact_alias_holder', aliases: ['cat'] }),
			makeEmoji({ name: 'cat', aliases: ['cat'] }),
			makeEmoji({ name: 'happy_cat_party', aliases: [] }),
			makeEmoji({ name: 'party_emoji', aliases: ['happy_kitty'] }),
			makeEmoji({ name: 'happy_mix', aliases: ['my_cat_tag'] }),
		];

		const resSingle = searchPakkiEmojis(':CAT:', { customEmojis });
		expect(resSingle.custom.map((e: Misskey.entities.EmojiSimple) => e.name)).toEqual([
			'cat',
			'exact_alias_holder',
			'cat_prefix',
			'beta_alias_prefix',
			'zz_cat_sub',
			'happy_cat_party',
			'alpha_alias',
			'happy_mix',
		]);

		const resMulti = searchPakkiEmojis('happy cat', { customEmojis });
		expect(resMulti.custom.map((e: Misskey.entities.EmojiSimple) => e.name)).toEqual([
			'happy_cat_party',
			'happy_mix',
		]);

		const manyCustom = Array.from({ length: 130 }, (_, i) => makeEmoji({ name: `item_${i}` }));
		const cappedCustom = searchPakkiEmojis('item', { customEmojis: manyCustom });
		expect(cappedCustom.custom).toHaveLength(100);

		const resUnicode = searchPakkiEmojis('nekoneko', {
			customEmojis: [],
			additionalUnicodeEmojiIndexes: {
				'ja-JP': {
					'🐱': ['nekoneko_prefix'],
					'😺': ['my_nekoneko_sub'],
				},
			},
		});
		expect(resUnicode.unicode.map((e) => e.char)).toEqual(['🐱', '😺']);

		const resUnicodeMulti = searchPakkiEmojis('neko smile', {
			customEmojis: [],
			additionalUnicodeEmojiIndexes: {
				'ja-JP': {
					'😸': ['neko', 'smile_cat'],
				},
			},
		});
		expect(resUnicodeMulti.unicode.some((e) => e.char === '😸')).toBe(true);

		const catalog = buildPakkiCustomEmojiCatalog(customEmojis);
		expect(resolvePakkiExactPick(':cat:', [], [], catalog.customEmojisMap)).toEqual(customEmojis[5]);
		expect(resolvePakkiExactPick('👍', [], [], catalog.customEmojisMap)?.name).toBe('+1');
		expect(resolvePakkiExactPick('+1', [], [], catalog.customEmojisMap)).toMatchObject({ char: '👍' });
		expect(resolvePakkiExactPick('partial', [customEmojis[2]!], [], catalog.customEmojisMap)).toEqual(customEmojis[2]);
		expect(resolvePakkiExactPick('partial', [], resUnicode.unicode, catalog.customEmojisMap)).toEqual(resUnicode.unicode[0]);
		expect(resolvePakkiExactPick('missing', [], [], catalog.customEmojisMap)).toBeNull();
	});

	it('preserves server encounter order for custom emoji category tree and renders nested folders cleanly', () => {
		const emojis: Misskey.entities.EmojiSimple[] = [
			makeEmoji({ name: 'uncat_early', category: null }),
			makeEmoji({ name: 'zeta_leaf', category: 'Zeta / Sub' }),
			makeEmoji({ name: 'zeta_direct', category: 'Zeta' }),
			makeEmoji({ name: 'alpha_one', category: 'Alpha' }),
			makeEmoji({ name: 'zeta_other', category: 'Zeta / Another' }),
		];

		const catalog = buildPakkiCustomEmojiCatalog(emojis);
		expect(catalog.customEmojiFolderRoot.children.map((n) => n.value)).toEqual(['Zeta', 'Alpha', '']);
		expect(catalog.customEmojiFolderRoot.children[0]!.category).toBe('Zeta');
		expect(catalog.customEmojiFolderRoot.children[0]!.children.map((c) => `${c.value}:${c.category}`)).toEqual([
			'Sub:Zeta/Sub',
			'Another:Zeta/Another',
		]);
		expect(catalog.customEmojiNamesByCategory.get('Zeta')).toEqual([':zeta_direct:']);
		expect(catalog.customEmojiNamesByCategory.get('Zeta/Sub')).toEqual([':zeta_leaf:']);
		expect(catalog.customEmojiNamesByCategory.get('')).toEqual([':uncat_early:']);

		const onChosen = vi.fn();
		const host = mount(createElement(PakkiEmojiPickerProvider, { value: { customEmojis: emojis } },
			createElement(PakkiEmojiPicker, { onChosen }),
		));

		const customHeaders = Array.from(host.querySelectorAll('section > button[aria-expanded]'));
		const zetaHeader = customHeaders.find((hEl) => hEl.textContent?.includes('Zeta') && !hEl.textContent?.includes('Sub')) as HTMLElement;
		const alphaHeader = customHeaders.find((hEl) => hEl.textContent?.includes('Alpha')) as HTMLElement;
		const otherHeader = customHeaders.find((hEl) => hEl.textContent?.includes('Other')) as HTMLElement;

		expect(zetaHeader).toBeTruthy();
		expect(alphaHeader).toBeTruthy();
		expect(otherHeader).toBeTruthy();

		// Order in DOM: Zeta -> Alpha -> Other
		const posZeta = zetaHeader.compareDocumentPosition(alphaHeader);
		const posAlpha = alphaHeader.compareDocumentPosition(otherHeader);
		expect(posZeta & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(posAlpha & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

		// Parent folder summary displays child folder count (:2) and direct emojis count (:1)
		expect(zetaHeader.textContent).toContain(':2');
		expect(zetaHeader.textContent).toContain(':1');
		expect(zetaHeader.getAttribute('aria-expanded')).toBe('false');

		act(() => {
			zetaHeader.click();
		});
		expect(zetaHeader.getAttribute('aria-expanded')).toBe('true');

		const directBtn = host.querySelector('button[data-emoji=":zeta_direct:"]') as HTMLButtonElement;
		expect(directBtn).toBeTruthy();

		const subHeader = Array.from(host.querySelectorAll('section > button[aria-expanded]')).find((hEl) => hEl.textContent?.includes('Sub')) as HTMLElement;
		expect(subHeader).toBeTruthy();
		expect(subHeader.querySelector('img')).toBeTruthy();

		act(() => {
			subHeader.click();
		});
		const leafBtn = host.querySelector('button[data-emoji=":zeta_leaf:"]') as HTMLButtonElement;
		expect(leafBtn).toBeTruthy();

		act(() => {
			leafBtn.click();
		});
		expect(onChosen).toHaveBeenCalledWith(':zeta_leaf:');
	});

	it('pulses for touch picks by default and respects an explicit opt-out', () => {
		const vibrate = vi.fn();
		vi.stubGlobal('navigator', { vibrate });
		const pick = (enableHapticFeedback?: boolean) => {
			const host = mount(createElement(PakkiEmojiPickerProvider, { value: { enableHapticFeedback } },
				createElement(PakkiEmojiPicker, { pinnedEmojis: ['👍'] }),
			));
			const button = host.querySelector<HTMLButtonElement>('button[data-emoji="👍"]')!;
			return (pointerType: string) => act(() => {
				button.dispatchEvent(new window.PointerEvent('click', { bubbles: true, pointerType }));
			});
		};
		pick(false)('touch');
		const enabled = pick();
		enabled('mouse');
		expect(vibrate).not.toHaveBeenCalled();
		enabled('touch');
		expect(vibrate).toHaveBeenCalledExactlyOnceWith(10);
	});

	it('enforces checkPakkiReactionPermissions across localOnly, sensitive, and roles and disables forbidden UI buttons', () => {
		const me = { host: null, roles: [{ id: 'role-mod' }] };
		const localNote = makeNote({ user: makeUser({ host: null }) });
		const remoteNote = makeNote({ user: makeUser({ host: 'remote.example' }) });
		const localNoteRemoteRenote = makeNote({
			user: makeUser({ host: null }),
			renote: makeNote({ id: 'rn-1', user: makeUser({ host: 'remote.example' }) }),
		});
		const nonSensitiveNote = makeNote({ reactionAcceptance: 'nonSensitiveOnly' });
		const hybridSensitiveNote = makeNote({ reactionAcceptance: 'nonSensitiveOnlyForLocalLikeOnlyForRemote' });

		const localEmoji = makeEmoji({ name: 'local_only', localOnly: true });
		const sensitiveEmoji = makeEmoji({ name: 'nsfw_blob', isSensitive: true });
		const roleEmoji = makeEmoji({ name: 'vip_emoji', roleIdsThatCanBeUsedThisEmojiAsReaction: ['role-vip'] });
		const modEmoji = makeEmoji({ name: 'mod_emoji', roleIdsThatCanBeUsedThisEmojiAsReaction: ['role-mod'] });

		expect(checkPakkiReactionPermissions(me, localNote, '👍')).toBe(true);
		expect(checkPakkiReactionPermissions(me, localNote, { char: '👍', name: '+1', category: 'people' })).toBe(true);
		expect(checkPakkiReactionPermissions(me, localNote, localEmoji)).toBe(true);
		expect(checkPakkiReactionPermissions(me, remoteNote, localEmoji)).toBe(false);
		expect(checkPakkiReactionPermissions(me, localNoteRemoteRenote, localEmoji)).toBe(false);
		expect(checkPakkiReactionPermissions(null, localNote, localEmoji)).toBe(false);

		expect(checkPakkiReactionPermissions(me, localNote, sensitiveEmoji)).toBe(true);
		expect(checkPakkiReactionPermissions(me, nonSensitiveNote, sensitiveEmoji)).toBe(false);
		expect(checkPakkiReactionPermissions(me, hybridSensitiveNote, sensitiveEmoji)).toBe(false);

		expect(checkPakkiReactionPermissions(me, localNote, roleEmoji)).toBe(false);
		expect(checkPakkiReactionPermissions(me, localNote, modEmoji)).toBe(true);

		const onChosen = vi.fn();
		const host = mount(createElement(PakkiEmojiPickerProvider, {
			value: {
				currentUser: me,
				customEmojis: [localEmoji, modEmoji, roleEmoji],
				pinnedEmojisForReaction: [':local_only:', ':vip_emoji:', '👍'],
			},
		}, createElement(PakkiEmojiPicker, {
			asReactionPicker: true,
			targetNote: remoteNote,
			onChosen,
		})));

		const disabledLocal = host.querySelector('button[data-emoji=":local_only:"]') as HTMLButtonElement;
		const disabledVip = host.querySelector('button[data-emoji=":vip_emoji:"]') as HTMLButtonElement;
		const enabledThumb = host.querySelector('button[data-emoji="👍"]') as HTMLButtonElement;

		expect(disabledLocal.disabled).toBe(true);
		expect(disabledVip.disabled).toBe(true);
		expect(enabledThumb.disabled).toBe(false);

		act(() => {
			disabledLocal.click();
		});
		expect(onChosen).not.toHaveBeenCalled();

		const searchInput = host.querySelector('input[type="search"]') as HTMLInputElement;
		act(() => {
			setInputVal(searchInput, 'vip_emoji');
		});
		const vipResultBtn = host.querySelector('button[title="vip_emoji"]') as HTMLButtonElement;
		expect(vipResultBtn.disabled).toBe(true);

		act(() => {
			searchInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		});
		expect(onChosen).not.toHaveBeenCalled();
	});

	it('maintains recent emoji LRU capped at 32, skips pinned items, and persists when no update handler is provided', () => {
		const initial = Array.from({ length: 32 }, (_, i) => `e${i}`);
		expect(updatePakkiRecentlyUsedEmojis(initial, 'e0', ['e0'])).toEqual(initial);
		expect(updatePakkiRecentlyUsedEmojis(initial, 'pinned_item', ['pinned_item'])).toEqual(initial);

		const bumped = updatePakkiRecentlyUsedEmojis(initial, 'e10', ['👍']);
		expect(bumped).toHaveLength(32);
		expect(bumped[0]).toBe('e10');
		expect(bumped.filter((x) => x === 'e10')).toHaveLength(1);
		expect(bumped).toContain('e31');

		const added = updatePakkiRecentlyUsedEmojis(initial, 'brand_new', ['👍']);
		expect(added).toHaveLength(32);
		expect(added[0]).toBe('brand_new');
		expect(added).not.toContain('e31');

		setPakkiEmojiPickerRuntime({
			pinnedEmojisForMain: ['👍'],
		});
		const host1 = mount(createElement(PakkiEmojiPicker));

		// Clicking pinned emoji must NOT add to recent
		const pinnedThumb = host1.querySelector('button[data-emoji="👍"]') as HTMLButtonElement;
		act(() => {
			pinnedThumb.click();
		});
		expect(window.localStorage.getItem('pakki:recentlyUsedEmojis')).toBeNull();

		// Expand a unicode category and click non-pinned emoji -> updates recent + persists
		const faceHeader = Array.from(host1.querySelectorAll('section > button[aria-expanded]')).find((hEl) => hEl.textContent?.includes('face')) as HTMLElement;
		act(() => {
			faceHeader.click();
		});
		const firstFaceBtn = faceHeader.parentElement!.querySelector('button[data-emoji]') as HTMLButtonElement;
		const pickedEmoji = firstFaceBtn.dataset.emoji!;
		act(() => {
			firstFaceBtn.click();
		});

		expect(JSON.parse(window.localStorage.getItem('pakki:recentlyUsedEmojis')!)).toEqual([pickedEmoji]);

		// Remount after resetting in-memory runtime -> restores from pakkiStorage
		act(() => {
			resetPakkiEmojiPickerRuntimeForTest();
		});
		const host2 = mount(createElement(PakkiEmojiPicker));
		const recentHeader = Array.from(host2.querySelectorAll('section header')).find((hEl) => hEl.textContent?.includes('Recently used'))!;
		const recentItem = recentHeader.parentElement!.querySelector(`button[data-emoji="${pickedEmoji}"]`);
		expect(recentItem).toBeTruthy();
	});

	it('handles search bar filled state, paste-to-pick, IME composition guard, Escape, focus, and settings navigation', () => {
		const onChosen = vi.fn();
		const onEsc = vi.fn();
		const navigateSpy = vi.fn();
		const pickerRef = createRef<PakkiEmojiPickerHandle>();
		const customEmojis = [makeEmoji({ name: 'blobcat', aliases: [] })];

		const host = mount(createElement(PakkiEmojiPickerProvider, {
			value: {
				customEmojis,
				onNavigateSettings: navigateSpy,
			},
		}, createElement(PakkiEmojiPicker, {
			ref: pickerRef,
			onChosen,
			onEsc,
		})));

		const input = host.querySelector('input[type="search"]') as HTMLInputElement;
		expect(input.getAttribute('autocapitalize')).toBe('off');
		expect(input.hasAttribute('data-prevent-emoji-insert')).toBe(true);
		expect(input.className).not.toContain('filled');
		expect(window.document.activeElement).toBe(input);

		// Typing sets filled class
		act(() => {
			setInputVal(input, 'blob');
		});
		expect(input.className).toContain('filled');

		// IME composition blocks Enter and Escape
		act(() => {
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Process', bubbles: true }));
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }));
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
		});
		expect(onChosen).not.toHaveBeenCalled();
		expect(onEsc).not.toHaveBeenCalled();

		// Normal Enter picks matched emoji
		act(() => {
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		});
		expect(onChosen).toHaveBeenCalledWith(':blobcat:');

		// Reset clears input and filled state
		act(() => {
			pickerRef.current?.reset();
		});
		expect(input.value).toBe('');
		expect(input.className).not.toContain('filled');

		// Paste matching emoji picks immediately and prevents default
		const pasteMatched = new window.Event('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(pasteMatched, 'clipboardData', {
			value: { getData: () => ':blobcat:' },
		});
		act(() => {
			input.dispatchEvent(pasteMatched);
		});
		expect(pasteMatched.defaultPrevented).toBe(true);
		expect(onChosen).toHaveBeenLastCalledWith(':blobcat:');

		// Paste unmatched text does NOT preventDefault
		const pastePlain = new window.Event('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(pastePlain, 'clipboardData', {
			value: { getData: () => 'hello world' },
		});
		act(() => {
			input.dispatchEvent(pastePlain);
		});
		expect(pastePlain.defaultPrevented).toBe(false);

		// Escape emits onEsc
		act(() => {
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		expect(onEsc).toHaveBeenCalledTimes(1);

		// Settings gear tooltip on hover + navigation on click
		vi.useFakeTimers();
		const configBtn = host.querySelector('button[aria-label="Settings"]') as HTMLButtonElement;
		expect(configBtn).toBeTruthy();
		act(() => {
			configBtn.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			vi.advanceTimersByTime(100);
		});
		expect(window.document.body.querySelector('[role="tooltip"]')?.textContent).toContain('Settings');

		act(() => {
			configBtn.click();
		});
		expect(onEsc).toHaveBeenCalledTimes(2);
		expect(navigateSpy).toHaveBeenCalledWith('/settings/emoji-palette');

		// Mobile viewport skips auto-focus
		const { bridge: mobileBridge } = makeBridge({ viewport: 'mobile' });
		const outside = window.document.createElement('button');
		window.document.body.appendChild(outside);
		outside.focus();
		mount(createElement(PakkiHostProvider, { bridge: mobileBridge },
			createElement(PakkiEmojiPicker),
		));
		expect(window.document.activeElement).toBe(outside);
	});

	it('supports choseAndClose false vs true in PakkiEmojiPickerDialog, controllers with pendingShowId guard, and pakkiPickEmoji', async () => {
		vi.useFakeTimers();
		mount(createElement(PakkiOverlayHost));

		const anchorA = window.document.createElement('button');
		const anchorB = window.document.createElement('button');
		window.document.body.append(anchorA, anchorB);

		const onChosenA = vi.fn();
		const onClosedA = vi.fn();
		const onChosenB = vi.fn();
		const onClosedB = vi.fn();

		// Superseding show before close triggers onClosed(true) for previous session
		act(() => {
			pakkiEmojiPicker.show(anchorA, onChosenA, onClosedA);
			pakkiEmojiPicker.show(anchorB, onChosenB, onClosedB);
		});
		expect(onClosedA).toHaveBeenCalledTimes(1);
		expect(onClosedA).toHaveBeenCalledWith(true);

		// choseAndClose: false stays open across multiple picks
		const thumbBtn = window.document.body.querySelector('button[data-emoji="👍"]') as HTMLButtonElement;
		const heartBtn = window.document.body.querySelector('button[data-emoji="❤️"]') as HTMLButtonElement;
		act(() => {
			thumbBtn.click();
			heartBtn.click();
		});
		expect(onChosenA).not.toHaveBeenCalled();
		expect(onChosenB).toHaveBeenNthCalledWith(1, '👍');
		expect(onChosenB).toHaveBeenNthCalledWith(2, '❤️');
		expect(window.document.body.querySelector('input[type="search"]')).toBeTruthy();

		// Escape closes pakkiEmojiPicker with superseded = false
		act(() => {
			(window.document.body.querySelector('input[type="search"]') as HTMLInputElement)
				.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(onClosedB).toHaveBeenCalledWith(false);
		expect(window.document.body.querySelector('input[type="search"]')).toBeNull();

		// Reaction picker uses choseAndClose: true and closes after single pick
		setPakkiEmojiPickerRuntime({
			pinnedEmojisForReaction: ['🎉', '😮'],
		});
		const onReaction = vi.fn();
		const onReactionClosed = vi.fn();
		const onReaction2 = vi.fn();
		const onReactionClosed2 = vi.fn();
		act(() => {
			pakkiReactionPicker.show(anchorA, makeNote(), onReaction, onReactionClosed);
			pakkiReactionPicker.show(anchorB, makeNote(), onReaction2, onReactionClosed2);
		});
		expect(onReactionClosed).toHaveBeenCalledWith(true);

		const partyBtn = window.document.body.querySelector('button[data-emoji="🎉"]') as HTMLButtonElement;
		expect(partyBtn).toBeTruthy();
		act(() => {
			partyBtn.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(onReaction2).toHaveBeenCalledWith('🎉');
		expect(onReactionClosed2).toHaveBeenCalledWith(false);
		expect(window.document.body.querySelector('button[data-emoji="🎉"]')).toBeNull();

		// pakkiPickEmoji resolves Promise<string> and disposes overlay on closed
		let pickedPromise!: Promise<string>;
		act(() => {
			pickedPromise = pakkiPickEmoji(anchorB, { showPinned: true });
		});
		const wowBtn = window.document.body.querySelector('button[data-emoji="😮"]') as HTMLButtonElement;
		act(() => {
			wowBtn.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await expect(pickedPromise).resolves.toBe('😮');
		expect(window.document.body.querySelector('input[type="search"]')).toBeNull();

		// Desktop still honors an explicit drawer preference.
		setPakkiEmojiPickerRuntime({ emojiPickerStyle: 'drawer' });
		mount(createElement(PakkiEmojiPickerDialog, {
			anchorElement: anchorA,
		}));
		const drawerModal = window.document.body.querySelector('[data-pakki-modal-type="drawer"]');
		expect(drawerModal).toBeTruthy();
		expect(drawerModal?.innerHTML).toContain('drawer');
		expect(drawerModal?.innerHTML).toContain('asDrawer');
		expect(DEFAULT_EMOJIS.length).toBe(10);
	});

	it('anchors mobile editor emoji even with a saved drawer style, resizing for a short keyboard viewport', () => {
		const viewport = Object.assign(new window.EventTarget(), { width: 300, height: 520, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		mountPickerHost('mobile');
		setPakkiEmojiPickerRuntime({ emojiPickerStyle: 'drawer', menuStyle: 'drawer', emojiPickerWidth: 5, emojiPickerScale: 5 });
		const anchor = window.document.body.appendChild(window.document.createElement('button'));
		vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(255, 460, 36, 36));
		const onChosen = vi.fn();
		act(() => pakkiEmojiPicker.show(anchor, onChosen));
		const popup = window.document.querySelector<HTMLElement>('[data-pakki-modal-type="popup"]')!;
		const search = popup.querySelector<HTMLInputElement>('input[type="search"]')!;
		expect(window.document.activeElement).not.toBe(search);
		expect(window.document.querySelector('[data-pakki-modal-type="drawer"]')).toBeNull();
		act(() => {
			viewport.height = 192;
			viewport.dispatchEvent(new window.Event('resize'));
		});
		const height = parseFloat(search.parentElement!.style.maxHeight);
		expect(height).toBeGreaterThan(0);
		expect(height).toBeLessThanOrEqual(viewport.height);
		act(() => popup.querySelector<HTMLButtonElement>('button[data-emoji="👍"]')!.click());
		expect(onChosen).toHaveBeenCalledWith('👍');
		expect(search.isConnected).toBe(true);
	});

	it('lifts the mobile note and commits only the first reaction after restoring it', () => {
		vi.useFakeTimers();
		mountPickerHost('mobile', true);
		const { origin, trigger } = makeReactionOrigin();
		trigger.focus();
		const chosen = vi.fn((_reaction: string) => {
			expect(origin.style.opacity).toBe('');
			expect(window.document.activeElement).toBe(trigger);
		});
		const closed = vi.fn();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), chosen, closed));
		const panel = window.document.querySelector<HTMLElement>('[data-pakki-drawer-panel][role="dialog"]')!;
		expect(window.document.activeElement).toBe(panel);
		expect(Number(panel.style.opacity)).toBe(0);
		expect(panel.querySelector('input')).toBeNull();
		act(() => { vi.advanceTimersToNextFrame(); });
		expect(panel.querySelector('input')).toBeTruthy();
		act(() => { vi.advanceTimersByTime(600); });
		expect(panel.getAttribute('aria-modal')).toBe('true');
		expect(window.document.activeElement).toBe(panel);
		expect(window.document.querySelector('[data-pakki-drawer-floating-card]')?.textContent).toContain('React');
		expect(origin.style.opacity).toBe('0');
		expect(window.document.body.style.overflow).toBe('hidden');
		act(() => {
			panel.querySelector<HTMLButtonElement>('[data-emoji="🎉"]')!.click();
			panel.querySelector<HTMLButtonElement>('[data-emoji="😮"]')!.click();
		});
		expect(chosen).not.toHaveBeenCalled();
		expect(origin.style.opacity).toBe('0');
		act(() => { vi.advanceTimersByTime(420); });
		expect(chosen).toHaveBeenCalledExactlyOnceWith('🎉');
		expect(closed).toHaveBeenCalledExactlyOnceWith(false);
		expect(window.document.body.style.overflow).toBe('');
		expect(panel.isConnected).toBe(false);
	});

	it('cancels the pending reaction grid when dismissed before the first frame', () => {
		vi.useFakeTimers();
		mountPickerHost('mobile', true);
		const { trigger } = makeReactionOrigin();
		trigger.focus();
		const chosen = vi.fn();
		const closed = vi.fn();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), chosen, closed));
		const panel = window.document.querySelector<HTMLElement>('[data-pakki-drawer-panel]')!;
		act(() => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); });
		act(() => { vi.advanceTimersByTime(600); });
		expect(panel.querySelector('input')).toBeNull();
		expect(panel.isConnected).toBe(false);
		expect(window.document.activeElement).toBe(trigger);
		expect(chosen).not.toHaveBeenCalled();
		expect(closed).toHaveBeenCalledExactlyOnceWith(false);
	});

	it.each(['touch', 'tab', 'focus'])('protects the covered timeline and restores the trigger after %s', (action) => {
		mountPickerHost('mobile');
		const app = window.document.body.appendChild(window.document.createElement('div'));
		app.id = 'misskey_app';
		const { origin, trigger } = makeReactionOrigin();
		app.appendChild(origin);
		const background = app.appendChild(window.document.createElement('button'));
		const activate = vi.fn();
		background.addEventListener('click', activate);
		trigger.focus();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), vi.fn()));
		const panel = window.document.querySelector<HTMLElement>('[data-pakki-drawer-panel]')!;
		expect(window.document.activeElement).toBe(panel);
		expect(app.getAttribute('aria-hidden')).toBe('true');
		expect(app.inert).toBe(false);
		background.click();
		expect(activate).not.toHaveBeenCalled();
		if (action === 'tab') panel.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
		if (action === 'focus') background.focus();
		expect(app.inert).toBe(action !== 'touch');
		expect(panel.contains(window.document.activeElement)).toBe(true);
		act(() => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })); });
		expect(app.hasAttribute('aria-hidden')).toBe(false);
		expect(app.inert).toBe(false);
		expect(window.document.activeElement).toBe(trigger);
		background.click();
		expect(activate).toHaveBeenCalledOnce();
	});

	it('keeps a pending reaction when another picker supersedes an exiting drawer', () => {
		vi.useFakeTimers();
		mountPickerHost('mobile', true);
		const first = makeReactionOrigin();
		const next = makeReactionOrigin();
		const chosen = vi.fn();
		const closed = vi.fn();
		act(() => pakkiReactionPicker.show(first.trigger, makeNote(), chosen, closed));
		act(() => { vi.advanceTimersByTime(600); });
		act(() => { window.document.querySelector<HTMLButtonElement>('[data-emoji="🎉"]')!.click(); });
		expect(chosen).not.toHaveBeenCalled();
		act(() => pakkiReactionPicker.show(next.trigger, makeNote({ id: 'note-2' })));
		expect(closed).toHaveBeenCalledExactlyOnceWith(true);
		expect(first.origin.style.opacity).toBe('');
		expect(next.origin.style.opacity).toBe('0');
		expect(chosen).toHaveBeenCalledExactlyOnceWith('🎉');
		act(() => { vi.advanceTimersByTime(600); });
		expect(chosen).toHaveBeenCalledOnce();
	});

	it('preserves search on soft keyboard resize, handles IME and restores focus without motion', () => {
		vi.useFakeTimers();
		const viewport = Object.assign(new window.EventTarget(), { height: 790, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		mountPickerHost('mobile');
		const { origin, trigger } = makeReactionOrigin();
		const chosen = vi.fn();
		const closed = vi.fn();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), chosen, closed));
		const panel = window.document.querySelector<HTMLElement>('[data-pakki-drawer-panel]')!;
		const initialHeight = parseFloat(panel.style.height);
		const input = panel.querySelector('input')!;
		act(() => {
			input.focus();
			setInputVal(input, 'smile');
			input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
			viewport.height = 400;
			viewport.offsetTop = 50;
			viewport.dispatchEvent(new window.Event('resize'));
			vi.advanceTimersByTime(32);
		});
		expect(closed).not.toHaveBeenCalled();
		expect(input.value).toBe('smile');
		expect(parseFloat(panel.style.height)).toBeLessThan(initialHeight);
		act(() => { input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
		expect(origin.style.opacity).toBe('');
		expect(window.document.activeElement).toBe(trigger);
		expect(closed).toHaveBeenCalledExactlyOnceWith(false);
		expect(chosen).not.toHaveBeenCalled();
	});

	it('dismisses instead of collapsing to a zero-sized note after the timeline unmounts it', () => {
		vi.useFakeTimers();
		mountPickerHost('mobile');
		const { origin, trigger } = makeReactionOrigin();
		const chosen = vi.fn();
		const closed = vi.fn();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), chosen, closed));
		act(() => {
			origin.remove();
			window.dispatchEvent(new window.Event('resize'));
			vi.advanceTimersByTime(35);
		});
		expect(closed).toHaveBeenCalledExactlyOnceWith(false);
		expect(chosen).not.toHaveBeenCalled();
		expect(window.document.body.style.overflow).toBe('');
	});

	it('swallows the outside tap on dismissal and leaves the editor picker independent', () => {
		vi.useFakeTimers();
		mountPickerHost('mobile');
		const { origin, trigger } = makeReactionOrigin();
		const clicked = vi.fn();
		trigger.addEventListener('click', clicked);
		act(() => pakkiReactionPicker.show(trigger, makeNote()));
		act(() => {
			window.document.querySelector('[data-pakki-drawer-backdrop]')!
				.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
		});
		trigger.click();
		expect(clicked).not.toHaveBeenCalled();
		expect(origin.style.opacity).toBe('');
		act(() => { vi.advanceTimersByTime(400); });
		trigger.click();
		expect(clicked).toHaveBeenCalledOnce();
		act(() => pakkiEmojiPicker.show(trigger));
		expect(window.document.querySelector('[data-pakki-drawer-panel]')).toBeNull();
		expect(window.document.querySelector('[data-pakki-modal-type] input[type=search]')).toBeTruthy();
	});

	it('can close a mobile reaction drawer through the labeled bottom handle', () => {
		mountPickerHost('mobile');
		const { origin, trigger } = makeReactionOrigin();
		const chosen = vi.fn();
		const closed = vi.fn();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), chosen, closed));
		const dismiss = window.document.querySelector<HTMLButtonElement>('[role=dialog] button[aria-label="Close"]')!;
		act(() => { dismiss.click(); });
		expect(closed).toHaveBeenCalledExactlyOnceWith(false);
		expect(chosen).not.toHaveBeenCalled();
		expect(origin.style.opacity).toBe('');
		expect(window.document.activeElement).toBe(trigger);
	});

	it('offers default reactions on a fresh mobile account without treating them as pinned', () => {
		mountPickerHost('mobile');
		const onUpdateRecentlyUsedEmojis = vi.fn();
		setPakkiEmojiPickerRuntime({ pinnedEmojisForReaction: [], recentlyUsedEmojis: [], onUpdateRecentlyUsedEmojis });
		const { trigger } = makeReactionOrigin();
		const chosen = vi.fn();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), chosen));
		const choices = window.document.querySelectorAll<HTMLButtonElement>('[data-pakki-drawer-panel] button[data-emoji]');
		expect(Array.from(choices, button => button.dataset.emoji)).toEqual(DEFAULT_EMOJIS);
		act(() => {
			choices[0].click();
			choices[1].click();
		});
		expect(chosen).toHaveBeenCalledExactlyOnceWith(DEFAULT_EMOJIS[0]);
		expect(onUpdateRecentlyUsedEmojis).toHaveBeenCalledExactlyOnceWith([DEFAULT_EMOJIS[0]]);
	});

	it('returns the desktop popup to its anchor before letting the note replace that button', () => {
		vi.useFakeTimers();
		mountPickerHost('desktop', true);
		const { origin, trigger } = makeReactionOrigin();
		const chosen = vi.fn((_emoji: string) => {
			expect(window.document.activeElement).toBe(trigger);
			trigger.remove();
		});
		const closed = vi.fn();
		act(() => pakkiReactionPicker.show(trigger, makeNote(), chosen, closed));
		act(() => { vi.advanceTimersByTime(500); });
		expect(origin.style.opacity).toBe('');
		expect(window.document.querySelector('[data-pakki-drawer-panel]')).toBeNull();
		expect(window.document.querySelector('[data-pakki-modal-type] input[type=search]')).toBeTruthy();
		act(() => {
			window.document.querySelector<HTMLButtonElement>('[data-emoji="🎉"]')!.click();
			window.document.querySelector<HTMLButtonElement>('[data-emoji="😮"]')!.click();
		});
		expect(chosen).not.toHaveBeenCalled();
		expect(trigger.isConnected).toBe(true);
		act(() => { vi.advanceTimersByTime(500); });
		expect(chosen).toHaveBeenCalledExactlyOnceWith('🎉');
		expect(closed).toHaveBeenCalledExactlyOnceWith(false);
		expect(trigger.isConnected).toBe(false);
	});

	it('renders PakkiRippleEffect, PakkiReactionEffect, PakkiReactionTooltip, and PakkiReactionIcon withTooltip', async () => {
		vi.useFakeTimers();

		// 1. PakkiRippleEffect (12 particles + 1100ms timer + picker click trigger when animated)
		const onRippleEnd = vi.fn();
		const rippleHost = mount(createElement(PakkiRippleEffect, {
			x: 100,
			y: 200,
			onEnd: onRippleEnd,
		}));
		const rippleBox = rippleHost.firstElementChild as HTMLElement;
		expect(rippleBox.style.left).toBe('36px');
		expect(rippleBox.style.top).toBe('136px');
		expect(Number(rippleBox.style.zIndex)).toBeGreaterThanOrEqual(3_000_000);
		expect(rippleHost.querySelectorAll('g > circle')).toHaveLength(12);

		act(() => {
			vi.advanceTimersByTime(1100);
		});
		expect(onRippleEnd).toHaveBeenCalledTimes(1);

		// Helper play functions with PakkiOverlayHost
		mount(createElement(PakkiOverlayHost));
		act(() => {
			pakkiPlayRippleEffect(80, 90, false);
		});
		expect(window.document.body.querySelectorAll('svg[viewBox="0 0 128 128"]').length).toBeGreaterThanOrEqual(2);
		act(() => {
			vi.advanceTimersByTime(1100);
		});

		// 2. PakkiReactionEffect WAAPI path + timer fallback when WAAPI unavailable
		const onReactionEffectEnd = vi.fn();
		const effectHost = mount(createElement(PakkiReactionEffect, {
			reaction: '🎉',
			x: 150,
			y: 250,
			onEnd: onReactionEffectEnd,
		}));
		const effectBox = effectHost.firstElementChild as HTMLElement;
		expect(effectBox.style.left).toBe('86px');
		expect(effectBox.style.top).toBe('186px');
		expect(Number(effectBox.style.zIndex)).toBeGreaterThanOrEqual(2_000_000);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1100);
		});
		expect(onReactionEffectEnd).toHaveBeenCalledTimes(1);

		const onFallbackEnd = vi.fn();
		const origAnimate = window.HTMLElement.prototype.animate;
		Object.defineProperty(window.HTMLElement.prototype, 'animate', {
			configurable: true,
			value: undefined,
		});
		mount(createElement(PakkiReactionEffect, {
			reaction: '🔥',
			x: 120,
			y: 120,
			onEnd: onFallbackEnd,
		}));
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(onFallbackEnd).toHaveBeenCalledTimes(1);
		Object.defineProperty(window.HTMLElement.prototype, 'animate', {
			configurable: true,
			value: origAnimate,
		});

		let resolveAnim!: () => void;
		const animSpy = vi.spyOn(window.HTMLElement.prototype, 'animate').mockImplementation(() => ({
			finished: new Promise<void>((res) => { resolveAnim = res; }),
			cancel: vi.fn(),
		}) as unknown as Animation);
		act(() => {
			pakkiPlayReactionEffect('❤️', 100, 100);
		});
		expect(animSpy).toHaveBeenCalledTimes(2);
		await act(async () => {
			resolveAnim();
			await Promise.resolve();
		});
		animSpy.mockRestore();

		// 3. PakkiReactionTooltip strips @. in label
		const tipAnchor = window.document.createElement('span');
		window.document.body.appendChild(tipAnchor);
		mount(createElement(PakkiReactionTooltip, {
			showing: true,
			reaction: ':blobcat@.:',
			emojiUrl: TINY_IMG_DATA,
			anchorElement: tipAnchor,
		}));
		const standaloneTip = window.document.body.querySelector('[role="tooltip"]') as HTMLElement;
		expect(standaloneTip.style.maxWidth).toBe('340px');
		expect(standaloneTip.textContent).toBe(':blobcat:');

		// Clicking an emoji inside PakkiEmojiPicker with animation: true plays PakkiRippleEffect
		act(() => {
			setPakkiEmojiPickerRuntime({ animation: true, pinnedEmojisForMain: ['👍'] });
		});
		const pickerHost = mount(createElement(PakkiEmojiPicker));
		const pickerThumb = pickerHost.querySelector('button[data-emoji="👍"]') as HTMLButtonElement;
		act(() => {
			pickerThumb.click();
		});
		expect(window.document.body.querySelectorAll('svg[viewBox="0 0 128 128"]').length).toBeGreaterThanOrEqual(1);
		act(() => {
			vi.advanceTimersByTime(1100);
		});

		// 4. PakkiReactionIcon without vs with withTooltip
		const iconHost = mount(createElement(PakkiMfmProvider, {
			value: {
				getLocalCustomEmojiUrl: () => TINY_IMG_DATA,
			},
		}, createElement('div', null,
			createElement(PakkiReactionIcon, { reaction: ':plain:' }),
			createElement(PakkiReactionIcon, { reaction: ':blobcat:', withTooltip: true }),
			createElement(PakkiReactionIcon, { reaction: ':fox@remote.example:', emojiUrl: TINY_IMG_DATA, withTooltip: true }),
		)));

		const imgs = Array.from(iconHost.querySelectorAll('img'));
		expect(imgs).toHaveLength(3);
		const hoverTarget = imgs[1]!;
		const remoteTarget = imgs[2]!;

		// Before 300ms delay -> tooltip not open yet
		act(() => {
			hoverTarget.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			vi.advanceTimersByTime(299);
		});
		expect(window.document.body.querySelectorAll('[role="tooltip"]')).toHaveLength(1);

		// At 300ms -> tooltip mounts with normalized :blobcat@.: rendered cleanly as :blobcat:
		act(() => {
			vi.advanceTimersByTime(1);
		});
		const tips = Array.from(window.document.body.querySelectorAll('[role="tooltip"]'));
		expect(tips).toHaveLength(2);
		expect(tips[1]!.textContent).toBe(':blobcat:');

		// Leaving hides & disposes tooltip
		act(() => {
			hoverTarget.dispatchEvent(new window.MouseEvent('mouseleave', { bubbles: true }));
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.body.querySelectorAll('[role="tooltip"]')).toHaveLength(1);

		// Touchstart/touchend works and preserves remote host in tooltip
		act(() => {
			remoteTarget.dispatchEvent(new window.Event('touchstart', { bubbles: true }));
			vi.advanceTimersByTime(300);
		});
		const touchTips = Array.from(window.document.body.querySelectorAll('[role="tooltip"]'));
		expect(touchTips).toHaveLength(2);
		expect(touchTips[1]!.textContent).toBe(':fox@remote.example:');
		act(() => {
			remoteTarget.dispatchEvent(new window.Event('touchend', { bubbles: true }));
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.body.querySelectorAll('[role="tooltip"]')).toHaveLength(1);

		// Detached anchor triggers 1000ms auto-hide interval cleanup
		act(() => {
			hoverTarget.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			vi.advanceTimersByTime(300);
		});
		expect(window.document.body.querySelectorAll('[role="tooltip"]')).toHaveLength(2);
		hoverTarget.remove();
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.body.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
	});

	it('clears autoHidingTimer interval when PakkiReactionIcon is clicked while tooltip is open', () => {
		vi.useFakeTimers();
		const iconHost = mount(createElement(PakkiMfmProvider, {
			value: {
				getLocalCustomEmojiUrl: () => TINY_IMG_DATA,
			},
		}, createElement(PakkiReactionIcon, { reaction: ':blobcat:', withTooltip: true })));

		const iconEl = iconHost.querySelector('img') as HTMLElement;
		expect(iconEl).not.toBeNull();

		const setIntervalSpy = vi.spyOn(window, 'setInterval');
		const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
		act(() => {
			iconEl.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			vi.advanceTimersByTime(300);
		});
		const createdIntervalId = setIntervalSpy.mock.results.at(-1)?.value as number | undefined;
		expect(createdIntervalId).toBeDefined();

		act(() => {
			iconEl.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
		});
		expect(clearIntervalSpy).toHaveBeenCalledWith(createdIntervalId);
	});

	it('renders opaque sticky section header backgrounds matching section depth without backdrop-filter overlap', () => {
		setPakkiEmojiPickerRuntime({
			customEmojis: [
				makeEmoji({ name: 'alpha', category: 'Group/Sub' }),
				makeEmoji({ name: 'beta', category: 'Group' }),
			],
		});
		const host = mount(createElement(PakkiEmojiPicker, { showPinned: false }));

		const topButton = Array.from(host.querySelectorAll<HTMLButtonElement>('section > button[aria-expanded]'))
			.find((btn) => btn.textContent?.includes('Group'));
		expect(topButton).toBeDefined();
		expect(topButton!.style.backgroundColor).toBe('var(--MI_THEME-panel)');

		act(() => {
			topButton!.click();
		});
		const childButton = Array.from(host.querySelectorAll<HTMLButtonElement>('section > button[aria-expanded]'))
			.find((btn) => btn.textContent?.includes('Sub'));
		expect(childButton).toBeDefined();
		expect(childButton!.style.backgroundColor).toBe('var(--MI_THEME-bg)');
	});

	it('renders non-text horizontal random strip above recently used, appends infinitely on right scroll while keeping history, resets on reopen, and respects emojiPickerShowRandom toggle', () => {
		resetKnownLoadedEmojiUrlsForTest();
		const pool = Array.from({ length: 12 }, (_, idx) => makeEmoji({ name: `rand_${idx}`, url: `https://cdn.example/rand_${idx}.png` }));
		const onChosen = vi.fn();
		const pickerRef = createRef<PakkiEmojiPickerHandle>();

		setPakkiEmojiPickerRuntime({
			customEmojis: [
				...pool,
				makeEmoji({ name: 'nsfw_hidden', isSensitive: true }),
				makeEmoji({ name: 'muted_hidden' }),
			],
			mutingEmojis: [':muted_hidden:'],
			recentlyUsedEmojis: ['😀'],
		});

		const host = mount(createElement(PakkiEmojiPicker, {
			ref: pickerRef,
			showPinned: false,
			onChosen,
		}));

		const sections = Array.from(host.querySelectorAll('section')).filter((sec) => sec.children.length > 0);
		expect(sections.length).toBeGreaterThanOrEqual(2);
		const randomSection = sections[0]!;
		const recentSection = sections[1]!;
		expect(randomSection.getAttribute('aria-label')).toBe('Show random emojis');
		expect(randomSection.querySelector('header')).toBeNull();
		expect(randomSection.querySelector('.ti-dice-5')).not.toBeNull();
		expect(recentSection.querySelector('header')?.textContent).toContain('Recently used');

		const track = randomSection.querySelector<HTMLDivElement>('[style*="--fade-left"]')!;
		expect(track).not.toBeNull();

		const initialButtons = Array.from(track.querySelectorAll<HTMLButtonElement>('button[data-emoji]'));
		expect(initialButtons).toHaveLength(24);
		const initialKeys = initialButtons.map((b) => b.dataset.emoji);
		expect(initialKeys).not.toContain(':nsfw_hidden:');
		expect(initialKeys).not.toContain(':muted_hidden:');

		const firstImg = initialButtons[0]!.querySelector('img')!;
		const peekImg = initialButtons[8]!.querySelector('img')!;
		const tenthBtn = initialButtons[10]!;
		const tenthImg = tenthBtn.querySelector('img')!;
		expect(firstImg.getAttribute('loading')).toBe('eager');
		expect(firstImg.getAttribute('fetchpriority')).toBeNull();
		expect(peekImg.getAttribute('loading')).toBe('eager');
		expect(peekImg.getAttribute('fetchpriority')).toBe('low');
		expect(tenthImg.getAttribute('loading')).toBe('eager');
		expect(tenthImg.getAttribute('fetchpriority')).toBe('low');
		expect(tenthBtn.querySelector('[data-deferred-emoji="true"]')).toBeNull();

		Object.defineProperty(track, 'clientWidth', { configurable: true, value: 240 });
		Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 1440 });
		track.scrollLeft = 600;

		const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
			cb(16);
			return 1;
		});

		act(() => {
			track.dispatchEvent(new window.Event('scroll'));
		});

		const expandedButtons = Array.from(track.querySelectorAll<HTMLButtonElement>('button[data-emoji]'));
		expect(expandedButtons.length).toBeGreaterThan(0);
		expect(expandedButtons.length).toBeLessThanOrEqual(36);
		expect(expandedButtons[0]!.querySelector('img')).not.toBeNull();
		expect(track.querySelectorAll('div[aria-hidden="true"]').length).toBeGreaterThanOrEqual(1);
		expect(track.style.getPropertyValue('--fade-left')).toBe('30px');

		const pickedKey = expandedButtons[0]!.dataset.emoji;
		act(() => {
			expandedButtons[0]!.click();
		});
		expect(onChosen).toHaveBeenCalledWith(pickedKey);

		act(() => {
			pickerRef.current!.reset();
		});
		expect(track.scrollLeft).toBe(0);
		expect(track.style.getPropertyValue('--fade-left')).toBe('0px');
		expect(track.querySelectorAll('button[data-emoji]')).toHaveLength(15);

		act(() => {
			setPakkiEmojiPickerRuntime({ emojiPickerShowRandom: false });
		});
		expect(host.querySelector('section[aria-label="Show random emojis"]')).toBeNull();

		rafSpy.mockRestore();
	});

	it('virtualizes a 600-emoji category, defers cold images during fast scroll, aborts unloaded imgs, and culls offscreen headers', () => {
		vi.useFakeTimers();
		resetKnownLoadedEmojiUrlsForTest();
		const warmUrl = 'https://cdn.example/warm_0.webp';
		markEmojiImageLoaded(warmUrl);

		const observedHeaders: Element[] = [];
		let ioCallback: IntersectionObserverCallback | null = null;
		class MockIO {
			constructor(cb: IntersectionObserverCallback) {
				ioCallback = cb;
			}
			observe(el: Element) {
				observedHeaders.push(el);
			}
			unobserve() {}
			disconnect() {}
		}
		vi.stubGlobal('IntersectionObserver', MockIO);

		const origClientHeight = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'clientHeight');
		const origGetRect = window.Element.prototype.getBoundingClientRect;
		Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', {
			configurable: true,
			get() {
				if ((this as HTMLElement).getAttribute('tabindex') === '-1') return 300;
				return origClientHeight?.get ? origClientHeight.get.call(this) : 0;
			},
		});
		window.Element.prototype.getBoundingClientRect = function mockRect(this: Element) {
			const el = this as HTMLElement;
			if (el.tagName === 'DIV' && el.getAttribute('tabindex') === '-1') {
				return { top: 0, bottom: 300, left: 0, right: 320, width: 320, height: 300, x: 0, y: 0, toJSON: () => {} };
			}
			if (el.tagName === 'BUTTON' && el.getAttribute('aria-expanded') != null) {
				if (el.textContent?.includes('FarCat')) {
					return { top: 900, bottom: 928, left: 0, right: 320, width: 320, height: 28, x: 0, y: 900, toJSON: () => {} };
				}
				return { top: 20, bottom: 48, left: 0, right: 320, width: 320, height: 28, x: 0, y: 20, toJSON: () => {} };
			}
			return origGetRect.call(this);
		};

		const bigEmojis = Array.from({ length: 600 }, (_, i) => makeEmoji({
			name: `big_${i}`,
			category: 'Huge',
			url: i === 0 ? warmUrl : `https://cdn.example/big_${i}.gif`,
		}));
		const secondEmojis = [makeEmoji({
			name: 'far_cat_first',
			category: 'FarCat',
			url: 'https://cdn.example/far_cat_first.gif',
		})];

		const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
			cb(16);
			return 1;
		});

		try {
			const host = mount(createElement(PakkiEmojiPickerProvider, {
				value: {
					customEmojis: [...bigEmojis, ...secondEmojis],
					emojiPickerShowRandom: false,
				},
			}, createElement(PakkiEmojiPicker, { showPinned: false })));

			const scroller = host.querySelector<HTMLDivElement>('div[tabindex="-1"]')!;
			expect(scroller).toBeTruthy();

			const headers = Array.from(host.querySelectorAll<HTMLButtonElement>('section > button[aria-expanded]'));
			const hugeHeader = headers.find((hEl) => hEl.textContent?.includes('Huge'))!;
			const farHeader = headers.find((hEl) => hEl.textContent?.includes('FarCat'))!;
			expect(farHeader.querySelector('img')).toBeNull();
			expect(farHeader.querySelector('span[aria-hidden="true"]')).not.toBeNull();
			expect(observedHeaders).toContain(farHeader);

			act(() => {
				ioCallback!([{ isIntersecting: true, target: farHeader } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
			});
			expect(farHeader.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/far_cat_first.gif');

			act(() => {
				hugeHeader.click();
			});
			const mountedButtons = host.querySelectorAll('button[data-emoji]');
			expect(mountedButtons.length).toBeGreaterThan(0);
			expect(mountedButtons.length).toBeLessThan(100);

			act(() => {
				scroller.scrollTop = 0;
				scroller.dispatchEvent(new window.Event('scroll'));
				vi.advanceTimersByTime(10);
				scroller.scrollTop = 400;
				scroller.dispatchEvent(new window.Event('scroll'));
			});
			const warmBtn = host.querySelector('button[data-emoji=":big_0:"]')!;
			const coldBtn = host.querySelector('button[data-emoji=":big_1:"]')!;
			expect(warmBtn.querySelector('img')?.getAttribute('src')).toBe(warmUrl);
			expect(coldBtn.querySelector('img')).toBeNull();
			expect(coldBtn.querySelector('[data-deferred-emoji="true"]')).not.toBeNull();

			act(() => {
				vi.advanceTimersByTime(80);
			});
			expect(coldBtn.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/big_1.gif');

			const abortContainer = window.document.createElement('div');
			window.document.body.appendChild(abortContainer);
			const abortRoot = createRoot(abortContainer);
			act(() => {
				abortRoot.render(createElement(PakkiCustomEmoji, {
					name: 'unloaded_test',
					url: 'https://cdn.example/unloaded.gif',
					cancelOnUnmount: true,
				}));
			});
			const unloadedImg = abortContainer.querySelector('img')!;
			expect(unloadedImg.getAttribute('src')).toBe('https://cdn.example/unloaded.gif');
			act(() => {
				abortRoot.unmount();
			});
			expect(unloadedImg.getAttribute('src') || '').toBe('');
			abortContainer.remove();
		} finally {
			if (origClientHeight) {
				Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', origClientHeight);
			}
			window.Element.prototype.getBoundingClientRect = origGetRect;
			rafSpy.mockRestore();
			vi.unstubAllGlobals();
			vi.useRealTimers();
			resetKnownLoadedEmojiUrlsForTest();
		}
	});

	it('progressively reveals custom categories beyond 16 and lazily enforces reaction permissions', () => {
		const rafCallbacks: FrameRequestCallback[] = [];
		const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
			rafCallbacks.push(cb);
			return rafCallbacks.length;
		});
		const cancelRafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

		const categories = Array.from({ length: 22 }, (_, i) => `ProgCat${i}`);
		const customEmojis = categories.map((cat, i) => makeEmoji({
			name: `prog_${i}`,
			category: cat,
			localOnly: i === 0,
		}));
		const remoteNote = {
			id: 'rn-1',
			userId: 'u-remote',
			user: { id: 'u-remote', username: 'bob', host: 'remote.example' },
			createdAt: '2026-01-01T00:00:00.000Z',
			reactions: {},
			reactionEmojis: {},
			localOnly: false,
		} as unknown as Misskey.entities.Note;

		try {
			const host = mount(createElement(PakkiEmojiPickerProvider, {
				value: {
					customEmojis,
					emojiPickerShowRandom: false,
					currentUser: { id: 'me', username: 'alice', host: null } as Misskey.entities.MeDetailed,
				},
			}, createElement(PakkiEmojiPicker, {
				showPinned: false,
				asReactionPicker: true,
				targetNote: remoteNote,
			})));

			const countProgHeaders = () => Array.from(host.querySelectorAll('section > button[aria-expanded]'))
				.filter((el) => el.textContent?.includes('ProgCat')).length;

			expect(countProgHeaders()).toBe(16);
			expect(rafCallbacks.length).toBeGreaterThan(0);

			act(() => {
				for (const cb of rafCallbacks.splice(0)) cb(16);
			});
			expect(countProgHeaders()).toBe(22);

			const restrictedHeader = Array.from(host.querySelectorAll('section > button[aria-expanded]'))
				.find((el) => el.textContent?.includes('ProgCat0')) as HTMLButtonElement;
			act(() => {
				restrictedHeader.click();
			});
			const restrictedBtn = restrictedHeader.parentElement!.querySelector('button[data-emoji=":prog_0:"]') as HTMLButtonElement;
			expect(restrictedBtn.disabled).toBe(true);
		} finally {
			rafSpy.mockRestore();
			cancelRafSpy.mockRestore();
		}
	});
});
