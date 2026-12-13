/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { haptic } from 'ios-haptics';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPakkiTouchClick } from '@/core/pakki-haptics.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { buildSettingsSearchIndex } from '@/host/search-indexes.js';
import { commitPref, getPakkiPreferencesProfile, getPref, reloadPreferencesFromStorage, resetAnyPref } from '@/runtime/preferences.js';
import { pakkiStorage } from '@/runtime/storage.js';

vi.mock('ios-haptics', () => ({ haptic: vi.fn(), supportsHaptics: true }));

describe('Pakki touch feedback', () => {
	const pref = 'experimental.enableHapticFeedback';

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		pakkiStorage.removeItem('preferences');
		pakkiStorage.removeItem('preferences:pakki');
		reloadPreferencesFromStorage();
	});

	it('defaults to on without a stored value and preserves a Pakki opt-out across reloads', () => {
		expect(getPakkiPreferencesProfile().preferences[pref]).toBeUndefined();
		expect(getPref(pref)).toBe(true);
		commitPref(pref, false);
		reloadPreferencesFromStorage();
		expect(getPakkiPreferencesProfile().preferences[pref]).toEqual([[{}, false, {}]]);
		expect(getPref(pref)).toBe(false);
		resetAnyPref(pref);
		expect(getPref(pref)).toBe(true);
	});

	it('ignores the other UI’s stored default only when first creating the Pakki profile', () => {
		const original = {
			...getPakkiPreferencesProfile(),
			preferences: { [pref]: [[{}, false, {}]], showReactionsCount: [[{}, false, {}]] },
		};
		pakkiStorage.setItemAsJson('preferences', original);
		pakkiStorage.removeItem('preferences:pakki');
		reloadPreferencesFromStorage();
		expect(getPref(pref)).toBe(true);
		expect(getPref('showReactionsCount')).toBe(false);
		commitPref(pref, false);
		reloadPreferencesFromStorage();
		expect(getPref(pref)).toBe(false);
		expect(pakkiStorage.getItemAsJson('preferences')).toEqual(original);
	});

	it('reads the setting on each gesture, rate limits steps and falls back only without the standard API', () => {
		const bridge = createStandalonePakkiBridge();
		const vibrate = vi.fn(() => true);
		vi.stubGlobal('navigator', { vibrate });
		let time = 0;
		vi.spyOn(performance, 'now').mockImplementation(() => time);
		const pulse = bridge.actions.triggerHaptic!;
		try {
			pulse('hold');
			time += 20;
			pulse('step');
			time += 100;
			pulse('step');
			time += 100;
			vibrate.mockReturnValueOnce(false);
			pulse('confirm');
			expect(vibrate.mock.calls).toEqual([[14], [6], [10]]);
			expect(haptic).not.toHaveBeenCalled();
			time += 10;
			pulse('confirm');
			expect(vibrate).toHaveBeenCalledTimes(4);
			time += 100;
			vi.spyOn(window.document, 'hidden', 'get').mockReturnValueOnce(true);
			pulse('confirm');
			expect(vibrate).toHaveBeenCalledTimes(4);
			vi.stubGlobal('navigator', {});
			pulse('confirm');
			expect(haptic).toHaveBeenCalledOnce();
			time += 100;
			commitPref(pref, false);
			pulse('confirm');
			expect(haptic).toHaveBeenCalledOnce();
		} finally {
			bridge.dispose();
		}
	});

	it('distinguishes finger taps from keyboard, mouse and pen input on hybrid devices', () => {
		const media = vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ matches: query === '(pointer: coarse)' }) as MediaQueryList);
		expect(isPakkiTouchClick(new MouseEvent('click', { detail: 1 }))).toBe(true);
		expect(isPakkiTouchClick(new PointerEvent('click', { pointerType: '', detail: 1 }))).toBe(true);
		expect(isPakkiTouchClick(new MouseEvent('click', { detail: 0 }))).toBe(false);
		media.mockReturnValue({ matches: true } as MediaQueryList);
		expect(isPakkiTouchClick(new MouseEvent('click', { detail: 1 }))).toBe(false);
		for (const pointerType of ['touch', 'mouse', 'pen']) {
			expect(isPakkiTouchClick(new PointerEvent('click', { pointerType, detail: 1 }))).toBe(pointerType === 'touch');
		}
	});

	it('indexes the visible setting under Other in the local language', () => {
		const index = buildSettingsSearchIndex();
		const item = index.find(entry => entry.id === 'haptics')!;
		expect(item.label).toBe(getPakkiCopy('hapticFeedback'));
		expect(item.keywords).toContain('震动');
		expect(index.find(entry => entry.id === item.parentId)?.path).toBe('/settings/other');
	});
});
