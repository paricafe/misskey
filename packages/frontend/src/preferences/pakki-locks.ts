/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { version } from '@@/js/config.js';
import {
	applyPakkiLocksToProfile as applyCoreLocks,
	createPakkiLockPolicy as createCoreLockPolicy,
	createPakkiProfileFromExisting as createCoreProfile,
	filterSettingsSearchIndexForPakki as filterCoreSearchIndex,
	getPreferencesStorageKey,
	getPreferencesSyncGroup,
	isPakkiLockedPrefKey as isCoreLockedKey,
	isSystemPrefersReducedMotion,
	PAKKI_LOCKED_KEYS as CORE_LOCKED_KEYS,
} from '@pakki/core/pakki-locks.js';
import type { PREF, PossiblyNonNormalizedPreferencesProfile, PreferencesLockPolicy, PreferencesProfile } from './manager.js';
import type { SearchIndexItem } from '@/utility/inapp-search.js';

export {
	isSystemPrefersReducedMotion,
	getPreferencesStorageKey,
	getPreferencesSyncGroup,
};

export function createPakkiLockPolicy(): PreferencesLockPolicy {
	return createCoreLockPolicy() as PreferencesLockPolicy;
}

export const PAKKI_LOCKED_KEYS = CORE_LOCKED_KEYS as readonly (keyof PREF)[];

export function isPakkiLockedPrefKey(key: string): key is keyof PREF {
	return isCoreLockedKey(key);
}

export function applyPakkiLocksToProfile<T extends PossiblyNonNormalizedPreferencesProfile | PreferencesProfile>(
	profile: T,
	policy: PreferencesLockPolicy = createPakkiLockPolicy(),
): T {
	return applyCoreLocks(profile, policy);
}

export function createPakkiProfileFromExisting(
	existing: PossiblyNonNormalizedPreferencesProfile | PreferencesProfile | null,
): PossiblyNonNormalizedPreferencesProfile {
	return createCoreProfile(existing, version);
}

export function filterSettingsSearchIndexForPakki(items: readonly SearchIndexItem[]): SearchIndexItem[] {
	return filterCoreSearchIndex(items);
}
