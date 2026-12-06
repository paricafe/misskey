/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';

let reloadSuggested = false;
const listeners = new Set<() => void>();

export function suggestReload(): void {
	if (reloadSuggested) return;
	reloadSuggested = true;
	for (const fn of [...listeners]) fn();
}

export function dismissReloadSuggestion(): void {
	if (!reloadSuggested) return;
	reloadSuggested = false;
	for (const fn of [...listeners]) fn();
}

export function getReloadSuggested(): boolean {
	return reloadSuggested;
}

export function subscribeReloadSuggest(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useReloadSuggested(): boolean {
	return useSyncExternalStore(subscribeReloadSuggest, getReloadSuggested, getReloadSuggested);
}
