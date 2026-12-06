/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';

export const packedRoleCondFormulaLogicsSchema = s.bareObj({
	id: { type: 'string', optional: false },
	type: s.en(['and', 'or']),
	values: s.arr({ ref: 'RoleCondFormulaValue' }),
});

export const packedRoleCondFormulaValueNot = s.bareObj({
	id: { type: 'string', optional: false },
	type: s.en(['not']),
	value: { type: 'object', optional: false, ref: 'RoleCondFormulaValue' },
});

export const packedRoleCondFormulaValueIsLocalOrRemoteSchema = s.bareObj({ id: { type: 'string', optional: false }, type: s.en(['isLocal', 'isRemote']) });

export const packedRoleCondFormulaValueUserSettingBooleanSchema = s.bareObj({
	id: { type: 'string', optional: false },
	type: s.en(['isSuspended', 'isLocked', 'isBot', 'isCat', 'isExplorable']),
});

export const packedRoleCondFormulaValueAssignedRoleSchema = s.bareObj({
	id: { type: 'string', optional: false },
	type: s.en(['roleAssignedTo']),
	roleId: s.id({ example: 'xxxxxxxxxx' }),
});

export const packedRoleCondFormulaValueCreatedSchema = s.bareObj({
	id: { type: 'string', optional: false },
	type: s.en(['createdLessThan', 'createdMoreThan']),
	sec: s.num(),
});

export const packedRoleCondFormulaFollowersOrFollowingOrNotesSchema = s.bareObj({
	id: { type: 'string', optional: false },
	type: s.en([
			'followersLessThanOrEq',
			'followersMoreThanOrEq',
			'followingLessThanOrEq',
			'followingMoreThanOrEq',
			'notesLessThanOrEq',
			'notesMoreThanOrEq',
		]),
	value: s.num(),
});

export const packedRoleCondFormulaValueSchema = {
	type: 'object',
	oneOf: [
		{ ref: 'RoleCondFormulaLogics' },
		{ ref: 'RoleCondFormulaValueNot' },
		{ ref: 'RoleCondFormulaValueIsLocalOrRemote' },
		{ ref: 'RoleCondFormulaValueUserSettingBooleanSchema' },
		{ ref: 'RoleCondFormulaValueAssignedRole' },
		{ ref: 'RoleCondFormulaValueCreated' },
		{ ref: 'RoleCondFormulaFollowersOrFollowingOrNotes' },
	],
} as const;

export const packedRolePoliciesSchema = s.obj({
	gtlAvailable: s.bool(),
	ltlAvailable: s.bool(),
	canPublicNote: s.bool(),
	mentionLimit: s.int(),
	canInvite: s.bool(),
	inviteLimit: s.int(),
	inviteLimitCycle: s.int(),
	inviteExpirationTime: s.int(),
	canManageCustomEmojis: s.bool(),
	canManageAvatarDecorations: s.bool(),
	canSearchNotes: s.bool(),
	canSearchUsers: s.bool(),
	canUseTranslator: s.bool(),
	canHideAds: s.bool(),
	canCreateChannel: s.bool(),
	driveCapacityMb: s.int(),
	maxFileSizeMb: s.int(),
	uploadableFileTypes: s.arr(s.str()),
	alwaysMarkNsfw: s.bool(),
	canUpdateBioMedia: s.bool(),
	pinLimit: s.int(),
	antennaLimit: s.int(),
	wordMuteLimit: s.int(),
	webhookLimit: s.int(),
	clipLimit: s.int(),
	noteEachClipsLimit: s.int(),
	userListLimit: s.int(),
	userEachUserListsLimit: s.int(),
	rateLimitFactor: s.int(),
	avatarDecorationLimit: s.int(),
	canImportNotes: s.bool(),
	canImportAntennas: s.bool(),
	canImportBlocking: s.bool(),
	canImportFollowing: s.bool(),
	canImportMuting: s.bool(),
	canImportUserLists: s.bool(),
	canEditNote: s.bool(),
	chatAvailability: s.en(['available', 'readonly', 'unavailable']),
	noteDraftLimit: s.int(),
	scheduledNoteLimit: s.int(),
	watermarkAvailable: s.bool(),
});

export const packedRoleLiteSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	name: s.str({ example: 'New Role' }),
	color: s.strN({ example: '#000000' }),
	iconUrl: s.strN(),
	description: s.str(),
	isModerator: s.bool({ example: false }),
	isAdministrator: s.bool({ example: false }),
	displayOrder: s.int({ example: 0 }),
});

export const packedRoleSchema = {
	type: 'object',
	allOf: [
		{ type: 'object', ref: 'RoleLite' },
		s.bareObj({
			createdAt: s.date(),
			updatedAt: s.date(),
			target: s.en(['manual', 'conditional']),
			condFormula: s.ref("RoleCondFormulaValue"),
			isPublic: s.bool({ example: false }),
			isExplorable: s.bool({ example: false }),
			asBadge: s.bool({ example: false }),
			preserveAssignmentOnMoveAccount: s.bool({ example: false }),
			canEditMembersByModerator: s.bool({ example: false }),
			policies: s.rec({
					anyOf: [
						s.bareObj({
							value: { oneOf: [{ type: 'integer' }, { type: 'boolean' }] },
							priority: { type: 'integer' },
							useDefault: { type: 'boolean' },
						}),
					],
				}),
			usersCount: s.int(),
		}),
	],
} as const;
