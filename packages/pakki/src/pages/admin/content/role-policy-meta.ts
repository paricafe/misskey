/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import type { PakkiI18nTs, PakkiI18nTsx } from '../../../core/runtime.js';

export type RolePolicyKey = keyof Misskey.entities.RolePolicies;

export type RolePolicyControlKind = 'range' | 'select' | 'textarea' | 'number' | 'switch';

export type RolePolicyMeta = {
	useDefault: boolean;
	priority: number;
};

export type RolePolicyMetaRecord = {
	[K in RolePolicyKey]: RolePolicyMeta;
};

export type RolePolicyFieldEntry = {
	value?: unknown;
	useDefault?: boolean;
	priority?: number;
};

export type RolePolicyDescriptor = {
	key: RolePolicyKey;
	control: RolePolicyControlKind;
	keywords: (ts: PakkiI18nTs) => string[];
	getLabel: (ts: PakkiI18nTs) => string;
	getValueText: (value: unknown, ts: PakkiI18nTs) => string;
	getCaption?: (ts: PakkiI18nTs, tsx: PakkiI18nTsx, instanceMaxFileSize: number) => {
		lines: string[];
		warnLine?: string;
	};
	min?: number;
	max?: number;
	step?: number;
	suffix?: (ts: PakkiI18nTs) => string;
	selectOptions?: (ts: PakkiI18nTs) => Array<{ label: string; value: string }>;
};

function boolText(value: unknown, ts: PakkiI18nTs): string {
	return value ? ts.yes : ts.no;
}

