/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, watch, watchEffect } from 'vue';
import { host as instanceHost, instanceName as configInstanceName, ui } from '@@/js/config.js';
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
import type { PakkiI18nProvider } from '@pakki/core/runtime.js';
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
import { instance } from '@/instance.js';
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
	refreshCurrentAccount,
	switchAccount,
	updateCurrentAccount,
} from '@/accounts.js';
import { chooseDriveFile, uploadFile } from '@/utility/drive.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import { openInstanceMenu } from '@/ui/_common_/common.js';
import { openAntennasMenu, openListsMenu } from '@/ui/timeline-menus.js';
import { canAccessDirectMessages } from '@/utility/direct-message.js';
import { antennasCache, userListsCache } from '@/cache.js';
import { clearCache } from '@/utility/clear-cache.js';
import { deviceKind } from '@/utility/device-kind.js';
import { isPreviewMode as isThemePreviewMode } from '@/theme.js';
import { getCurrentUiMode, switchUiMode } from '@/ui/ui-modes.js';
import { serverContext } from '@/server-context.js';
import { genEmbedCode } from '@/utility/get-embed-code.js';
import { pleaseLogin } from '@/utility/please-login.js';
import * as sound from '@/utility/sound.js';

function resolveConnectedAnchor(anchorEl: HTMLElement | null): HTMLElement | null {
	return anchorEl && anchorEl.isConnected ? anchorEl : null;
}

