/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, watch, watchEffect } from 'vue';
import { host as instanceHost, instanceName as configInstanceName, ui, version as configVersion } from '@@/js/config.js';
import { toUnicode } from 'punycode.js';
import { classifyViewport, isTimelinePath } from '@pakki/shell/layout-rules.js';
import {
	addItemToPrimaryNav,
	buildNavItems,
	buildTimelineTabs,
	removeItemFromPrimaryNav,
	reorderDrawerNavIds,
	reorderPrimaryNav,
} from './nav-model.js';
import {
	loadPakkiTimelineSources,
	resolvePakkiTimelineSrc,
	togglePakkiPinnedSource,
} from './timeline-sources.js';
import type * as Misskey from 'misskey-js';
import type { Ref } from 'vue';
import type { PageMetadata } from '@/page.js';
import type { PostFormProps } from '@/types/post-form.js';
import type {
	PakkiAttachedFile,
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiNoteVisibility,
	PakkiPageMetadataInput,
	PakkiSnapshot,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
	PakkiUserLite,
	PakkiViewportMode,
} from '@pakki/core/types.js';
import { hasWithReplies, isBasicTimeline } from '@/timelines.js';
import { $i, incNotesCount } from '@/i.js';
import { fetchInstance, instance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { store } from '@/store.js';
import { prefer } from '@/preferences.js';
import { goBackInApp, mainRouter, navigatePeerRoot } from '@/router.js';
import * as os from '@/os.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { deepMerge } from '@/utility/merge.js';
import { globalEvents } from '@/events.js';
import {
	getAccounts,
	getAccountWithSigninDialog,
	getAccountWithSignupDialog,
	login,
	refreshCurrentAccount,
	switchAccount,
	updateCurrentAccount,
} from '@/accounts.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { openInstanceMenu } from '@/ui/_common_/common.js';
import { openAntennasMenu, openListsMenu } from '@/ui/timeline-menus.js';
import { canAccessDirectMessages } from '@/utility/direct-message.js';
import {
	antennasCache,
	clipsCache,
	favoritedChannelsCache,
	favoritedClipsCache,
	rolesCache,
	userListsCache,
} from '@/cache.js';
import { clearCache } from '@/utility/clear-cache.js';
import { deviceKind } from '@/utility/device-kind.js';
import { isPreviewMode as isThemePreviewMode } from '@/theme.js';
import { getCurrentUiMode, switchUiMode } from '@/ui/ui-modes.js';
import { serverContext } from '@/server-context.js';
import { genEmbedCode } from '@/utility/get-embed-code.js';
import { getUserMenu } from '@/utility/get-user-menu.js';
import { claimAchievement } from '@/utility/achievements.js';
import type { ACHIEVEMENT_TYPES } from '@/utility/achievements.js';
import { confetti } from '@/utility/confetti.js';
import { pleaseLogin } from '@/utility/please-login.js';
import { showSuspendedDialog } from '@/utility/show-suspended-dialog.js';
import * as sound from '@/utility/sound.js';
import { AISCRIPT_VERSION } from '@syuilo/aiscript';
import {
	createAiScriptPlaySession,
	createThemeHostBridge,
	runPageViewInterruptors,
	runScratchpadSession,
} from './batch6-bridges.js';
import { createGamesHostBridge } from './games-bridge.js';

function resolveConnectedAnchor(anchorEl: HTMLElement | null): HTMLElement | null {
	return anchorEl && anchorEl.isConnected ? anchorEl : null;
}

export { createFrontendPakkiI18n } from './pakki-translations.js';

function mapDriveFile(file: Misskey.entities.DriveFile): PakkiAttachedFile {
	return {
		id: file.id,
		name: file.name,
		type: file.type,
		url: file.url,
		thumbnailUrl: file.thumbnailUrl,
		isSensitive: file.isSensitive,
		comment: file.comment,
	};
}

function mapUserLite(user: Misskey.entities.UserLite): PakkiUserLite {
	return {
		id: user.id,
		username: user.username,
		host: user.host,
		name: user.name,
		avatarUrl: user.avatarUrl,
	};
}

function isNotesSearchAvailable(): boolean {
	return $i != null ? Boolean($i.policies?.canSearchNotes) : Boolean(instance.policies?.canSearchNotes);
}

function isUsersSearchAvailable(): boolean {
	return $i != null ? Boolean($i.policies?.canSearchUsers) : Boolean(instance.policies?.canSearchUsers);
}

export function createPakkiBridge(options: {
	pageMetadata: Ref<PageMetadata | null>;
}): PakkiBridge {
	const listeners = new Set<() => void>();
	const currentViewport = (): PakkiViewportMode => classifyViewport(window.innerWidth, deviceKind === 'smartphone');
	let viewportState: PakkiViewportMode = currentViewport();

	const createSnapshot = (): PakkiSnapshot => {
		const fullPath = mainRouter.getCurrentFullPath();
		const timelineSrc = resolvePakkiTimelineSrc(store.r.tl.value.src);
		const tlFilter = store.r.tl.value.filter;
		const isTimelineRoute = $i != null && isTimelinePath(fullPath);
		const nav = buildNavItems();
		const metadata = options.pageMetadata.value;
		const defaultVis: PakkiNoteVisibility = prefer.r.rememberNoteVisibility.value
			? store.r.visibility.value
			: prefer.r.defaultNoteVisibility.value;
		const defaultLocalOnly = prefer.r.rememberNoteVisibility.value
			? store.r.localOnly.value
			: prefer.r.defaultNoteLocalOnly.value;

		return {
			fullPath,
			isTimelineRoute,
			pageNeedWideArea: Boolean(metadata?.needWideArea),
			darkMode: store.r.darkMode.value,
			animation: prefer.r.animation.value,
			viewport: viewportState,
			uiMode: getCurrentUiMode(ui),
			user: $i
				? {
					id: $i.id,
					username: $i.username,
					name: $i.name,
					avatarUrl: $i.avatarUrl,
					followingCount: $i.followingCount,
					followersCount: $i.followersCount,
					isAdmin: Boolean($i.isAdmin),
					isModerator: Boolean($i.isModerator),
					canManageCustomEmojis: Boolean($i.policies?.canManageCustomEmojis),
					canManageAvatarDecorations: Boolean($i.policies?.canManageAvatarDecorations),
					chatAvailable: canAccessDirectMessages($i, instance.federation),
					chatAvailability: $i.policies?.chatAvailability ?? 'unavailable',
					hasUnreadNotification: Boolean($i.hasUnreadNotification),
					unreadNotificationsCount: $i.unreadNotificationsCount,
					hasUnreadChatMessages: Boolean($i.hasUnreadChatMessages),
					hasUnreadAnnouncement: Boolean($i.hasUnreadAnnouncement),
					noteEachClipsLimit: $i.policies?.noteEachClipsLimit ?? 0,
					pinnedPageId: $i.pinnedPageId ?? null,
				}
				: null,
			instanceName: instance.name ?? configInstanceName,
			instanceIconUrl: instance.iconUrl && instance.iconUrl !== '' ? instance.iconUrl : '/favicon.ico',
			localHost: instanceHost,
			federation: instance.federation,
			noteSearchableScope: instance.noteSearchableScope,
			notesSearchAvailable: isNotesSearchAvailable(),
			usersSearchAvailable: isUsersSearchAvailable(),
			infoImageUrl: instance.infoImageUrl,
			notFoundImageUrl: instance.notFoundImageUrl,
			serverErrorImageUrl: instance.serverErrorImageUrl,
			ltlAvailable: instance.policies?.ltlAvailable,
			gtlAvailable: instance.policies?.gtlAvailable,
			maxNoteTextLength: instance.maxNoteTextLength,
			timelineSrc,
			timelineTabs: buildTimelineTabs(),
			pinnedListIds: $i ? prefer.r.pinnedUserLists.value.map((list) => list.id) : [],
			pinnedAntennaIds: $i ? prefer.r.pinnedAntennas.value.map((antenna) => antenna.id) : [],
			pinnedAntennas: $i ? prefer.r.pinnedAntennas.value.map((antenna) => ({ id: antenna.id, name: antenna.name })) : [],
			timelineFilter: {
				withRenotes: tlFilter.withRenotes,
				withReplies: tlFilter.withReplies,
				withSensitive: tlFilter.withSensitive,
				onlyFiles: tlFilter.onlyFiles,
			},
			canFilterReplies: $i != null && isBasicTimeline(timelineSrc) && hasWithReplies(timelineSrc),
			defaultVisibility: defaultVis,
			defaultLocalOnly,
			realtimeMode: store.r.realtimeMode.value,
			pollingInterval: prefer.r.pollingInterval.value,
			enablePullToRefresh: prefer.r.enablePullToRefresh.value,
			enableInfiniteScroll: prefer.r.enableInfiniteScroll.value,
			enableHorizontalSwipe: prefer.r.enableHorizontalSwipe.value,
			useGroupedNotifications: prefer.r.useGroupedNotifications.value,
			useStickyIcons: prefer.r.useStickyIcons.value,
			chatSendOnEnter: prefer.r['chat.sendOnEnter'].value,
			chatShowSenderName: prefer.r['chat.showSenderName'].value,
			navPrimary: nav.primary,
			navSecondary: nav.secondary,
			navMobileDrawer: nav.mobileDrawer,
			hasSecondaryUnread: nav.hasSecondaryUnread,
			themePreviewMode: isThemePreviewMode.value,
			allowSignup: !instance.disableRegistration,
			pakkiFont: prefer.s.pakkiFont,
			pakkiContrast: prefer.s.pakkiContrast,
			alwaysConfirmFollow: prefer.r.alwaysConfirmFollow.value,
			defaultFollowWithReplies: prefer.r.defaultFollowWithReplies.value,
			devMode: prefer.r.devMode.value,
			instanceVersion: configVersion,
			requireSetup: Boolean(instance.requireSetup),
			entrancePageStyle: (instance.clientOptions?.entrancePageStyle ?? 'classic') as 'classic' | 'simple',
			showActivitiesForVisitor: Boolean(instance.clientOptions?.showActivitiesForVisitor),
			showTimelineForVisitor: Boolean(instance.clientOptions?.showTimelineForVisitor),
			instanceDescription: instance.description ?? null,
			instanceBackgroundImageUrl: instance.backgroundImageUrl ?? null,
			instanceBannerUrl: instance.bannerUrl ?? null,
			approvalRequiredForSignup: Boolean(instance.approvalRequiredForSignup),
			emailRequiredForSignup: Boolean(instance.emailRequiredForSignup),
			enableEmail: Boolean(instance.enableEmail),
			serverRules: instance.serverRules ?? [],
			tosUrl: instance.tosUrl ?? null,
			privacyPolicyUrl: instance.privacyPolicyUrl ?? null,
			providesTarball: Boolean(instance.providesTarball),
			maintainerEmail: instance.maintainerEmail ?? null,
			captcha: {
				enableHcaptcha: Boolean(instance.enableHcaptcha),
				hcaptchaSiteKey: instance.hcaptchaSiteKey ?? null,
				enableMcaptcha: Boolean(instance.enableMcaptcha),
				mcaptchaSiteKey: instance.mcaptchaSiteKey ?? null,
				mcaptchaInstanceUrl: instance.mcaptchaInstanceUrl ?? null,
				enableRecaptcha: Boolean(instance.enableRecaptcha),
				recaptchaSiteKey: instance.recaptchaSiteKey ?? null,
				enableTurnstile: Boolean(instance.enableTurnstile),
				turnstileSiteKey: instance.turnstileSiteKey ?? null,
				enableTestcaptcha: Boolean(instance.enableTestcaptcha),
			},
			aiscriptVersion: AISCRIPT_VERSION,
		};
	};

	let snapshot = createSnapshot();

	const stopSocialGuard = watch(() => store.r.tl.value.src, (rawSrc) => {
		if (rawSrc === 'social') {
			const fallback = resolvePakkiTimelineSrc(rawSrc);
			store.set('tl', deepMerge({ src: fallback }, store.s.tl));
		}
	}, { immediate: true });

	const emitUpdate = () => {
		snapshot = createSnapshot();
		for (const listener of listeners) {
			listener();
		}
	};

	const stopWatch = watchEffect(() => {
		void mainRouter.currentRef.value;
		void mainRouter.currentRoute.value;
		void options.pageMetadata.value;
		void store.r.darkMode.value;
		void store.r.realtimeMode.value;
		void store.r.tl.value;
		void store.r.visibility.value;
		void store.r.localOnly.value;
		void prefer.r.animation.value;
		void prefer.r.pollingInterval.value;
		void prefer.r.enablePullToRefresh.value;
		void prefer.r.enableInfiniteScroll.value;
		void prefer.r.enableHorizontalSwipe.value;
		void prefer.r.useGroupedNotifications.value;
		void prefer.r.useStickyIcons.value;
		void prefer.r['chat.sendOnEnter'].value;
		void prefer.r['chat.showSenderName'].value;
		void prefer.r.pakkiNavPrimaryIds.value;
		void prefer.r.pakkiMobileDrawerIds.value;
		void prefer.r.pakkiFont.value;
		void prefer.r.pakkiContrast.value;
		void prefer.r.alwaysConfirmFollow.value;
		void prefer.r.defaultFollowWithReplies.value;
		void prefer.r.devMode.value;
		void prefer.r.pinnedUserLists.value;
		void prefer.r.pinnedAntennas.value;
		void prefer.r.rememberNoteVisibility.value;
		void prefer.r.defaultNoteVisibility.value;
		void prefer.r.defaultNoteLocalOnly.value;
		void isThemePreviewMode.value;
		void instance.name;
		void instance.iconUrl;
		void instance.maxNoteTextLength;
		void instance.disableRegistration;
		void instance.federation;
		void instance.noteSearchableScope;
		void instance.infoImageUrl;
		void instance.notFoundImageUrl;
		void instance.serverErrorImageUrl;
		void instance.policies?.ltlAvailable;
		void instance.policies?.gtlAvailable;
		void instance.policies?.canSearchNotes;
		void instance.policies?.canSearchUsers;
		void instance.requireSetup;
		void instance.clientOptions;
		void instance.description;
		void instance.backgroundImageUrl;
		void instance.bannerUrl;
		void instance.approvalRequiredForSignup;
		void instance.emailRequiredForSignup;
		void instance.enableEmail;
		void instance.serverRules;
		void instance.tosUrl;
		void instance.privacyPolicyUrl;
		void instance.enableHcaptcha;
		void instance.hcaptchaSiteKey;
		void instance.enableMcaptcha;
		void instance.mcaptchaSiteKey;
		void instance.mcaptchaInstanceUrl;
		void instance.enableRecaptcha;
		void instance.recaptchaSiteKey;
		void instance.enableTurnstile;
		void instance.turnstileSiteKey;
		void instance.enableTestcaptcha;
		if ($i) {
			void $i.name;
			void $i.avatarUrl;
			void $i.isAdmin;
			void $i.isModerator;
			void $i.hasUnreadNotification;
			void $i.unreadNotificationsCount;
			void $i.hasUnreadChatMessages;
			void $i.hasUnreadAnnouncement;
			void $i.unreadAnnouncements;
			void $i.hasPendingReceivedFollowRequest;
			void $i.followingCount;
			void $i.followersCount;
			void $i.policies;
			void $i.policies?.canSearchNotes;
			void $i.policies?.canSearchUsers;
			void $i.policies?.chatAvailability;
			void $i.policies?.noteEachClipsLimit;
			void $i.pinnedPageId;
		}
		emitUpdate();
	});

	const handleRouteUpdate = () => {
		emitUpdate();
	};
	mainRouter.addListener('change', handleRouteUpdate);
	mainRouter.addListener('replace', handleRouteUpdate);

	const handleResize = () => {
		const nextViewport = currentViewport();
		if (nextViewport !== viewportState) {
			viewportState = nextViewport;
			emitUpdate();
		}
	};
	window.addEventListener('resize', handleResize, { passive: true });

	const actions: PakkiBridgeActions = {
		navigate: (path: string, navOptions) => {
			if (navOptions?.mode === 'peer') {
				navigatePeerRoot(path);
			} else if (navOptions?.mode === 'replace') {
				mainRouter.replaceByPath(path);
			} else {
				mainRouter.pushByPath(path);
			}
		},
		goBack: () => {
			goBackInApp('/');
		},
		openCompose: async (opts?: PostFormProps) => {
			await os.post(opts);
		},
		publishQuickNote: async (payload) => {
			if (!$i) {
				await os.alert({ type: 'info', text: i18n.ts.signinRequired });
				return false;
			}
			try {
				const res = await misskeyApi('notes/create', {
					text: payload.text.trim().length > 0 ? payload.text : null,
					cw: payload.cw,
					visibility: payload.visibility,
					localOnly: payload.visibility === 'specified' ? false : payload.localOnly,
					fileIds: payload.fileIds && payload.fileIds.length > 0 ? payload.fileIds : undefined,
					poll: payload.poll,
					visibleUserIds: payload.visibility === 'specified' ? payload.visibleUserIds : undefined,
					reactionAcceptance: payload.reactionAcceptance,
				});
				incNotesCount();
				globalEvents.emit('notePosted', res.createdNote);
				return true;
			} catch (err) {
				await os.alert({
					type: 'error',
					text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
				});
				return false;
			}
		},
		uploadFiles: async (files) => {
			if (!$i) {
				await os.alert({ type: 'info', text: i18n.ts.signinRequired });
				return [];
			}
			const uploaded: PakkiAttachedFile[] = [];
			for (const file of files) {
				try {
					const created = await uploadFile(file).filePromise;
					uploaded.push(mapDriveFile(created));
				} catch (err) {
					await os.alert({
						type: 'error',
						text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
					});
				}
			}
			return uploaded;
		},
		pickDriveFiles: async () => {
			if (!$i) {
				await os.alert({ type: 'info', text: i18n.ts.signinRequired });
				return [];
			}
			try {
				const files = await chooseDriveFile({ multiple: true });
				return files.map(mapDriveFile);
			} catch {
				return [];
			}
		},
		toggleFileSensitive: async (fileId, isSensitive) => {
			try {
				await misskeyApi('drive/files/update', { fileId, isSensitive });
				return true;
			} catch (err) {
				await os.alert({
					type: 'error',
					text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
				});
				return false;
			}
		},
		editFileCaption: async (fileId, currentCaption) => {
			const dialogResult = await os.inputText({
				title: i18n.ts.describeFile,
				text: i18n.ts.enterFileDescription,
				default: currentCaption ?? '',
			});
			if (dialogResult.canceled) return undefined;
			const trimmed = dialogResult.result.trim();
			const comment = trimmed.length > 0 ? trimmed : null;
			try {
				await misskeyApi('drive/files/update', { fileId, comment });
				return comment;
			} catch (err) {
				await os.alert({
					type: 'error',
					text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
				});
				return undefined;
			}
		},
		pickEmoji: (anchorEl, onChosen) => {
			const target = resolveConnectedAnchor(anchorEl);
			if (!target) return;
			emojiPicker.show(target, onChosen);
		},
		pickVisibility: (anchorEl, current, onChange) => {
			const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkVisibilityPicker.vue')), {
				currentVisibility: current.visibility,
				isSilenced: Boolean($i?.isSilenced),
				anchorElement: resolveConnectedAnchor(anchorEl),
			}, {
				changeVisibility: (v) => {
					const nextLocalOnly = v === 'specified' ? false : current.localOnly;
					if (prefer.s.rememberNoteVisibility) {
						store.set('visibility', v);
						if (v === 'specified') {
							store.set('localOnly', false);
						}
					}
					onChange({
						visibility: v,
						localOnly: nextLocalOnly,
					});
				},
				closed: () => dispose(),
			});
		},
		pickUser: async () => {
			if (!$i) return null;
			try {
				const user = await os.selectUser({ includeSelf: false });
				return mapUserLite(user);
			} catch {
				return null;
			}
		},
		switchUi: (target) => {
			switchUiMode(target);
		},
		toggleDarkMode: async () => {
			const nextValue = !store.s.darkMode;
			if (prefer.s.syncDeviceDarkMode) {
				const { canceled } = await os.confirm({
					type: 'question',
					text: i18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: i18n.ts.syncDeviceDarkMode }),
				});
				if (canceled) return;
				prefer.commit('syncDeviceDarkMode', false);
			}
			store.set('darkMode', nextValue);
		},
		setTimelineSrc: (src: PakkiTimelineSrc) => {
			const safeSrc = resolvePakkiTimelineSrc(src);
			const nextTl = deepMerge({ src: safeSrc }, store.s.tl);
			if (safeSrc.startsWith('list:')) {
				const listId = safeSrc.slice('list:'.length);
				nextTl.userList = prefer.r.pinnedUserLists.value.find((item) => item.id === listId) ?? null;
			}
			store.set('tl', nextTl);
		},
		toggleTimelineFilter: (key: keyof PakkiTimelineFilter) => {
			if (key === 'withReplies' && !$i) return;
			const current = store.s.tl.filter[key];
			const nextValue = !current;
			const patch: Partial<PakkiTimelineFilter> = { [key]: nextValue };
			const src = store.s.tl.src;
			if (nextValue && src === 'local') {
				if (key === 'withReplies') patch.onlyFiles = false;
				if (key === 'onlyFiles') patch.withReplies = false;
			}
			store.set('tl', deepMerge({ filter: patch }, store.s.tl));
		},
		reloadTimeline: () => {
			globalEvents.emit('reloadTimeline');
		},
		loadTimelineSources: () => loadPakkiTimelineSources(actions.setTimelineSrc),
		togglePinnedList: async (listId: string) => {
			await togglePakkiPinnedSource({
				current: prefer.s.pinnedUserLists,
				prefix: 'list',
				targetId: listId,
				fetchAll: () => userListsCache.fetch(),
				commit: (next) => prefer.commit('pinnedUserLists', next),
				setTimelineSrc: actions.setTimelineSrc,
			});
		},
		togglePinnedAntenna: async (antennaId: string) => {
			await togglePakkiPinnedSource({
				current: prefer.s.pinnedAntennas,
				prefix: 'antenna',
				targetId: antennaId,
				fetchAll: () => antennasCache.fetch(),
				commit: (next) => prefer.commit('pinnedAntennas', next),
				setTimelineSrc: actions.setTimelineSrc,
			});
		},
		openListsMenu: async (anchorEl) => {
			await openListsMenu(resolveConnectedAnchor(anchorEl));
		},
		openAntennasMenu: async (anchorEl) => {
			await openAntennasMenu(resolveConnectedAnchor(anchorEl));
		},
		loadStoredAccounts: async () => {
			const currentMe = $i;
			const stored = await getAccounts();
			const onHost = stored.filter((acc) => acc.host === instanceHost);
			const mapped = onHost.map((acc) => ({
				id: acc.id,
				host: acc.host,
				username: acc.username,
				name: acc.user?.name ?? null,
				avatarUrl: acc.user?.avatarUrl ?? null,
				isCurrent: currentMe?.id === acc.id,
				needsSignin: acc.token == null,
			}));
			if (currentMe && !mapped.some((acc) => acc.id === currentMe.id)) {
				mapped.unshift({
					id: currentMe.id,
					host: instanceHost,
					username: currentMe.username,
					name: currentMe.name,
					avatarUrl: currentMe.avatarUrl,
					isCurrent: true,
					needsSignin: false,
				});
			}
			mapped.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
			return mapped;
		},
		switchStoredAccount: async (accountHost, id, needsSignin = false, username) => {
			if ($i && accountHost === instanceHost && id === $i.id) return;
			if (needsSignin) {
				const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkSigninDialog.vue').then((mod) => mod.default), {
					initialUsername: username ?? '',
				}, {
					done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
						await store.set('accountTokens', { ...store.s.accountTokens, [accountHost + '/' + res.id]: res.i });
						await switchAccount(accountHost, res.id);
					},
					closed: () => dispose(),
				});
				return;
			}
			await switchAccount(accountHost, id);
		},
		addExistingAccount: async () => {
			const res = await getAccountWithSigninDialog();
			if (res != null) {
				os.success();
			}
		},
		createAdditionalAccount: async () => {
			const res = await getAccountWithSignupDialog();
			if (res != null) {
				await switchAccount(instanceHost, res.id);
			}
		},
		openInstanceMenu: (anchorEl) => {
			openInstanceMenu(resolveConnectedAnchor(anchorEl));
		},
		clearCache: async () => {
			await clearCache();
		},
		reorderNavPrimary: (sourceId: string, targetId: string, position: 'before' | 'after') => {
			if (!$i) return;
			const currentIds = buildNavItems($i).primary.map((item) => item.id);
			prefer.commit('pakkiNavPrimaryIds', reorderPrimaryNav(currentIds, sourceId, targetId, position));
		},
		addNavPrimaryItem: (itemId: string, targetId: string | null = null, position: 'before' | 'after' = 'after') => {
			if (!$i) return;
			const currentIds = buildNavItems($i).primary.map((item) => item.id);
			prefer.commit('pakkiNavPrimaryIds', addItemToPrimaryNav(currentIds, itemId, targetId, position));
		},
		removeNavPrimaryItem: (itemId: string, targetId: string | null = null, position: 'before' | 'after' = 'after') => {
			if (!$i || itemId === 'timeline') return;
			const currentIds = buildNavItems($i).primary.map((item) => item.id);
			prefer.commit('pakkiNavPrimaryIds', removeItemFromPrimaryNav(currentIds, itemId));
			if (targetId) {
				const built = buildNavItems($i);
				const catalogIds = [...built.primary, ...built.secondary].map((item) => item.id);
				prefer.commit('pakkiMobileDrawerIds', reorderDrawerNavIds(catalogIds, prefer.s.pakkiMobileDrawerIds, itemId, targetId, position));
			}
		},
		reorderDrawerNav: (sourceId: string, targetId: string, position: 'before' | 'after') => {
			if (!$i) return;
			const built = buildNavItems($i);
			const catalogIds = [...built.primary, ...built.secondary].map((item) => item.id);
			prefer.commit('pakkiMobileDrawerIds', reorderDrawerNavIds(catalogIds, prefer.s.pakkiMobileDrawerIds, sourceId, targetId, position));
		},
		setPakkiContrast: (level) => {
			prefer.commit('pakkiContrast', level);
		},
		openSignin: async () => {
			const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkSigninDialog.vue').then((mod) => mod.default), {
				autoSet: true,
			}, {
				closed: () => dispose(),
			});
		},
		openSignup: async () => {
			const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkSignupDialog.vue').then((mod) => mod.default), {
				autoSet: true,
			}, {
				closed: () => dispose(),
			});
		},
		loadTrends: async () => {
			return await misskeyApiGet('hashtags/trend');
		},
		setPageMetadata: (metadata: PakkiPageMetadataInput | null) => {
			if (!metadata) {
				options.pageMetadata.value = null;
				return;
			}
			const resolvedInstanceName = instance.name ?? configInstanceName;
			const nextTitle = metadata.title ?? resolvedInstanceName;
			options.pageMetadata.value = {
				title: nextTitle,
				subtitle: metadata.subtitle,
				icon: metadata.icon,
				needWideArea: metadata.needWideArea,
			};
			if (metadata.title) {
				const isRoot = mainRouter.currentRoute.value.name === 'index';
				window.document.title = (isRoot && metadata.title === resolvedInstanceName)
					? metadata.title
					: `${metadata.title} | ${resolvedInstanceName}`;
			}
		},
		subscribeGlobalEvent: (event, listener) => {
			switch (event) {
				case 'reloadTimeline': {
					const fn = () => {
						(listener as (payload: undefined) => void)(undefined);
					};
					globalEvents.on('reloadTimeline', fn);
					return () => globalEvents.off('reloadTimeline', fn);
				}
				case 'notePosted': {
					const fn = listener as (note: Misskey.entities.Note) => void;
					globalEvents.on('notePosted', fn);
					return () => globalEvents.off('notePosted', fn);
				}
				case 'noteUpdated': {
					const fn = listener as (note: Misskey.entities.Note) => void;
					globalEvents.on('noteUpdated', fn);
					return () => globalEvents.off('noteUpdated', fn);
				}
				case 'noteDeleted': {
					const fn = listener as (noteId: string) => void;
					globalEvents.on('noteDeleted', fn);
					return () => globalEvents.off('noteDeleted', fn);
				}
				case 'noteUnrenoted': {
					const fn = listener as (ctx: { noteId: string; userId: string }) => void;
					globalEvents.on('noteUnrenoted', fn);
					return () => globalEvents.off('noteUnrenoted', fn);
				}
				case 'noteRemovedFromAntenna': {
					const fn = (antennaId: string, noteId: string) => {
						(listener as (payload: PakkiGlobalEventMap['noteRemovedFromAntenna']) => void)({ antennaId, noteId });
					};
					globalEvents.on('noteRemovedFromAntenna', fn);
					return () => globalEvents.off('noteRemovedFromAntenna', fn);
				}
			}
		},
		emitGlobalEvent: (event, payload) => {
			switch (event) {
				case 'reloadTimeline':
					globalEvents.emit('reloadTimeline');
					return;
				case 'notePosted':
					if (payload !== undefined) globalEvents.emit('notePosted', payload as PakkiGlobalEventMap['notePosted']);
					return;
				case 'noteUpdated':
					if (payload !== undefined) globalEvents.emit('noteUpdated', payload as PakkiGlobalEventMap['noteUpdated']);
					return;
				case 'noteDeleted':
					if (payload !== undefined) globalEvents.emit('noteDeleted', payload as PakkiGlobalEventMap['noteDeleted']);
					return;
				case 'noteUnrenoted':
					if (payload !== undefined) globalEvents.emit('noteUnrenoted', payload as PakkiGlobalEventMap['noteUnrenoted']);
					return;
				case 'noteRemovedFromAntenna':
					if (payload !== undefined) {
						const p = payload as PakkiGlobalEventMap['noteRemovedFromAntenna'];
						globalEvents.emit('noteRemovedFromAntenna', p.antennaId, p.noteId);
					}
					return;
			}
		},
		playSfx: (sfx) => {
			sound.playMisskeySfx(sfx);
		},
		refreshCurrentAccount: async () => {
			await refreshCurrentAccount();
		},
		markAnnouncementReadLocally: (announcementId) => {
			if (!$i) return;
			const nextUnread = ($i.unreadAnnouncements ?? []).filter((announcement) => announcement.id !== announcementId);
			updateCurrentAccount({
				unreadAnnouncements: nextUnread,
				hasUnreadAnnouncement: nextUnread.length > 0,
			});
		},
		markChatMessagesReadLocally: () => {
			updateCurrentAccount({
				hasUnreadChatMessages: false,
			});
		},
		openAbuseReport: async (user, initialComment) => {
			const { dispose } = await os.popupAsyncWithDialog(
				import('@/components/MkAbuseReportWindow.vue').then((mod) => mod.default),
				{ user, initialComment },
				{ closed: () => dispose() },
			);
		},
		openEmbedCode: async (entity, id) => {
			await genEmbedCode(entity, id);
		},
		openPleaseLogin: async (opts) => {
			return await pleaseLogin(opts);
		},
		openPostWithHashtag: async (tag) => {
			const prevHashtags = store.s.postFormHashtags;
			const prevWithHashtags = store.s.postFormWithHashtags;
			store.set('postFormHashtags', tag);
			store.set('postFormWithHashtags', true);
			try {
				await os.post();
			} finally {
				store.set('postFormHashtags', prevHashtags);
				store.set('postFormWithHashtags', prevWithHashtags);
			}
		},
		pickUserWithOptions: async (opts) => {
			if (!$i) return null;
			try {
				const user = await os.selectUser({
					includeSelf: opts?.includeSelf ?? true,
					localOnly: opts?.localOnly,
				});
				return mapUserLite(user);
			} catch {
				return null;
			}
		},
		getServerContextNote: (noteId) => {
			return serverContext?.note?.id === noteId ? serverContext.note : null;
		},
		getServerContextUser: (username, host) => {
			const ctxUser = serverContext?.user;
			if (!ctxUser) return null;
			return ctxUser.username === username && (ctxUser.host ?? null) === (host ?? null)
				? ctxUser
				: null;
		},
		openUserMenu: async (anchorEl, user, onMutated) => {
			const baseUser: Record<string, unknown> = { ...user };
			const trackedUser = new Proxy(baseUser, {
				set(target, prop, value) {
					target[prop as string] = value;
					if (typeof prop === 'string') {
						onMutated?.({ [prop]: value } as Partial<Misskey.entities.UserDetailed>);
					}
					return true;
				},
			}) as unknown as Misskey.entities.UserDetailed;
			const { menu, cleanup } = getUserMenu(trackedUser);
			await os.popupMenu(menu, resolveConnectedAnchor(anchorEl)).finally(cleanup);
		},
		triggerConfetti: (opts) => {
			confetti(opts);
		},
		claimAchievement: (name) => {
			void claimAchievement(name as (typeof ACHIEVEMENT_TYPES)[number]);
		},
		invalidateCache: (name) => {
			switch (name) {
				case 'userLists':
					userListsCache.delete();
					return;
				case 'clips':
					clipsCache.delete();
					return;
				case 'antennas':
					antennasCache.delete();
					return;
				case 'favoritedClips':
					favoritedClipsCache.delete();
					return;
				case 'favoritedChannels':
					favoritedChannelsCache.delete();
					return;
				case 'roles':
					rolesCache.delete();
					return;
			}
		},
		getServerContextClip: (clipId) => {
			return serverContext?.clip?.id === clipId ? serverContext.clip : null;
		},
		loginWithToken: async (token, redirect) => {
			await login(token, redirect);
		},
		refreshInstanceMeta: async (force) => {
			return await fetchInstance(force);
		},
		loadAuthAccounts: async () => {
			return await getAccounts();
		},
		addAccountWithSignin: async () => {
			return await getAccountWithSigninDialog();
		},
		addAccountWithSignup: async () => {
			return await getAccountWithSignupDialog();
		},
		openSigninWithDone: async (onDone) => {
			await new Promise<void>((resolve) => {
				const { dispose } = os.popup(defineAsyncComponent(() => import('@/components/MkSigninDialog.vue')), {
					autoSet: false,
				}, {
					done: async (res: Misskey.entities.SigninFlowResponse & { finished: true }) => {
						await onDone(res);
					},
					closed: () => {
						dispose();
						resolve();
					},
				});
			});
		},
		createMcaptchaReceiver: async (opts) => {
			const { default: Receiver } = await import('@mcaptcha/core-glue');
			const receiver = new Receiver({
				siteKey: {
					key: opts.siteKey,
					instanceUrl: new URL(opts.instanceUrl),
				},
			}, (token: string) => {
				opts.onToken(token);
			});
			receiver.listen();
			return {
				destroy: () => receiver.destroy(),
			};
		},
		showSuspendedDialog: async () => {
			await showSuspendedDialog();
		},
		displayUnicodeHost: (asciiHost) => toUnicode(asciiHost),
		runPageViewInterruptors: (page) => runPageViewInterruptors(page),
		openPageWindow: (path) => {
			os.pageWindow(path);
		},
		createAiScriptPlaySession: (opts) => createAiScriptPlaySession(opts),
		runScratchpadSession: (code, opts) => runScratchpadSession(code, opts),
		theme: createThemeHostBridge(),
		games: createGamesHostBridge(),
	};

	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot: () => snapshot,
		actions,
		dispose: () => {
			stopSocialGuard();
			stopWatch();
			mainRouter.removeListener('change', handleRouteUpdate);
			mainRouter.removeListener('replace', handleRouteUpdate);
			window.removeEventListener('resize', handleResize);
			listeners.clear();
		},
	};
}
