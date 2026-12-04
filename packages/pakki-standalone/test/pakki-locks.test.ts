/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/../test/setup-i18n.js';
import { describe, expect, test, vi } from 'vitest';
import {
	PAKKI_LOCKED_KEYS,
	applyPakkiLocksToProfile,
	createPakkiLockPolicy,
	createPakkiProfileFromExisting,
	filterSettingsSearchIndexForPakki,
	getPreferencesStorageKey,
	getPreferencesSyncGroup,
	isPakkiLockedPrefKey,
	type PakkiPreferencesProfile,
} from '@/core/pakki-locks.js';

describe('pakki preferences profile & locks', () => {
	test('uses dedicated storage key and syncGroup for pakki mode', () => {
		expect(getPreferencesStorageKey(false)).toBe('preferences');
		expect(getPreferencesStorageKey(true)).toBe('preferences:pakki');
		expect(getPreferencesSyncGroup(false)).toBe('default');
		expect(getPreferencesSyncGroup(true)).toBe('pakki');
	});

	test('clones existing profile on first Pakki entry without mutating original', () => {
		const existing: PakkiPreferencesProfile = {
			id: 'orig-1',
			version: '2026.11.1',
			type: 'main',
			modifiedAt: 1000,
			name: 'Workstation',
			preferences: {
				overridedDeviceKind: [[{}, 'desktop', { sync: true }]],
				showAvatarDecorations: [[{}, true, { sync: true }]],
				notificationPosition: [[{}, 'rightBottom', {}]],
				squareAvatars: [[{}, false, {}]],
				forceShowAds: [[{}, true, {}]],
				defaultFollowWithReplies: [[{}, false, {}]],
				'sound.notUseSound': [[{}, false, {}]],
				'sound.masterVolume': [[{}, 0.8, {}]],
				showReactionsCount: [[{}, false, { sync: true }]],
			},
		};
		const snapshotBefore = JSON.stringify(existing);

		const cloned = createPakkiProfileFromExisting(existing);

		expect(JSON.stringify(existing)).toBe(snapshotBefore);
		expect(cloned.id).not.toBe(existing.id);
		expect(cloned.name).toBe('Workstation (Pakki)');
		expect(cloned.preferences.showReactionsCount[0][1]).toBe(false);
		expect(cloned.preferences.showReactionsCount[0][2].sync).toBe(true);
		expect(cloned.preferences.overridedDeviceKind[0][1]).toBeNull();
		expect(cloned.preferences.overridedDeviceKind[0][2].sync).toBeUndefined();
		expect(cloned.preferences.showAvatarDecorations[0][1]).toBe(false);
		expect(cloned.preferences.showAvatarDecorations[0][2].sync).toBeUndefined();
		expect(cloned.preferences.notificationPosition[0][1]).toBe('close');
		expect(cloned.preferences.squareAvatars[0][1]).toBe(true);
		expect(cloned.preferences.forceShowAds[0][1]).toBe(false);
		expect(cloned.preferences.defaultFollowWithReplies[0][1]).toBe(true);
		expect(cloned.preferences['sound.notUseSound'][0][1]).toBe(true);
		expect(cloned.preferences['sound.masterVolume'][0][1]).toBe(0);

		const unnamed = createPakkiProfileFromExisting(null);
		expect(unnamed.name).toBe('Pakki');
		for (const key of PAKKI_LOCKED_KEYS) {
			expect(isPakkiLockedPrefKey(key)).toBe(true);
			expect(unnamed.preferences[key]?.length).toBeGreaterThan(0);
		}
	});

	test('applyPakkiLocksToProfile overrides restored/imported profiles and honors dynamic reduced-motion', () => {
		const imported: PakkiPreferencesProfile = {
			id: 'imp-1',
			version: '2026.11.1',
			type: 'main',
			modifiedAt: 500,
			name: 'Imported',
			preferences: {
				showTitlebar: [[{}, true, { sync: true }]],
				enableQuickAddMfmFunction: [[{}, true, {}]],
				useReactionPickerForContextMenu: [[{}, true, {}]],
				confirmOnReact: [[{}, true, {}]],
				keepCw: [[{}, false, {}]],
			},
		};
		const enforced = applyPakkiLocksToProfile(imported);
		expect(enforced.preferences.showTitlebar[0][1]).toBe(false);
		expect(enforced.preferences.showTitlebar[0][2].sync).toBeUndefined();
		expect(enforced.preferences.enableQuickAddMfmFunction[0][1]).toBe(false);
		expect(enforced.preferences.useReactionPickerForContextMenu[0][1]).toBe(false);
		expect(enforced.preferences.confirmOnReact[0][1]).toBe(false);
		expect(enforced.preferences.keepCw[0][1]).toBe(false);

		let reducedMotion = true;
		vi.stubGlobal('matchMedia', vi.fn(() => ({
			matches: reducedMotion,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		})));
		try {
			const policy = createPakkiLockPolicy();
			expect(policy.animation()).toBe(false);
			reducedMotion = false;
			expect(policy.animation()).toBe(true);
			expect(policy.showDetailTimeWhenHover()).toBe(true);
			expect(policy.noteClickToOpen()).toBe(true);
			expect(policy.enableFallbackReactButton()).toBe(true);
			expect(policy.enableMFMCheatsheet()).toBe(false);
			expect(policy.enableUndoClearPostForm()).toBe(false);
			expect(policy.collapseNotesRepliedTo()).toBe(false);
			expect(policy.collapseEverything()).toBe(false);
			expect(policy.emojiAutoSpacing()).toBe(true);
			expect(policy.renderEmojiInPostForm()).toBe(true);
			expect(policy.autoSpacing()).toBe(true);
			expect(policy.defaultLike()).toBe('❤️');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test('filterSettingsSearchIndexForPakki removes locked pages and controls while preserving active ones', () => {
		const items = [
			{ id: 'pref-root', path: '/settings/preferences', label: 'Preferences', keywords: ['preferences'] },
			{ id: 'pref-general', parentId: 'pref-root', path: '/settings/preferences', label: 'General', keywords: ['general'] },
			{ id: 'pref-realtime', parentId: 'pref-general', label: 'Realtime', keywords: ['realtimemode'] },
			{ id: 'pref-fontsize', parentId: 'pref-general', label: 'Font size', keywords: ['font', 'size'] },
			{ id: 'pref-emoji', parentId: 'pref-general', label: 'Emoji style', keywords: ['emoji', 'style'] },
			{ id: 'sounds-root', path: '/settings/sounds', label: 'Sounds', keywords: ['sounds'] },
			{ id: 'sounds-mute', parentId: 'sounds-root', label: 'Mute', keywords: ['mute'] },
			{ id: 'deck-root', path: '/settings/deck', label: 'Deck', keywords: ['deck'] },
			{ id: 'plugin-root', path: '/settings/plugin', label: 'Plugin', keywords: ['plugin'] },
			{ id: 'emoji-root', path: '/settings/emoji-palette', label: 'Emoji palette', keywords: ['emoji', 'palette'] },
			{ id: 'emoji-default-like', parentId: 'emoji-root', path: undefined, label: 'Default like', keywords: ['emoji', 'picker', 'default'] },
			{ id: 'theme-root', path: '/settings/theme', label: 'Theme', keywords: ['theme'] },
			{ id: 'theme-sync-device', parentId: 'theme-root', path: undefined, label: 'Sync dark mode', keywords: ['sync', 'device', 'dark', 'light', 'mode'] },
			{ id: 'theme-light-list', parentId: 'theme-root', path: undefined, label: 'Light themes', keywords: ['light', 'theme'] },
			{ id: 'theme-sync-devices', parentId: 'theme-root', path: undefined, label: 'Sync themes', keywords: ['sync', 'themes', 'devices'] },
			{ id: 'pari-root', path: '/settings/pari', label: 'Pari Plus!', keywords: ['font'] },
		];
		const filtered = filterSettingsSearchIndexForPakki(items).map((item) => item.id);
		expect(filtered).toContain('pref-root');
		expect(filtered).toContain('pref-general');
		expect(filtered).toContain('pref-emoji');
		expect(filtered).toContain('emoji-root');
		expect(filtered).toContain('pari-root');
		expect(filtered).toContain('theme-root');
		expect(filtered).toContain('theme-sync-device');
		expect(filtered).not.toContain('pref-realtime');
		expect(filtered).not.toContain('pref-fontsize');
		expect(filtered).not.toContain('sounds-root');
		expect(filtered).not.toContain('sounds-mute');
		expect(filtered).not.toContain('deck-root');
		expect(filtered).not.toContain('plugin-root');
		expect(filtered).not.toContain('emoji-default-like');
		expect(filtered).not.toContain('theme-light-list');
		expect(filtered).not.toContain('theme-sync-devices');
	});
});
