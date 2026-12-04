/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { instanceName as configInstanceName, ui } from '@@/js/config.js';
import { pakkiApi, pakkiApiGet, pakkiUploadFile } from '@/core/api.js';
import { canAccessDirectMessages } from '@/core/direct-message.js';
import { i18n, subscribeI18n } from '@/core/i18n.js';
import {
	alertDialog,
	confirmDialog,
	openContextMenu,
	openDrivePicker,
	openPostForm,
	openReactionPicker,
	openUserPicker,
	promptDialog,
	type ContextMenuItem,
} from '@/core/overlay.js';
import {
	commitPref,
	getPref,
	getStoreVal,
	setRememberedPublishState,
	setStoreVal,
	subscribeAnyPref,
	subscribeAnyStore,
} from '@/core/preferences.js';
import {
	getRouteMatch,
	goBack,
	isTimelineRouteMatch,
	isWideAreaRouteMatch,
	navigateTo,
	subscribeRoute,
} from '@/core/router.js';
import {
	clearClientCache,
	getAccount,
	getInstance,
	loadStoredAccounts,
	openInDefaultUi,
	patchAccount,
	subscribeSession,
	switchStoredAccount,
	switchUiMode,
} from '@/core/session.js';
import {
	applyPakkiDocumentState,
	isThemePreviewMode,
	resolveViewportMode,
	setPakkiContrastLevel,
	subscribeThemeRuntime,
	togglePakkiDarkMode,
} from '@/core/theme.js';
import type {
	PakkiAttachedFile,
	PakkiBridge,
	PakkiBridgeActions,
	PakkiSnapshot,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
	PakkiUserLite,
	PakkiViewportMode,
	UiMode,
} from '@/core/types.js';
import { isTimelinePath } from '@/shell/layout-rules.js';
import {
	addItemToPrimaryNav,
	buildNavItems,
	buildTimelineTabs,
	hasWithReplies,
	isBasicTimeline,
	removeItemFromPrimaryNav,
	reorderPrimaryNav,
} from '@/shell/nav-model.js';
import {
	antennasCache,
	loadPakkiTimelineSources,
	resolvePakkiTimelineSrc,
	togglePakkiPinnedSource,
	userListsCache,
} from '@/shell/timeline-sources.js';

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

function anchorPosition(anchorEl: HTMLElement | null): { x: number; y: number } {
	if (anchorEl && anchorEl.isConnected) {
		const rect = anchorEl.getBoundingClientRect();
		return { x: rect.left, y: rect.bottom + 6 };
	}
	return { x: 24, y: 72 };
}

