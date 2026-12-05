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
	readonly _mediaControls: Pick<Locale['_mediaControls'], 'loop' | 'playbackRate' | 'pip'>;
	readonly _pakki: Pick<
		Locale['_pakki'],
		'commandPalettePlaceholder' | 'noResults' | 'openFullComposer' | 'quickJump' | 'toggleTheme' | 'wideView'
	>;
	readonly _poll: Pick<Locale['_poll'], 'canMultipleVote' | 'expiration' | 'infinite'>;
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
	| 'cannotPreview'
	| 'clickToShow'
	| 'close'
	| 'code'
	| 'copiedToClipboard'
	| 'copy'
	| 'createAccount'
	| 'dark'
	| 'deck'
	| 'default'
	| 'describeFile'
	| 'description'
	| 'directMessage_short'
	| 'disconnectedFromServer'
	| 'doNothing'
	| 'doReaction'
	| 'done'
	| 'edit'
	| 'emoji'
	| 'emojiMute'
	| 'emojiUnmute'
	| 'existingAccount'
	| 'explore'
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
	| 'options'
	| 'pakki'
	| 'pakkiStandalone'
	| 'pixelatedZoom'
	| 'poll'
	| 'preview'
	| 'previewingTheme'
	| 'previewingThemeRestore'
	| 'processing'
	| 'pullDownToRefresh'
	| 'reactionAcceptance'
	| 'recipient'
	| 'refreshing'
	| 'releaseToRefresh'
	| 'reload'
	| 'reloadRequiredToApplySettings'
	| 'remove'
	| 'restore'
	| 'retry'
	| 'save'
	| 'scrollToClose'
	| 'search'
	| 'searchByGoogle'
	| 'sensitive'
	| 'sensitiveMediaRevealConfirm'
	| 'settings'
	| 'showRenotes'
	| 'showRepliesToOthersInTimeline'
	| 'signup'
	| 'skip'
	| 'somethingHappened'
	| 'switchUi'
	| 'timeline'
	| 'tip'
	| 'unmarkAsSensitive'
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
	readonly _dialog: {
		readonly charactersExceeded: (arg: { readonly current: string | number; readonly max: string | number }) => string;
		readonly charactersBelow: (arg: { readonly current: string | number; readonly min: string | number }) => string;
	};
	readonly _poll: {
		readonly choiceN: (arg: { readonly n: string | number }) => string;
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
	readonly unmuteX: (arg: { readonly x: string | number }) => string;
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
	_dialog: {
		charactersExceeded: ({ current, max }) => `${current} / ${max}`,
		charactersBelow: ({ current, min }) => `${current} / ${min}`,
	},
	_poll: {
		choiceN: ({ n }) => `Choice ${n}`,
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
	unmuteX: ({ x }) => `Unmute ${x}?`,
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
