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
	readonly _ago: Pick<Locale['_ago'], 'invalid' | 'justNow'>;
	readonly _cw: Pick<Locale['_cw'], 'hide' | 'show'>;
	readonly _mediaControls: Pick<Locale['_mediaControls'], 'loop' | 'playbackRate' | 'pip'>;
	readonly _pakki: Pick<
		Locale['_pakki'],
		'commandPalettePlaceholder' | 'noResults' | 'openFullComposer' | 'quickJump' | 'toggleTheme' | 'wideView'
	>;
	readonly _poll: Pick<Locale['_poll'], 'canMultipleVote' | 'closed' | 'expiration' | 'infinite' | 'showResult' | 'vote' | 'voted'>;
	readonly _postForm: {
		readonly _placeholders: Pick<Locale['_postForm']['_placeholders'], 'a'>;
	};
	readonly _preferencesBackup: Pick<Locale['_preferencesBackup'], 'backupFound'>;
	readonly _signup: Pick<Locale['_signup'], 'hidePassword' | 'showPassword'>;
	readonly _time: Pick<Locale['_time'], 'day' | 'hour'>;
	readonly _visibility: Pick<
		Locale['_visibility'],
		'disableFederation' | 'followers' | 'home' | 'public' | 'specified'
	>;
	readonly _widgets: Pick<Locale['_widgets'], 'trends'>;
	readonly renotedBy: string;
	readonly userSaysSomething: string;
	readonly userSaysSomethingAbout: string;
	readonly userSaysSomethingSensitive: string;
} & Pick<
	Locale,
	| 'account'
	| 'active'
	| 'add'
	| 'addAccount'
	| 'addToEmojiPalette'
	| 'annotation'
	| 'announcements'
	| 'antennas'
	| 'attachFile'
	| 'audio'
	| 'cancel'
	| 'cancelReactionConfirm'
	| 'cannotPreview'
	| 'changeReactionConfirm'
	| 'clickToShow'
	| 'close'
	| 'code'
	| 'continueThread'
	| 'copiedToClipboard'
	| 'copy'
	| 'copyLinkRenote'
	| 'createAccount'
	| 'customEmojis'
	| 'dark'
	| 'deck'
	| 'default'
	| 'deletedNote'
	| 'describeFile'
	| 'description'
	| 'directMessage_short'
	| 'disablePlayer'
	| 'disconnectedFromServer'
	| 'doNothing'
	| 'doReaction'
	| 'done'
	| 'edit'
	| 'edited'
	| 'emoji'
	| 'emojiMute'
	| 'emojiUnmute'
	| 'enablePlayer'
	| 'existingAccount'
	| 'expandTweet'
	| 'explore'
	| 'failedToPreviewUrl'
	| 'fileAttachedOnly'
	| 'fileName'
	| 'filter'
	| 'follow'
	| 'followRequest'
	| 'followRequestPending'
	| 'followers'
	| 'followersCount'
	| 'following'
	| 'followingCount'
	| 'followsYou'
	| 'fromDrive'
	| 'goBack'
	| 'gotIt'
	| 'hide'
	| 'hideAllTips'
	| 'image'
	| 'info'
	| 'instanceInfo'
	| 'invisibleNote'
	| 'itsOff'
	| 'itsOn'
	| 'light'
	| 'likeOnly'
	| 'likeOnlyForRemote'
	| 'lists'
	| 'loading'
	| 'login'
	| 'manageAccounts'
	| 'manageAntennas'
	| 'manageLists'
	| 'markAsSensitive'
	| 'menu'
	| 'more'
	| 'noAccountDescription'
	| 'nonSensitiveOnly'
	| 'nonSensitiveOnlyForLocalLikeOnlyForRemote'
	| 'none'
	| 'note'
	| 'notes'
	| 'nothing'
	| 'notifications'
	| 'offline'
	| 'ok'
	| 'online'
	| 'openInWindow'
	| 'options'
	| 'other'
	| 'pakki'
	| 'pakkiStandalone'
	| 'pinnedNote'
	| 'pixelatedZoom'
	| 'poll'
	| 'preview'
	| 'previewingTheme'
	| 'previewingThemeRestore'
	| 'private'
	| 'processing'
	| 'pullDownToRefresh'
	| 'quote'
	| 'reactionAcceptance'
	| 'recentUsed'
	| 'recipient'
	| 'refreshing'
	| 'releaseToRefresh'
	| 'reload'
	| 'reloadRequiredToApplySettings'
	| 'remove'
	| 'renote'
	| 'renoteDetails'
	| 'renoted'
	| 'reportAbuseRenote'
	| 'restore'
	| 'retry'
	| 'save'
	| 'scrollToClose'
	| 'search'
	| 'searchByGoogle'
	| 'sensitive'
	| 'sensitiveMediaRevealConfirm'
	| 'settings'
	| 'showLess'
	| 'showMore'
	| 'showRenotes'
	| 'showRepliesToOthersInTimeline'
	| 'signup'
	| 'skip'
	| 'somethingHappened'
	| 'switchUi'
	| 'timeline'
	| 'tip'
	| 'translate'
	| 'unmarkAsSensitive'
	| 'unrenote'
	| 'upload'
	| 'useCw'
	| 'video'
	| 'visibility'
	| 'withSensitive'
	| 'youFollowing'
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
	readonly _cw: {
		readonly chars: (arg: { readonly count: string | number }) => string;
		readonly files: (arg: { readonly count: string | number }) => string;
	};
	readonly _dialog: {
		readonly charactersExceeded: (arg: { readonly current: string | number; readonly max: string | number }) => string;
		readonly charactersBelow: (arg: { readonly current: string | number; readonly min: string | number }) => string;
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
	readonly muteX: (arg: { readonly x: string | number }) => string;
	readonly nUsersMentioned: (arg: { readonly n: string | number }) => string;
	readonly reactAreYouSure: (arg: { readonly emoji: string | number }) => string;
	readonly translatedFrom: (arg: { readonly x: string | number }) => string;
	readonly unmuteX: (arg: { readonly x: string | number }) => string;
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
	_cw: {
		chars: ({ count }) => `${count} chars`,
		files: ({ count }) => `${count} files`,
	},
	_dialog: {
		charactersExceeded: ({ current, max }) => `${current} / ${max}`,
		charactersBelow: ({ current, min }) => `${current} / ${min}`,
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
	muteX: ({ x }) => `Mute ${x}?`,
	nUsersMentioned: ({ n }) => `${n}`,
	reactAreYouSure: ({ emoji }) => `React with "${emoji}"?`,
	translatedFrom: ({ x }) => `Translated from ${x}`,
	unmuteX: ({ x }) => `Unmute ${x}?`,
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
