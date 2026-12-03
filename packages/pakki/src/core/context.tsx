/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createContext, useContext, useSyncExternalStore } from 'react';
import { formatCopy, getCopy, resolveLangBucket, subscribeCopy } from './copy.js';
import type { ReactNode } from 'react';
import type { PakkiCopyKey } from './copy.js';
import type { PakkiEmojiSnapshot, PakkiEmojiStore } from './emojis.js';
import type { PakkiOverlaySnapshot, PakkiOverlayStore } from './overlay.js';
import type { PakkiPreferencesSnapshot, PakkiPreferencesStore } from './preferences.js';
import type { PakkiRouter, PakkiRouterSnapshot } from './router.js';
import type { PakkiSessionSnapshot, PakkiSessionStore } from './session.js';

export type PakkiStoresContextValue = {
	router: PakkiRouter;
	session: PakkiSessionStore;
	preferences: PakkiPreferencesStore;
	overlay: PakkiOverlayStore;
	emojis: PakkiEmojiStore;
};

const PakkiStoresContext = createContext<PakkiStoresContextValue | null>(null);

export function PakkiStoresProvider(props: {
	stores: PakkiStoresContextValue;
	children: ReactNode;
}) {
	return (
		<PakkiStoresContext.Provider value={props.stores}>
			{props.children}
		</PakkiStoresContext.Provider>
	);
}

export function usePakkiStores(): PakkiStoresContextValue {
	const value = useContext(PakkiStoresContext);
	if (!value) {
		throw new Error('usePakkiStores must be used inside PakkiStoresProvider');
	}
	return value;
}

export function usePakkiRouter(): { store: PakkiRouter; state: PakkiRouterSnapshot } {
	const { router } = usePakkiStores();
	const state = useSyncExternalStore(router.subscribe, router.getSnapshot, router.getSnapshot);
	return { store: router, state };
}

export function usePakkiSession(): { store: PakkiSessionStore; state: PakkiSessionSnapshot } {
	const { session } = usePakkiStores();
	const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
	return { store: session, state };
}

export function usePakkiPreferences(): { store: PakkiPreferencesStore; state: PakkiPreferencesSnapshot } {
	const { preferences } = usePakkiStores();
	const state = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot, preferences.getSnapshot);
	return { store: preferences, state };
}

export function usePakkiOverlay(): { store: PakkiOverlayStore; state: PakkiOverlaySnapshot } {
	const { overlay } = usePakkiStores();
	const state = useSyncExternalStore(overlay.subscribe, overlay.getSnapshot, overlay.getSnapshot);
	return { store: overlay, state };
}

export function usePakkiEmojis(): { store: PakkiEmojiStore; state: PakkiEmojiSnapshot } {
	const { emojis } = usePakkiStores();
	const state = useSyncExternalStore(emojis.subscribe, emojis.getSnapshot, emojis.getSnapshot);
	return { store: emojis, state };
}

export function usePakkiCopy(): {
	t: (key: PakkiCopyKey) => string;
	format: (key: PakkiCopyKey, vars: Record<string, string | number>) => string;
} {
	useSyncExternalStore(subscribeCopy, resolveLangBucket, resolveLangBucket);
	return {
		t: getCopy,
		format: formatCopy,
	};
}
