/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import * as apiModule from '@/core/api.js';
import { applyNoteUpdatedEvent } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { closeDialog, getOverlaySnapshot } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { PAKKI_LOCKED_KEYS, isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { DEFAULT_PREFS } from '@/core/pref-defaults.js';
import { commitPref, getPref, getStoreVal, setStoreVal } from '@/core/preferences.js';
import { setInstance } from '@/core/session.js';
import {
	applyFontSize,
	applyPakkiDocumentState,
	getFontSize,
	hydrateFontSize,
} from '@/core/theme.js';
import { NoteDetailView } from '@/views/NoteDetailView.js';
import { NotificationsView } from '@/views/NotificationsView.js';
import { transformEmbedPlayerUrl } from '@/note/UrlPreviewCard.js';
import { SearchView } from '@/views/SearchView.js';
import { GeneralSection } from '@/views/settings/GeneralSection.js';
import { PariPlusSection } from '@/views/settings/PariPlusSection.js';
import { SETTINGS_REGISTRY, resolveSettingsRoute } from '@/views/settings/registry.js';
import { SectionRouter } from '@/views/settings/SectionRouter.js';
import { ThemeSection } from '@/views/settings/ThemeSection.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountElement(node: React.ReactElement) {
	const host = window.document.createElement('div');
	window.document.body.appendChild(host);
	const root = createRoot(host);
	act(() => {
		root.render(node);
	});
	return {
		host,
		unmount: () => {
			act(() => root.unmount());
			host.remove();
		},
	};
}

