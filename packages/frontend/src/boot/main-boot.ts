/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, defineAsyncComponent, markRaw, watch } from 'vue';
import { ui } from '@@/js/config.js';
import * as Misskey from 'misskey-js';
import { compareVersions } from 'compare-versions';
import { retryDynamicImport } from '@@/js/network.js';
import { common } from './common.js';
import { resolveMainBootUiStyle } from './resolve-ui-style.js';
import type { Component } from 'vue';
import type { Keymap } from '@/utility/hotkey.js';
import { i18n } from '@/i18n.js';
import { alert, confirm, popup, post } from '@/os.js';
import { useStream } from '@/stream.js';
import * as sound from '@/utility/sound.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { store } from '@/store.js';
import { configurePizzaxRemoteLoadScheduler } from '@/lib/pizzax.js';
import { reactionPicker } from '@/utility/reaction-picker.js';
import { miLocalStorage } from '@/local-storage.js';
import { claimAchievement, claimedAchievements } from '@/utility/achievements.js';
import { initializeSw } from '@/utility/initialize-sw.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { mainRouter } from '@/router.js';
import { makeHotkey } from '@/utility/hotkey.js';
import { addCustomEmoji, removeCustomEmojis, updateCustomEmojis } from '@/custom-emojis.js';
import { prefer } from '@/preferences.js';
import { updateCurrentAccount } from '@/accounts.js';
import {
	getDirectMessageOtherIds,
	getReadStateKeyForOtherIds,
	handleReadAllDirectMessagesEvent,
	isDirectMessageNote,
	makeDirectConversationPath,
	markFederatedDmUnread,
} from '@/utility/unified-chat.js';
import { unisonReload } from '@/utility/unison-reload.js';
import { isBirthday } from '@/utility/is-birthday.js';
import { startFrontendCoreWarmup } from '@/utility/core-warmup.js';
import {
	clearClassicBootTimelinePrefetch,
	startClassicBootTimelinePrefetch,
	syncClassicBootTimelineMirror,
	syncClassicSwBootDescriptor,
} from '@/utility/boot-timeline-prefetch.js';
import { preloadWidgetComponents } from '@/widgets/index.js';
import {
	armFrontendBootGate,
	enqueueFrontendWarmup,
	markFrontendBootSettled,
} from '@/utility/route-warmup.js';

const BOOT_ROOT_UI_IMPORT_OPTIONS = {
	timeoutMs: 10_000,
	maxRetries: 1,
	baseDelayMs: 300,
} as const;

const BOOT_TIMELINE_CHUNK_IMPORT_OPTIONS = {
	timeoutMs: 8_000,
	maxRetries: 0,
} as const;

function loadBootRootUiChunk(style: ReturnType<typeof resolveMainBootUiStyle>): Promise<{ default: Component }> {
	return retryDynamicImport(() => {
		switch (style) {
			case 'zen': return import('@/ui/zen.vue');
			case 'deck': return import('@/ui/deck.vue');
			case 'visitor': return import('@/ui/visitor.vue');
			default: return import('@/ui/universal.vue');
		}
	}, BOOT_ROOT_UI_IMPORT_OPTIONS);
}

function prefetchLikelyBootChunks() {
	const sp = new URLSearchParams(window.location.search);
	const hasCachedAccount = miLocalStorage.getItem('account') != null;
	const predictedUi = resolveMainBootUiStyle({
		defaultUi: ui,
		hasAccount: hasCachedAccount,
		searchParams: sp,
		pathname: window.location.pathname,
		useSimpleUiForNonRootPages: Boolean(prefer.s['deck.useSimpleUiForNonRootPages']),
	});

	const uiChunkPromise = loadBootRootUiChunk(predictedUi);
	uiChunkPromise.catch(() => {});

	const timelineChunkPromise = hasCachedAccount && predictedUi !== 'deck' && ['/', '/timeline'].includes(window.location.pathname)
		? retryDynamicImport(() => import('@/pages/timeline.vue'), BOOT_TIMELINE_CHUNK_IMPORT_OPTIONS).catch(() => null)
		: null;

	return { predictedUi, uiChunkPromise, timelineChunkPromise };
}

