/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement } from 'react';
import { toUnicode } from 'punycode.js';
import { AISCRIPT_VERSION } from '@syuilo/aiscript/constants.js';
import { host as instanceHost, instanceName as configInstanceName, url as instanceUrl, version as configVersion } from '@@/js/config.js';
import { isEventTabVisibleForUser, TIMELINE_EVENT_TAB_KEY } from '@@/js/events/event-tab.js';
import type * as Misskey from 'misskey-js';
import type {
	PakkiBridge,
	PakkiBridgeActions,
	PakkiGlobalEventMap,
	PakkiNoteVisibility,
	PakkiSnapshot,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
	PakkiTrendItem,
	PakkiUserLite,
	PakkiViewportMode,
} from '@/runtime/types.js';
import { pakkiPost } from '@/composer/post-form-controller.js';
import { PakkiVisibilityPicker } from '@/composer/PakkiVisibilityPicker.js';
import { canAccessPakkiDirectMessages } from '@/pages/chat/pakki-chat-route.js';
import { genPakkiDriveId } from '@/drive/PakkiDriveProvider.js';
import { chooseDriveFile, selectUser } from '@/drive/drive-launchers.js';
import { preparePakkiDirectUploadFile } from '@/drive/upload-preprocess.js';
import { renderPakkiQrCodeSvg } from '@/host/create-settings-bridge.js';
import { pakkiEmojiPicker } from '@/emoji/emoji-picker-controller.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiConfirm,
	pakkiInputText,
	pakkiPopupMenu,
	pakkiSuccess,
} from '@/overlays/PakkiOverlayHost.js';
import {
	runLazyPakkiOverlayExclusive,
	withLazyPakkiLoadingFeedback,
} from '@/overlays/lazy-overlay.js';
import { claimAchievement } from '@/runtime/achievements.js';
import { pakkiApi, pakkiApiGet, pakkiUploadFileWithProgress } from '@/runtime/api.js';
import { triggerConfetti } from '@/runtime/confetti.js';
import { emitGlobalEvent, subscribeGlobalEvent } from '@/runtime/global-events.js';
import { i18n, subscribeI18n } from '@/runtime/i18n.js';
import {
	commitPref,
	getPref,
	getStoreVal,
	setStoreVal,
	subscribeAnyPref,
	subscribeAnyStore,
} from '@/runtime/preferences.js';
import {
	getCurrentFullPath,
	goBack,
	isTimelineRoutePath,
	navigateTo,
	subscribeRoute,
	updateDocumentTitle,
} from '@/runtime/router.js';
import {
	clearClientCache,
	fetchAccountWithToken,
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
} from '@/runtime/session.js';
import { playMisskeySfx } from '@/runtime/sound.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { resolveViewportMode } from '@/core/viewport.js';
import { isThemePreviewMode, subscribeThemeRuntime, togglePakkiDarkMode } from '@/runtime/theme.js';
import {
	createAiScriptPlaySession,
	createThemeHostBridge,
	runPageViewInterruptors,
	runScratchpadSession,
} from '@/host/aiscript-and-theme.js';
import { createGamesHostBridge } from '@/host/games-host.js';
import {
	getStaticImageUrl,
	openPleaseLogin,
	showSuspendedDialog,
	triggerHapticFeedback,
} from '@/host/media-and-emoji-helpers.js';
import {
	buildNavItems,
	buildTimelineTabs,
	hasWithReplies,
	isBasicTimeline,
} from '@/host/nav-model.js';
import { movePakkiNavItem } from '@/host/nav-sync.js';
import {
	buildUserMenuItems,
	openAntennasMenu,
	openInstanceMenu,
	openListsMenu,
} from '@/host/note-and-user-menus.js';
import {
	invalidateHostCache,
	loadPakkiTimelineSources,
	resolvePakkiTimelineSrc,
	togglePakkiPinnedSource,
} from '@/host/timeline-sources.js';

function resolveConnectedAnchor(anchorEl: HTMLElement | null): HTMLElement | null {
	return anchorEl && anchorEl.isConnected ? anchorEl : null;
}

