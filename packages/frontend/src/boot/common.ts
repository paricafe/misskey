/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watch, version as vueVersion } from 'vue';
import { compareVersions } from 'compare-versions';
import { apiUrl, version, lang, isSafeMode } from '@@/js/config.js';
import {
	initExperienceTelemetry,
	startExperienceTelemetryCollectors,
	markBootPhase,
	recordPreloadRecovery,
	recordUiBoundaryCrash,
} from '@@/js/telemetry/index.js';
import { initPwaInstallCapture } from '@@/js/pwa-install.js';
import { resolvePwaHandoffOnBoot } from '@@/js/pwa-handoff.js';
import { requestSwBootShellWarmup, scheduleSplashHandoff } from '@@/js/splash-handoff.js';
import { cleanupLegacyTimelineSnapshotDatabase } from '@@/js/timeline-snapshot-cache.js';
import { BOOT_CHECK_TIMEOUT_MS, fetchWithTimeout } from '@@/js/network.js';
import defaultLightTheme from '@@/themes/l-light.json5';
import defaultDarkTheme from '@@/themes/d-green-lime.json5';
import { storeBootloaderErrors } from '@@/js/store-boot-errors';
import { observeDeviceDarkMode } from '@@/js/device-dark-mode.js';
import type { App } from 'vue';
import widgets from '@/widgets/index.js';
import directives from '@/directives/index.js';
import components from '@/components/index.js';
import { themeManager } from '@/theme.js';
import { isDeviceDarkmode } from '@/utility/is-device-darkmode.js';
import { i18n } from '@/i18n.js';
import { refreshCurrentAccount, login, initializeAccountStorage } from '@/accounts.js';
import { store } from '@/store.js';
import { fetchInstance, hasCachedInstanceMeta, instance } from '@/instance.js';
import { updateDeviceKind } from '@/utility/device-kind.js';
import { reloadChannel } from '@/utility/unison-reload.js';
import { runUiSwitchHistoryRewind } from '@/ui/ui-modes.js';
import { suggestReload } from '@/utility/reload-suggest.js';
import { getUrlWithoutLoginId } from '@/utility/login-id.js';
import { getAccountFromId } from '@/utility/get-account-from-id.js';
import { analytics, initAnalytics } from '@/analytics.js';
import { miLocalStorage } from '@/local-storage.js';
import { fetchCustomEmojisForBoot } from '@/custom-emojis.js';
import { cancelFrontendWarmup, enqueueFrontendWarmup, isFrontendBootSettled, onFrontendBootSettled } from '@/utility/route-warmup.js';
import { loadFontStyle } from '@/utility/load-font.js';
import { applyTextAutospacePreference } from '@/utility/text-autospace.js';
import { checkPreferencesBackupSuggestion } from '@/preferences/backup-suggestion.js';
import { prefer } from '@/preferences.js';
import { $i } from '@/i.js';
import { launchPlugins, pluginsReady } from '@/plugin.js';
import { initTelemetry } from '@/telemetry.js';

