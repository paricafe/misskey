/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect } from 'react';
import { OverlayHost } from './components/OverlayHost.js';
import { PakkiShell } from './components/PakkiShell.js';
import { PakkiStoresProvider } from './core/context.js';
import { createPakkiEmojiStore } from './core/emojis.js';
import { createPakkiOverlayStore } from './core/overlay.js';
import { createPakkiPreferencesStore } from './core/preferences.js';
import { createPakkiRouter } from './core/router.js';
import { createPakkiSessionStore } from './core/session.js';
import type { PakkiEmojiStore } from './core/emojis.js';
import type { PakkiOverlayStore } from './core/overlay.js';
import type { PakkiPreferencesStore } from './core/preferences.js';
import type { PakkiRouter } from './core/router.js';
import type { PakkiSessionStore } from './core/session.js';

export type PakkiAppStores = {
	router: PakkiRouter;
	session: PakkiSessionStore;
	preferences: PakkiPreferencesStore;
	overlay: PakkiOverlayStore;
	emojis: PakkiEmojiStore;
	dispose: () => void;
};

export function createPakkiAppStores(options?: {
	initialPath?: string;
	autoBootSession?: boolean;
	onUniversalFallback?: (url: string) => void;
}): PakkiAppStores {
	const preferences = createPakkiPreferencesStore();
	const router = createPakkiRouter({
		initialPath: options?.initialPath,
		onUniversalFallback: options?.onUniversalFallback,
	});
	const session = createPakkiSessionStore({
		autoBoot: options?.autoBootSession,
	});
	const overlay = createPakkiOverlayStore();
	const emojis = createPakkiEmojiStore(() => session.getClient());

	const unsubEmojiAdded = session.broadcasts.onEmojiAdded((emoji) => emojis.applyEmojiAdded(emoji));
	const unsubEmojiUpdated = session.broadcasts.onEmojiUpdated((items) => emojis.applyEmojiUpdated(items));
	const unsubEmojiDeleted = session.broadcasts.onEmojiDeleted((items) => emojis.applyEmojiDeleted(items));

	if (options?.autoBootSession !== false) {
		void emojis.ensureLoaded();
	}

	return {
		router,
		session,
		preferences,
		overlay,
		emojis,
		dispose: () => {
			unsubEmojiAdded();
			unsubEmojiUpdated();
			unsubEmojiDeleted();
			emojis.dispose();
			router.dispose();
			session.dispose();
			preferences.dispose();
			overlay.dispose();
		},
	};
}

export function App(props: {
	stores: PakkiAppStores;
}) {
	useEffect(() => {
		props.stores.router.redirectFallbackIfNeeded();
	}, [props.stores.router]);

	return (
		<PakkiStoresProvider stores={props.stores}>
			<PakkiShell
				router={props.stores.router}
				session={props.stores.session}
				preferences={props.stores.preferences}
				overlay={props.stores.overlay}
			/>
			<OverlayHost
				overlay={props.stores.overlay}
				session={props.stores.session}
			/>
		</PakkiStoresProvider>
	);
}
