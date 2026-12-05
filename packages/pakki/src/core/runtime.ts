/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Locale } from 'i18n';
export {
	setPakkiThreadConversationLookup,
	getPakkiCachedThreadConversation,
} from '../timeline/thread-lookup.js';
export type { PakkiThreadConversationLookup } from '../timeline/thread-lookup.js';

export type PakkiI18nTs = {
	readonly _achievements: {
		readonly _types: Readonly<Record<string, { readonly title: string }>>;
	};
	readonly _ago: Pick<Locale['_ago'], 'invalid' | 'justNow'>;
	readonly _announcement: Pick<Locale['_announcement'], 'readConfirmTitle'>;
	readonly _chat: Pick<
		Locale['_chat'],
		| 'chatIsReadOnlyForThisAccountOrServer'
		| 'chatNotAvailableForThisAccountOrServer'
		| 'chatNotAvailableInOtherAccount'
		| 'deleteRoom'
		| 'doYouAcceptInvitation'
		| 'history'
		| 'home'
		| 'ignore'
		| 'invitations'
		| 'inviteUser'
		| 'inviteUserToChat'
		| 'join'
		| 'joiningRooms'
		| 'leave'
		| 'members'
		| 'messages'
		| 'muteThisRoom'
		| 'newMessage'
		| 'noHistory'
		| 'noInvitations'
		| 'noMessagesYet'
		| 'noRooms'
		| 'searchMessages'
		| 'sentInvitations'
		| 'thisUserAllowsChatOnlyFromFollowers'
		| 'thisUserAllowsChatOnlyFromFollowing'
		| 'thisUserAllowsChatOnlyFromMutualFollowing'
		| 'thisUserNotAllowedChatAnyone'
		| 'youAreNotAMemberOfThisRoomButInvited'
		| 'yourRooms'
	>;
	readonly _cw: Pick<Locale['_cw'], 'hide' | 'show'>;
	readonly _drafts: {
		readonly quoteOf: string;
		readonly replyTo: string;
	} & Pick<
		Locale['_drafts'],
		'cancelSchedule' | 'cannotCreateDraft' | 'delete' | 'deleteAreYouSure' | 'listDrafts' | 'listScheduledNotes' | 'noDrafts' | 'restore' | 'saveToDraft'
	>;
	readonly _imageEffector: Pick<Locale['_imageEffector'], 'title'>;
	readonly _mediaControls: Pick<Locale['_mediaControls'], 'loop' | 'playbackRate' | 'pip'>;
	readonly _notification: {
		readonly _types: Locale['_notification']['_types'];
	} & Pick<
		Locale['_notification'],
		| 'achievementEarned'
		| 'chatRoomInvitationReceived'
		| 'createToken'
		| 'login'
		| 'newNote'
		| 'notificationWillBeDisplayedLikeThis'
		| 'pollEnded'
		| 'roleAssigned'
		| 'scheduledNotePostFailed'
		| 'scheduledNotePosted'
		| 'testNotification'
	>;
	readonly _order: Pick<Locale['_order'], 'newest' | 'oldest'>;
	readonly _pakki: Pick<
		Locale['_pakki'],
		'commandPalettePlaceholder' | 'noResults' | 'openFullComposer' | 'quickJump' | 'toggleTheme' | 'wideView'
	>;
	readonly _poll: Pick<
		Locale['_poll'],
		'after' | 'at' | 'canMultipleVote' | 'closed' | 'deadlineDate' | 'deadlineTime' | 'duration' | 'expiration' | 'infinite' | 'noMore' | 'noOnlyOneChoice' | 'showResult' | 'vote' | 'voted'
	>;
	readonly _postForm: {
		readonly _howToUse: Pick<
			Locale['_postForm']['_howToUse'],
			| 'account_description'
			| 'account_title'
			| 'content_description'
			| 'content_title'
			| 'menu_description'
			| 'menu_title'
			| 'submit_description'
			| 'submit_title'
			| 'toolbar_description'
			| 'toolbar_title'
			| 'visibility_description'
			| 'visibility_title'
		>;
		readonly _placeholders: Pick<Locale['_postForm']['_placeholders'], 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>;
	} & Pick<
		Locale['_postForm'],
		'channelPlaceholder' | 'quitInspiteOfThereAreUnuploadedFilesConfirm' | 'quotePlaceholder' | 'replyPlaceholder' | 'showHowToUse' | 'uploaderTip'
	>;
	readonly _preferencesBackup: Pick<Locale['_preferencesBackup'], 'backupFound'>;
	readonly _remoteLookupErrors: Pick<
		Locale['_remoteLookupErrors'],
		'_federationNotAllowed' | '_noSuchObject' | '_requestFailed' | '_responseInvalid' | '_uriInvalid'
	>;
	readonly _search: Pick<
		Locale['_search'],
		'pleaseEnterServerHost' | 'pleaseSelectUser' | 'postFrom' | 'postTo' | 'searchScopeAll' | 'searchScopeLocal' | 'searchScopeServer' | 'searchScopeUser' | 'serverHostPlaceholder'
	>;
	readonly _signup: Pick<Locale['_signup'], 'hidePassword' | 'homeTimelineEmptyHint' | 'showPassword' | 'viewLocalTimeline'>;
	readonly _time: Pick<Locale['_time'], 'day' | 'hour' | 'minute' | 'second'>;
	readonly _timelineDescription: Pick<Locale['_timelineDescription'], 'global' | 'home' | 'local' | 'social'>;
	readonly _timelines: Pick<Locale['_timelines'], 'global' | 'home' | 'local' | 'social'>;
	readonly _uploader: Pick<Locale['_uploader'], 'abortConfirm' | 'doneConfirm' | 'editImage' | 'tip'>;
	readonly _visibility: Pick<
		Locale['_visibility'],
		| 'disableFederation'
		| 'followers'
		| 'followersDescription'
		| 'home'
		| 'homeDescription'
		| 'public'
		| 'publicDescription'
		| 'specified'
		| 'specifiedDescription'
	>;
	readonly _widgets: Pick<Locale['_widgets'], 'trends'>;
	readonly renotedBy: string;
	readonly scheduledToPostOnX: string;
	readonly scheduleToPostOnX: string;
	readonly userSaysSomething: string;
	readonly userSaysSomethingAbout: string;
	readonly userSaysSomethingSensitive: string;
} & Pick<
	Locale,
	| 'accept'
	| 'account'
	| 'active'
	| 'add'
	| 'addAccount'
	| 'addToEmojiPalette'
	| 'annotation'
	| 'announcements'
	| 'antennas'
	| 'areYouSure'
	| 'attachFile'
	| 'audio'
	| 'blockedUsers'
	| 'cancel'
	| 'cancelReactionConfirm'
	| 'cannotPreview'
	| 'changeReactionConfirm'
	| 'channel'
	| 'clear'
	| 'clickToShow'
	| 'clip'
	| 'clips'
	| 'close'
	| 'code'
	| 'continueThread'
	| 'copiedToClipboard'
	| 'copy'
	| 'copyContent'
	| 'copyLinkRenote'
	| 'createAccount'
	| 'createNew'
	| 'createdAt'
	| 'currentAnnouncements'
	| 'customEmojis'
	| 'dark'
	| 'dateAndTime'
	| 'deck'
	| 'default'
	| 'deletedNote'
	| 'describeFile'
	| 'description'
	| 'directMessage'
	| 'directMessage_short'
	| 'directNotes'
	| 'disablePlayer'
	| 'disconnectedFromServer'
	| 'doNothing'
	| 'doReaction'
	| 'done'
	| 'edit'
	| 'edited'
	| 'embed'
	| 'emoji'
	| 'emojiMute'
	| 'emojiUnmute'
	| 'enablePlayer'
	| 'existingAccount'
	| 'expandTweet'
	| 'explore'
	| 'failedToPreviewUrl'
	| 'favorites'
	| 'featured'
	| 'fetchingAsApObject'
	| 'fileAttachedOnly'
	| 'fileName'
	| 'filter'
	| 'follow'
	| 'followRequest'
	| 'followRequestAccepted'
	| 'followRequestPending'
	| 'followers'
	| 'followersCount'
	| 'following'
	| 'followingCount'
	| 'followsYou'
	| 'forYou'
	| 'fromDrive'
	| 'goBack'
	| 'gotIt'
	| 'hide'
	| 'hideAllTips'
	| 'image'
	| 'info'
	| 'inputMessageHere'
	| 'instanceInfo'
	| 'invisibleNote'
	| 'itsOff'
	| 'itsOn'
	| 'light'
	| 'likeOnly'
	| 'likeOnlyForRemote'
	| 'lists'
	| 'loadConversation'
	| 'loading'
	| 'loadReplies'
	| 'local'
	| 'login'
	| 'lookup'
	| 'lookupConfirm'
	| 'manageAccessTokens'
	| 'manageAccounts'
	| 'manageAntennas'
	| 'manageLists'
	| 'markAllAsRead'
	| 'markAsSensitive'
	| 'mentions'
	| 'menu'
	| 'more'
	| 'mutedUsers'
	| 'newNote'
	| 'noAccountDescription'
	| 'noDescription'
	| 'noNotes'
	| 'noNotifications'
	| 'noRole'
	| 'nonSensitiveOnly'
	| 'nonSensitiveOnlyForLocalLikeOnlyForRemote'
	| 'none'
	| 'notFound'
	| 'note'
	| 'notes'
	| 'notesCount'
	| 'notesSearchNotAvailable'
	| 'nothing'
	| 'notifications'
	| 'offline'
	| 'ok'
	| 'onlyOneFileCanBeAttached'
	| 'online'
	| 'openInWindow'
	| 'openTagPageConfirm'
	| 'options'
	| 'other'
	| 'pakki'
	| 'pakkiStandalone'
	| 'pastAnnouncements'
	| 'pinnedNote'
	| 'pinnedUsers'
	| 'pixelatedZoom'
	| 'poll'
	| 'popularTags'
	| 'popularUsers'
	| 'postToHashtag'
	| 'preview'
	| 'previewingTheme'
	| 'previewingThemeRestore'
	| 'private'
	| 'processing'
	| 'pullDownToRefresh'
	| 'quote'
	| 'reaction'
	| 'reactionAcceptance'
	| 'reactions'
	| 'receiveFollowRequest'
	| 'recentUsed'
	| 'recentlyDiscoveredUsers'
	| 'recentlyRegisteredUsers'
	| 'recentlyUpdatedUsers'
	| 'recipient'
	| 'refreshing'
	| 'reject'
	| 'releaseToRefresh'
	| 'reload'
	| 'reloadRequiredToApplySettings'
	| 'remote'
	| 'remoteUserCaution'
	| 'remove'
	| 'renote'
	| 'renoteDetails'
	| 'renoted'
	| 'renotes'
	| 'replies'
	| 'reportAbuse'
	| 'reportAbuseRenote'
	| 'restore'
	| 'retry'
	| 'roles'
	| 'save'
	| 'scrollToClose'
	| 'search'
	| 'searchByGoogle'
	| 'searchResult'
	| 'selectAntenna'
	| 'selectSelf'
	| 'send'
	| 'sensitive'
	| 'sensitiveMediaRevealConfirm'
	| 'settings'
	| 'showFile'
	| 'showFixedPostForm'
	| 'showLess'
	| 'showMore'
	| 'showOnRemote'
	| 'showRenotes'
	| 'showRepliesToOthersInTimeline'
	| 'signinOrContinueOnRemote'
	| 'signinRequired'
	| 'signup'
	| 'skip'
	| 'somethingHappened'
	| 'startChat'
	| 'switchUi'
	| 'thisContentsAreMarkedAsSigninRequiredByAuthor'
	| 'timeline'
	| 'tip'
	| 'translate'
	| 'unknown'
	| 'unmarkAsSensitive'
	| 'unrenote'
	| 'updatedAt'
	| 'upload'
	| 'useCw'
	| 'users'
	| 'usersSearchNotAvailable'
	| 'video'
	| 'visibility'
	| 'withSensitive'
	| 'you'
	| 'youFollowing'
	| 'youGotNewFollower'
	| 'youHaveUnreadAnnouncements'
	| 'abort'
	| 'addFile'
	| 'addMfmFunction'
	| 'all'
	| 'ascendingOrder'
	| 'attachAsFileQuestion'
	| 'attachCancel'
	| 'avatar'
	| 'banner'
	| 'cannotUploadBecauseExceedsFileSizeLimit'
	| 'cannotUploadBecauseInappropriate'
	| 'cannotUploadBecauseNoFreeSpace'
	| 'cannotUploadBecauseNoSuchFolder'
	| 'cannotUploadBecauseUnallowedFileType'
	| 'caption'
	| 'circularReferenceFolder'
	| 'clearPostForm'
	| 'compress'
	| 'copyFileId'
	| 'copyFolderId'
	| 'copyUrl'
	| 'createFolder'
	| 'createNoteFromTheFile'
	| 'cropImage'
	| 'custom'
	| 'delete'
	| 'deleteFile'
	| 'deleteFolder'
	| 'descendingOrder'
	| 'disableFederationConfirm'
	| 'disableFederationConfirmWarn'
	| 'disableFederationOk'
	| 'download'
	| 'drafts'
	| 'draftsAndScheduledNotes'
	| 'drive'
	| 'driveAboutTip'
	| 'dropHereToUpload'
	| 'emptyDrive'
	| 'emptyFolder'
	| 'enterFileName'
	| 'error'
	| 'failedToUpload'
	| 'folderName'
	| 'frame'
	| 'fromUrl'
	| 'hasChildFilesOrFolders'
	| 'hashtags'
	| 'high'
	| 'host'
	| 'inputNewDescription'
	| 'inputNewFileName'
	| 'inputNewFolderName'
	| 'loadMore'
	| 'low'
	| 'medium'
	| 'mention'
	| 'move'
	| 'name'
	| 'neverShow'
	| 'no'
	| 'notSpecifiedMentionWarning'
	| 'noUsers'
	| 'plugins'
	| 'preprocessing'
	| 'presets'
	| 'previewNoteText'
	| 'quoteAttached'
	| 'quoteQuestion'
	| 'registeredDate'
	| 'rename'
	| 'renameFile'
	| 'renameFolder'
	| 'reply'
	| 'reset'
	| 'resetAreYouSure'
	| 'schedule'
	| 'scheduled'
	| 'schedulePost'
	| 'selectFile'
	| 'selectFiles'
	| 'selectFolder'
	| 'selectFolders'
	| 'selectUser'
	| 'serverIsDead'
	| 'size'
	| 'sort'
	| 'textCount'
	| 'thisPostMayBeAnnoying'
	| 'thisPostMayBeAnnoyingCancel'
	| 'thisPostMayBeAnnoyingHome'
	| 'thisPostMayBeAnnoyingIgnore'
	| 'unableToDelete'
	| 'unableToProcess'
	| 'undoPostForm'
	| 'unselectFolder'
	| 'uploadFolder'
	| 'uploadFolderDeletionConfirm'
	| 'uploadFromUrl'
	| 'uploadFromUrlDescription'
	| 'uploadFromUrlMayTakeTime'
	| 'uploadFromUrlRequested'
	| 'username'
	| 'watermark'
	| 'yes'
