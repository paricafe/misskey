/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement } from 'react';
import type * as Misskey from 'misskey-js';
import { toUnicode } from 'punycode.js';
import { AISCRIPT_VERSION } from '@syuilo/aiscript';
import { host as instanceHost, instanceName as configInstanceName, version as configVersion } from '@@/js/config.js';
import { PakkiPostFormDialog } from '@pakki/composer/PakkiPostFormDialog.js';
import { PakkiVisibilityPicker } from '@pakki/composer/PakkiVisibilityPicker.js';
import { canAccessPakkiDirectMessages } from '@pakki/pages/chat/pakki-chat-types.js';
import { chooseDriveFile, selectUser } from '@pakki/drive/drive-launchers.js';
import { pakkiEmojiPicker } from '@pakki/emoji/emoji-picker-controller.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiConfirm,
	pakkiInputText,
	pakkiOpenAbuseReportDialog,
	pakkiOpenEmbedCodeDialog,
	pakkiOpenPageWindow,
	pakkiOpenSigninDialog,
	pakkiOpenSignupDialog,
	pakkiPopupMenu,
	pakkiSuccess,
} from '@pakki/overlays/index.js';
import { classifyViewport } from '@pakki/shell/layout-rules.js';
import { claimAchievement } from '@/core/achievements.js';
import { pakkiApi, pakkiApiGet, pakkiUploadFile } from '@/core/api.js';
import { triggerConfetti } from '@/core/confetti.js';
import { emitGlobalEvent, subscribeGlobalEvent } from '@/core/global-events.js';
import { i18n, subscribeI18n } from '@/core/i18n.js';
import {
	commitPref,
	getPref,
	getStoreVal,
	setStoreVal,
	subscribeAnyPref,
	subscribeAnyStore,
} from '@/core/preferences.js';
import {
	getCurrentFullPath,
	goBack,
	isTimelineRoutePath,
	navigateTo,
	subscribeRoute,
	updateDocumentTitle,
} from '@/core/router.js';
import {
	clearClientCache,
	getAccount,
	getInstance,
	getServerContextClip,
	getServerContextNote,
	getServerContextUser,
	incNotesCount,
	loadAuthAccountEntries,
	loadStoredAccounts,
	loginWithToken,
	patchAccount,
	refreshCurrentAccount,
	refreshInstanceIfStale,
	saveStoredAccountEntry,
	subscribeSession,
	switchStoredAccount,
	switchUiMode,
} from '@/core/session.js';
import { playMisskeySfx } from '@/core/sound.js';
import { isSmartphoneDevice, isThemePreviewMode, subscribeThemeRuntime } from '@/core/theme.js';
import type {
	PakkiAttachedFile,
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiNoteVisibility,
	PakkiPageMetadataInput,
	PakkiPostFormOptions,
	PakkiSnapshot,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
	PakkiTrendItem,
	PakkiUserLite,
	PakkiViewportMode,
} from '@/core/types.js';
import {
	createAiScriptPlaySession,
	createThemeHostBridge,
	runPageViewInterruptors,
	runScratchpadSession,
} from '@/host/aiscript-and-theme.js';
import { createGamesHostBridge } from '@/host/games-host.js';
import {
	openPleaseLogin,
	showSuspendedDialog,
	triggerHapticFeedback,
} from '@/host/media-and-emoji-helpers.js';
import {
	addItemToPrimaryNav,
	buildNavItems,
	buildTimelineTabs,
	hasWithReplies,
	isBasicTimeline,
	removeItemFromPrimaryNav,
	reorderDrawerNavIds,
	reorderPrimaryNav,
} from '@/host/nav-model.js';
import {
	buildUserMenuItems,
	openAntennasMenu,
	openInstanceMenu,
	openListsMenu,
} from '@/host/note-and-user-menus.js';
import {
	antennasCache,
	invalidateHostCache,
	loadPakkiTimelineSources,
	resolvePakkiTimelineSrc,
	togglePakkiPinnedSource,
	userListsCache,
} from '@/host/timeline-sources.js';