export async function common(
	createVue: () => Promise<App<Element>>,
	options?: { shouldAwaitBootSettledForSplash?: () => boolean },
) {
	markBootPhase('start');
	console.info(`Misskey v${version}`);
	initPwaInstallCapture();
	if (await resolvePwaHandoffOnBoot({ currentVersion: version })) {
		return {
			mounted: false,
			isClientUpdated: false,
			lastVersion: null,
			app: null as unknown as App<Element>,
		};
	}

	let isAppMounted = false;
	let preloadRecoveryPending = false;
	window.addEventListener('vite:preloadError', (event) => {
		const mountedAtError = isAppMounted;
		if (!mountedAtError) {
			event.preventDefault();
		}
		if (preloadRecoveryPending) return;
		preloadRecoveryPending = true;

		void fetchWithTimeout(
			'/api/meta',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{"detail":false}',
				credentials: 'omit',
				cache: 'no-store',
			},
			BOOT_CHECK_TIMEOUT_MS,
			(input, init) => window.fetch(input, init),
		).then(async (res) => {
			if (!res.ok) return false;
			const meta = await res.json();
			if (typeof meta?.version !== 'string' || meta.version === version) return false;

			if (!mountedAtError) {
				const key = 'misskey_preload_reload_at';
				const now = Date.now();
				try {
					const last = Number.parseInt(sessionStorage.getItem(key) || '0', 10);
					if (!Number.isFinite(last) || last <= 0 || now - last >= 60000) {
						sessionStorage.setItem(key, String(now));
						recordPreloadRecovery({ persistForReload: true });
						const controller = navigator.serviceWorker?.controller;
						if (controller) {
							try {
								controller.postMessage({ msg: 'evictAppShell' });
							} catch {
							}
							const target = new URL(window.location.href);
							target.searchParams.set('__mk_sw_bypass', '1');
							window.location.replace(target.toString());
						} else {
							window.location.reload();
						}
						return true;
					}
				} catch {
				}
			} else {
				recordPreloadRecovery();
				suggestReload('version');
				return true;
			}
			return false;
		}).catch(() => false).then((recovered) => {
			preloadRecoveryPending = false;
			if (!recovered && !mountedAtError) {
				const payload = (event as Event & { payload?: unknown }).payload;
				if (payload !== undefined) {
					void Promise.reject(payload);
				}
			}
		});
	});

	if (_DEV_) {
		console.warn('Development mode!!!');

		console.info(`vue ${vueVersion}`);

		window.addEventListener('error', event => {
			console.error(event);
		});

		window.addEventListener('unhandledrejection', event => {
			console.error(event);
		});
	}

	let isClientUpdated = false;

	const lastVersion = miLocalStorage.getItem('lastVersion');
	if (lastVersion !== version) {
		try {
			if (lastVersion != null && compareVersions(version, lastVersion) === 1) {
				isClientUpdated = true;
			}
		} catch (err) { }
	}

	storeBootloaderErrors({ ...i18n.ts._bootErrors, reload: i18n.ts.reload });

	if (import.meta.hot) {
		import.meta.hot.on('locale-update', async (updatedLang: string) => {
			console.info(`Locale updated: ${updatedLang}`);
			if (updatedLang === lang) {
				await new Promise(resolve => {
					window.setTimeout(resolve, 500);
				});
				await window.fetch(`/assets/locales/${lang}.${version}.json`, { cache: 'no-store' }).then(async res => res.status === 200 && await res.text());
				window.location.reload();
			}
		});
	}

	window.document.addEventListener('touchend', () => {}, { passive: true });

	if (window.location.hash === '#pswp') {
		window.history.replaceState(null, '', window.location.href.replace('#pswp', ''));
	}

	let crossTabReloadInFlight = false;
	reloadChannel.addEventListener('message', path => {
		if (path.data === '/') {
			if (crossTabReloadInFlight) return;
			crossTabReloadInFlight = true;
			try {
				runUiSwitchHistoryRewind(() => {
					crossTabReloadInFlight = false;
					window.location.replace('/');
				});
			} catch {
				crossTabReloadInFlight = false;
				window.location.replace('/');
			}
		} else if (path.data !== null) {
			window.location.replace(path.data);
		} else {
			window.location.reload();
		}
	});

	const html = window.document.documentElement;
	html.setAttribute('lang', lang);

	const shouldDeferInstanceFetch = hasCachedInstanceMeta();
	const fetchInstanceMetaPromise = shouldDeferInstanceFetch ? Promise.resolve(instance) : fetchInstance();

	await initializeAccountStorage();

	fetchInstanceMetaPromise.then(() => {
		if (instance.version) {
			miLocalStorage.setItem('v', instance.version);
		}
	}).catch(() => {});

	const params = new URLSearchParams(window.location.search);
	const loginId = params.get('loginId');

	if (loginId) {
		const target = getUrlWithoutLoginId(window.location.href);

		if (!$i || $i.id !== loginId) {
			const account = await getAccountFromId(loginId);
			if (account) {
				await login(account.token, target);
			}
		}

		window.history.replaceState({ misskey: 'loginId' }, '', target);
	}

	let skipNextThemeAnimation = false;
	if (prefer.s.syncDeviceDarkMode) {
		const liveDark = isDeviceDarkmode();
		if (store.s.darkMode !== liveDark) {
			skipNextThemeAnimation = true;
			store.set('darkMode', liveDark);
		}
	}

	const deviceDarkController = observeDeviceDarkMode({
		isEnabled: () => prefer.s.syncDeviceDarkMode,
		getCurrentDarkMode: () => store.s.darkMode,
		onApply: (nextDark, { animate }) => {
			if (store.s.darkMode === nextDark) return;
			skipNextThemeAnimation = !animate;
			store.set('darkMode', nextDark);
		},
	});

	watch(prefer.r.syncDeviceDarkMode, (enabled) => {
		if (enabled) {
			deviceDarkController.syncNow(true);
		}
	});

	if (!isSafeMode) {
		if (prefer.s.lightTheme == null && instance.defaultLightTheme != null) prefer.commit('lightTheme', JSON.parse(instance.defaultLightTheme));
		if (prefer.s.darkTheme == null && instance.defaultDarkTheme != null) prefer.commit('darkTheme', JSON.parse(instance.defaultDarkTheme));
	}

	if (html.dataset.ui === 'pakki') {
		delete html.dataset.ui;
		delete html.dataset.pakkiContrast;
		delete html.dataset.pakkiFont;
		delete html.dataset.pakkiThemePreview;
	}

	let initialThemeApplied = false;
	watch(store.r.darkMode, (darkMode) => {
		const theme = (() => {
			if (darkMode) {
				return isSafeMode ? defaultDarkTheme : (prefer.s.darkTheme ?? defaultDarkTheme);
			} else {
				return isSafeMode ? defaultLightTheme : (prefer.s.lightTheme ?? defaultLightTheme);
			}
		})();

		const suppressAnimate = skipNextThemeAnimation;
		skipNextThemeAnimation = false;
		if (!initialThemeApplied) {
			initialThemeApplied = true;
			themeManager.updateTheme(theme, { animate: false });
			return;
		}
		themeManager.updateTheme(theme, {
			animate: !suppressAnimate && window.document.getElementById('splash') == null,
		});
	}, { immediate: true });

	window.document.documentElement.dataset.colorScheme = store.s.darkMode ? 'dark' : 'light';
	themeManager.cacheBootTheme(
		store.s.darkMode
			? (isSafeMode ? defaultLightTheme : (prefer.s.lightTheme ?? defaultLightTheme))
			: (isSafeMode ? defaultDarkTheme : (prefer.s.darkTheme ?? defaultDarkTheme)),
	);

	if (!isSafeMode) {
		watch(prefer.r.darkTheme, (theme) => {
			const resolved = theme ?? defaultDarkTheme;
			if (store.s.darkMode) {
				themeManager.updateTheme(resolved);
			} else {
				themeManager.cacheBootTheme(resolved);
			}
		});

		watch(prefer.r.lightTheme, (theme) => {
			const resolved = theme ?? defaultLightTheme;
			if (!store.s.darkMode) {
				themeManager.updateTheme(resolved);
			} else {
				themeManager.cacheBootTheme(resolved);
			}
		});
	}

	watch(prefer.r.overridedDeviceKind, (kind) => {
		updateDeviceKind(kind);
	}, { immediate: true });

	watch(prefer.r.animation, enabled => {
		html.style.setProperty('--MI-indicator-blink-iterations', enabled ? 'infinite' : '0');
	}, { immediate: true });

	watch(prefer.r.useBlurEffectForModal, v => {
		window.document.documentElement.style.setProperty('--MI-modalBgFilter', v ? 'blur(4px)' : 'none');
	}, { immediate: true });

	watch(prefer.r.useBlurEffect, v => {
		if (v) {
			window.document.documentElement.style.removeProperty('--MI-blur');
		} else {
			window.document.documentElement.style.setProperty('--MI-blur', 'none');
		}
	}, { immediate: true });

	watch(prefer.r.autoSpacing, v => {
		applyTextAutospacePreference(v);
	}, { immediate: true });

	const reducedMotionQuery = typeof window.matchMedia === 'function'
		? window.matchMedia('(prefers-reduced-motion: reduce)')
		: null;
	const syncAnimationAttribute = () => {
		const userAllowsAnimation = prefer.s.animation !== false;
		const systemPrefersReduced = reducedMotionQuery?.matches ?? false;
		window.document.documentElement.dataset.miAnimate = (userAllowsAnimation && !systemPrefersReduced) ? 'true' : 'false';
	};
	if (prefer.r?.animation != null) {
		watch(prefer.r.animation, syncAnimationAttribute, { immediate: true });
	} else {
		syncAnimationAttribute();
	}
	if (reducedMotionQuery != null && typeof reducedMotionQuery.addEventListener === 'function') {
		reducedMotionQuery.addEventListener('change', syncAnimationAttribute);
	}

	const onVisibilityChange = () => window.document.addEventListener('visibilitychange', () => {
		if (window.document.visibilityState === 'visible') {
			navigator.wakeLock.request('screen').catch(() => {});
		}
	});
	if (prefer.s.keepScreenOn && 'wakeLock' in navigator) {
		navigator.wakeLock.request('screen')
			.then(onVisibilityChange)
			.catch(() => {
				window.document.addEventListener(
					'click',
					() => navigator.wakeLock.request('screen').then(onVisibilityChange).catch(() => {}),
					{ once: true },
				);
			});
	}

	if (prefer.s.makeEveryTextElementsSelectable) {
		window.document.documentElement.classList.add('forceSelectableAll');
	}

	fetchInstanceMetaPromise.then(async () => {
		await initAnalytics(instance);

		if ($i) {
			analytics.identify($i.id);
		}

		analytics.page({
			path: window.location.pathname,
		});
	}).catch(() => {});

	const app = await createVue();

	const prevErrorHandler = app.config.errorHandler;
	app.config.errorHandler = (err, vm, info) => {
		const compName = vm?.$options?.__name || vm?.$options?.name || '';
		const hint = compName && info ? `${compName}:${info}` : (compName || info || undefined);
		recordUiBoundaryCrash(err, hint);
		if (prevErrorHandler) {
			prevErrorHandler(err, vm, info);
		} else {
			console.error(err);
		}
	};

	if (_DEV_) {
		app.config.performance = true;
	}

	widgets(app);
	directives(app);
	components(app);

	const rootEl = ((): HTMLElement => {
		const MISSKEY_MOUNT_DIV_ID = 'misskey_app';

		const currentRoot = window.document.getElementById(MISSKEY_MOUNT_DIV_ID);

		if (currentRoot) {
			console.warn('multiple import detected');
			return currentRoot;
		}

		const root = window.document.createElement('div');
		root.id = MISSKEY_MOUNT_DIV_ID;
		window.document.body.appendChild(root);
		return root;
	})();

	const cssReadyOk = await waitForBootCssReady();
	if (!cssReadyOk) {
		return {
			mounted: false,
			isClientUpdated: false,
			lastVersion,
			app,
		};
	}
	markBootPhase('css_ready');

	if (lastVersion !== version) {
		miLocalStorage.setItem('lastVersion', version);
	}

	initExperienceTelemetry({
		ui: 'classic',
		deferCollectors: true,
		version,
		apiUrl,
		mediaProxy: instance.mediaProxy,
		sampleRate: (instance as { clientTelemetrySampleRate?: number }).clientTelemetrySampleRate ?? 1.0,
		isDev: _DEV_,
		getRoutePath: () => window.location.pathname,
	});
	app.mount(rootEl);
	markBootPhase('app_mount');
	isAppMounted = true;
	if (!pluginsReady.value) {
		void launchPlugins();
	}

	const savedFontFace = miLocalStorage.getItem('defaultFontFace');
	if (savedFontFace && savedFontFace !== 'default') {
		void loadFontStyle(savedFontFace);
	}

	window.onerror = null;
	window.onunhandledrejection = null;

	scheduleSplashHandoff({
		awaitBootSettled: options?.shouldAwaitBootSettledForSplash?.() ?? false,
		isBootSettled: isFrontendBootSettled,
		onBootSettled: onFrontendBootSettled,
		onDismiss: () => {
			removeSplash();
			markBootPhase('splash_dismiss');
		},
	});

	const initializeExtras = () => {
		if (!window.document.querySelector('meta[name="mk-sw-shell"]') && 'serviceWorker' in navigator) {
			enqueueFrontendWarmup({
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
		if (shouldDeferInstanceFetch) {
			enqueueFrontendWarmup({
				id: 'boot:instance-meta',
				group: 'boot:sync',
				lane: 'idle',
				priority: 2,
				mode: 'repeatable',
				resource: 'network',
				allowOnSaveData: true,
				run: async (signal) => {
					await fetchInstance({ background: true, signal }).catch(() => {});
					if (instance.version) {
						miLocalStorage.setItem('v', instance.version);
					}
				},
			});
		}
		if ($i && $i.token) {
			if (_DEV_) {
				console.log('account cache found. refreshing...');
			}
			enqueueFrontendWarmup({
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
			enqueueFrontendWarmup({
				id: 'boot:prefs-backup-check',
				group: 'boot:sync',
				lane: 'idle',
				priority: 3,
				mode: 'once',
				resource: 'network',
				allowOnSaveData: false,
				run: async (signal) => {
					await checkPreferencesBackupSuggestion(signal);
				},
			});
		}
		void fetchCustomEmojisForBoot((run, { hasCachedCatalog }) => {
			enqueueFrontendWarmup({
				id: 'boot:emojis-sync',
				group: 'boot:sync',
				lane: 'idle',
				priority: hasCachedCatalog ? 1 : 0,
				mode: 'repeatable',
				resource: 'network',
				allowOnSaveData: true,
				run: async () => {
					await run();
				},
			});
			return () => cancelFrontendWarmup('boot:emojis-sync');
		});
		void initTelemetry(instance, app).catch(error => console.error('Failed to initialize telemetry:', error));
		startExperienceTelemetryCollectors();
		cleanupLegacyTimelineSnapshotDatabase();
		void launchPlugins();
	};
	if (window.requestIdleCallback) window.requestIdleCallback(initializeExtras, { timeout: 1000 });
	else window.setTimeout(initializeExtras, 0);

	if (!_DEV_) {
		console.log(
			`%c${i18n.ts._selfXssPrevention.warning}`,
			'color: #f00; background-color: #ff0; font-size: 36px; padding: 4px;',
		);
		console.log(
			`%c${i18n.ts._selfXssPrevention.title}`,
			'color: #f00; font-weight: 900; font-family: "Hiragino Sans W9", "Hiragino Kaku Gothic ProN", sans-serif; font-size: 24px;',
		);
		console.log(
			`%c${i18n.ts._selfXssPrevention.description1}`,
			'font-size: 16px; font-weight: 700;',
		);
		console.log(
			`%c${i18n.ts._selfXssPrevention.description2}`,
			'font-size: 16px;',
			'font-size: 20px; font-weight: 700; color: #f00;',
		);
		console.log(i18n.tsx._selfXssPrevention.description3({ link: 'https://misskey-hub.net/docs/for-users/resources/self-xss/' }));
	}

	return {
		mounted: true,
		isClientUpdated,
		lastVersion,
		app,
	};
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

function removeSplash() {
	const splash = window.document.getElementById('splash');
	if (splash) {
		splash.style.opacity = '0';
		splash.style.pointerEvents = 'none';

		window.setTimeout(() => {
			splash.remove();
		}, 1000);
	}
}