async function loadOverlayModule<T>(loader: () => Promise<T>): Promise<T | null> {
	try {
		return await withLazyPakkiLoadingFeedback(loader);
	} catch (err) {
		await pakkiAlert({
			type: 'error',
			text: err instanceof Error ? err.message : i18n.ts.somethingHappened,
		});
		return null;
	}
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

function timelineTabOrderKey(accountId?: string): `miux:${string}` {
	return accountId ? `miux:pakki:timelineTabOrder:${accountId}` : 'miux:pakki:timelineTabOrder';
}

function shallowEqualRecord<T extends Record<string, unknown>>(a: T | null | undefined, b: T | null | undefined): boolean {
	if (Object.is(a, b)) return true;
	if (!a || !b) return false;
	const keysA = Object.keys(a);
	const keysB = Object.keys(b);
	if (keysA.length !== keysB.length) return false;
	for (let i = 0; i < keysA.length; i++) {
		const k = keysA[i]!;
		if (!Object.prototype.hasOwnProperty.call(b, k) || !Object.is(a[k], b[k])) return false;
	}
	return true;
}

function reuseRecord<T extends Record<string, unknown>>(prev: T | undefined, next: T): T;
function reuseRecord<T extends Record<string, unknown>>(prev: T | null | undefined, next: T | null): T | null;

function reuseRecord<T extends Record<string, unknown>>(prev: T | null | undefined, next: T | null): T | null {
	if (prev == null || next == null) return next;
	return shallowEqualRecord(prev, next) ? prev : next;
}

function reusePrimitiveArray<A extends readonly unknown[]>(prev: A | undefined, next: A): A {
	if (!prev || prev.length !== next.length) return next;
	for (let i = 0; i < next.length; i++) {
		if (!Object.is(prev[i], next[i])) return next;
	}
	return prev;
}

function reuseObjectArray<T extends Record<string, unknown>, A extends readonly T[]>(prev: A | undefined, next: A): A {
	if (!prev || prev.length !== next.length) return next;
	let allSame = true;
	const merged = new Array<T>(next.length);
	for (let i = 0; i < next.length; i++) {
		const prevItem = prev[i]!;
		const nextItem = next[i]!;
		if (shallowEqualRecord(prevItem, nextItem)) {
			merged[i] = prevItem;
		} else {
			merged[i] = nextItem;
			allSame = false;
		}
	}
	return allSame ? prev : (merged as unknown as A);
}

function reuseNavItems(prev: readonly MisskeyNavItemLike[] | undefined, next: PakkiSnapshot['navSecondary']): PakkiSnapshot['navSecondary'] {
	const stabilized = next.map((item, idx) => {
		if (!item.children) return item;
		const prevBySlot = prev?.[idx]?.id === item.id ? prev[idx] : prev?.find((entry) => entry.id === item.id);
		const reusedChildren = reuseObjectArray(prevBySlot?.children, item.children);
		return reusedChildren === item.children ? item : { ...item, children: reusedChildren };
	});
	return reuseObjectArray(prev as PakkiSnapshot['navSecondary'] | undefined, stabilized);
}

type MisskeyNavItemLike = PakkiSnapshot['navSecondary'][number];
export function createStandalonePakkiBridge(): PakkiBridge {
	const listeners = new Set<() => void>();
	let confirmingThemeChange = false;
	let viewportState: PakkiViewportMode = resolveViewportMode();
	let pageNeedWideArea = false;
	let lastTrackedPath = getCurrentFullPath();
	let tabOrderKey = timelineTabOrderKey(getAccount()?.id);
	let tabOrder = pakkiStorage.getItemAsJson<PakkiTimelineSrc[]>(tabOrderKey);
	let viewingEventTab = false;

	let prevSnapshot: PakkiSnapshot | undefined;
	let i18nVersion = 0;
	let cachedNav: {
		key: string;
		primaryIds: readonly string[] | null | undefined;
		drawerIds: readonly string[] | null | undefined;
		moreIds: readonly string[] | null | undefined;
		value: ReturnType<typeof buildNavItems>;
	} | null = null;
	let cachedTimelineTabs: {
		key: string;
		tabOrder: readonly PakkiTimelineSrc[] | null | undefined;
		pinnedLists: readonly { id: string; name: string }[];
		pinnedAntennas: readonly { id: string; name: string }[];
		pinnedChannels: readonly { id: string; name: string }[];
		value: PakkiSnapshot['timelineTabs'];
	} | null = null;

	const sameStringArray = (a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean => {
		if (Object.is(a, b)) return true;
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) {
			if (a[i] !== b[i]) return false;
		}
		return true;
	};

	const sameSummaryArray = (a: readonly { id: string; name: string }[], b: readonly { id: string; name: string }[]): boolean => {
		if (a === b) return true;
		if (a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) {
			if (a[i]!.id !== b[i]!.id || a[i]!.name !== b[i]!.name) return false;
		}
		return true;
	};

	const createSnapshot = (): PakkiSnapshot => {
		const account = getAccount();
		const orderKey = timelineTabOrderKey(account?.id);
		if (tabOrderKey !== orderKey) {
			tabOrderKey = orderKey;
			tabOrder = pakkiStorage.getItemAsJson<PakkiTimelineSrc[]>(orderKey);
			viewingEventTab = false;
		}
		const inst = getInstance();
		const fullPath = getCurrentFullPath();
		const rawTl = getStoreVal('tl');
		const visibleEventTab = isEventTabVisibleForUser(inst.activeEventTab ?? null, {
			signedIn: account != null,
			isLocalUser: account != null,
		}) ? (inst.activeEventTab ?? null) : null;
		const timelineSrc: PakkiTimelineSrc = (viewingEventTab && visibleEventTab)
			? TIMELINE_EVENT_TAB_KEY
			: resolvePakkiTimelineSrc(rawTl.src);
		const tlFilter = rawTl.filter;
		const isTimelineRoute = isTimelineRoutePath(fullPath);
		const navPrimaryPref = getPref('pakkiNavPrimaryIds');
		const navDrawerPref = getPref('pakkiMobileDrawerIds');
		const navMorePref = getPref('pakkiNavMoreIds');
		const navKey = account == null
			? `guest:${i18nVersion}`
			: [
				account.id,
				account.username,
				account.isAdmin ? 1 : 0,
				account.isModerator ? 1 : 0,
				account.policies?.chatAvailability ?? 'unavailable',
				inst.federation ?? 'all',
				(account.hasUnreadNotification || (account.unreadNotificationsCount ?? 0) > 0) ? 1 : 0,
				(account.hasUnreadChatMessages || account.hasUnreadDirectMessages) ? 1 : 0,
				account.hasPendingReceivedFollowRequest ? 1 : 0,
				account.hasUnreadAnnouncement ? 1 : 0,
				i18nVersion,
			].join('\0');
		let nav: ReturnType<typeof buildNavItems>;
		if (
			cachedNav
			&& cachedNav.key === navKey
			&& sameStringArray(cachedNav.primaryIds, navPrimaryPref)
			&& sameStringArray(cachedNav.drawerIds, navDrawerPref)
			&& sameStringArray(cachedNav.moreIds, navMorePref)
		) {
			nav = cachedNav.value;
		} else {
			const built = buildNavItems(account);
			const stabilized: ReturnType<typeof buildNavItems> = {
				primary: reuseObjectArray(prevSnapshot?.navPrimary, built.primary),
				secondary: reuseNavItems(prevSnapshot?.navSecondary, built.secondary),
				mobileDrawer: reuseNavItems(prevSnapshot?.navMobileDrawer, built.mobileDrawer),
				hasSecondaryUnread: built.hasSecondaryUnread,
			};
			cachedNav = {
				key: navKey,
				primaryIds: Array.isArray(navPrimaryPref) ? [...navPrimaryPref] : navPrimaryPref,
				drawerIds: Array.isArray(navDrawerPref) ? [...navDrawerPref] : navDrawerPref,
				moreIds: Array.isArray(navMorePref) ? [...navMorePref] : navMorePref,
				value: stabilized,
			};
			nav = stabilized;
		}
		const rememberVis = getPref('rememberNoteVisibility');
		const defaultVis: PakkiNoteVisibility = rememberVis
			? getStoreVal('visibility')
			: getPref('defaultNoteVisibility');
		const defaultLocalOnly = rememberVis
			? getStoreVal('localOnly')
			: getPref('defaultNoteLocalOnly');
		const pinnedLists = getPref('pinnedUserLists');
		const pinnedAntennas = getPref('pinnedAntennas');
		const pinnedChannels = getPref('pinnedChannels');
		const pinnedListsSummary = account ? pinnedLists.map((list) => ({ id: list.id, name: list.name })) : [];
		const pinnedAntennasSummary = account ? pinnedAntennas.map((antenna) => ({ id: listOrAntennaSummaryId(antenna), name: antenna.name })) : [];
		const pinnedChannelsSummary = account ? pinnedChannels.map((channel) => ({ id: channel.id, name: channel.name })) : [];
		const eventTabKey = visibleEventTab ? `${visibleEventTab.icon ?? ''}` : '';
		const timelineTabsKey = [
			account?.id ?? 'guest',
			(account ? Boolean(account.policies?.ltlAvailable) : Boolean(inst.policies?.ltlAvailable)) ? 1 : 0,
			(account ? Boolean(account.policies?.gtlAvailable) : Boolean(inst.policies?.gtlAvailable)) ? 1 : 0,
			eventTabKey,
			i18nVersion,
		].join('\0');
		let timelineTabs: PakkiSnapshot['timelineTabs'];
		if (
			cachedTimelineTabs
			&& cachedTimelineTabs.key === timelineTabsKey
			&& sameStringArray(cachedTimelineTabs.tabOrder, tabOrder)
			&& sameSummaryArray(cachedTimelineTabs.pinnedLists, pinnedListsSummary)
			&& sameSummaryArray(cachedTimelineTabs.pinnedAntennas, pinnedAntennasSummary)
			&& sameSummaryArray(cachedTimelineTabs.pinnedChannels, pinnedChannelsSummary)
		) {
			timelineTabs = cachedTimelineTabs.value;
		} else {
			timelineTabs = reuseObjectArray(prevSnapshot?.timelineTabs, buildTimelineTabs(account, tabOrder, visibleEventTab));
			cachedTimelineTabs = {
				key: timelineTabsKey,
				tabOrder: Array.isArray(tabOrder) ? [...tabOrder] : tabOrder,
				pinnedLists: pinnedListsSummary,
				pinnedAntennas: pinnedAntennasSummary,
				pinnedChannels: pinnedChannelsSummary,
				value: timelineTabs,
			};
		}

		const nextUser = reuseRecord(prevSnapshot?.user, account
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
				hasUnreadDirectMessages: Boolean(account.hasUnreadDirectMessages),
				hasUnreadAnnouncement: Boolean(account.hasUnreadAnnouncement),
				noteEachClipsLimit: account.policies?.noteEachClipsLimit ?? 0,
				pinnedPageId: account.pinnedPageId ?? null,
			}
			: null);

		const nextSnapshot: PakkiSnapshot = {
			fullPath,
			isTimelineRoute,
			pageNeedWideArea,
			darkMode: getStoreVal('darkMode'),
			animation: getPref('animation'),
			useStaticAvatars: Boolean(getPref('disableShowingAnimatedImages') || getPref('dataSaver').avatar),
			viewport: viewportState,
			uiMode: 'pakki',
			user: nextUser,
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
			timelineTabs,
			activeEventTab: visibleEventTab,
			pinnedListIds: reusePrimitiveArray(prevSnapshot?.pinnedListIds, account ? pinnedLists.map((list) => list.id) : []),
			pinnedAntennaIds: reusePrimitiveArray(prevSnapshot?.pinnedAntennaIds, account ? pinnedAntennas.map((antenna) => listOrAntennaSummaryId(antenna)) : []),
			pinnedAntennas: reuseObjectArray(prevSnapshot?.pinnedAntennas, account ? pinnedAntennas.map((antenna) => ({ id: antenna.id, name: antenna.name })) : []),
			pinnedChannelIds: reusePrimitiveArray(prevSnapshot?.pinnedChannelIds, account ? pinnedChannels.map((channel) => channel.id) : []),
			pinnedChannels: reuseObjectArray(prevSnapshot?.pinnedChannels, account ? pinnedChannels.map((channel) => ({ id: channel.id, name: channel.name })) : []),
			timelineFilter: reuseRecord(prevSnapshot?.timelineFilter, {
				withRenotes: tlFilter.withRenotes,
				withReplies: tlFilter.withReplies,
				withSensitive: tlFilter.withSensitive,
				onlyFiles: tlFilter.onlyFiles,
			}),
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
			serverRules: reusePrimitiveArray(prevSnapshot?.serverRules, inst.serverRules ?? []),
			tosUrl: inst.tosUrl ?? null,
			privacyPolicyUrl: inst.privacyPolicyUrl ?? null,
			providesTarball: Boolean(inst.providesTarball),
			maintainerEmail: inst.maintainerEmail ?? null,
			captcha: reuseRecord(prevSnapshot?.captcha, {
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
			}),
			aiscriptVersion: AISCRIPT_VERSION,
		};

		if (prevSnapshot && shallowEqualRecord(prevSnapshot, nextSnapshot)) {
			return prevSnapshot;
		}
		prevSnapshot = nextSnapshot;
		return nextSnapshot;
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
		const nextSnapshot = createSnapshot();
		if (nextSnapshot === snapshot) return;
		snapshot = nextSnapshot;
		for (const listener of [...listeners]) {
			listener();
		}
	};

	const handleRouteChange = () => {
		const nextPath = getCurrentFullPath();
		if (nextPath !== lastTrackedPath) {
			lastTrackedPath = nextPath;
			pageNeedWideArea = false;
		}
		emitUpdate();
	};

	const unsubSession = subscribeSession(emitUpdate);
	const unsubPrefs = subscribeAnyPref(emitUpdate);
	const unsubStore = subscribeAnyStore(emitUpdate);
	const unsubRoute = subscribeRoute(handleRouteChange);
	const unsubTheme = subscribeThemeRuntime(emitUpdate);
	const unsubI18n = subscribeI18n(() => {
		i18nVersion += 1;
		emitUpdate();
	});

	const handleResize = () => {
		const nextViewport = resolveViewportMode();
		if (nextViewport !== viewportState) {
			viewportState = nextViewport;
			emitUpdate();
		}
	};
	window.addEventListener('resize', handleResize, { passive: true });
	const pointer = window.matchMedia?.('(pointer: coarse)');
	pointer?.addEventListener?.('change', handleResize);

	const actions: PakkiBridgeActions = {
		navigate: (path, navOptions) => {
			navigateTo(path, navOptions);
		},
		goBack: () => {
			goBack();
		},
		openCompose: pakkiPost,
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
			const account = getAccount();
			if (!account) {
				await pakkiAlert({ type: 'info', text: i18n.ts.signinRequired });
				return [];
			}
			const inst = getInstance();
			const instanceMax = inst.maxFileSize;
			const userMax = account.policies?.maxFileSizeMb != null
				? account.policies.maxFileSizeMb * 1024 * 1024
				: undefined;
			const maxFileSize = instanceMax != null && userMax != null
				? Math.min(instanceMax, userMax)
				: (instanceMax ?? userMax);

			const profileUrl = account.id ? `${instanceUrl}/users/${account.id}` : instanceUrl;
			const uploaded: Misskey.entities.DriveFile[] = [];
			for (const file of files) {
				try {
					const prepared = await preparePakkiDirectUploadFile(file, {
						idSeed: genPakkiDriveId(),
						keepOriginalFilename: getPref('keepOriginalFilename'),
						defaultImageCompressionLevel: getPref('defaultImageCompressionLevel'),
						defaultVideoCompressionLevel: getPref('defaultVideoCompressionLevel'),
						watermarkPresets: getPref('watermarkPresets'),
						defaultWatermarkPresetId: getPref('defaultWatermarkPresetId'),
						watermarkAvailable: Boolean(account.policies?.watermarkAvailable),
						alwaysMarkNsfw: Boolean(account.alwaysMarkNsfw || account.policies?.alwaysMarkNsfw),
						renderContext: {
							profileUrl,
							renderQrCodeSvg: renderPakkiQrCodeSvg,
						},
					});
					const created = await pakkiUploadFileWithProgress(prepared.blob, {
						name: prepared.name,
						folderId: getPref('uploadFolder'),
						isSensitive: prepared.isSensitive,
						maxFileSize,
					}).filePromise;
					emitGlobalEvent('driveFileCreated', created);
					uploaded.push(created);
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
				return await chooseDriveFile({ multiple: true });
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
				return user ?? null;
			} catch {
				return null;
			}
		},
		switchUi: (target) => {
			switchUiMode(target);
		},
		toggleDarkMode: async (origin) => {
			if (getPref('syncDeviceDarkMode')) {
				if (confirmingThemeChange) return;
				confirmingThemeChange = true;
				try {
					const { canceled } = await pakkiConfirm({
						type: 'question',
						text: i18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: i18n.ts.syncDeviceDarkMode }),
					});
					if (canceled) return;
				} finally {
					confirmingThemeChange = false;
				}
			}
			await togglePakkiDarkMode(origin);
		},
		setTimelineSrc: (src: PakkiTimelineSrc) => {
			if (src === TIMELINE_EVENT_TAB_KEY) {
				if (!viewingEventTab) {
					viewingEventTab = true;
					emitUpdate();
				}
				return;
			}
			const wasEvent = viewingEventTab;
			viewingEventTab = false;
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
			if (wasEvent) emitUpdate();
		},
		setTimelineTabOrder: (keys) => {
			const cleanKeys = keys.filter((k) => k !== TIMELINE_EVENT_TAB_KEY);
			tabOrder = buildTimelineTabs(getAccount(), cleanKeys, null).map(tab => tab.key);
			pakkiStorage.setItemAsJson(tabOrderKey, tabOrder);
			emitUpdate();
			emitGlobalEvent('timelineLayoutEdited');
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
		togglePinnedList: (targetId) => togglePakkiPinnedSource({ prefix: 'list', targetId, setTimelineSrc: actions.setTimelineSrc }),
		togglePinnedAntenna: (targetId) => togglePakkiPinnedSource({ prefix: 'antenna', targetId, setTimelineSrc: actions.setTimelineSrc }),
		togglePinnedChannel: (targetId) => togglePakkiPinnedSource({ prefix: 'channel', targetId, setTimelineSrc: actions.setTimelineSrc }),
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
				await runLazyPakkiOverlayExclusive('bridge:switchStoredAccountSignin', async () => {
					const mod = await loadOverlayModule(() => import('@/overlays/PakkiAuthDialogs.js'));
					if (!mod) return;
					await mod.pakkiOpenSigninDialog({
						autoSet: false,
						initialUsername: username ?? '',
						onDone: async (res) => {
							const me = await fetchAccountWithToken(res.i);
							await saveStoredAccountEntry(instanceHost, me, res.i);
							await loginWithToken(res.i);
						},
					});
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
		reorderNavPrimary: (itemId, targetId, position) => {
			movePakkiNavItem({ kind: 'primary', itemId, targetId, position });
		},
		addNavPrimaryItem: (itemId, targetId = null, position = 'after') => {
			movePakkiNavItem({ kind: 'add', itemId, targetId, position });
		},
		removeNavPrimaryItem: (itemId, targetId = null, position = 'after') => {
			movePakkiNavItem({ kind: 'remove', itemId, targetId, position });
		},
		reorderDrawerNav: (itemId, targetId, position) => {
			movePakkiNavItem({ kind: 'drawer', itemId, targetId, position });
		},
		moveNavToMore: (itemId, targetId = null, position = 'after', fromPrimary = false) => {
			movePakkiNavItem({ kind: 'more', itemId, targetId, position, ...(fromPrimary ? { fromPrimary: true } : {}) });
		},
		setPakkiContrast: (level) => {
			commitPref('pakkiContrast', level);
		},
		openSignin: () => runLazyPakkiOverlayExclusive('bridge:openSignin', async () => {
			const mod = await loadOverlayModule(() => import('@/overlays/PakkiAuthDialogs.js'));
			if (!mod) return;
			await mod.pakkiOpenSigninDialog({ autoSet: true });
		}),
		openSignup: () => runLazyPakkiOverlayExclusive('bridge:openSignup', async () => {
			const mod = await loadOverlayModule(() => import('@/overlays/PakkiAuthDialogs.js'));
			if (!mod) return;
			await mod.pakkiOpenSignupDialog({ autoSet: true });
		}),
		loadTrends: async (options) => {
			return await pakkiApiGet<PakkiTrendItem[]>(
				'hashtags/trend',
				{},
				options?.signal,
				options?.background ? { priority: 'low', silent: true } : undefined,
			);
		},
		setPageMetadata: (metadata) => {
			updateDocumentTitle(metadata?.title);
			const wide = Boolean(metadata?.needWideArea);
			if (pageNeedWideArea === wide) return;
			pageNeedWideArea = wide;
			emitUpdate();
		},
		subscribeGlobalEvent: (event, listener) => {
			return subscribeGlobalEvent(event, listener as (payload: PakkiGlobalEventMap[typeof event]) => void);
		},
		emitGlobalEvent: (event, payload) => {
			switch (event) {
				case 'reloadTimeline':
					emitGlobalEvent('reloadTimeline', payload === 'reconnect' ? payload : undefined);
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
		markChatMessagesReadLocally: (scope = 'all') => {
			if (scope === 'chat') {
				patchAccount({ hasUnreadChatMessages: false });
			} else if (scope === 'direct') {
				patchAccount({ hasUnreadDirectMessages: false });
			} else {
				patchAccount({ hasUnreadChatMessages: false, hasUnreadDirectMessages: false });
			}
		},
		openAbuseReport: (user, initialComment) => runLazyPakkiOverlayExclusive('bridge:openAbuseReport', async () => {
			const mod = await loadOverlayModule(() => import('@/overlays/PakkiAbuseReportDialog.js'));
			if (!mod) return;
			await mod.pakkiOpenAbuseReportDialog(user, initialComment);
		}),
		openEmbedCode: (entity, id) => runLazyPakkiOverlayExclusive('bridge:openEmbedCode', async () => {
			const mod = await loadOverlayModule(() => import('@/overlays/PakkiEmbedCodeDialog.js'));
			if (!mod) return;
			await mod.pakkiOpenEmbedCodeDialog(entity, id);
		}),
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
		openUserMenu: async (anchorEl, user, onMutated, headerAction) => {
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
			const items = buildUserMenuItems(trackedUser, onMutated, headerAction);
			await pakkiPopupMenu(items, resolveConnectedAnchor(anchorEl));
		},
		triggerConfetti: (opts) => {
			triggerConfetti(opts);
		},
		claimAchievement: (name) => {
			void claimAchievement(name);
		},
		triggerHaptic: triggerHapticFeedback,
		invalidateCache: (name) => {
			invalidateHostCache(name);
		},
		getServerContextClip: (clipId) => getServerContextClip(clipId),
		loginWithToken: async (token, redirect) => {
			await loginWithToken(token, redirect);
		},
		refreshInstanceMeta: async (force) => await refreshInstanceIfStale(force),
		loadAuthAccounts: async () => await loadAuthAccountEntries(),
		addAccountWithSignin: () => runLazyPakkiOverlayExclusive('bridge:addAccountWithSignin', async () => {
			const mod = await loadOverlayModule(() => import('@/overlays/PakkiAuthDialogs.js'));
			if (!mod) return null;
			const res = await mod.pakkiOpenSigninDialog({ autoSet: false });
			if (!res) return null;
			const me = await pakkiApi<Misskey.entities.MeDetailed>('i', {}, res.i);
			await saveStoredAccountEntry(instanceHost, me, res.i);
			return { id: res.id, token: res.i };
		}, null),
		addAccountWithSignup: () => runLazyPakkiOverlayExclusive('bridge:addAccountWithSignup', async () => {
			const mod = await loadOverlayModule(() => import('@/overlays/PakkiAuthDialogs.js'));
			if (!mod) return null;
			const res = await mod.pakkiOpenSignupDialog({ autoSet: false });
			if (!res) return null;
			const me = await pakkiApi<Misskey.entities.MeDetailed>('i', {}, res.token);
			await saveStoredAccountEntry(instanceHost, me, res.token);
			return { id: res.id, token: res.token };
		}, null),
		openSigninWithDone: (onDone) => runLazyPakkiOverlayExclusive('bridge:openSigninWithDone', async () => {
			const mod = await loadOverlayModule(() => import('@/overlays/PakkiAuthDialogs.js'));
			if (!mod) return;
			await mod.pakkiOpenSigninDialog({
				autoSet: false,
				onDone,
			});
		}),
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
		getStaticImageUrl: (url) => getStaticImageUrl(url),
		runPageViewInterruptors: (page) => runPageViewInterruptors(page),
		openPageWindow: (path) => {
			void runLazyPakkiOverlayExclusive(`bridge:openPageWindow:${path}`, async () => {
				const mod = await loadOverlayModule(() => import('@/overlays/PakkiPageWindowDialog.js'));
				if (!mod) return;
				await mod.pakkiOpenPageWindow(path).closed;
			});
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
			pointer?.removeEventListener?.('change', handleResize);
			listeners.clear();
		},
	};
}

function listOrAntennaSummaryId(item: Misskey.entities.Antenna): string {
	return item.id;
}
