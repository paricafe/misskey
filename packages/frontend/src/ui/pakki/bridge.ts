/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watchEffect } from 'vue';
import { instanceName as configInstanceName, ui } from '@@/js/config.js';
import { classifyViewport, isTimelinePath } from './layout-rules.js';
import { buildNavItems, buildTimelineTabs } from './nav-model.js';
import type * as Misskey from 'misskey-js';
import type { Ref } from 'vue';
import type { PageMetadata } from '@/page.js';
import type { PostFormProps } from '@/types/post-form.js';
import type {
	PakkiAttachedFile,
	PakkiBridge,
	PakkiBridgeActions,
	PakkiChannelSummary,
	PakkiNoteVisibility,
	PakkiSnapshot,
	PakkiTimelineFilter,
	PakkiTimelineSrc,
	PakkiUserLite,
	PakkiViewportMode,
} from './types.js';
import { hasWithReplies, isBasicTimeline } from '@/timelines.js';
import { $i, incNotesCount } from '@/i.js';
import { instance } from '@/instance.js';
import { i18n } from '@/i18n.js';
import { store } from '@/store.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import * as os from '@/os.js';
import { misskeyApi, misskeyApiGet } from '@/utility/misskey-api.js';
import { deepMerge } from '@/utility/merge.js';
import { globalEvents } from '@/events.js';
import { getAccountMenu } from '@/accounts.js';
import { favoritedChannelsCache } from '@/cache.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { openInstanceMenu, openToolsMenu } from '@/ui/_common_/common.js';
import { openAntennasMenu, openChannelsMenu, openListsMenu } from '@/ui/timeline-menus.js';
import { lookup, lookupByQuery } from '@/utility/lookup.js';
import { clearCache } from '@/utility/clear-cache.js';
import { deviceKind } from '@/utility/device-kind.js';
import { isPreviewMode as isThemePreviewMode } from '@/theme.js';
import { getCurrentUiMode, switchUiMode } from '@/ui/ui-modes.js';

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