>;

export type PakkiI18nTsx = {
	readonly _ago: {
		readonly yearsAgo: (arg: { readonly n: string | number }) => string;
		readonly monthsAgo: (arg: { readonly n: string | number }) => string;
		readonly weeksAgo: (arg: { readonly n: string | number }) => string;
		readonly daysAgo: (arg: { readonly n: string | number }) => string;
		readonly hoursAgo: (arg: { readonly n: string | number }) => string;
		readonly minutesAgo: (arg: { readonly n: string | number }) => string;
		readonly secondsAgo: (arg: { readonly n: string | number }) => string;
	};
	readonly _announcement: {
		readonly readConfirmText: (arg: { readonly title: string | number }) => string;
	};
	readonly _cw: {
		readonly chars: (arg: { readonly count: string | number }) => string;
		readonly files: (arg: { readonly count: string | number }) => string;
	};
	readonly _dialog: {
		readonly charactersExceeded: (arg: { readonly current: string | number; readonly max: string | number }) => string;
		readonly charactersBelow: (arg: { readonly current: string | number; readonly min: string | number }) => string;
	};
	readonly _drafts: {
		readonly postTo: (arg: { readonly channel: string | number }) => string;
	};
	readonly _notification: {
		readonly exportOfXCompleted: (arg: { readonly x: string | number }) => string;
		readonly likedBySomeUsers: (arg: { readonly n: string | number }) => string;
		readonly reactedBySomeUsers: (arg: { readonly n: string | number }) => string;
		readonly renotedBySomeUsers: (arg: { readonly n: string | number }) => string;
		readonly createTokenDescription: (arg: { readonly text: string | number }) => string;
	};
	readonly _poll: {
		readonly choiceN: (arg: { readonly n: string | number }) => string;
		readonly remainingDays: (arg: { readonly d: string | number; readonly h: string | number }) => string;
		readonly remainingHours: (arg: { readonly h: string | number; readonly m: string | number }) => string;
		readonly remainingMinutes: (arg: { readonly m: string | number; readonly s: string | number }) => string;
		readonly remainingSeconds: (arg: { readonly s: string | number }) => string;
		readonly totalVotes: (arg: { readonly n: string | number }) => string;
		readonly votesCount: (arg: { readonly n: string | number }) => string;
	};
	readonly _timeIn: {
		readonly years: (arg: { readonly n: string | number }) => string;
		readonly months: (arg: { readonly n: string | number }) => string;
		readonly weeks: (arg: { readonly n: string | number }) => string;
		readonly days: (arg: { readonly n: string | number }) => string;
		readonly hours: (arg: { readonly n: string | number }) => string;
		readonly minutes: (arg: { readonly n: string | number }) => string;
		readonly seconds: (arg: { readonly n: string | number }) => string;
	};
	readonly _uploader: {
		readonly compressedToX: (arg: { readonly x: string | number }) => string;
		readonly maxFileSizeIsX: (arg: { readonly x: string | number }) => string;
		readonly savedXPercent: (arg: { readonly x: string | number }) => string;
	};
	readonly cancelFollowRequestConfirm: (arg: { readonly name: string | number }) => string;
	readonly deleteAreYouSure: (arg: { readonly x: string | number }) => string;
	readonly driveFileDeleteConfirm: (arg: { readonly name: string | number }) => string;
	readonly followConfirm: (arg: { readonly name: string | number }) => string;
	readonly muteX: (arg: { readonly x: string | number }) => string;
	readonly nUsersMentioned: (arg: { readonly n: string | number }) => string;
	readonly noteOf: (arg: { readonly user: string | number }) => string;
	readonly reactAreYouSure: (arg: { readonly emoji: string | number }) => string;
	readonly remainingN: (arg: { readonly n: string | number }) => string;
	readonly translatedFrom: (arg: { readonly x: string | number }) => string;
	readonly unfollowConfirm: (arg: { readonly name: string | number }) => string;
	readonly unmuteX: (arg: { readonly x: string | number }) => string;
	readonly uploadNFiles: (arg: { readonly n: string | number }) => string;
	readonly voteConfirm: (arg: { readonly choice: string | number }) => string;
	readonly withNFiles: (arg: { readonly n: string | number }) => string;
};