export function createFrontendPakkiI18n(): PakkiI18nProvider {
	return {
		ts: {
			_achievements: {
				_types: i18n.ts._achievements._types,
			},
			_ago: {
				invalid: i18n.ts._ago.invalid,
				justNow: i18n.ts._ago.justNow,
			},
			_announcement: {
				readConfirmTitle: i18n.ts._announcement.readConfirmTitle,
			},
			_chat: {
				chatIsReadOnlyForThisAccountOrServer: i18n.ts._chat.chatIsReadOnlyForThisAccountOrServer,
				chatNotAvailableForThisAccountOrServer: i18n.ts._chat.chatNotAvailableForThisAccountOrServer,
				chatNotAvailableInOtherAccount: i18n.ts._chat.chatNotAvailableInOtherAccount,
				deleteRoom: i18n.ts._chat.deleteRoom,
				doYouAcceptInvitation: i18n.ts._chat.doYouAcceptInvitation,
				history: i18n.ts._chat.history,
				home: i18n.ts._chat.home,
				ignore: i18n.ts._chat.ignore,
				invitations: i18n.ts._chat.invitations,
				inviteUser: i18n.ts._chat.inviteUser,
				inviteUserToChat: i18n.ts._chat.inviteUserToChat,
				join: i18n.ts._chat.join,
				joiningRooms: i18n.ts._chat.joiningRooms,
				leave: i18n.ts._chat.leave,
				members: i18n.ts._chat.members,
				messages: i18n.ts._chat.messages,
				muteThisRoom: i18n.ts._chat.muteThisRoom,
				newMessage: i18n.ts._chat.newMessage,
				noHistory: i18n.ts._chat.noHistory,
				noInvitations: i18n.ts._chat.noInvitations,
				noMessagesYet: i18n.ts._chat.noMessagesYet,
				noRooms: i18n.ts._chat.noRooms,
				searchMessages: i18n.ts._chat.searchMessages,
				sentInvitations: i18n.ts._chat.sentInvitations,
				thisUserAllowsChatOnlyFromFollowers: i18n.ts._chat.thisUserAllowsChatOnlyFromFollowers,
				thisUserAllowsChatOnlyFromFollowing: i18n.ts._chat.thisUserAllowsChatOnlyFromFollowing,
				thisUserAllowsChatOnlyFromMutualFollowing: i18n.ts._chat.thisUserAllowsChatOnlyFromMutualFollowing,
				thisUserNotAllowedChatAnyone: i18n.ts._chat.thisUserNotAllowedChatAnyone,
				youAreNotAMemberOfThisRoomButInvited: i18n.ts._chat.youAreNotAMemberOfThisRoomButInvited,
				yourRooms: i18n.ts._chat.yourRooms,
			},
			_cw: {
				hide: i18n.ts._cw.hide,
				show: i18n.ts._cw.show,
			},
			_drafts: {
				cancelSchedule: i18n.ts._drafts.cancelSchedule,
				cannotCreateDraft: i18n.ts._drafts.cannotCreateDraft,
				delete: i18n.ts._drafts.delete,
				deleteAreYouSure: i18n.ts._drafts.deleteAreYouSure,
				listDrafts: i18n.ts._drafts.listDrafts,
				listScheduledNotes: i18n.ts._drafts.listScheduledNotes,
				noDrafts: i18n.ts._drafts.noDrafts,
				quoteOf: i18n.ts._drafts.quoteOf,
				replyTo: i18n.ts._drafts.replyTo,
				restore: i18n.ts._drafts.restore,
				saveToDraft: i18n.ts._drafts.saveToDraft,
			},
			_imageEffector: {
				title: i18n.ts._imageEffector.title,
			},
			_mediaControls: {
				loop: i18n.ts._mediaControls.loop,
				playbackRate: i18n.ts._mediaControls.playbackRate,
				pip: i18n.ts._mediaControls.pip,
			},
			_notification: {
				_types: i18n.ts._notification._types,
				achievementEarned: i18n.ts._notification.achievementEarned,
				chatRoomInvitationReceived: i18n.ts._notification.chatRoomInvitationReceived,
				createToken: i18n.ts._notification.createToken,
				login: i18n.ts._notification.login,
				newNote: i18n.ts._notification.newNote,
				notificationWillBeDisplayedLikeThis: i18n.ts._notification.notificationWillBeDisplayedLikeThis,
				pollEnded: i18n.ts._notification.pollEnded,
				roleAssigned: i18n.ts._notification.roleAssigned,
				scheduledNotePostFailed: i18n.ts._notification.scheduledNotePostFailed,
				scheduledNotePosted: i18n.ts._notification.scheduledNotePosted,
				testNotification: i18n.ts._notification.testNotification,
			},
			_order: {
				newest: i18n.ts._order.newest,
				oldest: i18n.ts._order.oldest,
			},
			_pakki: {
				commandPalettePlaceholder: i18n.ts._pakki.commandPalettePlaceholder,
				noResults: i18n.ts._pakki.noResults,
				openFullComposer: i18n.ts._pakki.openFullComposer,
				quickJump: i18n.ts._pakki.quickJump,
				toggleTheme: i18n.ts._pakki.toggleTheme,
				wideView: i18n.ts._pakki.wideView,
			},
			_poll: {
				after: i18n.ts._poll.after,
				at: i18n.ts._poll.at,
				canMultipleVote: i18n.ts._poll.canMultipleVote,
				closed: i18n.ts._poll.closed,
				deadlineDate: i18n.ts._poll.deadlineDate,
				deadlineTime: i18n.ts._poll.deadlineTime,
				duration: i18n.ts._poll.duration,
				expiration: i18n.ts._poll.expiration,
				infinite: i18n.ts._poll.infinite,
				noMore: i18n.ts._poll.noMore,
				noOnlyOneChoice: i18n.ts._poll.noOnlyOneChoice,
				showResult: i18n.ts._poll.showResult,
				vote: i18n.ts._poll.vote,
				voted: i18n.ts._poll.voted,
			},
			_postForm: {
				_howToUse: {
					account_description: i18n.ts._postForm._howToUse.account_description,
					account_title: i18n.ts._postForm._howToUse.account_title,
					content_description: i18n.ts._postForm._howToUse.content_description,
					content_title: i18n.ts._postForm._howToUse.content_title,
					menu_description: i18n.ts._postForm._howToUse.menu_description,
					menu_title: i18n.ts._postForm._howToUse.menu_title,
					submit_description: i18n.ts._postForm._howToUse.submit_description,
					submit_title: i18n.ts._postForm._howToUse.submit_title,
					toolbar_description: i18n.ts._postForm._howToUse.toolbar_description,
					toolbar_title: i18n.ts._postForm._howToUse.toolbar_title,
					visibility_description: i18n.ts._postForm._howToUse.visibility_description,
					visibility_title: i18n.ts._postForm._howToUse.visibility_title,
				},
				_placeholders: {
					a: i18n.ts._postForm._placeholders.a,
					b: i18n.ts._postForm._placeholders.b,
					c: i18n.ts._postForm._placeholders.c,
					d: i18n.ts._postForm._placeholders.d,
					e: i18n.ts._postForm._placeholders.e,
					f: i18n.ts._postForm._placeholders.f,
				},
				channelPlaceholder: i18n.ts._postForm.channelPlaceholder,
				quitInspiteOfThereAreUnuploadedFilesConfirm: i18n.ts._postForm.quitInspiteOfThereAreUnuploadedFilesConfirm,
				quotePlaceholder: i18n.ts._postForm.quotePlaceholder,
				replyPlaceholder: i18n.ts._postForm.replyPlaceholder,
				showHowToUse: i18n.ts._postForm.showHowToUse,
				uploaderTip: i18n.ts._postForm.uploaderTip,
			},
			_preferencesBackup: {
				backupFound: i18n.ts._preferencesBackup.backupFound,
			},
			_remoteLookupErrors: {
				_federationNotAllowed: i18n.ts._remoteLookupErrors._federationNotAllowed,
				_noSuchObject: i18n.ts._remoteLookupErrors._noSuchObject,
				_requestFailed: i18n.ts._remoteLookupErrors._requestFailed,
				_responseInvalid: i18n.ts._remoteLookupErrors._responseInvalid,
				_uriInvalid: i18n.ts._remoteLookupErrors._uriInvalid,
			},
			_search: {
				pleaseEnterServerHost: i18n.ts._search.pleaseEnterServerHost,
				pleaseSelectUser: i18n.ts._search.pleaseSelectUser,
				postFrom: i18n.ts._search.postFrom,
				postTo: i18n.ts._search.postTo,
				searchScopeAll: i18n.ts._search.searchScopeAll,
				searchScopeLocal: i18n.ts._search.searchScopeLocal,
				searchScopeServer: i18n.ts._search.searchScopeServer,
				searchScopeUser: i18n.ts._search.searchScopeUser,
				serverHostPlaceholder: i18n.ts._search.serverHostPlaceholder,
			},
			_signup: {
				hidePassword: i18n.ts._signup.hidePassword,
				homeTimelineEmptyHint: i18n.ts._signup.homeTimelineEmptyHint,
				showPassword: i18n.ts._signup.showPassword,
				viewLocalTimeline: i18n.ts._signup.viewLocalTimeline,
			},
			_time: {
				day: i18n.ts._time.day,
				hour: i18n.ts._time.hour,
				minute: i18n.ts._time.minute,
				second: i18n.ts._time.second,
			},
			_timelineDescription: {
				global: i18n.ts._timelineDescription.global,
				home: i18n.ts._timelineDescription.home,
				local: i18n.ts._timelineDescription.local,
				social: i18n.ts._timelineDescription.social,
			},
			_timelines: {
				global: i18n.ts._timelines.global,
				home: i18n.ts._timelines.home,
				local: i18n.ts._timelines.local,
				social: i18n.ts._timelines.social,
			},
			_uploader: {
				abortConfirm: i18n.ts._uploader.abortConfirm,
				doneConfirm: i18n.ts._uploader.doneConfirm,
				editImage: i18n.ts._uploader.editImage,
				tip: i18n.ts._uploader.tip,
			},
			_visibility: {
				disableFederation: i18n.ts._visibility.disableFederation,
				followers: i18n.ts._visibility.followers,
				followersDescription: i18n.ts._visibility.followersDescription,
				home: i18n.ts._visibility.home,
				homeDescription: i18n.ts._visibility.homeDescription,
				public: i18n.ts._visibility.public,
				publicDescription: i18n.ts._visibility.publicDescription,
				specified: i18n.ts._visibility.specified,
				specifiedDescription: i18n.ts._visibility.specifiedDescription,
			},
			_widgets: {
				trends: i18n.ts._widgets.trends,
			},
			accept: i18n.ts.accept,
			account: i18n.ts.account,
			active: i18n.ts.active,
			add: i18n.ts.add,
			addAccount: i18n.ts.addAccount,
			addToEmojiPalette: i18n.ts.addToEmojiPalette,
			annotation: i18n.ts.annotation,
			announcements: i18n.ts.announcements,
			antennas: i18n.ts.antennas,
			areYouSure: i18n.ts.areYouSure,
			attachFile: i18n.ts.attachFile,
			audio: i18n.ts.audio,
			blockedUsers: i18n.ts.blockedUsers,
			cancel: i18n.ts.cancel,
			cancelReactionConfirm: i18n.ts.cancelReactionConfirm,
			cannotPreview: i18n.ts.cannotPreview,
			changeReactionConfirm: i18n.ts.changeReactionConfirm,
			channel: i18n.ts.channel,
			clear: i18n.ts.clear,
			clickToShow: i18n.ts.clickToShow,
			clip: i18n.ts.clip,
			clips: i18n.ts.clips,
			close: i18n.ts.close,
			code: i18n.ts.code,
			continueThread: i18n.ts.continueThread,
			copiedToClipboard: i18n.ts.copiedToClipboard,
			copy: i18n.ts.copy,
			copyContent: i18n.ts.copyContent,
			copyLinkRenote: i18n.ts.copyLinkRenote,
			createAccount: i18n.ts.createAccount,
			createNew: i18n.ts.createNew,
			createdAt: i18n.ts.createdAt,
			currentAnnouncements: i18n.ts.currentAnnouncements,
			customEmojis: i18n.ts.customEmojis,
			dark: i18n.ts.dark,
			dateAndTime: i18n.ts.dateAndTime,
			deck: i18n.ts.deck,
			default: i18n.ts.default,
			deletedNote: i18n.ts.deletedNote,
			describeFile: i18n.ts.describeFile,
			description: i18n.ts.description,
			directMessage: i18n.ts.directMessage,
			directMessage_short: i18n.ts.directMessage_short,
			directNotes: i18n.ts.directNotes,
			disablePlayer: i18n.ts.disablePlayer,
			disconnectedFromServer: i18n.ts.disconnectedFromServer,
			doNothing: i18n.ts.doNothing,
			doReaction: i18n.ts.doReaction,
			done: i18n.ts.done,
			edit: i18n.ts.edit,
			edited: i18n.ts.edited,
			embed: i18n.ts.embed,
			emoji: i18n.ts.emoji,
			emojiMute: i18n.ts.emojiMute,
			emojiUnmute: i18n.ts.emojiUnmute,
			enablePlayer: i18n.ts.enablePlayer,
			existingAccount: i18n.ts.existingAccount,
			expandTweet: i18n.ts.expandTweet,
			explore: i18n.ts.explore,
			failedToPreviewUrl: i18n.ts.failedToPreviewUrl,
			favorites: i18n.ts.favorites,
			featured: i18n.ts.featured,
			fetchingAsApObject: i18n.ts.fetchingAsApObject,
			fileAttachedOnly: i18n.ts.fileAttachedOnly,
			fileName: i18n.ts.fileName,
			filter: i18n.ts.filter,
			follow: i18n.ts.follow,
			followRequest: i18n.ts.followRequest,
			followRequestAccepted: i18n.ts.followRequestAccepted,
			followRequestPending: i18n.ts.followRequestPending,
			followers: i18n.ts.followers,
			followersCount: i18n.ts.followersCount,
			following: i18n.ts.following,
			followingCount: i18n.ts.followingCount,
			followsYou: i18n.ts.followsYou,
			forYou: i18n.ts.forYou,
			fromDrive: i18n.ts.fromDrive,
			goBack: i18n.ts.goBack,
			gotIt: i18n.ts.gotIt,
			hide: i18n.ts.hide,
			hideAllTips: i18n.ts.hideAllTips,
			image: i18n.ts.image,
			info: i18n.ts.info,
			inputMessageHere: i18n.ts.inputMessageHere,
			instanceInfo: i18n.ts.instanceInfo,
			invisibleNote: i18n.ts.invisibleNote,
			itsOff: i18n.ts.itsOff,
			itsOn: i18n.ts.itsOn,
			light: i18n.ts.light,
			likeOnly: i18n.ts.likeOnly,
			likeOnlyForRemote: i18n.ts.likeOnlyForRemote,
			lists: i18n.ts.lists,
			loadConversation: i18n.ts.loadConversation,
			loading: i18n.ts.loading,
			loadReplies: i18n.ts.loadReplies,
			local: i18n.ts.local,
			login: i18n.ts.login,
			lookup: i18n.ts.lookup,
			lookupConfirm: i18n.ts.lookupConfirm,
			manageAccessTokens: i18n.ts.manageAccessTokens,
			manageAccounts: i18n.ts.manageAccounts,
			manageAntennas: i18n.ts.manageAntennas,
			manageLists: i18n.ts.manageLists,
			markAllAsRead: i18n.ts.markAllAsRead,
			markAsSensitive: i18n.ts.markAsSensitive,
			mentions: i18n.ts.mentions,
			menu: i18n.ts.menu,
			more: i18n.ts.more,
			mutedUsers: i18n.ts.mutedUsers,
			newNote: i18n.ts.newNote,
			noAccountDescription: i18n.ts.noAccountDescription,
			noDescription: i18n.ts.noDescription,
			noNotes: i18n.ts.noNotes,
			noNotifications: i18n.ts.noNotifications,
			noRole: i18n.ts.noRole,
			nonSensitiveOnly: i18n.ts.nonSensitiveOnly,
			nonSensitiveOnlyForLocalLikeOnlyForRemote: i18n.ts.nonSensitiveOnlyForLocalLikeOnlyForRemote,
			none: i18n.ts.none,
			notFound: i18n.ts.notFound,
			note: i18n.ts.note,
			notes: i18n.ts.notes,
			notesCount: i18n.ts.notesCount,
			notesSearchNotAvailable: i18n.ts.notesSearchNotAvailable,
			nothing: i18n.ts.nothing,
			notifications: i18n.ts.notifications,
			offline: i18n.ts.offline,
			ok: i18n.ts.ok,
			onlyOneFileCanBeAttached: i18n.ts.onlyOneFileCanBeAttached,
			online: i18n.ts.online,
			openInWindow: i18n.ts.openInWindow,
			openTagPageConfirm: i18n.ts.openTagPageConfirm,
			options: i18n.ts.options,
			other: i18n.ts.other,
			pakki: i18n.ts.pakki,
			pakkiStandalone: i18n.ts.pakkiStandalone,
			pastAnnouncements: i18n.ts.pastAnnouncements,
			pinnedNote: i18n.ts.pinnedNote,
			pinnedUsers: i18n.ts.pinnedUsers,
			pixelatedZoom: i18n.ts.pixelatedZoom,
			poll: i18n.ts.poll,
			popularTags: i18n.ts.popularTags,
			popularUsers: i18n.ts.popularUsers,
			postToHashtag: i18n.ts.postToHashtag,
			preview: i18n.ts.preview,
			previewingTheme: i18n.ts.previewingTheme,
			previewingThemeRestore: i18n.ts.previewingThemeRestore,
			private: i18n.ts.private,
			processing: i18n.ts.processing,
			pullDownToRefresh: i18n.ts.pullDownToRefresh,
			quote: i18n.ts.quote,
			reaction: i18n.ts.reaction,
			reactionAcceptance: i18n.ts.reactionAcceptance,
			reactions: i18n.ts.reactions,
			receiveFollowRequest: i18n.ts.receiveFollowRequest,
			recentUsed: i18n.ts.recentUsed,
			recentlyDiscoveredUsers: i18n.ts.recentlyDiscoveredUsers,
			recentlyRegisteredUsers: i18n.ts.recentlyRegisteredUsers,
			recentlyUpdatedUsers: i18n.ts.recentlyUpdatedUsers,
			recipient: i18n.ts.recipient,
			refreshing: i18n.ts.refreshing,
			reject: i18n.ts.reject,
			releaseToRefresh: i18n.ts.releaseToRefresh,
			reload: i18n.ts.reload,
			reloadRequiredToApplySettings: i18n.ts.reloadRequiredToApplySettings,
			remote: i18n.ts.remote,
			remoteUserCaution: i18n.ts.remoteUserCaution,
			remove: i18n.ts.remove,
			renote: i18n.ts.renote,
			renoteDetails: i18n.ts.renoteDetails,
			renoted: i18n.ts.renoted,
			renotedBy: i18n.ts.renotedBy,
			renotes: i18n.ts.renotes,
			replies: i18n.ts.replies,
			reportAbuse: i18n.ts.reportAbuse,
			reportAbuseRenote: i18n.ts.reportAbuseRenote,
			restore: i18n.ts.restore,
			retry: i18n.ts.retry,
			roles: i18n.ts.roles,
			save: i18n.ts.save,
			scrollToClose: i18n.ts.scrollToClose,
			search: i18n.ts.search,
			searchByGoogle: i18n.ts.searchByGoogle,
			searchResult: i18n.ts.searchResult,
			selectAntenna: i18n.ts.selectAntenna,
			selectSelf: i18n.ts.selectSelf,
			send: i18n.ts.send,
			sensitive: i18n.ts.sensitive,
			sensitiveMediaRevealConfirm: i18n.ts.sensitiveMediaRevealConfirm,
			settings: i18n.ts.settings,
			showFile: i18n.ts.showFile,
			showFixedPostForm: i18n.ts.showFixedPostForm,
			showLess: i18n.ts.showLess,
			showMore: i18n.ts.showMore,
			showOnRemote: i18n.ts.showOnRemote,
			showRenotes: i18n.ts.showRenotes,
			showRepliesToOthersInTimeline: i18n.ts.showRepliesToOthersInTimeline,
			signinOrContinueOnRemote: i18n.ts.signinOrContinueOnRemote,
			signinRequired: i18n.ts.signinRequired,
			signup: i18n.ts.signup,
			skip: i18n.ts.skip,
			somethingHappened: i18n.ts.somethingHappened,
			startChat: i18n.ts.startChat,
			switchUi: i18n.ts.switchUi,
			thisContentsAreMarkedAsSigninRequiredByAuthor: i18n.ts.thisContentsAreMarkedAsSigninRequiredByAuthor,
			timeline: i18n.ts.timeline,
			tip: i18n.ts.tip,
			translate: i18n.ts.translate,
			unknown: i18n.ts.unknown,
			unmarkAsSensitive: i18n.ts.unmarkAsSensitive,
			unrenote: i18n.ts.unrenote,
			updatedAt: i18n.ts.updatedAt,
			upload: i18n.ts.upload,
			useCw: i18n.ts.useCw,
			userSaysSomething: i18n.ts.userSaysSomething,
			userSaysSomethingAbout: i18n.ts.userSaysSomethingAbout,
			userSaysSomethingSensitive: i18n.ts.userSaysSomethingSensitive,
			users: i18n.ts.users,
			usersSearchNotAvailable: i18n.ts.usersSearchNotAvailable,
			video: i18n.ts.video,
			visibility: i18n.ts.visibility,
			withSensitive: i18n.ts.withSensitive,
			you: i18n.ts.you,
			youFollowing: i18n.ts.youFollowing,
			youGotNewFollower: i18n.ts.youGotNewFollower,
			youHaveUnreadAnnouncements: i18n.ts.youHaveUnreadAnnouncements,
			abort: i18n.ts.abort,
			addFile: i18n.ts.addFile,
			addMfmFunction: i18n.ts.addMfmFunction,
			all: i18n.ts.all,
			ascendingOrder: i18n.ts.ascendingOrder,
			attachAsFileQuestion: i18n.ts.attachAsFileQuestion,
			attachCancel: i18n.ts.attachCancel,
			avatar: i18n.ts.avatar,
			banner: i18n.ts.banner,
			cannotUploadBecauseExceedsFileSizeLimit: i18n.ts.cannotUploadBecauseExceedsFileSizeLimit,
			cannotUploadBecauseInappropriate: i18n.ts.cannotUploadBecauseInappropriate,
			cannotUploadBecauseNoFreeSpace: i18n.ts.cannotUploadBecauseNoFreeSpace,
			cannotUploadBecauseNoSuchFolder: i18n.ts.cannotUploadBecauseNoSuchFolder,
			cannotUploadBecauseUnallowedFileType: i18n.ts.cannotUploadBecauseUnallowedFileType,
			caption: i18n.ts.caption,
			circularReferenceFolder: i18n.ts.circularReferenceFolder,
			clearPostForm: i18n.ts.clearPostForm,
			compress: i18n.ts.compress,
			copyFileId: i18n.ts.copyFileId,
			copyFolderId: i18n.ts.copyFolderId,
			copyUrl: i18n.ts.copyUrl,
			createFolder: i18n.ts.createFolder,
			createNoteFromTheFile: i18n.ts.createNoteFromTheFile,
			cropImage: i18n.ts.cropImage,
			custom: i18n.ts.custom,
			delete: i18n.ts.delete,
			deleteFile: i18n.ts.deleteFile,
			deleteFolder: i18n.ts.deleteFolder,
			descendingOrder: i18n.ts.descendingOrder,
			disableFederationConfirm: i18n.ts.disableFederationConfirm,
			disableFederationConfirmWarn: i18n.ts.disableFederationConfirmWarn,
			disableFederationOk: i18n.ts.disableFederationOk,
			download: i18n.ts.download,
			drafts: i18n.ts.drafts,
			draftsAndScheduledNotes: i18n.ts.draftsAndScheduledNotes,
			drive: i18n.ts.drive,
			driveAboutTip: i18n.ts.driveAboutTip,
			dropHereToUpload: i18n.ts.dropHereToUpload,
			emptyDrive: i18n.ts.emptyDrive,
			emptyFolder: i18n.ts.emptyFolder,
			enterFileName: i18n.ts.enterFileName,
			error: i18n.ts.error,
			failedToUpload: i18n.ts.failedToUpload,
			folderName: i18n.ts.folderName,
			frame: i18n.ts.frame,
			fromUrl: i18n.ts.fromUrl,
			hasChildFilesOrFolders: i18n.ts.hasChildFilesOrFolders,
			hashtags: i18n.ts.hashtags,
			high: i18n.ts.high,
			host: i18n.ts.host,
			inputNewDescription: i18n.ts.inputNewDescription,
			inputNewFileName: i18n.ts.inputNewFileName,
			inputNewFolderName: i18n.ts.inputNewFolderName,
			loadMore: i18n.ts.loadMore,
			low: i18n.ts.low,
			medium: i18n.ts.medium,
			mention: i18n.ts.mention,
			move: i18n.ts.move,
			name: i18n.ts.name,
			neverShow: i18n.ts.neverShow,
			no: i18n.ts.no,
			notSpecifiedMentionWarning: i18n.ts.notSpecifiedMentionWarning,
			noUsers: i18n.ts.noUsers,
			plugins: i18n.ts.plugins,
			preprocessing: i18n.ts.preprocessing,
			presets: i18n.ts.presets,
			previewNoteText: i18n.ts.previewNoteText,
			quoteAttached: i18n.ts.quoteAttached,
			quoteQuestion: i18n.ts.quoteQuestion,
			registeredDate: i18n.ts.registeredDate,
			rename: i18n.ts.rename,
			renameFile: i18n.ts.renameFile,
			renameFolder: i18n.ts.renameFolder,
			reply: i18n.ts.reply,
			reset: i18n.ts.reset,
			resetAreYouSure: i18n.ts.resetAreYouSure,
			schedule: i18n.ts.schedule,
			scheduled: i18n.ts.scheduled,
			schedulePost: i18n.ts.schedulePost,
			scheduledToPostOnX: i18n.ts.scheduledToPostOnX,
			scheduleToPostOnX: i18n.ts.scheduleToPostOnX,
			selectFile: i18n.ts.selectFile,
			selectFiles: i18n.ts.selectFiles,
			selectFolder: i18n.ts.selectFolder,
			selectFolders: i18n.ts.selectFolders,
			selectUser: i18n.ts.selectUser,
			serverIsDead: i18n.ts.serverIsDead,
			size: i18n.ts.size,
			sort: i18n.ts.sort,
			textCount: i18n.ts.textCount,
			thisPostMayBeAnnoying: i18n.ts.thisPostMayBeAnnoying,
			thisPostMayBeAnnoyingCancel: i18n.ts.thisPostMayBeAnnoyingCancel,
			thisPostMayBeAnnoyingHome: i18n.ts.thisPostMayBeAnnoyingHome,
			thisPostMayBeAnnoyingIgnore: i18n.ts.thisPostMayBeAnnoyingIgnore,
			unableToDelete: i18n.ts.unableToDelete,
			unableToProcess: i18n.ts.unableToProcess,
			undoPostForm: i18n.ts.undoPostForm,
			unselectFolder: i18n.ts.unselectFolder,
			uploadFolder: i18n.ts.uploadFolder,
			uploadFolderDeletionConfirm: i18n.ts.uploadFolderDeletionConfirm,
			uploadFromUrl: i18n.ts.uploadFromUrl,
			uploadFromUrlDescription: i18n.ts.uploadFromUrlDescription,
			uploadFromUrlMayTakeTime: i18n.ts.uploadFromUrlMayTakeTime,
			uploadFromUrlRequested: i18n.ts.uploadFromUrlRequested,
			username: i18n.ts.username,
			watermark: i18n.ts.watermark,
			yes: i18n.ts.yes,
		},
		tsx: {
			_ago: {
				yearsAgo: i18n.tsx._ago.yearsAgo,
				monthsAgo: i18n.tsx._ago.monthsAgo,
				weeksAgo: i18n.tsx._ago.weeksAgo,
				daysAgo: i18n.tsx._ago.daysAgo,
				hoursAgo: i18n.tsx._ago.hoursAgo,
				minutesAgo: i18n.tsx._ago.minutesAgo,
				secondsAgo: i18n.tsx._ago.secondsAgo,
			},
			_announcement: {
				readConfirmText: i18n.tsx._announcement.readConfirmText,
			},
			_cw: {
				chars: i18n.tsx._cw.chars,
				files: i18n.tsx._cw.files,
			},
			_dialog: {
				charactersExceeded: i18n.tsx._dialog.charactersExceeded,
				charactersBelow: i18n.tsx._dialog.charactersBelow,
			},
			_drafts: {
				postTo: i18n.tsx._drafts.postTo,
			},
			_notification: {
				exportOfXCompleted: i18n.tsx._notification.exportOfXCompleted,
				likedBySomeUsers: i18n.tsx._notification.likedBySomeUsers,
				reactedBySomeUsers: i18n.tsx._notification.reactedBySomeUsers,
				renotedBySomeUsers: i18n.tsx._notification.renotedBySomeUsers,
				createTokenDescription: i18n.tsx._notification.createTokenDescription,
			},
			_poll: {
				choiceN: i18n.tsx._poll.choiceN,
				remainingDays: i18n.tsx._poll.remainingDays,
				remainingHours: i18n.tsx._poll.remainingHours,
				remainingMinutes: i18n.tsx._poll.remainingMinutes,
				remainingSeconds: i18n.tsx._poll.remainingSeconds,
				totalVotes: i18n.tsx._poll.totalVotes,
				votesCount: i18n.tsx._poll.votesCount,
			},
			_timeIn: {
				years: i18n.tsx._timeIn.years,
				months: i18n.tsx._timeIn.months,
				weeks: i18n.tsx._timeIn.weeks,
				days: i18n.tsx._timeIn.days,
				hours: i18n.tsx._timeIn.hours,
				minutes: i18n.tsx._timeIn.minutes,
				seconds: i18n.tsx._timeIn.seconds,
			},
			_uploader: {
				compressedToX: i18n.tsx._uploader.compressedToX,
				maxFileSizeIsX: i18n.tsx._uploader.maxFileSizeIsX,
				savedXPercent: i18n.tsx._uploader.savedXPercent,
			},
			cancelFollowRequestConfirm: i18n.tsx.cancelFollowRequestConfirm,
			deleteAreYouSure: i18n.tsx.deleteAreYouSure,
			driveFileDeleteConfirm: i18n.tsx.driveFileDeleteConfirm,
			followConfirm: i18n.tsx.followConfirm,
			muteX: i18n.tsx.muteX,
			nUsersMentioned: i18n.tsx.nUsersMentioned,
			noteOf: i18n.tsx.noteOf,
			reactAreYouSure: i18n.tsx.reactAreYouSure,
			remainingN: i18n.tsx.remainingN,
			translatedFrom: i18n.tsx.translatedFrom,
			unfollowConfirm: i18n.tsx.unfollowConfirm,
			unmuteX: i18n.tsx.unmuteX,
			uploadNFiles: i18n.tsx.uploadNFiles,
			voteConfirm: i18n.tsx.voteConfirm,
			withNFiles: i18n.tsx.withNFiles,
		},
	};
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
	return $i != null ? Boolean($i.policies.canSearchNotes) : Boolean(instance.policies?.canSearchNotes);
}

function isUsersSearchAvailable(): boolean {
	return $i != null ? Boolean($i.policies.canSearchUsers) : Boolean(instance.policies?.canSearchUsers);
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
					chatAvailable: canAccessDirectMessages($i, instance.federation),
					chatAvailability: $i.policies.chatAvailability,
					hasUnreadNotification: Boolean($i.hasUnreadNotification),
					unreadNotificationsCount: $i.unreadNotificationsCount,
					hasUnreadChatMessages: Boolean($i.hasUnreadChatMessages),
					hasUnreadAnnouncement: Boolean($i.hasUnreadAnnouncement),
					noteEachClipsLimit: $i.policies.noteEachClipsLimit,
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
			void $i.policies.canSearchNotes;
			void $i.policies.canSearchUsers;
			void $i.policies.chatAvailability;
			void $i.policies.noteEachClipsLimit;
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