export function createStandalonePakkiBridge(): PakkiBridge {
	const listeners = new Set<() => void>();
	let viewportState: PakkiViewportMode = resolveViewportMode();

	const createSnapshot = (): PakkiSnapshot => {
		const route = getRouteMatch();
		const account = getAccount();
		const inst = getInstance();
		const tlState = getStoreVal('tl');
		const timelineSrc = resolvePakkiTimelineSrc(tlState.src);
		const isTimelineRoute = isTimelineRouteMatch(route) || (account != null && isTimelinePath(route.fullPath));
		const nav = buildNavItems(account);
		const rememberVis = getPref('rememberNoteVisibility');

		const rawVis = rememberVis ? getStoreVal('visibility') : getPref('defaultNoteVisibility');
		const defaultVisibility = account?.isSilenced && rawVis === 'public' ? 'home' : rawVis;
		const defaultLocalOnly = rememberVis ? getStoreVal('localOnly') : getPref('defaultNoteLocalOnly');

		return {
			fullPath: route.fullPath,
			isTimelineRoute,
			pageNeedWideArea: isWideAreaRouteMatch(route),
			darkMode: getStoreVal('darkMode'),
			animation: getPref('animation'),
			viewport: viewportState,
			uiMode: (ui as UiMode | null) || 'pakki',
			user: account
				? {
					username: account.username,
					name: account.name,
					avatarUrl: account.avatarUrl,
					followingCount: account.followingCount,
					followersCount: account.followersCount,
					chatAvailable: canAccessDirectMessages(account, inst.federation),
					hasUnreadNotification: Boolean(account.hasUnreadNotification),
					unreadNotificationsCount: account.unreadNotificationsCount ?? 0,
					hasUnreadChatMessages: Boolean(account.hasUnreadChatMessages),
				}
				: null,
			instanceName: inst.name ?? configInstanceName,
			instanceIconUrl: inst.iconUrl && inst.iconUrl !== '' ? inst.iconUrl : '/favicon.ico',
			maxNoteTextLength: inst.maxNoteTextLength ?? 3000,
			timelineSrc,
			timelineTabs: buildTimelineTabs(account),
			pinnedListIds: account ? getPref('pinnedUserLists').map((l) => l.id) : [],
			pinnedAntennaIds: account ? getPref('pinnedAntennas').map((a) => a.id) : [],
			timelineFilter: { ...tlState.filter },
			canFilterReplies: account != null && isBasicTimeline(timelineSrc) && hasWithReplies(timelineSrc),
			defaultVisibility,
			defaultLocalOnly,
			navPrimary: nav.primary,
			navSecondary: nav.secondary,
			navMobileDrawer: nav.mobileDrawer,
			hasSecondaryUnread: nav.hasSecondaryUnread,
			themePreviewMode: isThemePreviewMode(),
			allowSignup: !inst.disableRegistration,
			pakkiFont: getPref('pakkiFont'),
			pakkiContrast: getPref('pakkiContrast'),
		};
	};

	let snapshot = createSnapshot();

	const emitUpdate = () => {
		snapshot = createSnapshot();
		applyPakkiDocumentState({ isTimelineRoute: snapshot.isTimelineRoute, viewport: snapshot.viewport });
		for (const listener of listeners) {
			listener();
		}
	};

	const rawTl = getStoreVal('tl');
	if (rawTl.src === 'social') {
		setStoreVal('tl', { ...rawTl, src: resolvePakkiTimelineSrc(rawTl.src) });
	}

	const unsubs = [
		subscribeRoute(emitUpdate),
		subscribeSession(emitUpdate),
		subscribeAnyPref(emitUpdate),
		subscribeAnyStore(emitUpdate),
		subscribeThemeRuntime(emitUpdate),
		subscribeI18n(emitUpdate),
	];

	const handleResize = () => {
		const next = resolveViewportMode();
		if (next !== viewportState) {
			viewportState = next;
			emitUpdate();
		}
	};
	window.addEventListener('resize', handleResize, { passive: true });

	const actions: PakkiBridgeActions = {
		navigate: (path, options) => navigateTo(path, options),
		goBack: () => goBack(),
		openCompose: async (opts) => openPostForm(opts),
		publishQuickNote: async (payload) => {
			if (!getAccount()) {
				await alertDialog(i18n.ts.signinRequired, 'info');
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
				const acc = getAccount();
				if (acc) patchAccount({ notesCount: (acc.notesCount ?? 0) + 1 });
				if (getPref('rememberNoteVisibility')) {
					setRememberedPublishState(
						payload.visibility,
						payload.visibility !== 'specified' ? payload.localOnly : undefined,
					);
				}
				window.dispatchEvent(new CustomEvent('pakki:note-posted', { detail: res.createdNote }));
				return true;
			} catch (err) {
				await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
				return false;
			}
		},
		uploadFiles: async (files) => {
			if (!getAccount()) {
				await alertDialog(i18n.ts.signinRequired, 'info');
				return [];
			}
			const uploaded: PakkiAttachedFile[] = [];
			const folderId = getPref('uploadFolder');
			for (const file of files) {
				try {
					const created = await pakkiUploadFile(file, { folderId });
					uploaded.push(mapDriveFile(created));
				} catch (err) {
					await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
				}
			}
			return uploaded;
		},
		pickDriveFiles: async () => {
			if (!getAccount()) {
				await alertDialog(i18n.ts.signinRequired, 'info');
				return [];
			}
			return openDrivePicker(true);
		},
		toggleFileSensitive: async (fileId, isSensitive) => {
			try {
				await pakkiApi('drive/files/update', { fileId, isSensitive });
				return true;
			} catch (err) {
				await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
				return false;
			}
		},
		editFileCaption: async (fileId, currentCaption) => {
			const result = await promptDialog({
				title: i18n.ts.describeFile,
				text: i18n.ts.enterFileDescription,
				defaultValue: currentCaption ?? '',
			});
			if (result == null) return undefined;
			const trimmed = result.trim();
			const comment = trimmed.length > 0 ? trimmed : null;
			try {
				await pakkiApi('drive/files/update', { fileId, comment });
				return comment;
			} catch (err) {
				await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
				return undefined;
			}
		},
		pickEmoji: (anchorEl, onChosen) => {
			openReactionPicker(anchorEl, onChosen);
		},
		pickUser: async () => {
			if (!getAccount()) return null;
			const user = await openUserPicker();
			return user ? mapUserLite(user) : null;
		},
		switchUi: (target) => switchUiMode(target),
		toggleDarkMode: async () => {
			if (getPref('syncDeviceDarkMode')) {
				const ok = await confirmDialog(i18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: i18n.ts.syncDeviceDarkMode }));
				if (!ok) return;
			}
			togglePakkiDarkMode();
		},
		setPakkiContrast: (level) => setPakkiContrastLevel(level),
		setTimelineSrc: (src: PakkiTimelineSrc) => {
			const safeSrc = resolvePakkiTimelineSrc(src);
			const prev = getStoreVal('tl');
			const userList = safeSrc.startsWith('list:')
				? (getPref('pinnedUserLists').find((item) => item.id === safeSrc.slice('list:'.length)) ?? null)
				: prev.userList;
			setStoreVal('tl', { ...prev, src: safeSrc, userList });
		},
		toggleTimelineFilter: (key: keyof PakkiTimelineFilter) => {
			if (key === 'withReplies' && !getAccount()) return;
			const prev = getStoreVal('tl');
			const nextVal = !prev.filter[key];
			const nextFilter = { ...prev.filter, [key]: nextVal };
			if (nextVal && prev.src === 'local') {
				if (key === 'withReplies') nextFilter.onlyFiles = false;
				if (key === 'onlyFiles') nextFilter.withReplies = false;
			}
			setStoreVal('tl', { ...prev, filter: nextFilter });
		},
		reloadTimeline: () => {
			window.dispatchEvent(new CustomEvent('pakki:timeline-reload'));
		},
		loadTimelineSources: () => loadPakkiTimelineSources(actions.setTimelineSrc),
		togglePinnedList: async (listId) => {
			await togglePakkiPinnedSource({
				current: getPref('pinnedUserLists'),
				prefix: 'list',
				targetId: listId,
				fetchAll: () => userListsCache.fetch(),
				commit: (next) => commitPref('pinnedUserLists', next),
				setTimelineSrc: actions.setTimelineSrc,
			});
		},
		togglePinnedAntenna: async (antennaId) => {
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
			const pos = anchorPosition(anchorEl);
			const lists = await userListsCache.fetch().catch(() => []);
			const items: ContextMenuItem[] = lists.length === 0
				? [{ type: 'label', text: i18n.ts.nothing }]
				: lists.map((list) => ({
					text: list.name,
					icon: 'ti ti-list',
					action: () => actions.setTimelineSrc(`list:${list.id}`),
				}));
			items.push({ type: 'divider' }, { text: i18n.ts.manageLists, icon: 'ti ti-settings', action: () => actions.navigate('/my/lists') });
			openContextMenu(items, pos.x, pos.y);
		},
		openAntennasMenu: async (anchorEl) => {
			const pos = anchorPosition(anchorEl);
			const antennas = await antennasCache.fetch().catch(() => []);
			const items: ContextMenuItem[] = antennas.length === 0
				? [{ type: 'label', text: i18n.ts.nothing }]
				: antennas.map((antenna) => ({
					text: antenna.name,
					icon: 'ti ti-antenna',
					action: () => actions.setTimelineSrc(`antenna:${antenna.id}`),
				}));
			items.push({ type: 'divider' }, { text: i18n.ts.manageAntennas, icon: 'ti ti-settings', action: () => actions.navigate('/my/antennas') });
			openContextMenu(items, pos.x, pos.y);
		},
		loadStoredAccounts: () => loadStoredAccounts(),
		switchStoredAccount: (accHost, id, needsSignin, username) => switchStoredAccount(accHost, id, needsSignin, username),
		addExistingAccount: async () => openInDefaultUi('/signin'),
		createAdditionalAccount: async () => openInDefaultUi('/signup'),
		openInstanceMenu: (anchorEl) => {
			const pos = anchorPosition(anchorEl);
			const inst = getInstance();
			const menuItems: ContextMenuItem[] = [
				{ type: 'label', text: inst.name || configInstanceName },
				{ text: i18n.ts.instanceInfo, icon: 'ti ti-info-circle', action: () => actions.navigate('/about') },
				{ text: i18n.ts.announcements, icon: 'ti ti-speakerphone', action: () => actions.navigate('/announcements') },
			];
			openContextMenu(menuItems, pos.x, pos.y);
		},
		clearCache: () => clearClientCache(),
		openSignin: async () => openInDefaultUi('/signin'),
		openSignup: async () => openInDefaultUi('/signup'),
		loadTrends: async () => pakkiApiGet('hashtags/trend'),
		reorderNavPrimary: (sourceId, targetId, position) => {
			const acc = getAccount();
			if (!acc) return;
			const currentIds = buildNavItems(acc).primary.map((item) => item.id);
			commitPref('pakkiNavPrimaryIds', reorderPrimaryNav(currentIds, sourceId, targetId, position));
		},
		addNavPrimaryItem: (itemId, targetId = null, position = 'after') => {
			const acc = getAccount();
			if (!acc) return;
			const currentIds = buildNavItems(acc).primary.map((item) => item.id);
			commitPref('pakkiNavPrimaryIds', addItemToPrimaryNav(currentIds, itemId, targetId, position));
		},
		removeNavPrimaryItem: (itemId) => {
			const acc = getAccount();
			if (!acc) return;
			const currentIds = buildNavItems(acc).primary.map((item) => item.id);
			commitPref('pakkiNavPrimaryIds', removeItemFromPrimaryNav(currentIds, itemId));
		},
		reorderMobileDrawerNav: (sourceId, targetId, position) => {
			const acc = getAccount();
			if (!acc) return;
			const currentIds = buildNavItems(acc).mobileDrawer.map((item) => item.id);
			commitPref('pakkiMobileDrawerIds', reorderPrimaryNav(currentIds, sourceId, targetId, position));
		},
	};

	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		getSnapshot: () => snapshot,
		actions,
		dispose: () => {
			window.removeEventListener('resize', handleResize);
			for (const unsub of unsubs) unsub();
			listeners.clear();
		},
	};
}
