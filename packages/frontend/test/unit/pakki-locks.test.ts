/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { PossiblyNonNormalizedPreferencesProfile, StorageProvider } from '@/preferences/manager.js';
import { PreferencesManager } from '@/preferences/manager.js';
import {
	PAKKI_LOCKED_KEYS,
	applyPakkiLocksToProfile,
	createPakkiLockPolicy,
	createPakkiProfileFromExisting,
	filterSettingsSearchIndexForPakki,
	getPreferencesStorageKey,
	getPreferencesSyncGroup,
	isPakkiLockedPrefKey,
} from '@/preferences/pakki-locks.js';

function createMemoryIo(initialProfile: ReturnType<StorageProvider['load']> = null) {
	let saved = initialProfile;
	const cloud = new Map<string, unknown>();
	const cloudSet = vi.fn(async (ctx: { key: string; value: unknown }) => {
		cloud.set(ctx.key, ctx.value);
	});
	const cloudGetBulk = vi.fn(async (ctx: { needs: { key: string }[] }) => {
		const out: Record<string, unknown> = {};
		for (const need of ctx.needs) {
			if (cloud.has(need.key)) {
				out[need.key] = cloud.get(need.key);
			}
		}
		return out;
	});
	const io: StorageProvider = {
		load: () => saved,
		save: ({ profile }) => {
			saved = profile;
		},
		cloudGetBulk: cloudGetBulk as unknown as StorageProvider['cloudGetBulk'],
		cloudGet: (async ({ key }: { key: string }) => (cloud.has(key) ? { value: cloud.get(key) } : null)) as StorageProvider['cloudGet'],
		cloudSet: cloudSet as unknown as StorageProvider['cloudSet'],
	};
	return { io, cloud, cloudSet, cloudGetBulk, getSaved: () => saved };
}