export function createPakkiBridge(options: {
	pageMetadata: Ref<PageMetadata | null>;
	onOpenWidgetsDrawer: () => void;
}): PakkiBridge {
	const listeners = new Set<() => void>();
	const currentViewport = (): PakkiViewportMode => classifyViewport(window.innerWidth, deviceKind === 'smartphone');
	let viewportState: PakkiViewportMode = currentViewport();

	const createSnapshot = (): PakkiSnapshot => {
		const fullPath = mainRouter.getCurrentFullPath();
		const timelineSrc = store.r.tl.value.src;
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
			realtimeMode: store.r.realtimeMode.value,
			animation: prefer.r.animation.value,
			viewport: viewportState,
			uiMode: getCurrentUiMode(ui),
			user: $i
				? {
					username: $i.username,
					name: $i.name,
					avatarUrl: $i.avatarUrl,
					followingCount: $i.followingCount,
					followersCount: $i.followersCount,
					chatAvailable: $i.policies.chatAvailability !== 'unavailable',
					hasUnreadNotification: Boolean($i.hasUnreadNotification),
					unreadNotificationsCount: $i.unreadNotificationsCount,
					hasUnreadChatMessages: Boolean($i.hasUnreadChatMessages),
				}
				: null,
			instanceName: instance.name ?? configInstanceName,
			instanceIconUrl: instance.iconUrl && instance.iconUrl !== '' ? instance.iconUrl : '/favicon.ico',
			maxNoteTextLength: instance.maxNoteTextLength,
			timelineSrc,
			timelineTabs: buildTimelineTabs(),
			timelineFilter: {
				withRenotes: tlFilter.withRenotes,
				withReplies: tlFilter.withReplies,
				withSensitive: tlFilter.withSensitive,
				onlyFiles: tlFilter.onlyFiles,
			},
			canFilterReplies: $i != null && isBasicTimeline(timelineSrc) && hasWithReplies(timelineSrc),
			defaultVisibility: defaultVis,
			defaultLocalOnly,
			navPrimary: nav.primary,
			navSecondary: nav.secondary,
			hasSecondaryUnread: nav.hasSecondaryUnread,
			themePreviewMode: isThemePreviewMode.value,
			allowSignup: !instance.disableRegistration,
		};
	};

	let snapshot = createSnapshot();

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
		void prefer.r.pinnedUserLists.value;
		void prefer.r.rememberNoteVisibility.value;
		void prefer.r.defaultNoteVisibility.value;
		void prefer.r.defaultNoteLocalOnly.value;
		void isThemePreviewMode.value;
		void instance.name;
		void instance.iconUrl;
		void instance.maxNoteTextLength;
		void instance.disableRegistration;
		void instance.policies.ltlAvailable;
		void instance.policies.gtlAvailable;
		if ($i) {
			void $i.name;
			void $i.avatarUrl;
			void $i.isAdmin;
			void $i.isModerator;
			void $i.hasUnreadNotification;
			void $i.unreadNotificationsCount;
			void $i.hasUnreadChatMessages;
			void $i.hasUnreadAnnouncement;
			void $i.hasPendingReceivedFollowRequest;
			void $i.followingCount;
			void $i.followersCount;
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
		navigate: (path: string) => {
			mainRouter.pushByPath(path);
		},
		goBack: () => {
			const hasSameOriginHistory = window.history.length > 1
				&& (window.history.state != null || window.document.referrer.startsWith(window.location.origin));
			if (hasSameOriginHistory) {
				window.history.back();
			} else {
				mainRouter.pushByPath('/');
			}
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
					channelId: payload.channelId,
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
		pickUser: async () => {
			if (!$i) return null;
			try {
				const user = await os.selectUser({ includeSelf: false });
				return mapUserLite(user);
			} catch {
				return null;
			}
		},
		loadMyChannels: async () => {
			if (!$i) return [];
			try {
				const [favorites, followed] = await Promise.all([
					favoritedChannelsCache.fetch(),
					misskeyApi('channels/followed', { limit: 30 }),
				]);
				const seen = new Set<string>();
				const combined: PakkiChannelSummary[] = [];
				for (const ch of [...favorites, ...followed]) {
					if (seen.has(ch.id)) continue;
					seen.add(ch.id);
					combined.push({ id: ch.id, name: ch.name, color: ch.color });
				}
				return combined;
			} catch {
				return [];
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
		toggleRealtimeMode: () => {
			store.set('realtimeMode', !store.s.realtimeMode);
			window.location.reload();
		},
		setTimelineSrc: (src: PakkiTimelineSrc) => {
			const nextTl = deepMerge({ src }, store.s.tl);
			if (src.startsWith('list:')) {
				const listId = src.slice('list:'.length);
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
			if (nextValue && (src === 'local' || src === 'social')) {
				if (key === 'withReplies') patch.onlyFiles = false;
				if (key === 'onlyFiles') patch.withReplies = false;
			}
			store.set('tl', deepMerge({ filter: patch }, store.s.tl));
		},
		reloadTimeline: () => {
			globalEvents.emit('reloadTimeline');
		},
		openListsMenu: async (anchorEl) => {
			await openListsMenu(resolveConnectedAnchor(anchorEl));
		},
		openAntennasMenu: async (anchorEl) => {
			await openAntennasMenu(resolveConnectedAnchor(anchorEl));
		},
		openChannelsMenu: async (anchorEl) => {
			await openChannelsMenu(resolveConnectedAnchor(anchorEl));
		},
		openAccountMenu: async (anchorEl) => {
			const menuItems = await getAccountMenu({ withExtraOperation: true });
			await os.popupMenu(menuItems, resolveConnectedAnchor(anchorEl));
		},
		openInstanceMenu: (anchorEl) => {
			openInstanceMenu(resolveConnectedAnchor(anchorEl));
		},
		openLaunchPad: async (anchorEl) => {
			const target = resolveConnectedAnchor(anchorEl);
			if (!target) return;
			const { dispose } = await os.popupAsyncWithDialog(import('@/components/MkLaunchPad.vue').then((mod) => mod.default), {
				anchorElement: target,
			}, {
				closed: () => dispose(),
			});
		},
		openLookup: async (query?: string) => {
			if (query && query.trim().length > 0) {
				await lookupByQuery(query);
			} else {
				await lookup();
			}
		},
		openToolsMenu: (anchorEl) => {
			openToolsMenu(resolveConnectedAnchor(anchorEl));
		},
		clearCache: async () => {
			await clearCache();
		},
		openWidgetsDrawer: () => {
			options.onOpenWidgetsDrawer();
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
			stopWatch();
			mainRouter.removeListener('change', handleRouteUpdate);
			mainRouter.removeListener('replace', handleRouteUpdate);
			window.removeEventListener('resize', handleResize);
			listeners.clear();
		},
	};
}
