/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import '@/styles/pakki-base.scss';
import '@/styles/pakki-mfm-global.scss';
import '@pakki-icons';
import '@/styles/pakki-fonts.scss';
import '@/styles/pakki-theme.scss';
import '@/styles/pakki-contrast.scss';
import '@/styles/pakki-surfaces.scss';
import { createElement, Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { apiUrl, isSafeMode } from '@@/js/config.js';
import { resolvePariClientHeader } from '@@/js/client-telemetry.js';
import { cleanupLegacyTimelineSnapshotDatabase } from '@@/js/timeline-snapshot-cache.js';
import {
	SW_BOOT_DESCRIPTOR_IDB_KEY,
	claimSwBootTimelinePrefetchDetailed,
} from '@@/js/sw-boot-descriptor.js';
import type { SwBootPrefetchDescriptor } from '@@/js/sw-boot-descriptor.js';
import { retryDynamicImport } from '@@/js/network.js';
import { initPwaInstallCapture } from '@@/js/pwa-install.js';
import { activateWaitingSwBeforeReload } from '@@/js/sw-update.js';
import { resolvePwaHandoffOnBoot } from '@@/js/pwa-handoff.js';
import { requestSwBootShellWarmup, scheduleSplashHandoff } from '@@/js/splash-handoff.js';
import {
	disposeExperienceTelemetry,
	initExperienceTelemetry,
	startExperienceTelemetryCollectors,
	markBootPhase,
} from '@@/js/telemetry/index.js';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import type { PakkiBridge } from '@/core/types.js';
import type { PakkiNotificationToastItem } from '@/overlays/PakkiToast.js';
import type { PakkiAnnouncementItem } from '@/overlays/PakkiTopBanners.js';
import { setPakkiApiRuntime } from '@/core/api-client.js';
import {
	armPakkiBootGate,
	cancelPakkiWarmupGroup,
	disposePakkiWarmup,
	enqueuePakkiRouteWarmup,
	enqueuePakkiTaskWarmup,
	enqueuePakkiWarmup,
	isPakkiBootGatePending,
	markPakkiBootSettled,
	onPakkiBootSettled,
} from '@/core/pakki-warmup.js';
import { setPakkiThreadConversationLookup } from '@/core/runtime.js';
import {
	warmupPakkiDriveFileSelectDialog,
	warmupPakkiUploaderDialog,
} from '@/drive/drive-launchers.js';
import { PakkiMfm } from '@/mfm/PakkiMfm.js';
import { warmupPakkiEmojiPickerDialog } from '@/emoji/emoji-picker-controller.js';
import { disposePakkiEmojiWarmup, initPakkiEmojiWarmup } from '@/emoji/pakki-emoji-warmup.js';
import {
	pakkiConfirm,
	pakkiSelectDialog,
	pakkiSuccess,
	warmupPakkiMediaLightbox,
} from '@/overlays/PakkiOverlayHost.js';
import {
	PakkiAnnouncementDialog,
	PakkiTopBanners,
} from '@/overlays/PakkiTopBanners.js';
import { PakkiUpdatedDialog } from '@/overlays/PakkiUpdatedDialog.js';
import { registerPakkiBatch3Routes, registerPakkiBatch4Routes } from '@/pages/core-routes.js';
import { registerPakkiBatch5Routes } from '@/pages/batch5-routes.js';
import { registerPakkiBatch5BRoutes } from '@/pages/batch5b-routes.js';
import { registerPakkiBatch6Routes } from '@/pages/batch6-routes.js';
import { registerPakkiNotFoundRoute } from '@/pages/tools/PakkiNotFoundPage.js';
import {
	clearPakkiBootTimelinePrefetch,
	resolvePakkiBootTimelineTarget,
	startPakkiBootTimelinePrefetch,
} from '@/pages/timeline/PakkiTimelinePage.js';
import { subscribePakkiShortcuts } from '@/overlays/overlay-stack.js';
import { PakkiApp } from '@/shell/PakkiApp.js';
import { PakkiGlobalChrome } from '@/shell/PakkiGlobalChrome.js';
import { initSwOrderListener, resolveBootLoginIdIfPresent } from '@/runtime/account-ops.js';
import {
	createPakkiApiRuntime,
	disposeStream,
	getIsStreamDisconnected,
	ingestPakkiApiPayload,
	initMainStreamBindings,
	pakkiApi,
	subscribeStreamStatus,
} from '@/runtime/api.js';
import { subscribeGlobalEvent } from '@/runtime/global-events.js';
import { i18n, initI18n, resolveActiveLang } from '@/runtime/i18n.js';
import { bindReloadBroadcastChannel, closeCachedKeyvalDb, idbSet, isSigningOut, postReloadSignal } from '@/runtime/idb.js';
import {
	checkRestoreBackupSuggestion,
	cloudBackup,
	getPref,
	getShouldSuggestRestoreBackup,
	getStoreVal,
	hideRestoreBackupSuggestion,
	hydrateLegacyAccountDeviceStore,
	initLegacyDeviceLiveSync,
	listCloudBackups,
	restoreCloudBackup,
	subscribeAnyPref,
	subscribeRestoreBackupSuggestion,
	subscribeStoreKey,
	usePref,
} from '@/runtime/preferences.js';
import { dismissReloadSuggestion, useReloadSuggested, watchModuleLoadFailures } from '@/runtime/reload-suggest.js';
import { onPageExit } from '@/runtime/page-exit.js';
import { bindShellScrollElement, commitRouteScroll, getCurrentFullPath, initRouter, isTimelineRoutePath, navigateTo, subscribeRoute } from '@/runtime/router.js';
import {
	PAKKI_VERSION,
	fetchCustomEmojisIfNeeded,
	hydrateCachedCustomEmojis,
	getAccount,
	getInstance,
	recordClientVersion,
	refreshCurrentAccount,
	refreshInstanceIfStale,
	restoreDesktopUiTempIfNeeded,
	subscribeSession,
	useSession,
} from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { initializeSw } from '@/runtime/sw.js';
import { initThemeRuntime, isThemePreviewMode, setPreviewTheme, subscribeThemeRuntime } from '@/runtime/theme.js';
import { PakkiStandaloneProviders } from '@/host/PakkiStandaloneProviders.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { startPakkiPreferenceSync } from '@/host/preference-sync.js';
import { startPakkiNavSync } from '@/host/nav-sync.js';
import { startPakkiTimelineSync } from '@/host/timeline-sync.js';
import { resolvePakkiTimelineSrc } from '@/host/timeline-sources.js';
import { getCachedThreadConversation } from '@/host/media-and-emoji-helpers.js';

let serifFontRequested = false;

async function ensurePakkiSerifFontLoaded(): Promise<void> {
	if (serifFontRequested) return;
	serifFontRequested = true;
	// Registering hundreds of unused unicode ranges slows WebKit's view transition cleanup.
	const local = await window.document.fonts?.load?.('16px PakkiCJKLocal', '漢').catch((error: unknown) => {
		if (!(error instanceof DOMException && error.name === 'NetworkError')) {
			console.warn('Pakki local serif lookup failed', error);
		}
		return [];
	});
	if (!local?.length) {
		try {
			await retryDynamicImport(() => import('@/styles/pakki-cjk-font.css'));
		} catch (err) {
			serifFontRequested = false;
			console.warn('Pakki CJK serif stylesheet failed to load', err);
		}
	}
}

async function waitForBootCssReady(): Promise<boolean> {
	const cssReady = (window as Window & {
		__MISSKEY_BOOT_CSS_READY__?: Promise<{ ok?: boolean } | void>;
	}).__MISSKEY_BOOT_CSS_READY__;
	if (!cssReady || typeof cssReady.then !== 'function') return true;
	try {
		const result = await cssReady;
		if (result && typeof result === 'object' && result.ok === false) {
			return false;
		}
	} catch {
		return false;
	}
	return true;
}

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

function describeNotificationToast(notification: Misskey.entities.Notification): PakkiNotificationToastItem {
	const actor = 'user' in notification && notification.user
		? (notification.user.name || `@${notification.user.username}`)
		: undefined;
	const noteText = 'note' in notification && notification.note?.text ? notification.note.text : undefined;
	switch (notification.type) {
		case 'follow':
			return { id: notification.id, title: actor, body: i18n.ts._notification.youWereFollowed };
		case 'receiveFollowRequest':
			return { id: notification.id, title: actor, body: i18n.ts._notification.youReceivedFollowRequest };
		case 'followRequestAccepted':
			return { id: notification.id, title: actor, body: i18n.ts._notification.yourFollowRequestAccepted };
		case 'mention':
			return { id: notification.id, title: actor ?? i18n.ts._notification._types.mention, body: noteText };
		case 'reply':
			return { id: notification.id, title: actor ?? i18n.ts._notification._types.reply, body: noteText };
		case 'renote':
			return { id: notification.id, title: actor ?? i18n.ts._notification._types.renote, body: noteText };
		case 'quote':
			return { id: notification.id, title: actor ?? i18n.ts._notification._types.quote, body: noteText };
		case 'reaction':
			return {
				id: notification.id,
				title: actor,
				body: `${i18n.ts.reaction}${notification.reaction ? ` ${notification.reaction}` : ''}`,
			};
		case 'test':
			return { id: notification.id, title: i18n.ts._notification.testNotification };
		default: {
			const fallbackTitle = (i18n.ts._notification._types as Record<string, string | undefined>)[notification.type];
			return { id: notification.id, title: actor ?? fallbackTitle ?? notification.type, body: noteText };
		}
	}
}

function PakkiStandaloneBanners() {
	const reloadSuggested = useReloadSuggested();
	const restoreSuggested = useSyncExternalStore(
		subscribeRestoreBackupSuggestion,
		getShouldSuggestRestoreBackup,
		getShouldSuggestRestoreBackup,
	);
	const themePreview = useSyncExternalStore(subscribeThemeRuntime, isThemePreviewMode, isThemePreviewMode);
	const session = useSession();

	const handleRestoreBackup = useCallback(async () => {
		try {
			const backups = await listCloudBackups();
			if (backups.length === 0) {
				hideRestoreBackupSuggestion();
				return;
			}
			let targetName = backups[0]?.name;
			if (backups.length > 1) {
				const selected = await pakkiSelectDialog<string>({
					title: i18n.ts._preferencesBackup.selectBackupToRestore,
					items: backups.map((item) => ({ label: item.name, value: item.name })),
				});
				if (selected.canceled || !selected.result) return;
				targetName = selected.result;
			}
			if (!targetName) return;
			await restoreCloudBackup(targetName);
			await pakkiSuccess();
			window.location.reload();
		} catch (err) {
			console.error('[pakki] Failed to restore cloud backup:', err);
		}
	}, []);

	const bannerAnnouncements: PakkiAnnouncementItem[] = (session.account?.unreadAnnouncements ?? [])
		.filter((item) => item.display !== 'dialog')
		.map((item) => ({
			id: item.id,
			title: item.title,
			text: item.text,
			icon: item.icon,
			display: item.display,
			needConfirmationToRead: item.needConfirmationToRead,
		}));

	return createElement(PakkiTopBanners, {
		reloadSuggestion: {
			showing: reloadSuggested != null,
			message: reloadSuggested === 'version' ? i18n.ts.newVersionOfClientAvailable : undefined,
			onReload: () => {
				if (reloadSuggested === 'version') {
					activateWaitingSwBeforeReload(() => {
						postReloadSignal(null);
						window.location.reload();
					});
					return;
				}
				window.location.reload();
			},
			onSkip: () => dismissReloadSuggestion(),
		},
		preferenceRestore: {
			showing: restoreSuggested,
			onRestore: () => {
				void handleRestoreBackup();
			},
			onSkip: () => hideRestoreBackupSuggestion(),
		},
		themePreview: {
			showing: themePreview,
			onRestore: () => setPreviewTheme(null),
			onOpenSettings: () => navigateTo('/settings/theme'),
		},
		announcements: bannerAnnouncements.length > 0
			? {
				items: bannerAnnouncements,
				onNavigateAnnouncement: (id) => navigateTo(`/announcements/${id}`),
			}
			: undefined,
	});
}

function PakkiStandaloneChrome({ bridge }: { bridge: PakkiBridge }) {
	const session = useSession();
	const notificationPosition = usePref('notificationPosition');
	const [notifications, setNotifications] = useState<PakkiNotificationToastItem[]>([]);
	const [dismissedDisconnect, setDismissedDisconnect] = useState(false);
	const [activeDialogAnnouncement, setActiveDialogAnnouncement] = useState<PakkiAnnouncementItem | null>(null);
	const shownAnnouncementIdsRef = useRef<Set<string>>(new Set());
	const streamDisconnected = useSyncExternalStore(
		subscribeStreamStatus,
		getIsStreamDisconnected,
		getIsStreamDisconnected,
	);

	useEffect(() => {
		if (!streamDisconnected) {
			setDismissedDisconnect(false);
		}
	}, [streamDisconnected]);

	useEffect(() => {
		const timers = new Set<number>();
		const unsub = subscribeGlobalEvent('clientNotification', (notification) => {
			if (getPref('notificationPosition') === 'close') return;
			if (window.document.visibilityState !== 'visible') return;
			const item = describeNotificationToast(notification);
			setNotifications((prev) => [item, ...prev].slice(0, 3));
			const timerId = window.setTimeout(() => {
				timers.delete(timerId);
				setNotifications((prev) => prev.filter((x) => x.id !== item.id));
			}, 6000);
			timers.add(timerId);
		});
		return () => {
			unsub();
			for (const timerId of timers) window.clearTimeout(timerId);
			timers.clear();
		};
	}, []);

	useEffect(() => {
		let safemodeCount = 0;
		let safemodeTimer: number | null = null;
		const onKeydown = (ev: globalThis.KeyboardEvent) => {
			const key = ev.key.toLowerCase();
			if (key === 's') {
				ev.preventDefault();
				navigateTo('/search');
				return;
			}
			if (key === 'g') {
				safemodeCount += 1;
				if (safemodeTimer != null) window.clearTimeout(safemodeTimer);
				if (safemodeCount >= 5) {
					safemodeCount = 0;
					ev.preventDefault();
					void pakkiConfirm({
						type: 'warning',
						text: i18n.ts.safeModeEnabled,
					}).then(({ canceled }) => {
						if (canceled) return;
						pakkiStorage.setItem('isSafeMode', 'true');
						window.location.reload();
					});
					return;
				}
				safemodeTimer = window.setTimeout(() => {
					safemodeCount = 0;
					safemodeTimer = null;
				}, 300);
			}
		};
		const release = subscribePakkiShortcuts(onKeydown);
		return () => {
			release();
			if (safemodeTimer != null) window.clearTimeout(safemodeTimer);
		};
	}, []);

	useEffect(() => {
		if (activeDialogAnnouncement != null) return;
		const unreadDialogs = (session.account?.unreadAnnouncements ?? []).filter(
			(item) => item.display === 'dialog' && !shownAnnouncementIdsRef.current.has(item.id),
		);
		const next = unreadDialogs[0];
		if (next) {
			shownAnnouncementIdsRef.current.add(next.id);
			setActiveDialogAnnouncement({
				id: next.id,
				title: next.title,
				text: next.text,
				icon: next.icon,
				display: next.display,
				needConfirmationToRead: next.needConfirmationToRead,
			});
		}
	}, [activeDialogAnnouncement, session.account?.unreadAnnouncements]);

	useEffect(() => {
		return subscribeGlobalEvent('announcementCreated', ({ announcement }) => {
			if (announcement.display !== 'dialog') return;
			if (shownAnnouncementIdsRef.current.has(announcement.id)) return;
			shownAnnouncementIdsRef.current.add(announcement.id);
			setActiveDialogAnnouncement({
				id: announcement.id,
				title: announcement.title,
				text: announcement.text,
				icon: announcement.icon,
				display: announcement.display,
				needConfirmationToRead: announcement.needConfirmationToRead,
			});
		});
	}, []);

	const handleExitSafeMode = useCallback(() => {
		pakkiStorage.removeItem('isSafeMode');
		const url = new URL(window.location.href);
		url.searchParams.delete('safemode');
		window.location.href = url.toString();
	}, []);

	const account = session.account;
	return createElement(
		'div',
		null,
		createElement(PakkiGlobalChrome, {
			notifications,
			notificationPosition,
			streamDisconnected: streamDisconnected && !dismissedDisconnect,
			onReloadStream: () => window.location.reload(),
			onDismissStreamDisconnected: () => setDismissedDisconnect(true),
			isDevBuild: _DEV_,
			isBot: Boolean(account?.isBot),
			isSafeMode,
			onExitSafeMode: handleExitSafeMode,
		}),
		activeDialogAnnouncement
			? createElement(PakkiAnnouncementDialog, {
				announcement: activeDialogAnnouncement,
				renderText: (text) => createElement(PakkiMfm, { text }),
				onConfirmRead: async (item) => {
					try {
						await pakkiApi('i/read-announcement', { announcementId: item.id });
					} catch (err) {
						console.warn('[pakki] Failed to confirm announcement read:', err);
					}
					bridge.actions.markAnnouncementReadLocally?.(item.id);
					return true;
				},
				onClosed: () => setActiveDialogAnnouncement(null),
			})
			: null,
	);
}

function PakkiStandaloneRoot({ bridge }: { bridge: PakkiBridge }) {
	const selectableAll = usePref('makeEveryTextElementsSelectable');
	const fontSize = usePref('fontSize');
	const [showUpdatedDialog, setShowUpdatedDialog] = useState(false);

	useEffect(() => {
		if (recordClientVersion(PAKKI_VERSION) && getAccount()) {
			setShowUpdatedDialog(true);
		}
	}, []);

	useEffect(() => {
		const html = window.document.documentElement;
		html.classList.toggle('forceSelectableAll', selectableAll);
		for (const klass of [...html.classList.values()]) {
			if (klass.startsWith('f-')) html.classList.remove(klass);
		}
		html.classList.add(`f-${fontSize}`);
	}, [fontSize, selectableAll]);

	const handleScrollContainerReady = useCallback((el: HTMLElement | null) => {
		bindShellScrollElement(el, { deferRouteScroll: true });
	}, []);
	const renderRouteProviders = useCallback(
		(children: React.ReactNode) => createElement(PakkiStandaloneProviders, null, children),
		[],
	);
	const renderBanners = useCallback(() => createElement(PakkiStandaloneBanners), []);
	const renderGlobalChrome = useCallback(() => createElement(PakkiStandaloneChrome, { bridge }), [bridge]);

	return createElement(Fragment, null,
		createElement(PakkiApp, {
			bridge,
			onScrollContainerReady: handleScrollContainerReady,
			onShownRouteCommit: commitRouteScroll,
			renderRouteProviders,
			renderBanners,
			renderGlobalChrome,
		}),
		showUpdatedDialog
			? createElement(PakkiUpdatedDialog, {
				version: PAKKI_VERSION,
				onClosed: () => setShowUpdatedDialog(false),
			})
			: null,
	);
}

async function bootPakki(): Promise<void> {
	const bootWindow = window as Window & {
		__MISSKEY_BOOT_ABORTED__?: boolean;
		__MISSKEY_ENTRY_EXECUTING__?: boolean;
	};
	if (bootWindow.__MISSKEY_BOOT_ABORTED__ || bootWindow.__MISSKEY_ENTRY_EXECUTING__) {
		return;
	}
	bootWindow.__MISSKEY_ENTRY_EXECUTING__ = true;
	markBootPhase('start');
	let isAppMounted = false;
	const stopModuleLoadWatch = watchModuleLoadFailures(PAKKI_VERSION, { isMounted: () => isAppMounted });
	initPwaInstallCapture();
	if (await resolvePwaHandoffOnBoot({ currentVersion: PAKKI_VERSION })) {
		stopModuleLoadWatch();
		return;
	}
	if (restoreDesktopUiTempIfNeeded()) {
		stopModuleLoadWatch();
		return;
	}
	bindReloadBroadcastChannel();
	initLegacyDeviceLiveSync();
	initSwOrderListener();
	if (await resolveBootLoginIdIfPresent()) {
		stopModuleLoadWatch();
		return;
	}

	const html = window.document.documentElement;
	html.setAttribute('lang', resolveActiveLang());

	setPakkiApiRuntime(createPakkiApiRuntime());
	armPakkiBootGate(3000);
	const didStartBootTimelinePrefetch = (() => {
		const bootAccount = getAccount();
		const bootInstance = getInstance();
		const bootTl = getStoreVal('tl');
		return startPakkiBootTimelinePrefetch({
			fullPath: `${window.location.pathname || '/'}${window.location.search}`,
			accountId: bootAccount?.id ?? null,
			signedIn: bootAccount != null,
			ltlAvailable: bootInstance.policies?.ltlAvailable ?? true,
			gtlAvailable: bootInstance.policies?.gtlAvailable ?? true,
			timelineSrc: resolvePakkiTimelineSrc(bootTl.src),
			rawFilter: bootTl.filter,
			claimPrefetch: (key, signal) => claimSwBootTimelinePrefetchDetailed<Misskey.entities.Note>({
				key,
				signal,
				onIngest: ingestPakkiApiPayload,
			}),
		});
	})();

	const syncPakkiSwBootDescriptor = () => {
		const storedUi = pakkiStorage.getItem('ui');
		if (isSigningOut() || storedUi === 'default' || storedUi === 'deck') return;
		const account = getAccount();
		const inst = getInstance();
		const tl = getStoreVal('tl');
		const target = isSafeMode
			? null
			: resolvePakkiBootTimelineTarget({
				fullPath: '/timeline',
				accountId: account?.id ?? null,
				signedIn: account != null,
				ltlAvailable: inst.policies?.ltlAvailable ?? true,
				gtlAvailable: inst.policies?.gtlAvailable ?? true,
				timelineSrc: resolvePakkiTimelineSrc(tl.src),
				rawFilter: tl.filter,
			});
		const token = account?.token ?? null;
		const descriptor: SwBootPrefetchDescriptor = {
			v: 1,
			host: window.location.host,
			ui: 'pakki',
			accountId: account?.id ?? null,
			token,
			clientHeader: token ? resolvePariClientHeader('pakki') : null,
			timeline: target
				? {
					endpoint: target.endpoint,
					body: target.requestParams,
					key: target.key,
					supportsRootPath: account != null,
				}
				: null,
			updatedAt: Date.now(),
		};
		void idbSet(SW_BOOT_DESCRIPTOR_IDB_KEY, descriptor).catch(() => {});
	};

	const deviceStoreHydration = hydrateLegacyAccountDeviceStore().catch(() => {});
	if (isTimelineRoutePath()) {
		await initI18n();
	} else {
		await Promise.all([initI18n(), deviceStoreHydration]);
	}
	if (!(await waitForBootCssReady())) {
		clearPakkiBootTimelinePrefetch();
		stopModuleLoadWatch();
		return;
	}
	markBootPhase('css_ready');

	setPakkiThreadConversationLookup(getCachedThreadConversation);
	initRouter();
	initThemeRuntime(() => isTimelineRoutePath());

	const loadPresetFonts = () => {
		const preset = getPref('pakkiFont');
		if (preset === 'serif' || preset === 'rcmd') void ensurePakkiSerifFontLoaded();
	};
	loadPresetFonts();
	const unsubFontPref = subscribeAnyPref(loadPresetFonts);

	const isSignedIn = () => getAccount() != null;
	const routeDisposers = [
		registerPakkiBatch3Routes({
			isSignedIn,
			getChatAvailability: () => getAccount()?.policies?.chatAvailability,
			onNavigate: navigateTo,
		}),
		registerPakkiBatch4Routes({
			isSignedIn,
			onNavigate: navigateTo,
		}),
		registerPakkiBatch5Routes({
			isSignedIn,
			onNavigate: navigateTo,
		}),
		registerPakkiBatch5BRoutes({
			isSignedIn,
			isAdmin: () => Boolean(getAccount()?.isAdmin),
			isModerator: () => Boolean(getAccount()?.isAdmin || getAccount()?.isModerator),
			canManageCustomEmojis: () => Boolean(getAccount()?.isAdmin || getAccount()?.policies?.canManageCustomEmojis),
			canManageAvatarDecorations: () => Boolean(getAccount()?.isAdmin || getAccount()?.policies?.canManageAvatarDecorations),
			onNavigate: navigateTo,
		}),
		registerPakkiBatch6Routes({
			isSignedIn,
			onNavigate: navigateTo,
		}),
		registerPakkiNotFoundRoute({
			onNavigate: navigateTo,
		}),
	];

	const bridge = createStandalonePakkiBridge();
	const stopTimelineSync = startPakkiTimelineSync(bridge);
	const stopNavSync = startPakkiNavSync();
	const stopPreferenceSync = startPakkiPreferenceSync();
	const unsubRouteWarmup = subscribeRoute(() => {
		cancelPakkiWarmupGroup('page:');
	});

	let autoBackupTimer: number | null = null;
	const clearAutoBackupTimer = () => {
		if (autoBackupTimer != null) {
			window.clearTimeout(autoBackupTimer);
			autoBackupTimer = null;
		}
	};
	const scheduleAutoCloudBackup = () => {
		clearAutoBackupTimer();
		const account = getAccount();
		if (!getStoreVal('enablePreferencesAutoCloudBackup') || !account) return;
		autoBackupTimer = window.setTimeout(() => {
			autoBackupTimer = null;
			if (!getStoreVal('enablePreferencesAutoCloudBackup') || getAccount()?.token !== account.token) return;
			void cloudBackup().catch((err) => {
				console.warn('[pakki] Auto cloud backup failed:', err);
			});
		}, 2500);
	};
	const unsubAutoBackupPref = subscribeAnyPref(scheduleAutoCloudBackup);
	const unsubAutoBackupToggle = subscribeStoreKey('enablePreferencesAutoCloudBackup', scheduleAutoCloudBackup);
	syncPakkiSwBootDescriptor();
	const unsubBootDescTl = subscribeStoreKey('tl', syncPakkiSwBootDescriptor);
	const unsubBootDescSession = subscribeSession(syncPakkiSwBootDescriptor);

	const mountEl = getOrCreateMountRoot();
	initExperienceTelemetry({
		ui: 'pakki',
		deferCollectors: true,
		version: PAKKI_VERSION,
		apiUrl,
		mediaProxy: getInstance()?.mediaProxy ?? null,
		sampleRate: (getInstance() as { clientTelemetrySampleRate?: number } | null)?.clientTelemetrySampleRate ?? 1.0,
		isDev: _DEV_,
		getRoutePath: () => getCurrentFullPath(),
	});
	const reactRoot: Root = createRoot(mountEl);
	reactRoot.render(createElement(PakkiStandaloneRoot, { bridge }));
	isAppMounted = true;
	markBootPhase('app_mount');

	window.onerror = null;
	window.onunhandledrejection = null;
	scheduleSplashHandoff({
		awaitBootSettled: didStartBootTimelinePrefetch && isTimelineRoutePath(),
		isBootSettled: () => !isPakkiBootGatePending(),
		onBootSettled: onPakkiBootSettled,
		onDismiss: () => {
			removeSplash();
			markBootPhase('splash_dismiss');
		},
	});

	if (!isTimelineRoutePath()) {
		window.requestAnimationFrame(() => {
			markPakkiBootSettled();
		});
	}

	const runPostMount = () => {
		if (!window.document.querySelector('meta[name="mk-sw-shell"]') && 'serviceWorker' in navigator) {
			enqueuePakkiWarmup({
				id: 'boot:sw-shell-warm',
				group: 'boot:extras',
				lane: 'idle',
				priority: 3,
				mode: 'once',
				resource: 'network',
				allowOnSaveData: false,
				run: async () => {
					await requestSwBootShellWarmup();
				},
			});
		}
		startExperienceTelemetryCollectors();
		cleanupLegacyTimelineSnapshotDatabase();
		enqueuePakkiWarmup({
			id: 'boot:instance-meta',
			group: 'boot:sync',
			lane: 'idle',
			priority: 2,
			mode: 'repeatable',
			resource: 'network',
			allowOnSaveData: true,
			run: async (signal) => {
				await refreshInstanceIfStale({ background: true, signal });
			},
		});
		void hydrateCachedCustomEmojis().then((hasCached) => {
			enqueuePakkiWarmup({
				id: 'boot:emojis-sync',
				group: 'boot:sync',
				lane: 'idle',
				priority: hasCached ? 3 : 2,
				mode: 'repeatable',
				resource: 'network',
				allowOnSaveData: false,
				run: async () => {
					await fetchCustomEmojisIfNeeded();
				},
			});
		});
		const current = getAccount();
		if (current?.token) {
			enqueuePakkiWarmup({
				id: 'boot:account-refresh',
				group: 'boot:sync',
				lane: 'idle',
				priority: 1,
				mode: 'repeatable',
				resource: 'network',
				allowOnSaveData: true,
				run: async (signal) => {
					await refreshCurrentAccount({ background: true, signal });
				},
			});
			enqueuePakkiWarmup({
				id: 'boot:prefs-backup-check',
				group: 'boot:sync',
				lane: 'idle',
				priority: 3,
				mode: 'once',
				resource: 'network',
				allowOnSaveData: false,
				run: async (signal) => {
					await checkRestoreBackupSuggestion(current.createdAt, { background: true, signal });
				},
			});
		}
		initMainStreamBindings();
		initializeSw();

		// P0: Core interactive dialogs & overlays (staggered idle queue)
		enqueuePakkiTaskWarmup('overlay:media-lightbox', warmupPakkiMediaLightbox, 1);
		enqueuePakkiTaskWarmup('overlay:emoji-picker', () => warmupPakkiEmojiPickerDialog().then(() => {
			initPakkiEmojiWarmup();
		}), 1);
		if (current?.token) {
			enqueuePakkiTaskWarmup('overlay:drive-file-select', warmupPakkiDriveFileSelectDialog, 0);
			enqueuePakkiTaskWarmup('overlay:uploader', warmupPakkiUploaderDialog, 0);
		}

		// P1: Bottom dock & high-frequency lazy core pages
		const snap = bridge.getSnapshot();
		if (snap.user?.chatAvailable) {
			enqueuePakkiRouteWarmup('/chat', 1);
			enqueuePakkiRouteWarmup('/chat/user/_warmup_', 1);
		}
		enqueuePakkiRouteWarmup('/tags/_warmup_', 1);
		enqueuePakkiRouteWarmup('/@_warmup_/following', 1);

		// P2: Active navigation rail items & settings
		for (const item of snap.navPrimary) {
			if (item.to) enqueuePakkiRouteWarmup(item.to, 2);
		}
		if (current?.token) {
			enqueuePakkiRouteWarmup('/settings', 2);
		}
	};
	if (typeof window.requestIdleCallback === 'function') {
		window.requestIdleCallback(runPostMount, { timeout: 1000 });
	} else {
		window.setTimeout(runPostMount, 0);
	}

	onPageExit(() => {
		stopModuleLoadWatch();
		disposeExperienceTelemetry({ flush: true });
		disposePakkiEmojiWarmup();
		disposePakkiWarmup();
		clearAutoBackupTimer();
		unsubFontPref();
		unsubAutoBackupPref();
		unsubAutoBackupToggle();
		unsubBootDescTl();
		unsubBootDescSession();
		for (const disposeRoute of routeDisposers) disposeRoute();
		stopPreferenceSync();
		unsubRouteWarmup();
		stopNavSync();
		stopTimelineSync();
		disposeStream();
		closeCachedKeyvalDb();
		bridge.dispose();
		reactRoot.unmount();
		setPakkiApiRuntime(null);
	});
}

void bootPakki();
