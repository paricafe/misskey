/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/styles/pakki-base.scss';
import '@/styles/pakki-mfm-global.scss';
import '@pakki-icons';
import '@/styles/pakki-cjk-font.css';
import '@/styles/pakki-theme.scss';
import '@/styles/pakki-contrast.scss';
import '@/styles/pakki-surfaces.scss';
import { createRoot, type Root } from 'react-dom/client';
import { connectStreamChannel, disposeStream, ensureStreamConnected } from '@/core/api.js';
import { initI18n, resolveActiveLang } from '@/core/i18n.js';
import { initRouter, isTimelineRouteMatch, getRouteMatch } from '@/core/router.js';
import {
	fetchCustomEmojisIfNeeded,
	getAccount,
	refreshCurrentAccount,
	refreshInstanceIfStale,
	restoreDesktopUiTempIfNeeded,
} from '@/core/session.js';
import { applyPakkiDocumentState, initThemeRuntime } from '@/core/theme.js';
import { App } from '@/App.js';

function removeSplash(): void {
	const splash = window.document.getElementById('splash');
	if (!splash) return;
	splash.style.opacity = '0';
	splash.style.pointerEvents = 'none';
	window.setTimeout(() => {
		splash.remove();
	}, 1000);
}

function getOrCreateMountRoot(): HTMLElement {
	const existing = window.document.getElementById('misskey_app');
	if (existing) return existing;
	const el = window.document.createElement('div');
	el.id = 'misskey_app';
	window.document.body.appendChild(el);
	return el;
}

async function bootPakki(): Promise<void> {
	if (restoreDesktopUiTempIfNeeded()) return;

	const html = window.document.documentElement;
	html.setAttribute('lang', resolveActiveLang());

	await initI18n();

	initRouter();
	const getTimeline = () => isTimelineRouteMatch(getRouteMatch());
	applyPakkiDocumentState({ isTimelineRoute: getTimeline() });
	initThemeRuntime(getTimeline);

	const mountEl = getOrCreateMountRoot();
	const reactRoot: Root = createRoot(mountEl);
	reactRoot.render(<App />);

	window.onerror = null;
	window.onunhandledrejection = null;
	removeSplash();

	const account = getAccount();
	if (account) {
		ensureStreamConnected();
		connectStreamChannel('main', undefined, () => {});
	}

	const warmup = () => {
		void refreshInstanceIfStale();
		void fetchCustomEmojisIfNeeded();
		if (account) void refreshCurrentAccount();
	};
	if (typeof window.requestIdleCallback === 'function') {
		window.requestIdleCallback(warmup, { timeout: 1000 });
	} else {
		window.setTimeout(warmup, 0);
	}

	window.addEventListener('beforeunload', () => {
		disposeStream();
	}, { once: true });
}

void bootPakki();
