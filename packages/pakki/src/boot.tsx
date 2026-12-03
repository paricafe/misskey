/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createRoot } from 'react-dom/client';
import { App, createPakkiAppStores } from './App.js';
import './styles/pakki-tokens.scss';

function removeSplashScreen(): void {
	const splash = window.document.getElementById('splash');
	if (!splash) return;
	splash.style.opacity = '0';
	splash.style.pointerEvents = 'none';
	window.setTimeout(() => {
		splash.remove();
	}, 260);
}

function ensureMountContainer(): HTMLElement {
	const existing = window.document.getElementById('misskey_app');
	if (existing) return existing;
	const created = window.document.createElement('div');
	created.id = 'misskey_app';
	window.document.body.appendChild(created);
	return created;
}

async function bootPakkiStandalone(): Promise<void> {
	if (import.meta.env.DEV) {
		await import('@tabler/icons-webfont/dist/tabler-icons.scss');
	} else {
		await import('icons-subsetter/built/tabler-icons-pakki.css');
	}

	const stores = createPakkiAppStores();
	const mountEl = ensureMountContainer();
	const root = createRoot(mountEl);
	root.render(<App stores={stores} />);

	window.onerror = null;
	window.onunhandledrejection = null;
	(window as Window & { __PAKKI_STANDALONE__?: boolean }).__PAKKI_STANDALONE__ = true;
	removeSplashScreen();
}

void bootPakkiStandalone();
