/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, h } from '../shell/h.js';
import type { ReactNode } from 'react';
import type { Locale } from 'i18n';
import type { I18n } from '@@/js/i18n.js';

export {
	setPakkiThreadConversationLookup,
	getPakkiCachedThreadConversation,
} from '../timeline/thread-lookup.js';
export type { PakkiThreadConversationLookup } from '../timeline/thread-lookup.js';

export type PakkiI18nTs = Locale;
export type PakkiI18nTsx = I18n<Locale>['tsx'];

export type PakkiI18nProvider = {
	readonly ts: PakkiI18nTs;
	readonly tsx?: PakkiI18nTsx;
};

export function createPakkiFallbackTsProxy(base: Record<string, unknown> = {}): PakkiI18nTs {
	const cache = new Map<string, unknown>();
	const proxy = new Proxy(base, {
		get(target, prop) {
			if (typeof prop === 'symbol') {
				return Reflect.get(target, prop);
			}
			if (Object.hasOwn(target, prop)) {
				const value = target[prop];
				if (value != null && typeof value === 'object') {
					let cached = cache.get(prop);
					if (cached === undefined) {
						cached = createPakkiFallbackTsProxy(value as Record<string, unknown>);
						cache.set(prop, cached);
					}
					return cached;
				}
				return value;
			}
			if (prop.startsWith('_')) {
				let cached = cache.get(prop);
				if (cached === undefined) {
					cached = createPakkiFallbackTsProxy({});
					cache.set(prop, cached);
				}
				return cached;
			}
			return prop;
		},
	});
	return proxy as unknown as PakkiI18nTs;
}

export function createPakkiFallbackTsxProxy(base: Record<string, unknown>): PakkiI18nTsx {
	const cache = new Map<string, unknown>();
	const proxy = new Proxy(base, {
		get(target, prop) {
			if (typeof prop === 'symbol') {
				return Reflect.get(target, prop);
			}
			if (Object.hasOwn(target, prop)) {
				const value = target[prop];
				if (typeof value === 'function') {
					return value;
				}
				if (value != null && typeof value === 'object') {
					let cached = cache.get(prop);
					if (cached === undefined) {
						cached = createPakkiFallbackTsxProxy(value as Record<string, unknown>);
						cache.set(prop, cached);
					}
					return cached;
				}
				return value;
			}
			if (prop.startsWith('_')) {
				let cached = cache.get(prop);
				if (cached === undefined) {
					cached = createPakkiFallbackTsxProxy({});
					cache.set(prop, cached);
				}
				return cached;
			}
			return (args?: Record<string, string | number>) => {
				if (!args) return prop;
				const values = Object.values(args).map((item) => String(item));
				return values.length > 0 ? `${prop} ${values.join(' ')}` : prop;
			};
		},
	});
	return proxy as unknown as PakkiI18nTsx;
}