export type PakkiI18nProvider = {
	readonly ts: PakkiI18nTs;
	readonly tsx?: PakkiI18nTsx;
};

function createFallbackTs(): PakkiI18nTs {
	const makeProxy = (): unknown => new Proxy({} as Record<string, unknown>, {
		get(_target, prop) {
			if (typeof prop === 'symbol') return undefined;
			if (prop.startsWith('_')) return makeProxy();
			return prop;
		},
	});
	return makeProxy() as PakkiI18nTs;
}

const fallbackTsx: PakkiI18nTsx = {
	_ago: {
		yearsAgo: ({ n }) => `${n}y`,
		monthsAgo: ({ n }) => `${n}mo`,
		weeksAgo: ({ n }) => `${n}w`,
		daysAgo: ({ n }) => `${n}d`,
		hoursAgo: ({ n }) => `${n}h`,
		minutesAgo: ({ n }) => `${n}m`,
		secondsAgo: ({ n }) => `${n}s`,
	},
	_announcement: {
		readConfirmText: ({ title }) => `Mark "${title}" as read`,
	},
	_cw: {
		chars: ({ count }) => `${count} chars`,
		files: ({ count }) => `${count} files`,
	},
	_dialog: {
		charactersExceeded: ({ current, max }) => `${current} / ${max}`,
		charactersBelow: ({ current, min }) => `${current} / ${min}`,
	},
	_drafts: {
		postTo: ({ channel }) => `Post to ${channel}`,
	},
	_notification: {
		exportOfXCompleted: ({ x }) => `Export of ${x} completed`,
		likedBySomeUsers: ({ n }) => `Liked by ${n} users`,
		reactedBySomeUsers: ({ n }) => `Reacted by ${n} users`,
		renotedBySomeUsers: ({ n }) => `Renoted by ${n} users`,
		createTokenDescription: ({ text }) => `Manage via ${text}`,
	},
	_poll: {
		choiceN: ({ n }) => `Choice ${n}`,
		remainingDays: ({ d, h }) => `${d}d ${h}h left`,
		remainingHours: ({ h, m }) => `${h}h ${m}m left`,
		remainingMinutes: ({ m, s }) => `${m}m ${s}s left`,
		remainingSeconds: ({ s }) => `${s}s left`,
		totalVotes: ({ n }) => `${n} votes`,
		votesCount: ({ n }) => `${n}`,
	},
	_timeIn: {
		years: ({ n }) => `in ${n}y`,
		months: ({ n }) => `in ${n}mo`,
		weeks: ({ n }) => `in ${n}w`,
		days: ({ n }) => `in ${n}d`,
		hours: ({ n }) => `in ${n}h`,
		minutes: ({ n }) => `in ${n}m`,
		seconds: ({ n }) => `in ${n}s`,
	},
	_uploader: {
		compressedToX: ({ x }) => `Compressed to ${x}`,
		maxFileSizeIsX: ({ x }) => `Max file size is ${x}`,
		savedXPercent: ({ x }) => `Saved ${x}%`,
	},
	cancelFollowRequestConfirm: ({ name }) => `Cancel follow request to ${name}?`,
	deleteAreYouSure: ({ x }) => `Delete "${x}"?`,
	driveFileDeleteConfirm: ({ name }) => `Delete "${name}"?`,
	followConfirm: ({ name }) => `Follow ${name}?`,
	muteX: ({ x }) => `Mute ${x}?`,
	nUsersMentioned: ({ n }) => `${n}`,
	noteOf: ({ user }) => `Note by ${user}`,
	reactAreYouSure: ({ emoji }) => `React with "${emoji}"?`,
	remainingN: ({ n }) => `Remaining: ${n}`,
	translatedFrom: ({ x }) => `Translated from ${x}`,
	unfollowConfirm: ({ name }) => `Unfollow ${name}?`,
	unmuteX: ({ x }) => `Unmute ${x}?`,
	uploadNFiles: ({ n }) => `Upload ${n} files`,
	voteConfirm: ({ choice }) => `Vote for "${choice}"?`,
	withNFiles: ({ n }) => `${n} files`,
};

const fallbackTs = createFallbackTs();

let activeI18nProvider: PakkiI18nProvider | null = null;

export function setPakkiI18n(provider: PakkiI18nProvider | null): void {
	activeI18nProvider = provider;
}

export const pakkiI18n: { readonly ts: PakkiI18nTs; readonly tsx: PakkiI18nTsx } = {
	get ts(): PakkiI18nTs {
		return activeI18nProvider?.ts ?? fallbackTs;
	},
	get tsx(): PakkiI18nTsx {
		return activeI18nProvider?.tsx ?? fallbackTsx;
	},
};

export { pakkiI18n as i18n };