afterEach(() => {
	while (getOverlaySnapshot().modals.dialog != null) {
		act(() => closeDialog(false));
	}
	window.localStorage.removeItem('fontSize');
	for (const cls of Array.from(window.document.documentElement.classList)) {
		if (cls.startsWith('f-') || cls === 'forceSelectableAll') {
			window.document.documentElement.classList.remove(cls);
		}
	}
	window.document.documentElement.style.removeProperty('--MI-blur');
	window.document.documentElement.style.removeProperty('--MI-modalBgFilter');
	window.document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('Pakki Hybrid .33 settings & view parity', () => {
	test('applyFontSize / getFontSize / hydrateFontSize clamp 0..10, persist localStorage.fontSize, and replace html f-* classes', () => {
		window.localStorage.removeItem('fontSize');
		expect(getFontSize()).toBe(1);

		window.localStorage.setItem('fontSize', '');
		expect(getFontSize()).toBe(1);

		window.localStorage.setItem('fontSize', 'not-a-number');
		expect(getFontSize()).toBe(1);

		window.document.documentElement.classList.add('f-9', 'f-legacy', 'unrelated-keep');
		expect(applyFontSize(4)).toBe(4);
		expect(window.localStorage.getItem('fontSize')).toBe('4');
		expect(getFontSize()).toBe(4);
		expect(window.document.documentElement.classList.contains('f-4')).toBe(true);
		expect(window.document.documentElement.classList.contains('f-9')).toBe(false);
		expect(window.document.documentElement.classList.contains('f-legacy')).toBe(false);
		expect(window.document.documentElement.classList.contains('unrelated-keep')).toBe(true);

		expect(applyFontSize(-5)).toBe(0);
		expect(window.localStorage.getItem('fontSize')).toBe('0');
		expect(window.document.documentElement.classList.contains('f-0')).toBe(true);
		expect(window.document.documentElement.classList.contains('f-4')).toBe(false);

		expect(applyFontSize(99)).toBe(10);
		expect(window.localStorage.getItem('fontSize')).toBe('10');
		expect(window.document.documentElement.classList.contains('f-10')).toBe(true);
		expect(window.document.documentElement.classList.contains('f-0')).toBe(false);

		window.localStorage.setItem('fontSize', '7');
		expect(hydrateFontSize()).toBe(7);
		expect(window.document.documentElement.classList.contains('f-7')).toBe(true);
		expect(window.document.documentElement.classList.contains('f-10')).toBe(false);

		window.document.documentElement.classList.remove('unrelated-keep');
	});

	test('applyPakkiDocumentState syncs useBlurEffect, useBlurEffectForModal, and makeEveryTextElementsSelectable side effects', () => {
		commitPref('useBlurEffect', false);
		commitPref('useBlurEffectForModal', false);
		commitPref('makeEveryTextElementsSelectable', false);
		applyPakkiDocumentState({ isTimelineRoute: false });
		expect(window.document.documentElement.style.getPropertyValue('--MI-blur')).toBe('none');
		expect(window.document.documentElement.style.getPropertyValue('--MI-modalBgFilter')).toBe('none');
		expect(window.document.documentElement.classList.contains('forceSelectableAll')).toBe(false);

		commitPref('useBlurEffect', true);
		commitPref('useBlurEffectForModal', true);
		commitPref('makeEveryTextElementsSelectable', true);
		applyPakkiDocumentState({ isTimelineRoute: false });
		expect(window.document.documentElement.style.getPropertyValue('--MI-blur')).toBe('');
		expect(window.document.documentElement.style.getPropertyValue('--MI-modalBgFilter')).toBe('blur(4px)');
		expect(window.document.documentElement.classList.contains('forceSelectableAll')).toBe(true);
	});

	test('PariPlusSection is registered at /settings/pari and pakkiContrast is not duplicated in GeneralSection or ThemeSection', () => {
		expect(resolveSettingsRoute('pari')).toEqual({ canonical: 'pari' });
		const pariEntry = SETTINGS_REGISTRY.find((entry) => entry.id === 'pari');
		expect(pariEntry).toBeDefined();
		expect(pariEntry?.getLabel()).toBe('Pari Plus!');
		expect(pariEntry?.icon).toBe('plus');

		const contrastLabel = getPakkiCopy('pakkiContrastSetting');
		const fontLabel = getPakkiCopy('pakkiFontSetting');

		const pariMount = mountElement(createElement(SectionRouter, { sectionId: 'pari' }));
		expect(pariMount.host.textContent).toContain(contrastLabel);
		expect(pariMount.host.textContent).toContain(fontLabel);
		expect(pariMount.host.textContent).toContain(i18n.ts.fontSize);
		expect(pariMount.host.textContent).toContain(i18n.ts.enableTranslateButton);
		expect(pariMount.host.textContent).toContain(i18n.ts.alwaysCollapseRenotes);
		expect(pariMount.host.textContent).toContain(i18n.ts.disableReactionsViewer);
		const slider = pariMount.host.querySelector<HTMLElement>('[role="slider"]');
		expect(slider).not.toBeNull();
		expect(slider?.getAttribute('aria-valuemin')).toBe('0');
		expect(slider?.getAttribute('aria-valuemax')).toBe('10');
		act(() => {
			slider?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		});
		expect(window.localStorage.getItem('fontSize')).toBe('2');
		expect(window.document.documentElement.classList.contains('f-2')).toBe(true);
		pariMount.unmount();

		const generalMount = mountElement(createElement(GeneralSection));
		expect(generalMount.host.textContent).not.toContain(contrastLabel);
		expect(generalMount.host.textContent).not.toContain(fontLabel);
		generalMount.unmount();

		const themeMount = mountElement(createElement(ThemeSection));
		expect(themeMount.host.textContent).not.toContain(contrastLabel);
		themeMount.unmount();

		const directPariMount = mountElement(createElement(PariPlusSection));
		expect(directPariMount.host.textContent).toContain(contrastLabel);
		directPariMount.unmount();
	});

	test('ThemeSection asks for confirmation before overriding syncDeviceDarkMode', async () => {
		setStoreVal('darkMode', false);
		commitPref('syncDeviceDarkMode', true);

		const m = mountElement(createElement(ThemeSection));
		const darkSwitch = m.host.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${i18n.ts.dark}"]`)!;
		expect(darkSwitch).not.toBeNull();

		// First attempt: cancel confirmation -> syncDeviceDarkMode and darkMode remain unchanged.
		act(() => {
			darkSwitch.click();
		});
		const dlg = getOverlaySnapshot().modals.dialog;
		expect(dlg?.kind).toBe('confirm');
		expect(dlg?.text).toBe(
			i18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: i18n.ts.syncDeviceDarkMode }),
		);

		await act(async () => {
			closeDialog(false);
			await Promise.resolve();
		});
		expect(getPref('syncDeviceDarkMode')).toBe(true);
		expect(getStoreVal('darkMode')).toBe(false);

		// Second attempt: confirm -> disables syncDeviceDarkMode and toggles darkMode.
		act(() => {
			darkSwitch.click();
		});
		expect(getOverlaySnapshot().modals.dialog?.kind).toBe('confirm');
		await act(async () => {
			closeDialog(true);
			await Promise.resolve();
		});
		expect(getPref('syncDeviceDarkMode')).toBe(false);
		expect(getStoreVal('darkMode')).toBe(true);

		// Third attempt with sync disabled -> toggles immediately without confirmation dialog.
		act(() => {
			darkSwitch.click();
		});
		expect(getOverlaySnapshot().modals.dialog).toBeNull();
		expect(getStoreVal('darkMode')).toBe(false);

		m.unmount();
	});

	test('all unlocked Hybrid .33 settings keys exist in DEFAULT_PREFS, are not locked, and are exposed in GeneralSection', () => {
		const unlockedKeys = [
			'keepCw',
			'defaultNoteLocalOnly',
			'enableHorizontalSwipe',
			'chat.showSenderName',
			'chat.sendOnEnter',
			'useBlurEffect',
			'useBlurEffectForModal',
			'expandUrlPreviewAutomatically',
			'autoplayEmbededPlayerOfUrlPreview',
			'enableHighQualityImagePlaceholders',
			'makeEveryTextElementsSelectable',
			'pakkiFont',
			'pakkiContrast',
			'enableTranslateButton',
			'alwaysCollapseRenotes',
			'disableReactionsViewer',
		] as const;

		for (const key of unlockedKeys) {
			expect(key in DEFAULT_PREFS, `${key} in DEFAULT_PREFS`).toBe(true);
			expect(isPakkiLockedPrefKey(key), `${key} not locked`).toBe(false);
			expect(PAKKI_LOCKED_KEYS.includes(key), `${key} not in PAKKI_LOCKED_KEYS`).toBe(false);
		}

		expect(DEFAULT_PREFS.enableHorizontalSwipe).toBe(true);
		expect(DEFAULT_PREFS.useBlurEffect).toBe(true);
		expect(DEFAULT_PREFS.autoplayEmbededPlayerOfUrlPreview).toBe(false);

		const m = mountElement(createElement(GeneralSection));
		const text = m.host.textContent ?? '';
		expect(text).toContain(i18n.ts.keepCw);
		expect(text).toContain(i18n.ts._visibility.disableFederation);
		expect(text).toContain(i18n.ts.enableHorizontalSwipe);
		expect(text).toContain(i18n.ts._settings._chat.showSenderName);
		expect(text).toContain(i18n.ts._settings._chat.sendOnEnter);
		expect(text).toContain(i18n.ts.useBlurEffect);
		expect(text).toContain(i18n.ts.useBlurEffectForModal);
		expect(text).toContain(i18n.ts._settings.expandUrlPreviewAutomatically);
		expect(text).toContain(i18n.ts._settings.autoplayEmbededPlayerOfUrlPreview);
		expect(text).toContain(i18n.ts._settings.enableHighQualityImagePlaceholders);
		expect(text).toContain(i18n.ts._settings.makeEveryTextElementsSelectable);
		m.unmount();
	});

	test('SearchView renders sticky header tabs and honors notesSearchAvailable / usersSearchAvailable guards', () => {
		setInstance({
			policies: {
				canSearchNotes: false,
				canSearchUsers: false,
			},
		} as unknown as Misskey.entities.MetaDetailed);

		const m = mountElement(createElement(SearchView));
		const headerTabs = m.host.querySelector('[data-pakki-header-tabs="true"]');
		expect(headerTabs).not.toBeNull();
		expect(m.host.textContent).toContain(i18n.ts.notesSearchNotAvailable);

		const tabButtons = Array.from(headerTabs!.querySelectorAll<HTMLButtonElement>('button'));
		expect(tabButtons.length).toBe(2);
		act(() => {
			tabButtons[1].click();
		});
		expect(m.host.textContent).toContain(i18n.ts.usersSearchNotAvailable);
		m.unmount();

		setInstance({
			policies: {
				canSearchNotes: true,
				canSearchUsers: true,
			},
		} as unknown as Misskey.entities.MetaDetailed);
	});

	test('NoteDetailView renders _selectable _textAutoSpacing, localOnly & updatedAt icons, and honors disableReactionsViewer', async () => {
		const sampleNote: Misskey.entities.Note = {
			id: 'nd-parity-1',
			createdAt: '2026-12-04T00:00:00.000Z',
			updatedAt: '2026-12-04T01:00:00.000Z',
			userId: 'u-cat',
			user: {
				id: 'u-cat',
				name: 'Neko',
				username: 'neko',
				host: null,
				avatarUrl: '/avatar.png',
				avatarBlurhash: null,
				avatarDecorations: [],
				isBot: false,
				isCat: true,
				emojis: {},
				onlineStatus: 'online',
				badgeRoles: [],
			},
			text: 'な',
			cw: null,
			visibility: 'public',
			localOnly: true,
			reactionAcceptance: null,
			renoteCount: 0,
			repliesCount: 0,
			reactionCount: 2,
			reactions: { '❤️': 2 },
			reactionEmojis: {},
			fileIds: [],
			files: [],
			replyId: null,
			renoteId: null,
		} as unknown as Misskey.entities.Note;

		const unsubSpy = vi.fn();
		const subSpy = vi.spyOn(apiModule, 'subscribeNoteUpdates').mockImplementation(() => unsubSpy);

		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.endsWith('/notes/show')) {
				return new Response(JSON.stringify(sampleNote), {
					status: 200,
					headers: { 'Content-Type': 'application/json' },
				});
			}
			return new Response(JSON.stringify([]), {
				status: 200,
				headers: { 'Content-Type': 'application/json' },
			});
		});

		commitPref('disableReactionsViewer', false);
		const m = mountElement(createElement(NoteDetailView, { noteId: sampleNote.id }));
		await act(async () => {
			await Promise.resolve();
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(subSpy).toHaveBeenCalledWith(sampleNote.id);
		const mfmEl = m.host.querySelector('._selectable._textAutoSpacing');
		expect(mfmEl).not.toBeNull();
		expect(mfmEl?.textContent).toBe('にゃ');
		expect(m.host.querySelector('[data-pakki-icon="rocket-off"]')).not.toBeNull();
		expect(m.host.querySelector('[data-pakki-icon="pencil"]')).not.toBeNull();

		act(() => {
			applyNoteUpdatedEvent({
				id: sampleNote.id,
				type: 'reacted',
				body: { reaction: '🔥', userId: 'u-other' },
			});
		});
		expect(m.host.querySelector('img[alt="🔥"]')).not.toBeNull();

		act(() => {
			commitPref('disableReactionsViewer', true);
		});
		expect(m.host.querySelector('img[alt="🔥"]')).toBeNull();
		act(() => {
			commitPref('disableReactionsViewer', false);
		});
		m.unmount();
		expect(unsubSpy).toHaveBeenCalled();
	});

	test('NotificationsView sets up IntersectionObserver infinite scroll and disconnects on unmount', async () => {
		const observe = vi.fn();
		const disconnect = vi.fn();
		let triggerIntersect: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
		const OriginalIO = window.IntersectionObserver;
		class MockIO {
			constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
				triggerIntersect = cb;
			}
			observe = observe;
			disconnect = disconnect;
			unobserve = vi.fn();
		}
		window.IntersectionObserver = MockIO as unknown as typeof window.IntersectionObserver;

		let page = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes('notifications')) {
				page++;
				if (page === 1) {
					return new Response(JSON.stringify([{
						id: 'notif-1',
						createdAt: '2026-12-04T00:00:00.000Z',
						type: 'follow',
						user: { id: 'u1', name: 'Alice', username: 'alice', host: null, avatarUrl: '/a.png', emojis: {} },
					}]), { status: 200, headers: { 'Content-Type': 'application/json' } });
				}
				return new Response(JSON.stringify([{
					id: 'notif-2',
					createdAt: '2026-12-03T00:00:00.000Z',
					type: 'follow',
					user: { id: 'u2', name: 'Bob', username: 'bob', host: null, avatarUrl: '/b.png', emojis: {} },
				}]), { status: 200, headers: { 'Content-Type': 'application/json' } });
			}
			return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
		});

		try {
			const m = mountElement(createElement(NotificationsView));
			await act(async () => {
				await Promise.resolve();
				await Promise.resolve();
				await Promise.resolve();
			});

			expect(observe).toHaveBeenCalledTimes(1);
			expect(m.host.textContent).toContain('Alice');

			await act(async () => {
				triggerIntersect?.([{ isIntersecting: true }]);
				await Promise.resolve();
				await Promise.resolve();
				await Promise.resolve();
			});

			expect(m.host.textContent).toContain('Bob');
			m.unmount();
			expect(disconnect).toHaveBeenCalled();
		} finally {
			window.IntersectionObserver = OriginalIO;
		}
	});

	test('NotificationsView stops infinite scroll when loadMore returns stalled cursor', async () => {
		const observe = vi.fn();
		const disconnect = vi.fn();
		let triggerIntersect: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
		const OriginalIO = window.IntersectionObserver;
		class MockIO {
			constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
				triggerIntersect = cb;
			}
			observe = observe;
			disconnect = disconnect;
			unobserve = vi.fn();
		}
		window.IntersectionObserver = MockIO as unknown as typeof window.IntersectionObserver;

		let fetches = 0;
		vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
			if (String(input).includes('notifications')) {
				fetches++;
				return new Response(JSON.stringify([{
					id: 'notif-same',
					createdAt: '2026-12-04T00:00:00.000Z',
					type: 'follow',
					user: { id: 'u1', name: 'Alice', username: 'alice', host: null, avatarUrl: '/a.png', emojis: {} },
				}]), { status: 200, headers: { 'Content-Type': 'application/json' } });
			}
			return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
		});

		try {
			const m = mountElement(createElement(NotificationsView));
			await act(async () => {
				await Promise.resolve();
				await Promise.resolve();
				await Promise.resolve();
			});

			expect(fetches).toBe(1);
			expect(observe).toHaveBeenCalledTimes(1);

			await act(async () => {
				triggerIntersect?.([{ isIntersecting: true }]);
				await Promise.resolve();
				await Promise.resolve();
				await Promise.resolve();
			});

			expect(fetches).toBe(2);
			expect(observe).toHaveBeenCalledTimes(1);
			expect(disconnect).toHaveBeenCalled();
			m.unmount();
		} finally {
			window.IntersectionObserver = OriginalIO;
		}
	});

	test('transformEmbedPlayerUrl applies autoplayEmbededPlayerOfUrlPreview and rejects non-HTTP URLs', () => {
		const ytOn = transformEmbedPlayerUrl('https://www.youtube.com/embed/abc', true);
		expect(ytOn).toContain('autoplay=1');
		expect(ytOn).toContain('auto_play=1');

		const ytOff = transformEmbedPlayerUrl('https://www.youtube.com/embed/abc', false);
		expect(ytOff).toContain('autoplay=0');
		expect(ytOff).toContain('auto_play=false');

		const twitchOn = transformEmbedPlayerUrl('https://player.twitch.tv/?channel=foo', true);
		expect(twitchOn).toContain('autoplay=true');
		expect(twitchOn).toContain('parent=');

		expect(transformEmbedPlayerUrl('javascript:alert(1)', true)).toBeNull();
	});
});