const explicitFallbackTsx: Record<string, unknown> = {
	_ago: {
		yearsAgo: ({ n }: { readonly n: string | number }) => `${n}y`,
		monthsAgo: ({ n }: { readonly n: string | number }) => `${n}mo`,
		weeksAgo: ({ n }: { readonly n: string | number }) => `${n}w`,
		daysAgo: ({ n }: { readonly n: string | number }) => `${n}d`,
		hoursAgo: ({ n }: { readonly n: string | number }) => `${n}h`,
		minutesAgo: ({ n }: { readonly n: string | number }) => `${n}m`,
		secondsAgo: ({ n }: { readonly n: string | number }) => `${n}s`,
	},
	_announcement: {
		readConfirmText: ({ title }: { readonly title: string | number }) => `Mark "${title}" as read`,
	},
	_auth: {
		permission: ({ name }: { readonly name: string | number }) => `${name}`,
		shareAccess: ({ name }: { readonly name: string | number }) => `${name} wants access to your account`,
	},
	_bubbleGame: {
		_score: {
			estimatedQty: ({ qty }: { readonly qty: string | number }) => `${qty} Pieces`,
			scoreSweets: ({ onigiriQtyWithUnit }: { readonly onigiriQtyWithUnit: string | number }) => `${onigiriQtyWithUnit} Onigiri`,
			yen: ({ yen }: { readonly yen: string | number }) => `${yen} Yen`,
		},
	},
	_cw: {
		chars: ({ count }: { readonly count: string | number }) => `${count} chars`,
		files: ({ count }: { readonly count: string | number }) => `${count} files`,
	},
	_channel: {
		notesCount: ({ n }: { readonly n: string | number }) => `${n} notes`,
		usersCount: ({ n }: { readonly n: string | number }) => `${n} users`,
	},
	_customEmojisManager: {
		_local: {
			_list: {
				confirmDeleteEmojisDescription: ({ count }: { readonly count: string | number }) => `Delete ${count} emojis?`,
				confirmUpdateEmojisDescription: ({ count }: { readonly count: string | number }) => `Update ${count} emojis?`,
			},
			_register: {
				confirmRegisterEmojisDescription: ({ count }: { readonly count: string | number }) => `Register up to ${count} emojis?`,
			},
		},
		_remote: {
			confirmImportEmojisDescription: ({ count }: { readonly count: string | number }) => `Import ${count} emojis?`,
		},
	},
	_dialog: {
		charactersExceeded: ({ current, max }: { readonly current: string | number; readonly max: string | number }) => `${current} / ${max}`,
		charactersBelow: ({ current, min }: { readonly current: string | number; readonly min: string | number }) => `${current} / ${min}`,
	},
	_drafts: {
		postTo: ({ channel }: { readonly channel: string | number }) => `Post to ${channel}`,
		quoteOf: ({ user }: { readonly user: string | number }) => `Quote of ${user}`,
		replyTo: ({ user }: { readonly user: string | number }) => `Reply to ${user}`,
	},
	_gridComponent: {
		_error: {
			patternNotMatch: ({ pattern }: { readonly pattern: string | number }) => `Does not match ${pattern}`,
		},
	},
	_notification: {
		exportOfXCompleted: ({ x }: { readonly x: string | number }) => `Export of ${x} completed`,
		likedBySomeUsers: ({ n }: { readonly n: string | number }) => `Liked by ${n} users`,
		reactedBySomeUsers: ({ n }: { readonly n: string | number }) => `Reacted by ${n} users`,
		renotedBySomeUsers: ({ n }: { readonly n: string | number }) => `Renoted by ${n} users`,
		createTokenDescription: ({ text }: { readonly text: string | number }) => `Manage via ${text}`,
	},
	_pages: {
		blocks: {
			dynamicDescription: ({ play }: { readonly play: string | number }) => `Abolished, please use ${play}`,
		},
	},
	_pakki: {
		sandboxLabel: ({ instance }: { readonly instance: string | number }) => `Isolated browsing in ${instance}`,
		expandCollapsedNotes: ({ n }: { readonly n: string | number }) => `Show ${n} replies`,
		collapseCollapsedNotes: ({ n }: { readonly n: string | number }) => `Hide ${n} replies`,
		expandMoreBranches: ({ n }: { readonly n: string | number }) => `${n} more branches`,
		collapseMoreBranches: ({ n }: { readonly n: string | number }) => `Hide ${n} branches`,
		viewBranchReplies: ({ n }: { readonly n: string | number }) => `View ${n} replies in this branch`,
		mediaBuffered: ({ percent }: { readonly percent: string | number }) => `${percent}% buffered`,
		moveUpItem: ({ n }: { readonly n: string | number }) => `Move up ${n}`,
		moveDownItem: ({ n }: { readonly n: string | number }) => `Move down ${n}`,
		axisPosition: ({ axis }: { readonly axis: string | number }) => `${axis} position`,
		testWebhookEvent: ({ event }: { readonly event: string | number }) => `Test ${event}`,
		adsByHost: ({ host }: { readonly host: string | number }) => `Ads by ${host}`,
		titleCopy: ({ title }: { readonly title: string | number }) => `${title} (copy)`,
		themeSwatchBackground: ({ color }: { readonly color: string | number }) => `Background ${color}`,
		themeSwatchAccent: ({ color }: { readonly color: string | number }) => `Accent ${color}`,
		themeSwatchText: ({ color }: { readonly color: string | number }) => `Text ${color}`,
		statusWithValue: ({ status }: { readonly status: string | number }) => `Status: ${status}`,
		reversiCell: ({ x, y }: { readonly x: string | number; readonly y: string | number }) => `Cell ${x},${y}`,
		reversiSquare: ({ pos }: { readonly pos: string | number }) => `Square ${pos}`,
		clicksCount: ({ count }: { readonly count: string | number }) => `Clicks: ${count}`,
	},
	_poll: {
		choiceN: ({ n }: { readonly n: string | number }) => `Choice ${n}`,
		remainingDays: ({ d, h }: { readonly d: string | number; readonly h: string | number }) => `${d}d ${h}h left`,
		remainingHours: ({ h, m }: { readonly h: string | number; readonly m: string | number }) => `${h}h ${m}m left`,
		remainingMinutes: ({ m, s }: { readonly m: string | number; readonly s: string | number }) => `${m}m ${s}s left`,
		remainingSeconds: ({ s }: { readonly s: string | number }) => `${s}s left`,
		totalVotes: ({ n }: { readonly n: string | number }) => `${n} votes`,
		votesCount: ({ n }: { readonly n: string | number }) => `${n}`,
	},
	_qr: {
		shareTitle: ({ name, acct }: { readonly name: string | number; readonly acct: string | number }) => `${name} (${acct})`,
	},
	_reversi: {
		blackIs: ({ name }: { readonly name: string | number }) => `${name} is Black`,
		pastTurnOf: ({ name }: { readonly name: string | number }) => `${name}'s turn`,
		turnCount: ({ count }: { readonly count: string | number }) => `Turn ${count}`,
		turnOf: ({ name }: { readonly name: string | number }) => `${name}'s turn`,
		won: ({ name }: { readonly name: string | number }) => `${name} wins`,
	},
	_role: {
		_options: {
			maxFileSize_caption2: ({ max }: { readonly max: string | number }) => `Max ${max} MB`,
			uploadableFileTypes_caption2: ({ x }: { readonly x: string | number }) => `Warning: ${x}`,
		},
	},
	_serverSettings: {
		appIconDescription: ({ host }: { readonly host: string | number }) => `App icon for ${host}`,
		appIconResolutionMustBe: ({ resolution }: { readonly resolution: string | number }) => `Resolution must be ${resolution}`,
	},
	_signup: {
		emailSent: ({ email }: { readonly email: string | number }) => `Confirmation email sent to ${email}`,
	},
	_theme: {
		installed: ({ name }: { readonly name: string | number }) => `${name} installed`,
	},
	_timeIn: {
		years: ({ n }: { readonly n: string | number }) => `in ${n}y`,
		months: ({ n }: { readonly n: string | number }) => `in ${n}mo`,
		weeks: ({ n }: { readonly n: string | number }) => `in ${n}w`,
		days: ({ n }: { readonly n: string | number }) => `in ${n}d`,
		hours: ({ n }: { readonly n: string | number }) => `in ${n}h`,
		minutes: ({ n }: { readonly n: string | number }) => `in ${n}m`,
		seconds: ({ n }: { readonly n: string | number }) => `in ${n}s`,
	},
	_uploader: {
		compressedToX: ({ x }: { readonly x: string | number }) => `Compressed to ${x}`,
		maxFileSizeIsX: ({ x }: { readonly x: string | number }) => `Max file size is ${x}`,
		savedXPercent: ({ x }: { readonly x: string | number }) => `Saved ${x}%`,
	},
	cancelFollowRequestConfirm: ({ name }: { readonly name: string | number }) => `Cancel follow request to ${name}?`,
	channelArchiveConfirmTitle: ({ name }: { readonly name: string | number }) => `Archive "${name}"?`,
	clickToFinishEmailVerification: ({ ok }: { readonly ok: string | number }) => `Please click [${ok}] to complete email verification.`,
	deleteAreYouSure: ({ x }: { readonly x: string | number }) => `Delete "${x}"?`,
	driveFileDeleteConfirm: ({ name }: { readonly name: string | number }) => `Delete "${name}"?`,
	followConfirm: ({ name }: { readonly name: string | number }) => `Follow ${name}?`,
	lastNDays: ({ n }: { readonly n: string | number }) => `Last ${n} days`,
	lastUsedAt: ({ t }: { readonly t: string | number }) => `Last used: ${t}`,
	muteX: ({ x }: { readonly x: string | number }) => `Mute ${x}?`,
	nNotes: ({ n }: { readonly n: string | number }) => `${n} notes`,
	nUsers: ({ n }: { readonly n: string | number }) => `${n} users`,
	nUsersMentioned: ({ n }: { readonly n: string | number }) => `${n}`,
	nUsersRead: ({ n }: { readonly n: string | number }) => `${n} read`,
	newPasswordIs: ({ password }: { readonly password: string | number }) => `New password: ${password}`,
	noteOf: ({ user }: { readonly user: string | number }) => `Note by ${user}`,
	poweredByMisskeyDescription: ({ name }: { readonly name: string | number }) => `${name} is powered by Misskey`,
	reactAreYouSure: ({ emoji }: { readonly emoji: string | number }) => `React with "${emoji}"?`,
	recentNDays: ({ n }: { readonly n: string | number }) => `${n}d`,
	recentNHours: ({ n }: { readonly n: string | number }) => `${n}h`,
	rejectFollowRequestConfirm: ({ name }: { readonly name: string | number }) => `Reject follow request from ${name}?`,
	remainingN: ({ n }: { readonly n: string | number }) => `Remaining: ${n}`,
	removeAreYouSure: ({ x }: { readonly x: string | number }) => `Remove "${x}"?`,
	renotedBy: ({ user }: { readonly user: string | number }) => `Renoted by ${user}`,
	scheduleToPostOnX: ({ x }: { readonly x: string | number }) => `Scheduled to note on ${x}`,
	scheduledToPostOnX: ({ x }: { readonly x: string | number }) => `Note is scheduled for ${x}`,
	thereAreNChanges: ({ n }: { readonly n: string | number }) => `${n} changes`,
	translatedFrom: ({ x }: { readonly x: string | number }) => `Translated from ${x}`,
	typeToConfirm: ({ x }: { readonly x: string | number }) => `Type "${x}" to confirm`,
	unfollowConfirm: ({ name }: { readonly name: string | number }) => `Unfollow ${name}?`,
	unmuteX: ({ x }: { readonly x: string | number }) => `Unmute ${x}?`,
	uploadNFiles: ({ n }: { readonly n: string | number }) => `Upload ${n} files`,
	userSaysSomething: ({ name }: { readonly name: string | number }) => `${name} said something`,
	userSaysSomethingAbout: ({ name, word }: { readonly name: string | number; readonly word: string | number }) => `${name} said something about "${word}"`,
	userSaysSomethingSensitive: ({ name }: { readonly name: string | number }) => `Post by ${name} contains sensitive content`,
	voteConfirm: ({ choice }: { readonly choice: string | number }) => `Vote for "${choice}"?`,
	waitingFor: ({ x }: { readonly x: string | number }) => `Waiting for ${x}`,
	welcomeBackWithName: ({ name }: { readonly name: string | number }) => `Welcome back, ${name}`,
	withNFiles: ({ n }: { readonly n: string | number }) => `${n} files`,
	yearsOld: ({ age }: { readonly age: string | number }) => `(${age})`,
};

const fallbackTs = createPakkiFallbackTsProxy();
const fallbackTsx = createPakkiFallbackTsxProxy(explicitFallbackTsx);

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

export function renderPakkiTsxWithSlots(
	renderedText: string,
	slots: Readonly<Record<string, ReactNode>>,
): ReactNode {
	const entries = Object.entries(slots).filter(([marker]) => marker !== '' && renderedText.includes(marker));
	if (entries.length === 0) return renderedText;
	let segments: Array<string | ReactNode> = [renderedText];
	for (const [marker, node] of entries) {
		const nextSegments: Array<string | ReactNode> = [];
		for (const seg of segments) {
			if (typeof seg !== 'string') {
				nextSegments.push(seg);
				continue;
			}
			const parts = seg.split(marker);
			parts.forEach((part, idx) => {
				if (part.length > 0) nextSegments.push(part);
				if (idx < parts.length - 1) nextSegments.push(node);
			});
		}
		segments = nextSegments;
	}
	return h(Fragment, null, ...segments);
}

export function copyPakkiClipboardText(text: string): void {
	if (typeof window === 'undefined' || !window.navigator?.clipboard?.writeText) return;
	void window.navigator.clipboard.writeText(text).catch(() => {});
}

export { pakkiI18n as i18n };
