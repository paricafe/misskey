/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/styles/pakki-base.scss';
import '@/styles/pakki-mfm-global.scss';
import '@pakki-icons';
import '@/styles/pakki-cjk-font.css';
import '@/styles/pakki-fonts.scss';
import '@/styles/pakki-theme.scss';
import '@/styles/pakki-contrast.scss';
import '@/styles/pakki-surfaces.scss';
import { createRoot, type Root } from 'react-dom/client';
import { initSwOrderListener, resolveBootLoginIdIfPresent } from '@/core/account-ops.js';
import { connectStreamChannel, disposeStream, ensureStreamConnected, pakkiApi } from '@/core/api.js';
import { initI18n, resolveActiveLang } from '@/core/i18n.js';
import { bindReloadBroadcastChannel } from '@/core/idb.js';
import {
	getPakkiPreferencesProfile,
	getStoreVal,
	hydrateLegacyAccountDeviceStore,
	initLegacyDeviceLiveSync,
	subscribeAnyPref,
	subscribeStoreKey,
} from '@/core/preferences.js';
import { initRouter, isTimelineRouteMatch, getRouteMatch } from '@/core/router.js';
import {
	fetchCustomEmojisIfNeeded,
	getAccount,
	refreshCurrentAccount,
	refreshInstanceIfStale,
	restoreDesktopUiTempIfNeeded,
} from '@/core/session.js';
import { hydrateFontSize, initThemeRuntime } from '@/core/theme.js';
import { initPakkiCustomCss } from '@/views/settings/CustomCssDataSaverSections.js';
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
	bindReloadBroadcastChannel();
	initLegacyDeviceLiveSync();
	initSwOrderListener();
	if (await resolveBootLoginIdIfPresent()) return;

	const html = window.document.documentElement;
	html.setAttribute('lang', resolveActiveLang());
	hydrateFontSize();

	await Promise.all([initI18n(), hydrateLegacyAccountDeviceStore()]);

	initRouter();
	const getTimeline = () => isTimelineRouteMatch(getRouteMatch());
	initThemeRuntime(getTimeline);
	initPakkiCustomCss();

	let autoBackupTimer: number | null = null;
	const clearAutoBackupTimer = () => {
		if (autoBackupTimer != null) {
			window.clearTimeout(autoBackupTimer);
			autoBackupTimer = null;
		}
	};
	const scheduleAutoCloudBackup = () => {
		clearAutoBackupTimer();
		if (!getStoreVal('enablePreferencesAutoCloudBackup') || !getAccount()) return;
		autoBackupTimer = window.setTimeout(() => {
			autoBackupTimer = null;
			if (!getStoreVal('enablePreferencesAutoCloudBackup') || !getAccount()) return;
			const profile = getPakkiPreferencesProfile();
			void pakkiApi('i/registry/set', {
				scope: ['clientPreferencesProfiles'],
				key: profile.name || 'Pakki Default',
				value: profile,
			}).catch(() => {});
		}, 2500);
	};
	const unsubAutoBackupPref = subscribeAnyPref(scheduleAutoCloudBackup);
	const unsubAutoBackupToggle = subscribeStoreKey('enablePreferencesAutoCloudBackup', scheduleAutoCloudBackup);

	const mountEl = getOrCreateMountRoot();
	const reactRoot: Root = createRoot(mountEl);
	reactRoot.render(<App />);

	window.onerror = null;
	window.onunhandledrejection = null;
	removeSplash();

	const account = getAccount();
	const warmupTimer = window.setTimeout(() => {
		if (account) {
			ensureStreamConnected();
			connectStreamChannel('main', undefined, () => {});
		}
		void refreshInstanceIfStale();
		void fetchCustomEmojisIfNeeded();
		if (account) void refreshCurrentAccount();
	}, 200);

	window.addEventListener('beforeunload', () => {
		window.clearTimeout(warmupTimer);
		clearAutoBackupTimer();
		unsubAutoBackupPref();
		unsubAutoBackupToggle();
		disposeStream();
	}, { once: true });
}

void bootPakki();
