/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { genAdminLocalId } from '../shared/admin-format.js';
import type * as Misskey from 'misskey-js';
import type { PakkiI18nTs } from '../../../core/runtime.js';

export type RoleCondFormula = Misskey.entities.Role['condFormula'];
export type RoleCondFormulaType = RoleCondFormula['type'];

export type RoleFormulaTypeOption = {
	type: RoleCondFormulaType;
	category: 'leaf' | 'role' | 'duration' | 'count' | 'logical-list' | 'logical-not';
	getLabel: (ts: PakkiI18nTs) => string;
};

export const ROLE_FORMULA_TYPES: readonly RoleFormulaTypeOption[] = [
	{ type: 'isLocal', category: 'leaf', getLabel: (ts) => ts._role._condition.isLocal },
	{ type: 'isRemote', category: 'leaf', getLabel: (ts) => ts._role._condition.isRemote },
	{ type: 'isSuspended', category: 'leaf', getLabel: (ts) => ts._role._condition.isSuspended },
	{ type: 'isLocked', category: 'leaf', getLabel: (ts) => ts._role._condition.isLocked },
	{ type: 'isBot', category: 'leaf', getLabel: (ts) => ts._role._condition.isBot },
	{ type: 'isCat', category: 'leaf', getLabel: (ts) => ts._role._condition.isCat },
	{ type: 'isExplorable', category: 'leaf', getLabel: (ts) => ts._role._condition.isExplorable },
	{ type: 'roleAssignedTo', category: 'role', getLabel: (ts) => ts._role._condition.roleAssignedTo },
	{ type: 'createdLessThan', category: 'duration', getLabel: (ts) => ts._role._condition.createdLessThan },
	{ type: 'createdMoreThan', category: 'duration', getLabel: (ts) => ts._role._condition.createdMoreThan },
	{ type: 'followersLessThanOrEq', category: 'count', getLabel: (ts) => ts._role._condition.followersLessThanOrEq },
	{ type: 'followersMoreThanOrEq', category: 'count', getLabel: (ts) => ts._role._condition.followersMoreThanOrEq },
	{ type: 'followingLessThanOrEq', category: 'count', getLabel: (ts) => ts._role._condition.followingLessThanOrEq },
	{ type: 'followingMoreThanOrEq', category: 'count', getLabel: (ts) => ts._role._condition.followingMoreThanOrEq },
	{ type: 'notesLessThanOrEq', category: 'count', getLabel: (ts) => ts._role._condition.notesLessThanOrEq },
	{ type: 'notesMoreThanOrEq', category: 'count', getLabel: (ts) => ts._role._condition.notesMoreThanOrEq },
	{ type: 'and', category: 'logical-list', getLabel: (ts) => ts._role._condition.and },
	{ type: 'or', category: 'logical-list', getLabel: (ts) => ts._role._condition.or },
	{ type: 'not', category: 'logical-not', getLabel: (ts) => ts._role._condition.not },
];

export function createDefaultFormulaNode(
	type: RoleCondFormulaType,
	id: string = genAdminLocalId(),
): RoleCondFormula {
	switch (type) {
		case 'and':
			return { id, type: 'and', values: [] };
		case 'or':
			return { id, type: 'or', values: [] };
		case 'not':
			return { id, type: 'not', value: { id: genAdminLocalId(), type: 'isRemote' } };
		case 'roleAssignedTo':
			return { id, type: 'roleAssignedTo', roleId: '' };
		case 'createdLessThan':
			return { id, type: 'createdLessThan', sec: 86400 };
		case 'createdMoreThan':
			return { id, type: 'createdMoreThan', sec: 86400 };
		case 'followersLessThanOrEq':
			return { id, type: 'followersLessThanOrEq', value: 10 };
		case 'followersMoreThanOrEq':
			return { id, type: 'followersMoreThanOrEq', value: 10 };
		case 'followingLessThanOrEq':
			return { id, type: 'followingLessThanOrEq', value: 10 };
		case 'followingMoreThanOrEq':
			return { id, type: 'followingMoreThanOrEq', value: 10 };
		case 'notesLessThanOrEq':
			return { id, type: 'notesLessThanOrEq', value: 10 };
		case 'notesMoreThanOrEq':
			return { id, type: 'notesMoreThanOrEq', value: 10 };
		case 'isLocal':
		case 'isRemote':
		case 'isSuspended':
		case 'isLocked':
		case 'isBot':
		case 'isCat':
		case 'isExplorable':
			return { id, type };
	}
}

export function isFormulaListNode(
	node: RoleCondFormula,
): node is Extract<RoleCondFormula, { type: 'and' | 'or' }> {
	return node.type === 'and' || node.type === 'or';
}

export function isFormulaDurationNode(
	node: RoleCondFormula,
): node is Extract<RoleCondFormula, { type: 'createdLessThan' | 'createdMoreThan' }> {
	return node.type === 'createdLessThan' || node.type === 'createdMoreThan';
}

export function isFormulaCountNode(
	node: RoleCondFormula,
): node is Extract<RoleCondFormula, {
	type:
		| 'followersLessThanOrEq'
		| 'followersMoreThanOrEq'
		| 'followingLessThanOrEq'
		| 'followingMoreThanOrEq'
		| 'notesLessThanOrEq'
		| 'notesMoreThanOrEq';
}> {
	return (
		node.type === 'followersLessThanOrEq'
		|| node.type === 'followersMoreThanOrEq'
		|| node.type === 'followingLessThanOrEq'
		|| node.type === 'followingMoreThanOrEq'
		|| node.type === 'notesLessThanOrEq'
		|| node.type === 'notesMoreThanOrEq'
	);
}