export async function mainBoot() {
	configurePizzaxRemoteLoadScheduler((id, run) => {
		enqueueFrontendWarmup({
			id,
			group: 'boot:sync',
			lane: 'idle',
			priority: 1,
			mode: 'once',
			resource: 'network',
			allowOnSaveData: true,
			run,
		});
	});
	armFrontendBootGate(3000);
	const prefetched = prefetchLikelyBootChunks();

	let bootedUiStyle = prefetched.predictedUi;
	let didStartBootTimelinePrefetch = false;
	const initialSearchParams = new URLSearchParams(window.location.search);
	if (
		$i != null
		&& !initialSearchParams.has('loginId')
		&& !initialSearchParams.has('pwa_handoff')
		&& prefetched.predictedUi !== 'deck'
	) {
		didStartBootTimelinePrefetch = startClassicBootTimelinePrefetch(window.location.pathname);
	}

	const { mounted, isClientUpdated, lastVersion } = await common(async () => {
		const searchParams = new URLSearchParams(window.location.search);
		const uiStyle = resolveMainBootUiStyle({
			defaultUi: ui,
			hasAccount: Boolean($i),
			searchParams,
			pathname: window.location.pathname,
			useSimpleUiForNonRootPages: Boolean(prefer.s['deck.useSimpleUiForNonRootPages']),
		});
		bootedUiStyle = uiStyle;
		if (uiStyle === 'deck') {
			if (didStartBootTimelinePrefetch) {
				clearClassicBootTimelinePrefetch();
				didStartBootTimelinePrefetch = false;
			}
		} else {
			const nextStarted = startClassicBootTimelinePrefetch(window.location.pathname);
			if (!nextStarted && didStartBootTimelinePrefetch) {
				clearClassicBootTimelinePrefetch();
			}
			didStartBootTimelinePrefetch = nextStarted;
		}
		if (uiStyle === 'default' && window.innerWidth >= 1100) {
			void import('@/ui/_common_/widgets.vue').catch(() => null);
			preloadWidgetComponents(prefer.s.widgets.filter(w => w.place !== 'left').map(w => w.name));
		}
		const timelineReady = $i && uiStyle !== 'deck' && ['/', '/timeline'].includes(window.location.pathname)
			? (prefetched.timelineChunkPromise ?? retryDynamicImport(() => import('@/pages/timeline.vue'), BOOT_TIMELINE_CHUNK_IMPORT_OPTIONS).catch(() => null))
			: Promise.resolve(null);

		const rootModule = uiStyle === prefetched.predictedUi
			? await prefetched.uiChunkPromise
			: await loadBootRootUiChunk(uiStyle);

		await timelineReady;
		return createApp(rootModule.default);
	}, {
		shouldAwaitBootSettledForSplash: () => didStartBootTimelinePrefetch,
	});

	if (!mounted) {
		clearClassicBootTimelinePrefetch();
		return;
	}

	reactionPicker.init();
	emojiPicker.init();

	startFrontendCoreWarmup({ uiStyle: bootedUiStyle });
	syncClassicBootTimelineMirror();
	void syncClassicSwBootDescriptor(bootedUiStyle);
	watch(
		() => [
			store.r.tl.value.src,
			store.r.tl.value.filter.withReplies,
			store.r.tl.value.filter.withRenotes,
			store.r.tl.value.filter.onlyFiles,
		],
		() => {
			syncClassicBootTimelineMirror();
			void syncClassicSwBootDescriptor(bootedUiStyle);
		},
	);

	if (isClientUpdated && $i) {
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkUpdated.vue')), {}, {
			closed: () => dispose(),
		});
	}

	if (prefer.s.enableSeasonalScreenEffect) {
		enqueueFrontendWarmup({
			id: 'boot:seasonal-effect',
			group: 'boot:extras',
			lane: 'idle',
			priority: 3,
			mode: 'once',
			resource: 'network',
			run: async () => {
				try {
					const month = new Date().getMonth() + 1;
					if (prefer.s.hemisphere === 'S') {
						if (month === 7 || month === 8) {
							const SnowfallEffect = (await import('@/utility/snowfall-effect.js')).SnowfallEffect;
							new SnowfallEffect({}).render();
						}
					} else {
						if (month === 12 || month === 1) {
							const SnowfallEffect = (await import('@/utility/snowfall-effect.js')).SnowfallEffect;
							new SnowfallEffect({}).render();
						} else if (month === 3 || month === 4) {
							const SakuraEffect = (await import('@/utility/snowfall-effect.js')).SnowfallEffect;
							new SakuraEffect({
								sakura: true,
							}).render();
						}
					}
				} catch (error) {
					console.error('Failed to initialise the seasonal screen effect canvas context:', error);
				}
			},
		});
	}

	const isTimelineEntry = window.location.pathname === '/timeline' || (window.location.pathname === '/' && $i != null);
	if (!isTimelineEntry) {
		window.requestAnimationFrame(() => {
			markFrontendBootSettled();
		});
	}

	if ($i) {
		const shownAnnouncementDialogIds = new Set<string>();
		let postSetupReady = false;
		let sourceCodePopupShown = false;
		let setupDialogOpened = false;

		function showAnnouncementDialogOnce(announcement: Misskey.entities.Announcement) {
			if (shownAnnouncementDialogIds.has(announcement.id)) return;
			shownAnnouncementDialogIds.add(announcement.id);
			const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkAnnouncementDialog.vue')), {
				announcement,
			}, {
				closed: () => dispose(),
			});
		}

		function showUnreadAnnouncementDialogs() {
			if (!$i || !postSetupReady) return;
			for (const announcement of ($i.unreadAnnouncements ?? []).filter(x => x.display === 'dialog')) {
				showAnnouncementDialogOnce(announcement);
			}
		}

		function showPostSetupPopups() {
			if (!$i) return;
			postSetupReady = true;
			showUnreadAnnouncementDialogs();

			if (!sourceCodePopupShown) {
				const modifiedVersionMustProminentlyOfferInAgplV3Section13Read = miLocalStorage.getItem('modifiedVersionMustProminentlyOfferInAgplV3Section13Read');
				if (modifiedVersionMustProminentlyOfferInAgplV3Section13Read !== 'true' && instance.repositoryUrl !== 'https://github.com/misskey-dev/misskey') {
					sourceCodePopupShown = true;
					const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkSourceCodeAvailablePopup.vue')), {}, {
						closed: () => dispose(),
					});
				}
			}
		}

		watch(() => $i?.unreadAnnouncements, () => {
			showUnreadAnnouncementDialogs();
		});

		const maybeOpenSetupDialog = () => {
			if (setupDialogOpened) return false;
			if (store.isAccountKeyConfirmed('accountSetupWizard') && store.s.accountSetupWizard !== -1) {
				setupDialogOpened = true;
				postSetupReady = false;
				const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkUserSetupDialog.vue')), {}, {
					closed: () => {
						dispose();
						showPostSetupPopups();
					},
				});
				return true;
			}
			return false;
		};

		store.loaded.then(() => {
			if (!maybeOpenSetupDialog()) {
				showPostSetupPopups();
				store.onRemoteConfirmed(() => {
					maybeOpenSetupDialog();
				});
			}
		});

		function onAnnouncementCreated(ev: { announcement: Misskey.entities.Announcement }) {
			const announcement = ev.announcement;
			if (announcement.display === 'dialog') {
				showAnnouncementDialogOnce(announcement);
			}
		}

		if ($i.isDeleted) {
			alert({
				type: 'warning',
				text: i18n.ts.accountDeletionInProgress,
			});
		}

		const runStartupAchievementScan = () => {
			if (!$i || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
			const now = new Date();
			const m = now.getMonth() + 1;
			const d = now.getDate();

			if (isBirthday($i, now)) {
				claimAchievement('loggedInOnBirthday');
			}

			if (m === 1 && d === 1) {
				claimAchievement('loggedInOnNewYearsDay');
			}

			if ($i.loggedInDays >= 3) claimAchievement('login3');
			if ($i.loggedInDays >= 7) claimAchievement('login7');
			if ($i.loggedInDays >= 15) claimAchievement('login15');
			if ($i.loggedInDays >= 30) claimAchievement('login30');
			if ($i.loggedInDays >= 60) claimAchievement('login60');
			if ($i.loggedInDays >= 100) claimAchievement('login100');
			if ($i.loggedInDays >= 200) claimAchievement('login200');
			if ($i.loggedInDays >= 300) claimAchievement('login300');
			if ($i.loggedInDays >= 400) claimAchievement('login400');
			if ($i.loggedInDays >= 500) claimAchievement('login500');
			if ($i.loggedInDays >= 600) claimAchievement('login600');
			if ($i.loggedInDays >= 700) claimAchievement('login700');
			if ($i.loggedInDays >= 800) claimAchievement('login800');
			if ($i.loggedInDays >= 900) claimAchievement('login900');
			if ($i.loggedInDays >= 1000) claimAchievement('login1000');

			if ($i.notesCount > 0) claimAchievement('notes1');
			if ($i.notesCount >= 10) claimAchievement('notes10');
			if ($i.notesCount >= 100) claimAchievement('notes100');
			if ($i.notesCount >= 500) claimAchievement('notes500');
			if ($i.notesCount >= 1000) claimAchievement('notes1000');
			if ($i.notesCount >= 5000) claimAchievement('notes5000');
			if ($i.notesCount >= 10000) claimAchievement('notes10000');
			if ($i.notesCount >= 20000) claimAchievement('notes20000');
			if ($i.notesCount >= 30000) claimAchievement('notes30000');
			if ($i.notesCount >= 40000) claimAchievement('notes40000');
			if ($i.notesCount >= 50000) claimAchievement('notes50000');
			if ($i.notesCount >= 60000) claimAchievement('notes60000');
			if ($i.notesCount >= 70000) claimAchievement('notes70000');
			if ($i.notesCount >= 80000) claimAchievement('notes80000');
			if ($i.notesCount >= 90000) claimAchievement('notes90000');
			if ($i.notesCount >= 100000) claimAchievement('notes100000');

			if ($i.followersCount > 0) claimAchievement('followers1');
			if ($i.followersCount >= 10) claimAchievement('followers10');
			if ($i.followersCount >= 50) claimAchievement('followers50');
			if ($i.followersCount >= 100) claimAchievement('followers100');
			if ($i.followersCount >= 300) claimAchievement('followers300');
			if ($i.followersCount >= 500) claimAchievement('followers500');
			if ($i.followersCount >= 1000) claimAchievement('followers1000');

			const createdAtThreeYearsLater = new Date($i.createdAt);
			createdAtThreeYearsLater.setFullYear(createdAtThreeYearsLater.getFullYear() + 3);
			if (now >= createdAtThreeYearsLater) {
				claimAchievement('passedSinceAccountCreated3');
				claimAchievement('passedSinceAccountCreated2');
				claimAchievement('passedSinceAccountCreated1');
			} else {
				const createdAtTwoYearsLater = new Date($i.createdAt);
				createdAtTwoYearsLater.setFullYear(createdAtTwoYearsLater.getFullYear() + 2);
				if (now >= createdAtTwoYearsLater) {
					claimAchievement('passedSinceAccountCreated2');
					claimAchievement('passedSinceAccountCreated1');
				} else {
					const createdAtOneYearLater = new Date($i.createdAt);
					createdAtOneYearLater.setFullYear(createdAtOneYearLater.getFullYear() + 1);
					if (now >= createdAtOneYearLater) {
						claimAchievement('passedSinceAccountCreated1');
					}
				}
			}

			if (claimedAchievements.length >= 30) {
				claimAchievement('collectAchievements30');
			}
		};

		enqueueFrontendWarmup({
			id: 'boot:achievement-scan',
			group: 'boot:extras',
			lane: 'idle',
			priority: 3,
			mode: 'once',
			resource: 'network',
			allowOnSaveData: true,
			run: async () => {
				runStartupAchievementScan();
			},
		});

		if (!claimedAchievements.includes('justPlainLucky')) {
			let justPlainLuckyTimer: number | null = null;
			let lastVisibilityChangedAt = Date.now();

			function claimPlainLucky() {
				if (window.document.visibilityState !== 'visible') {
					if (justPlainLuckyTimer != null) window.clearTimeout(justPlainLuckyTimer);
					return;
				}

				if (Math.floor(Math.random() * 20000) === 0) {
					claimAchievement('justPlainLucky');
				} else {
					justPlainLuckyTimer = window.setTimeout(claimPlainLucky, 1000 * 10);
				}
			}

			window.addEventListener('visibilitychange', () => {
				const now = Date.now();

				if (window.document.visibilityState === 'visible') {
					if ((now - lastVisibilityChangedAt) < 1000 * 10) {
						justPlainLuckyTimer = window.setTimeout(claimPlainLucky, 1000 * 10);
					} else {
						claimPlainLucky();
					}
				} else if (justPlainLuckyTimer != null) {
					window.clearTimeout(justPlainLuckyTimer);
					justPlainLuckyTimer = null;
				}

				lastVisibilityChangedAt = now;
			}, { passive: true });

			claimPlainLucky();
		}

		if (!claimedAchievements.includes('client30min')) {
			window.setTimeout(() => {
				claimAchievement('client30min');
			}, 1000 * 60 * 30);
		}

		if (!claimedAchievements.includes('client60min')) {
			window.setTimeout(() => {
				claimAchievement('client60min');
			}, 1000 * 60 * 60);
		}

		if (store.s.realtimeMode) {
			const stream = useStream();

			let reloadDialogShowing = false;
			stream.on('_disconnected_', async () => {
				if (prefer.s.serverDisconnectedBehavior === 'reload') {
					window.location.reload();
				} else if (prefer.s.serverDisconnectedBehavior === 'dialog') {
					if (reloadDialogShowing) return;
					reloadDialogShowing = true;
					const { canceled } = await confirm({
						type: 'warning',
						title: i18n.ts.disconnectedFromServer,
						text: i18n.ts.reloadConfirm,
					});
					reloadDialogShowing = false;
					if (!canceled) {
						window.location.reload();
					}
				}
			});

			stream.on('emojiAdded', emojiData => {
				addCustomEmoji(emojiData.emoji);
			});

			stream.on('emojiUpdated', emojiData => {
				updateCustomEmojis(emojiData.emojis);
			});

			stream.on('emojiDeleted', emojiData => {
				removeCustomEmojis(emojiData.emojis);
			});

			stream.on('announcementCreated', onAnnouncementCreated);

			const main = markRaw(stream.useChannel('main', null, 'System'));

			main.on('meUpdated', i => {
				updateCurrentAccount(i);
			});

			main.on('readAllNotifications', () => {
				updateCurrentAccount({
					hasUnreadNotification: false,
					unreadNotificationsCount: 0,
				});
			});

			main.on('unreadNotification', notification => {
				if ('note' in notification && isDirectMessageNote(notification.note)) return;
				const unreadNotificationsCount = ($i?.unreadNotificationsCount ?? 0) + 1;
				updateCurrentAccount({
					hasUnreadNotification: true,
					unreadNotificationsCount,
				});
			});

			main.on('newChatMessage', () => {
				updateCurrentAccount({ hasUnreadChatMessages: true });
				sound.playMisskeySfx('chatMessage');
			});

			main.on('readAllChatMessages', () => {
				updateCurrentAccount({ hasUnreadChatMessages: false });
			});

			main.on('readAllDirectMessages', () => {
				const shouldClearBadge = $i ? handleReadAllDirectMessagesEvent($i.id) : true;
				if (shouldClearBadge) {
					updateCurrentAccount({ hasUnreadDirectMessages: false });
				}
			});

			const seenDirectNoteIds = new Set<string>();
			const onDirectMessageNote = (note: Misskey.entities.Note) => {
				if ($i == null || note.userId === $i.id || !isDirectMessageNote(note)) return;
				if (seenDirectNoteIds.has(note.id)) return;
				seenDirectNoteIds.add(note.id);
				if (seenDirectNoteIds.size > 64) {
					const oldest = seenDirectNoteIds.values().next().value;
					if (oldest != null) seenDirectNoteIds.delete(oldest);
				}
				const otherIds = getDirectMessageOtherIds(note, $i.id);
				const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
				if (otherIds.length > 0 && (window.document.hidden || currentPath !== makeDirectConversationPath(otherIds))) {
					markFederatedDmUnread($i.id, getReadStateKeyForOtherIds(otherIds), note.createdAt);
					updateCurrentAccount({ hasUnreadDirectMessages: true });
					sound.playMisskeySfx('chatMessage');
				}
			};
			main.on('mention', onDirectMessageNote);
			main.on('reply', onDirectMessageNote);
			main.on('renote', onDirectMessageNote);

			main.on('readAllAnnouncements', () => {
				updateCurrentAccount({ hasUnreadAnnouncement: false });
			});

			main.on('announcementCreated', onAnnouncementCreated);
		}
	}

	let safemodeRequestCount = 0;
	let safemodeRequestTimer: number | null = null;
	let isDarkModeConfirmShowing = false;
	const keymap = {
		'p|n': () => {
			if ($i == null) return;
			post();
		},
		'd': async () => {
			const value = !store.s.darkMode;
			if (prefer.s.syncDeviceDarkMode) {
				if (isDarkModeConfirmShowing) return;
				isDarkModeConfirmShowing = true;
				const { canceled } = await confirm({
					type: 'question',
					text: i18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: i18n.ts.syncDeviceDarkMode }),
				}).finally(() => {
					isDarkModeConfirmShowing = false;
				});
				if (canceled) return;

				prefer.commit('syncDeviceDarkMode', false);
				store.set('darkMode', value);
			} else {
				store.set('darkMode', value);
			}
		},
		's': () => {
			mainRouter.push('/search');
		},
		'g': {
			callback: () => {
				safemodeRequestCount++;
				if (safemodeRequestCount >= 5) {
					miLocalStorage.setItem('isSafeMode', 'true');
					unisonReload();
				} else {
					if (safemodeRequestTimer != null) {
						window.clearTimeout(safemodeRequestTimer);
					}
					safemodeRequestTimer = window.setTimeout(() => {
						safemodeRequestCount = 0;
					}, 300);
				}
			},
			allowRepeat: true,
		},
	} as const satisfies Keymap;
	window.document.addEventListener('keydown', makeHotkey(keymap), { passive: false });

	initializeSw();
}