function numVal(value: unknown, fallback = 0): number {
	const parsed = typeof value === 'number' ? value : Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function switchPolicy(
	key: RolePolicyKey,
	i18nKey: keyof PakkiI18nTs['_role']['_options'],
	extraKeywords: string[] = [],
): RolePolicyDescriptor {
	return {
		key,
		control: 'switch',
		keywords: (ts) => [ts._role._options[i18nKey], key, ...extraKeywords],
		getLabel: (ts) => ts._role._options[i18nKey],
		getValueText: (value, ts) => boolText(value, ts),
	};
}

function numberPolicy(
	key: RolePolicyKey,
	i18nKey: keyof PakkiI18nTs['_role']['_options'],
	opts: {
		min?: number;
		max?: number;
		suffix?: (ts: PakkiI18nTs) => string;
		valueSuffix?: (ts: PakkiI18nTs) => string;
		getCaption?: RolePolicyDescriptor['getCaption'];
	} = {},
): RolePolicyDescriptor {
	return {
		key,
		control: 'number',
		min: opts.min,
		max: opts.max,
		suffix: opts.suffix,
		getCaption: opts.getCaption,
		keywords: (ts) => [ts._role._options[i18nKey], key],
		getLabel: (ts) => ts._role._options[i18nKey],
		getValueText: (value, ts) => {
			const n = numVal(value, 0);
			return opts.valueSuffix ? `${n}${opts.valueSuffix(ts)}` : String(n);
		},
	};
}

export const ROLE_POLICY_DESCRIPTORS: readonly RolePolicyDescriptor[] = [
	{
		key: 'rateLimitFactor',
		control: 'range',
		min: 0.3,
		max: 3,
		step: 0.1,
		keywords: (ts) => [ts._role._options.rateLimitFactor, 'rateLimitFactor'],
		getLabel: (ts) => ts._role._options.rateLimitFactor,
		getValueText: (value) => `${Math.floor(numVal(value, 1) * 100)}%`,
		getCaption: (ts) => ({
			lines: [ts._role._options.descriptionOfRateLimitFactor],
		}),
	},
	switchPolicy('gtlAvailable', 'gtlAvailable'),
	switchPolicy('ltlAvailable', 'ltlAvailable'),
	switchPolicy('canPublicNote', 'canPublicNote'),
	switchPolicy('canEditNote', 'canEditNote'),
	{
		key: 'chatAvailability',
		control: 'select',
		keywords: (ts) => [ts._role._options.chatAvailability, 'chatAvailability'],
		getLabel: (ts) => ts._role._options.chatAvailability,
		getValueText: (value, ts) => (
			value === 'available'
				? ts.yes
				: value === 'readonly'
					? ts.readonly
					: ts.no
		),
		selectOptions: (ts) => [
			{ label: ts.enabled, value: 'available' },
			{ label: ts.readonly, value: 'readonly' },
			{ label: ts.disabled, value: 'unavailable' },
		],
	},
	numberPolicy('mentionLimit', 'mentionMax'),
	switchPolicy('canInvite', 'canInvite'),
	numberPolicy('inviteLimit', 'inviteLimit'),
	numberPolicy('inviteLimitCycle', 'inviteLimitCycle', {
		suffix: (ts) => ts._time.minute,
		valueSuffix: (ts) => ts._time.minute,
	}),
	numberPolicy('inviteExpirationTime', 'inviteExpirationTime', {
		suffix: (ts) => ts._time.minute,
		valueSuffix: (ts) => ts._time.minute,
	}),
	switchPolicy('canManageAvatarDecorations', 'canManageAvatarDecorations'),
	switchPolicy('canManageCustomEmojis', 'canManageCustomEmojis'),
	switchPolicy('canSearchNotes', 'canSearchNotes'),
	switchPolicy('canSearchUsers', 'canSearchUsers'),
	switchPolicy('canUseTranslator', 'canUseTranslator'),
	switchPolicy('canCreateChannel', 'canCreateChannel'),
	numberPolicy('driveCapacityMb', 'driveCapacity', {
		suffix: () => 'MB',
		valueSuffix: () => 'MB',
	}),
	numberPolicy('maxFileSizeMb', 'maxFileSize', {
		suffix: () => 'MB',
		valueSuffix: () => 'MB',
		getCaption: (ts, tsx, maxFileSize) => ({
			lines: [
				tsx._role._options.maxFileSize_caption2({
					max: `${Math.floor(maxFileSize / (1024 * 1024))}MB`,
				}),
			],
			warnLine: ts._role._options.maxFileSize_caption,
		}),
	}),
	{
		key: 'uploadableFileTypes',
		control: 'textarea',
		keywords: (ts) => [ts._role._options.uploadableFileTypes, 'uploadableFileTypes'],
		getLabel: (ts) => ts._role._options.uploadableFileTypes,
		getValueText: () => '...',
		getCaption: (ts, tsx) => ({
			lines: [ts._role._options.uploadableFileTypes_caption],
			warnLine: tsx._role._options.uploadableFileTypes_caption2({ x: 'application/octet-stream' }),
		}),
	},
	switchPolicy('alwaysMarkNsfw', 'alwaysMarkNsfw'),
	switchPolicy('canUpdateBioMedia', 'canUpdateBioMedia'),
	numberPolicy('pinLimit', 'pinMax'),
	numberPolicy('antennaLimit', 'antennaMax'),
	numberPolicy('wordMuteLimit', 'wordMuteMax', {
		suffix: () => 'chars',
	}),
	numberPolicy('webhookLimit', 'webhookMax'),
	numberPolicy('clipLimit', 'clipMax'),
	numberPolicy('noteEachClipsLimit', 'noteEachClipsMax'),
	numberPolicy('userListLimit', 'userListMax'),
	numberPolicy('userEachUserListsLimit', 'userEachUserListsMax'),
	switchPolicy('canHideAds', 'canHideAds'),
	numberPolicy('avatarDecorationLimit', 'avatarDecorationLimit', {
		min: 0,
		max: 16,
	}),
	switchPolicy('canImportNotes', 'canImportNotes'),
	switchPolicy('canImportAntennas', 'canImportAntennas'),
	switchPolicy('canImportBlocking', 'canImportBlocking'),
	switchPolicy('canImportFollowing', 'canImportFollowing'),
	switchPolicy('canImportMuting', 'canImportMuting'),
	switchPolicy('canImportUserLists', 'canImportUserLists', ['canImportUserList']),
	numberPolicy('noteDraftLimit', 'noteDraftLimit', { min: 0 }),
	numberPolicy('scheduledNoteLimit', 'scheduledNoteLimit', { min: 0 }),
	switchPolicy('watermarkAvailable', 'watermarkAvailable'),
];

export const DEFAULT_ROLE_POLICIES: Misskey.entities.RolePolicies = {
	gtlAvailable: true,
	ltlAvailable: true,
	canPublicNote: true,
	canEditNote: true,
	mentionLimit: 10,
	canInvite: false,
	inviteLimit: 10,
	inviteLimitCycle: 1440,
	inviteExpirationTime: 43200,
	canManageCustomEmojis: false,
	canManageAvatarDecorations: false,
	canSearchNotes: true,
	canSearchUsers: true,
	canUseTranslator: true,
	canHideAds: false,
	canCreateChannel: true,
	driveCapacityMb: 1024,
	maxFileSizeMb: 256,
	uploadableFileTypes: ['*/*'],
	alwaysMarkNsfw: false,
	canUpdateBioMedia: true,
	pinLimit: 5,
	antennaLimit: 5,
	wordMuteLimit: 200,
	webhookLimit: 3,
	clipLimit: 10,
	noteEachClipsLimit: 200,
	userListLimit: 10,
	userEachUserListsLimit: 50,
	rateLimitFactor: 1,
	avatarDecorationLimit: 1,
	canImportNotes: false,
	canImportAntennas: false,
	canImportBlocking: false,
	canImportFollowing: false,
	canImportMuting: false,
	canImportUserLists: false,
	chatAvailability: 'available',
	noteDraftLimit: 10,
	scheduledNoteLimit: 10,
	watermarkAvailable: true,
};

export function createDefaultRolePolicies(
	source?: Partial<Misskey.entities.RolePolicies> | null,
): Misskey.entities.RolePolicies {
	const next: Misskey.entities.RolePolicies = {
		...DEFAULT_ROLE_POLICIES,
		uploadableFileTypes: [...DEFAULT_ROLE_POLICIES.uploadableFileTypes],
	};
	if (source) {
		for (const key of Misskey.rolePolicies) {
			const val = source[key];
			if (val !== undefined) {
				(next as Record<string, unknown>)[key] = Array.isArray(val) ? [...val] : val;
			}
		}
	}
	return next;
}

export function normalizeRolePolicyMetaRecord(
	incoming?: Partial<RolePolicyMetaRecord> | null,
): RolePolicyMetaRecord {
	const meta = {} as RolePolicyMetaRecord;
	for (const key of Misskey.rolePolicies) {
		meta[key] = incoming?.[key]
			? {
				useDefault: Boolean(incoming[key]!.useDefault),
				priority: Number(incoming[key]!.priority ?? 0),
			}
			: { useDefault: true, priority: 0 };
	}
	return meta;
}

export function clampPolicyNumericValue(descriptor: RolePolicyDescriptor, raw: number): number {
	let n = Number.isFinite(raw) ? raw : (descriptor.min ?? 0);
	if (descriptor.min != null) {
		n = Math.max(descriptor.min, n);
	}
	if (descriptor.max != null) {
		n = Math.min(descriptor.max, n);
	}
	return n;
}