function resolveConnectedAnchor(anchorEl: HTMLElement | null): HTMLElement | null {
	return anchorEl && anchorEl.isConnected ? anchorEl : null;
}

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
	const account = getAccount();
	const inst = getInstance();
	return account != null ? Boolean(account.policies?.canSearchNotes) : Boolean(inst.policies?.canSearchNotes);
}

function isUsersSearchAvailable(): boolean {
	const account = getAccount();
	const inst = getInstance();
	return account != null ? Boolean(account.policies?.canSearchUsers) : Boolean(inst.policies?.canSearchUsers);
}

export function createStandalonePakkiBridge(): PakkiBridge {
	const listeners = new Set<() => void>();
	const currentViewport = (): PakkiViewportMode => classifyViewport(window.innerWidth, isSmartphoneDevice());
	let viewportState: PakkiViewportMode = currentViewport();
	let pageMetadata: PakkiPageMetadataInput | null = null;
	let lastTrackedPath = getCurrentFullPath();

	const createSnapshot = (): PakkiSnapshot => {
		const account = getAccount();
		const inst = getInstance();
		const fullPath = getCurrentFullPath();
		const rawTl = getStoreVal('tl');
		const timelineSrc = resolvePakkiTimelineSrc(rawTl.src);
		const tlFilter = rawTl.filter;
		const isTimelineRoute = isTimelineRoutePath(fullPath);
		const nav = buildNavItems(account);
		const rememberVis = getPref('rememberNoteVisibility');
		const defaultVis: PakkiNoteVisibility = rememberVis
			? getStoreVal('visibility')
			: getPref('defaultNoteVisibility');
		const defaultLocalOnly = rememberVis
			? getStoreVal('localOnly')
			: getPref('defaultNoteLocalOnly');
		const pinnedLists = getPref('pinnedUserLists');
		const pinnedAntennas = getPref('pinnedAntennas');

		return {
			fullPath,
			isTimelineRoute,
			pageNeedWideArea: Boolean(pageMetadata?.needWideArea),
			darkMode: getStoreVal('darkMode'),
			animation: getPref('animation'),
			viewport: viewportState,
			uiMode: 'pakki',
			user: account
				? {
					id: account.id,
					username: account.username,
					name: account.name,
					avatarUrl: account.avatarUrl,
					followingCount: account.followingCount,
					followersCount: account.followersCount,
					isAdmin: Boolean(account.isAdmin),
					isModerator: Boolean(account.isModerator),
					canManageCustomEmojis: Boolean(account.policies?.canManageCustomEmojis),
					canManageAvatarDecorations: Boolean(account.policies?.canManageAvatarDecorations),
					chatAvailable: canAccessPakkiDirectMessages(
						{
							chatAvailable: (account.policies?.chatAvailability ?? 'available') !== 'unavailable',
							chatAvailability: account.policies?.chatAvailability ?? 'unavailable',
						},
						inst.federation,
					),
					chatAvailability: account.policies?.chatAvailability ?? 'unavailable',
					hasUnreadNotification: Boolean(account.hasUnreadNotification),
					unreadNotificationsCount: account.unreadNotificationsCount,
					hasUnreadChatMessages: Boolean(account.hasUnreadChatMessages),
					hasUnreadAnnouncement: Boolean(account.hasUnreadAnnouncement),
					noteEachClipsLimit: account.policies?.noteEachClipsLimit ?? 0,
					pinnedPageId: account.pinnedPageId ?? null,
				}
				: null,
			instanceName: inst.name ?? configInstanceName,
			instanceIconUrl: inst.iconUrl && inst.iconUrl !== '' ? inst.iconUrl : '/favicon.ico',
			localHost: instanceHost,
			federation: inst.federation ?? 'all',
			noteSearchableScope: inst.noteSearchableScope ?? 'local',
			notesSearchAvailable: isNotesSearchAvailable(),
			usersSearchAvailable: isUsersSearchAvailable(),
			infoImageUrl: inst.infoImageUrl,
			notFoundImageUrl: inst.notFoundImageUrl,
			serverErrorImageUrl: inst.serverErrorImageUrl,
			ltlAvailable: inst.policies?.ltlAvailable,
			gtlAvailable: inst.policies?.gtlAvailable,
			maxNoteTextLength: inst.maxNoteTextLength,
			timelineSrc,
			timelineTabs: buildTimelineTabs(account),
			pinnedListIds: account ? pinnedLists.map((list) => list.id) : [],
			pinnedAntennaIds: account ? pinnedAntennas.map((antenna) => listOrAntennaSummaryId(antenna)) : [],
			pinnedAntennas: account ? pinnedAntennas.map((antenna) => ({ id: antenna.id, name: antenna.name })) : [],
			timelineFilter: {
				withRenotes: tlFilter.withRenotes,
				withReplies: tlFilter.withReplies,
				withSensitive: tlFilter.withSensitive,
				onlyFiles: tlFilter.onlyFiles,
			},
			canFilterReplies: account != null && isBasicTimeline(timelineSrc) && hasWithReplies(timelineSrc),
			defaultVisibility: defaultVis,
			defaultLocalOnly,
			realtimeMode: getStoreVal('realtimeMode'),
			pollingInterval: getPref('pollingInterval'),
			enablePullToRefresh: getPref('enablePullToRefresh'),
			enableInfiniteScroll: getPref('enableInfiniteScroll'),
			enableHorizontalSwipe: getPref('enableHorizontalSwipe'),
			useGroupedNotifications: getPref('useGroupedNotifications'),
			useStickyIcons: getPref('useStickyIcons'),
			chatSendOnEnter: getPref('chat.sendOnEnter'),
			chatShowSenderName: getPref('chat.showSenderName'),
			navPrimary: nav.primary,
			navSecondary: nav.secondary,
			navMobileDrawer: nav.mobileDrawer,
			hasSecondaryUnread: nav.hasSecondaryUnread,
			themePreviewMode: isThemePreviewMode(),
			allowSignup: !inst.disableRegistration,
			pakkiFont: getPref('pakkiFont'),
			pakkiContrast: getPref('pakkiContrast'),
			alwaysConfirmFollow: getPref('alwaysConfirmFollow'),
			defaultFollowWithReplies: getPref('defaultFollowWithReplies'),
			devMode: getPref('devMode'),
			instanceVersion: configVersion,
			requireSetup: Boolean(inst.requireSetup),
			entrancePageStyle: (inst.clientOptions?.entrancePageStyle ?? 'classic') as 'classic' | 'simple',
			showActivitiesForVisitor: Boolean(inst.clientOptions?.showActivitiesForVisitor),
			showTimelineForVisitor: Boolean(inst.clientOptions?.showTimelineForVisitor),
			instanceDescription: inst.description ?? null,
			instanceBackgroundImageUrl: inst.backgroundImageUrl ?? null,
			instanceBannerUrl: inst.bannerUrl ?? null,
			approvalRequiredForSignup: Boolean(inst.approvalRequiredForSignup),
			emailRequiredForSignup: Boolean(inst.emailRequiredForSignup),
			enableEmail: Boolean(inst.enableEmail),
			serverRules: inst.serverRules ?? [],
			tosUrl: inst.tosUrl ?? null,
			privacyPolicyUrl: inst.privacyPolicyUrl ?? null,
			providesTarball: Boolean(inst.providesTarball),
			maintainerEmail: inst.maintainerEmail ?? null,
			captcha: {
				enableHcaptcha: Boolean(inst.enableHcaptcha),
				hcaptchaSiteKey: inst.hcaptchaSiteKey ?? null,
				enableMcaptcha: Boolean(inst.enableMcaptcha),
				mcaptchaSiteKey: inst.mcaptchaSiteKey ?? null,
				mcaptchaInstanceUrl: inst.mcaptchaInstanceUrl ?? null,
				enableRecaptcha: Boolean(inst.enableRecaptcha),
				recaptchaSiteKey: inst.recaptchaSiteKey ?? null,
				enableTurnstile: Boolean(inst.enableTurnstile),
				turnstileSiteKey: inst.turnstileSiteKey ?? null,
				enableTestcaptcha: Boolean(inst.enableTestcaptcha),
			},
			aiscriptVersion: AISCRIPT_VERSION,
		};
	};

	const normalizeSocialTimeline = (): boolean => {
		const rawTl = getStoreVal('tl');
		if (rawTl.src === 'social') {
			setStoreVal('tl', { ...rawTl, src: resolvePakkiTimelineSrc(rawTl.src) });
			return true;
		}
		return false;
	};
	normalizeSocialTimeline();

	let snapshot = createSnapshot();

	const emitUpdate = () => {
		if (normalizeSocialTimeline()) return;
		snapshot = createSnapshot();
		for (const listener of [...listeners]) {
			listener();
		}
	};

	const handleRouteChange = () => {
		const nextPath = getCurrentFullPath();
		if (nextPath !== lastTrackedPath) {
			lastTrackedPath = nextPath;
			pageMetadata = null;
		}
		emitUpdate();
	};

	const unsubSession = subscribeSession(emitUpdate);
	const unsubPrefs = subscribeAnyPref(emitUpdate);
	const unsubStore = subscribeAnyStore(emitUpdate);
	const unsubRoute = subscribeRoute(handleRouteChange);
	const unsubTheme = subscribeThemeRuntime(emitUpdate);
	const unsubI18n = subscribeI18n(emitUpdate);

	const handleResize = () => {
		const nextViewport = currentViewport();
		if (nextViewport !== viewportState) {
			viewportState = nextViewport;
			emitUpdate();
		}
	};
	window.addEventListener('resize', handleResize, { passive: true });

	const actions: PakkiBridgeActions = {
		navigate: (path, navOptions) => {
			navigateTo(path, navOptions);
		},
		goBack: () => {
			goBack();
		},
		openCompose: async (opts?: PakkiPostFormOptions) => {
			await new Promise<void>((resolve) => {
				mountPakkiOverlay((dispose) => createElement(PakkiPostFormDialog, {
					...opts,
					onClosed: () => {
						dispose();
						resolve();
					},
				}));
			});
		},
		publishQuickNote: async (payload) => {
			if (!getAccount()) {
				await pakkiAlert({ type: 'info', text: i18n.ts.signinRequired });
				return false;
			}
			try {
				const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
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
				emitGlobalEvent('notePosted', res.createdNote);
				return true;
			} catch (err) {
				await pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
				});
				return false;
			}
		},
		uploadFiles: async (files) => {
			if (!getAccount()) {
				await pakkiAlert({ type: 'info', text: i18n.ts.signinRequired });
				return [];
			}
			const uploaded: PakkiAttachedFile[] = [];
			for (const file of files) {
				try {
					const created = await pakkiUploadFile(file);
					uploaded.push(mapDriveFile(created));
				} catch (err) {
					await pakkiAlert({
						type: 'error',
						text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
					});
				}
			}
			return uploaded;
		},
		pickDriveFiles: async () => {
			if (!getAccount()) {
				await pakkiAlert({ type: 'info', text: i18n.ts.signinRequired });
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
				await pakkiApi('drive/files/update', { fileId, isSensitive });
				return true;
			} catch (err) {
				await pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
				});
				return false;
			}
		},
		editFileCaption: async (fileId, currentCaption) => {
			const dialogResult = await pakkiInputText({
				title: i18n.ts.describeFile,
				text: i18n.ts.enterFileDescription,
				default: currentCaption ?? '',
			});
			if (dialogResult.canceled) return undefined;
			const trimmed = (dialogResult.result ?? '').trim();
			const comment = trimmed.length > 0 ? trimmed : null;
			try {
				await pakkiApi('drive/files/update', { fileId, comment });
				return comment;
			} catch (err) {
				await pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
				});
				return undefined;
			}
		},
		pickEmoji: (anchorEl, onChosen) => {
			const target = resolveConnectedAnchor(anchorEl);
			if (!target) return;
			pakkiEmojiPicker.show(target, onChosen);
		},
		pickVisibility: (anchorEl, current, onChange) => {
			const target = resolveConnectedAnchor(anchorEl);
			mountPakkiOverlay((dispose) => createElement(PakkiVisibilityPicker, {
				currentVisibility: current.visibility,
				localOnly: current.localOnly,
				isSilenced: Boolean(getAccount()?.isSilenced),
				anchorElement: target,
				onChangeVisibility: (v) => {
					const nextLocalOnly = v === 'specified' ? false : current.localOnly;
					if (getPref('rememberNoteVisibility')) {
						setStoreVal('visibility', v);
						if (v === 'specified') {
							setStoreVal('localOnly', false);
						}
					}
					onChange({
						visibility: v,
						localOnly: nextLocalOnly,
					});
				},
				onClosed: dispose,
			}));
		},
		pickUser: async () => {
			if (!getAccount()) return null;
			try {
				const user = await selectUser({ includeSelf: false });
				return user ? mapUserLite(user) : null;
			} catch {
				return null;
			}
		},
		switchUi: (target) => {
			switchUiMode(target);
		},
		toggleDarkMode: async () => {
			const nextValue = !getStoreVal('darkMode');
			if (getPref('syncDeviceDarkMode')) {
				const { canceled } = await pakkiConfirm({
					type: 'question',
					text: i18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: i18n.ts.syncDeviceDarkMode }),
				});
				if (canceled) return;
				commitPref('syncDeviceDarkMode', false);
			}
			setStoreVal('darkMode', nextValue);
		},
		setTimelineSrc: (src: PakkiTimelineSrc) => {
			const safeSrc = resolvePakkiTimelineSrc(src);
			const prev = getStoreVal('tl');
			const nextUserList = safeSrc.startsWith('list:')
				? (getPref('pinnedUserLists').find((item) => item.id === safeSrc.slice('list:'.length)) ?? null)
				: prev.userList;
			setStoreVal('tl', {
				...prev,
				src: safeSrc,
				userList: nextUserList,
			});
		},
		toggleTimelineFilter: (key: keyof PakkiTimelineFilter) => {
			if (key === 'withReplies' && !getAccount()) return;
			const prev = getStoreVal('tl');
			const nextValue = !prev.filter[key];
			const nextFilter: PakkiTimelineFilter = {
				...prev.filter,
				[key]: nextValue,
			};
			if (nextValue && prev.src === 'local') {
				if (key === 'withReplies') nextFilter.onlyFiles = false;
				if (key === 'onlyFiles') nextFilter.withReplies = false;
			}
			setStoreVal('tl', {
				...prev,
				filter: nextFilter,
			});
		},
		reloadTimeline: () => {
			emitGlobalEvent('reloadTimeline');
		},
		loadTimelineSources: () => loadPakkiTimelineSources(actions.setTimelineSrc),
		togglePinnedList: async (listId: string) => {
			await togglePakkiPinnedSource({
				current: getPref('pinnedUserLists'),
				prefix: 'list',
				targetId: listId,
				fetchAll: () => userListsCache.fetch(),
				commit: (next) => commitPref('pinnedUserLists', next),
				setTimelineSrc: actions.setTimelineSrc,
			});
		},
		togglePinnedAntenna: async (antennaId: string) => {
			await togglePakkiPinnedSource({
				current: getPref('pinnedAntennas'),
				prefix: 'antenna',
				targetId: antennaId,
				fetchAll: () => antennasCache.fetch(),
				commit: (next) => commitPref('pinnedAntennas', next),
				setTimelineSrc: actions.setTimelineSrc,
			});
		},
		openListsMenu: async (anchorEl) => {
			await openListsMenu(resolveConnectedAnchor(anchorEl), actions.setTimelineSrc);
		},
		openAntennasMenu: async (anchorEl) => {
			await openAntennasMenu(resolveConnectedAnchor(anchorEl), actions.setTimelineSrc);
		},
		loadStoredAccounts: async () => await loadStoredAccounts(),
		switchStoredAccount: async (accountHost, id, needsSignin = false, username) => {
			const currentMe = getAccount();
			if (currentMe && accountHost === instanceHost && id === currentMe.id) return;
			if (needsSignin) {
				await pakkiOpenSigninDialog({
					initialUsername: username ?? '',
					onDone: async (res) => {
						const prevTokens = getStoreVal('accountTokens');
						setStoreVal('accountTokens', { ...prevTokens, [`${accountHost}/${res.id}`]: res.i });
						await loginWithToken(res.i);
					},
				});
				return;
			}
			await switchStoredAccount(accountHost, id, needsSignin, username);
		},
		addExistingAccount: async () => {
			const added = await actions.addAccountWithSignin?.();
			if (added) {
				await pakkiSuccess();
			}
		},
		createAdditionalAccount: async () => {
			const created = await actions.addAccountWithSignup?.();
			if (created) {
				await loginWithToken(created.token);
			}
		},
		openInstanceMenu: (anchorEl) => {
			openInstanceMenu(resolveConnectedAnchor(anchorEl));
		},
		clearCache: async () => {
			await clearClientCache();
		},
		reorderNavPrimary: (sourceId, targetId, position) => {
			const account = getAccount();
			if (!account) return;
			const currentIds = buildNavItems(account).primary.map((item) => item.id);
			commitPref('pakkiNavPrimaryIds', reorderPrimaryNav(currentIds, sourceId, targetId, position));
		},
		addNavPrimaryItem: (itemId, targetId = null, position = 'after') => {
			const account = getAccount();
			if (!account) return;
			const currentIds = buildNavItems(account).primary.map((item) => item.id);
			commitPref('pakkiNavPrimaryIds', addItemToPrimaryNav(currentIds, itemId, targetId, position));
		},
		removeNavPrimaryItem: (itemId, targetId = null, position = 'after') => {
			const account = getAccount();
			if (!account || itemId === 'timeline') return;
			const currentIds = buildNavItems(account).primary.map((item) => item.id);
			commitPref('pakkiNavPrimaryIds', removeItemFromPrimaryNav(currentIds, itemId));
			if (targetId) {
				const built = buildNavItems(account);
				const catalogIds = [...built.primary, ...built.secondary].map((item) => item.id);
				commitPref(
					'pakkiMobileDrawerIds',
					reorderDrawerNavIds(catalogIds, getPref('pakkiMobileDrawerIds'), itemId, targetId, position),
				);
			}
		},
		reorderDrawerNav: (sourceId, targetId, position) => {
			const account = getAccount();
			if (!account) return;
			const built = buildNavItems(account);
			const catalogIds = [...built.primary, ...built.secondary].map((item) => item.id);
			commitPref(
				'pakkiMobileDrawerIds',
				reorderDrawerNavIds(catalogIds, getPref('pakkiMobileDrawerIds'), sourceId, targetId, position),
			);
		},
		setPakkiContrast: (level) => {
			commitPref('pakkiContrast', level);
		},
		openSignin: async () => {
			await pakkiOpenSigninDialog({ autoSet: true });
		},
		openSignup: async () => {
			await pakkiOpenSignupDialog({ autoSet: true });
		},
		loadTrends: async () => {
			return await pakkiApiGet<PakkiTrendItem[]>('hashtags/trend');
		},
		setPageMetadata: (metadata: PakkiPageMetadataInput | null) => {
			if (!metadata) {
				pageMetadata = null;
				updateDocumentTitle(null);
				emitUpdate();
				return;
			}
			const resolvedInstanceName = getInstance().name ?? configInstanceName;
			pageMetadata = {
				title: metadata.title ?? resolvedInstanceName,
				subtitle: metadata.subtitle,
				icon: metadata.icon,
				needWideArea: metadata.needWideArea,
			};
			updateDocumentTitle(metadata.title);
			emitUpdate();
		},
		subscribeGlobalEvent: (event, listener) => {
			return subscribeGlobalEvent(event, listener as (payload: PakkiGlobalEventMap[typeof event]) => void);
		},
		emitGlobalEvent: (event, payload) => {
			switch (event) {
				case 'reloadTimeline':
					emitGlobalEvent('reloadTimeline');
					return;
				case 'notePosted':
					if (payload !== undefined) emitGlobalEvent('notePosted', payload as PakkiGlobalEventMap['notePosted']);
					return;
				case 'noteUpdated':
					if (payload !== undefined) emitGlobalEvent('noteUpdated', payload as PakkiGlobalEventMap['noteUpdated']);
					return;
				case 'noteDeleted':
					if (payload !== undefined) emitGlobalEvent('noteDeleted', payload as PakkiGlobalEventMap['noteDeleted']);
					return;
				case 'noteUnrenoted':
					if (payload !== undefined) emitGlobalEvent('noteUnrenoted', payload as PakkiGlobalEventMap['noteUnrenoted']);
					return;
				case 'noteRemovedFromAntenna':
					if (payload !== undefined) emitGlobalEvent('noteRemovedFromAntenna', payload as PakkiGlobalEventMap['noteRemovedFromAntenna']);
					return;
			}
		},
		playSfx: (sfx) => {
			playMisskeySfx(sfx);
		},
		refreshCurrentAccount: async () => {
			await refreshCurrentAccount();
		},
		markAnnouncementReadLocally: (announcementId) => {
			const account = getAccount();
			if (!account) return;
			const nextUnread = (account.unreadAnnouncements ?? []).filter((announcement) => announcement.id !== announcementId);
			patchAccount({
				unreadAnnouncements: nextUnread,
				hasUnreadAnnouncement: nextUnread.length > 0,
			});
		},
		markChatMessagesReadLocally: () => {
			patchAccount({ hasUnreadChatMessages: false });
		},
		openAbuseReport: async (user, initialComment) => {
			await pakkiOpenAbuseReportDialog(user, initialComment);
		},
		openEmbedCode: async (entity, id) => {
			await pakkiOpenEmbedCodeDialog(entity, id);
		},
		openPleaseLogin: async (opts) => await openPleaseLogin(opts),
		openPostWithHashtag: async (tag) => {
			const prevHashtags = getStoreVal('postFormHashtags');
			const prevWithHashtags = getStoreVal('postFormWithHashtags');
			setStoreVal('postFormHashtags', tag);
			setStoreVal('postFormWithHashtags', true);
			try {
				await actions.openCompose({ initialText: `#${tag}` });
			} finally {
				setStoreVal('postFormHashtags', prevHashtags);
				setStoreVal('postFormWithHashtags', prevWithHashtags);
			}
		},
		pickUserWithOptions: async (opts) => {
			if (!getAccount()) return null;
			try {
				const user = await selectUser({
					includeSelf: opts?.includeSelf ?? true,
					localOnly: opts?.localOnly,
				});
				return user ? mapUserLite(user) : null;
			} catch {
				return null;
			}
		},
		getServerContextNote: (noteId) => getServerContextNote(noteId),
		getServerContextUser: (username, userHost) => getServerContextUser(username, userHost),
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
			const items = buildUserMenuItems(trackedUser, onMutated);
			await pakkiPopupMenu(items, resolveConnectedAnchor(anchorEl));
		},
		triggerConfetti: (opts) => {
			triggerConfetti(opts);
		},
		claimAchievement: (name) => {
			void claimAchievement(name);
		},
		triggerHaptic: () => {
			triggerHapticFeedback();
		},
		invalidateCache: (name) => {
			invalidateHostCache(name);
		},
		getServerContextClip: (clipId) => getServerContextClip(clipId),
		loginWithToken: async (token, redirect) => {
			await loginWithToken(token, redirect);
		},
		refreshInstanceMeta: async (force) => await refreshInstanceIfStale(force),
		loadAuthAccounts: async () => await loadAuthAccountEntries(),
		addAccountWithSignin: async () => {
			const res = await pakkiOpenSigninDialog({ autoSet: false });
			if (!res) return null;
			const me = await pakkiApi<Misskey.entities.MeDetailed>('i', {}, res.i);
			await saveStoredAccountEntry(instanceHost, me, res.i);
			return { id: res.id, token: res.i };
		},
		addAccountWithSignup: async () => {
			const res = await pakkiOpenSignupDialog({ autoSet: false });
			if (!res) return null;
			const me = await pakkiApi<Misskey.entities.MeDetailed>('i', {}, res.token);
			await saveStoredAccountEntry(instanceHost, me, res.token);
			return { id: res.id, token: res.token };
		},
		openSigninWithDone: async (onDone) => {
			await pakkiOpenSigninDialog({
				autoSet: false,
				onDone,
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
			pakkiOpenPageWindow(path);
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
			unsubSession();
			unsubPrefs();
			unsubStore();
			unsubRoute();
			unsubTheme();
			unsubI18n();
			window.removeEventListener('resize', handleResize);
			listeners.clear();
		},
	};
}

function listOrAntennaSummaryId(item: Misskey.entities.Antenna): string {
	return item.id;
}