describe('pakki preferences profile & locks', () => {
	test('uses dedicated storage key and syncGroup for pakki mode', () => {
		expect(getPreferencesStorageKey(false)).toBe('preferences');
		expect(getPreferencesStorageKey(true)).toBe('preferences:pakki');
		expect(getPreferencesSyncGroup(false)).toBe('default');
		expect(getPreferencesSyncGroup(true)).toBe('pakki');
	});

	test('clones existing profile on first Pakki entry without mutating original', () => {
		const existing: PossiblyNonNormalizedPreferencesProfile = {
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

	test('PreferencesManager enforces locked values across commits, cloud fetch, cloud sync, and dynamic reduced-motion changes', async () => {
		let reducedMotion = false;
		const matchMediaMock = vi.fn(() => ({
			matches: reducedMotion,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		}));
		vi.stubGlobal('matchMedia', matchMediaMock);

		try {
			const memory = createMemoryIo({
				id: 'p1',
				version: '2026.11.1',
				type: 'main',
				modifiedAt: 10,
				name: 'Test (Pakki)',
				preferences: {
					showAvatarDecorations: [[{}, true, { sync: true }]],
					notificationPosition: [[{}, 'leftTop', {}]],
					'sound.masterVolume': [[{}, 0.9, {}]],
					showReactionsCount: [[{}, true, { sync: true }]],
				},
			});
			memory.cloud.set('showAvatarDecorations', true);
			memory.cloud.set('showReactionsCount', false);

			const manager = new PreferencesManager(memory.io, null, createPakkiLockPolicy());
			await manager.cloudReady;

			expect(manager.s.showAvatarDecorations).toBe(false);
			expect(manager.s.notificationPosition).toBe('close');
			expect(manager.s['sound.notUseSound']).toBe(true);
			expect(manager.s['sound.masterVolume']).toBe(0);
			expect(manager.s.squareAvatars).toBe(true);
			expect(manager.s.collapseRenotes).toBe(true);
			expect(manager.s.advancedMfm).toBe(true);
			expect(manager.s.enableInfiniteScroll).toBe(true);
			expect(manager.s.instanceTicker).toBe('none');
			expect(manager.s.serverDisconnectedBehavior).toBe('ignore');
			expect(manager.s.defaultFollowWithReplies).toBe(true);
			expect(manager.s.forceShowAds).toBe(false);
			expect(manager.s.animation).toBe(true);
			expect(manager.s.showReactionsCount).toBe(false);

			manager.commit('showAvatarDecorations', true);
			manager.commit('notificationPosition', 'rightTop');
			expect(manager.s.showAvatarDecorations).toBe(false);
			expect(manager.s.notificationPosition).toBe('close');
			expect(memory.cloudSet).not.toHaveBeenCalled();

			const syncRes = await manager.enableSync('showAvatarDecorations');
			expect(syncRes).toEqual({ enabled: false });

			reducedMotion = true;
			manager.refreshDynamicLocks();
			expect(manager.s.animation).toBe(false);
			expect(manager.r.animation.value).toBe(false);

			reducedMotion = false;
			manager.refreshDynamicLocks();
			expect(manager.s.animation).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	test('applyPakkiLocksToProfile overrides restored/imported profiles', () => {
		const imported: PossiblyNonNormalizedPreferencesProfile = {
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
	});

	test('filterSettingsSearchIndexForPakki removes locked pages and controls while preserving active ones', () => {
		const items = [
			{ id: 'pref-root', path: '/settings/preferences', label: 'Preferences', keywords: ['preferences'], texts: [] },
			{ id: 'pref-general', parentId: 'pref-root', path: '/settings/preferences', label: 'General', keywords: ['general'], texts: [] },
			{ id: 'pref-realtime', parentId: 'pref-general', label: 'Realtime', keywords: ['realtimemode'], texts: [] },
			{ id: 'pref-fontsize', parentId: 'pref-general', label: 'Font size', keywords: ['font', 'size'], texts: [] },
			{ id: 'pref-emoji', parentId: 'pref-general', label: 'Emoji style', keywords: ['emoji', 'style'], texts: [] },
			{ id: 'sounds-root', path: '/settings/sounds', label: 'Sounds', keywords: ['sounds'], texts: [] },
			{ id: 'sounds-mute', parentId: 'sounds-root', label: 'Mute', keywords: ['mute'], texts: [] },
			{ id: 'deck-root', path: '/settings/deck', label: 'Deck', keywords: ['deck'], texts: [] },
			{ id: 'plugin-root', path: '/settings/plugin', label: 'Plugin', keywords: ['plugin'], texts: [] },
			{ id: 'emoji-root', path: '/settings/emoji-palette', label: 'Emoji palette', keywords: ['emoji', 'palette'], texts: [] },
			{ id: 'emoji-default-like', parentId: 'emoji-root', path: undefined, label: 'Default like', keywords: ['emoji', 'picker', 'default'], texts: [] },
			{ id: 'theme-root', path: '/settings/theme', label: 'Theme', keywords: ['theme'], texts: [] },
			{ id: 'theme-sync-device', parentId: 'theme-root', path: undefined, label: 'Sync dark mode', keywords: ['sync', 'device', 'dark', 'light', 'mode'], texts: [] },
			{ id: 'theme-light-list', parentId: 'theme-root', path: undefined, label: 'Light themes', keywords: ['light', 'theme'], texts: [] },
			{ id: 'theme-sync-devices', parentId: 'theme-root', path: undefined, label: 'Sync themes', keywords: ['sync', 'themes', 'devices'], texts: [] },
			{ id: 'pari-root', path: '/settings/pari', label: 'Pari Plus!', keywords: ['font'], texts: [] },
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

	test('locks v7 preferences including hover time, click-to-open, spacing, and default heart reaction', async () => {
		const { createPakkiLockPolicy, applyPakkiLocksToProfile } = await import('@/preferences/pakki-locks.js');
		const policy = createPakkiLockPolicy();
		expect(policy.showDetailTimeWhenHover?.()).toBe(true);
		expect(policy.noteClickToOpen?.()).toBe(true);
		expect(policy.enableFallbackReactButton?.()).toBe(true);
		expect(policy.enableMFMCheatsheet?.()).toBe(false);
		expect(policy.enableUndoClearPostForm?.()).toBe(false);
		expect(policy.collapseNotesRepliedTo?.()).toBe(false);
		expect(policy.collapseEverything?.()).toBe(false);
		expect(policy.emojiAutoSpacing?.()).toBe(true);
		expect(policy.renderEmojiInPostForm?.()).toBe(true);
		expect(policy.autoSpacing?.()).toBe(true);
		expect(policy.defaultLike?.()).toBe('❤️');

		const applied = applyPakkiLocksToProfile({
			id: 'imp-v7',
			version: '2026.11.1',
			type: 'main',
			modifiedAt: 600,
			name: 'Imported V7',
			preferences: {
				showDetailTimeWhenHover: [[{}, false, { sync: true }]],
				noteClickToOpen: [[{}, false, { sync: true }]],
				enableFallbackReactButton: [[{}, false, { sync: true }]],
				enableMFMCheatsheet: [[{}, true, { sync: true }]],
				enableUndoClearPostForm: [[{}, true, { sync: true }]],
				collapseNotesRepliedTo: [[{}, true, { sync: true }]],
				collapseEverything: [[{}, true, { sync: true }]],
				emojiAutoSpacing: [[{}, false, { sync: true }]],
				renderEmojiInPostForm: [[{}, false, { sync: true }]],
				autoSpacing: [[{}, false, { sync: true }]],
				defaultLike: [[{}, '👍', { sync: true }]],
			},
		});
		expect(applied.preferences.showDetailTimeWhenHover[0][1]).toBe(true);
		expect(applied.preferences.noteClickToOpen[0][1]).toBe(true);
		expect(applied.preferences.enableFallbackReactButton[0][1]).toBe(true);
		expect(applied.preferences.enableMFMCheatsheet[0][1]).toBe(false);
		expect(applied.preferences.enableUndoClearPostForm[0][1]).toBe(false);
		expect(applied.preferences.collapseNotesRepliedTo[0][1]).toBe(false);
		expect(applied.preferences.collapseEverything[0][1]).toBe(false);
		expect(applied.preferences.emojiAutoSpacing[0][1]).toBe(true);
		expect(applied.preferences.renderEmojiInPostForm[0][1]).toBe(true);
		expect(applied.preferences.autoSpacing[0][1]).toBe(true);
		expect(applied.preferences.defaultLike[0][1]).toBe('❤️');
		expect(applied.preferences.defaultLike[0][2].sync).toBeUndefined();
	});
});
