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
	readonly _pakki: Pick<
		Locale['_pakki'],
		'commandPalettePlaceholder' | 'noResults' | 'openFullComposer' | 'quickJump' | 'toggleTheme' | 'wideView'
	>;
	readonly _poll: Pick<Locale['_poll'], 'canMultipleVote' | 'expiration' | 'infinite'>;
	readonly _postForm: {
		readonly _placeholders: Pick<Locale['_postForm']['_placeholders'], 'a'>;
	};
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
	| 'annotation'
	| 'announcements'
	| 'antennas'
	| 'attachFile'
	| 'close'
	| 'createAccount'
	| 'dark'
	| 'deck'
	| 'default'
	| 'describeFile'
	| 'directMessage_short'
	| 'emoji'
	| 'existingAccount'
	| 'explore'
	| 'fileAttachedOnly'
	| 'filter'
	| 'followersCount'
	| 'followingCount'
	| 'fromDrive'
	| 'goBack'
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
	| 'nonSensitiveOnly'
	| 'nonSensitiveOnlyForLocalLikeOnlyForRemote'
	| 'note'
	| 'nothing'
	| 'notifications'
	| 'offline'
	| 'online'
	| 'options'
	| 'pakki'
	| 'pakkiStandalone'
	| 'poll'
	| 'preview'
	| 'pullDownToRefresh'
	| 'reactionAcceptance'
	| 'recipient'
	| 'refreshing'
	| 'releaseToRefresh'
	| 'reload'
	| 'remove'
	| 'save'
	| 'search'
	| 'showRenotes'
	| 'showRepliesToOthersInTimeline'
	| 'signup'
	| 'somethingHappened'
	| 'switchUi'
	| 'timeline'
	| 'unmarkAsSensitive'
	| 'upload'
	| 'useCw'
	| 'visibility'
	| 'withSensitive'
>;

export type PakkiI18nTsx = {
	readonly _poll: {
		readonly choiceN: (arg: { readonly n: string | number }) => string;
	};
	readonly nUsersMentioned: (arg: { readonly n: string | number }) => string;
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
	_poll: {
		choiceN: ({ n }) => `Choice ${n}`,
	},
	nUsersMentioned: ({ n }) => `${n}`,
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
