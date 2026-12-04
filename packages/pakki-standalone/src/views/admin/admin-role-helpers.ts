/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type RoleEntity = {
	id: string;
	name: string;
	description: string;
	color: string | null;
	iconUrl: string | null;
	target: 'manual' | 'conditional';
	condFormula: Record<string, unknown>;
	isPublic: boolean;
	isModerator: boolean;
	isAdministrator: boolean;
	isExplorable: boolean;
	asBadge: boolean;
	preserveAssignmentOnMoveAccount?: boolean;
	canEditMembersByModerator: boolean;
	displayOrder: number;
	usersCount: number;
	policies: Record<string, { value: unknown; priority?: number; useDefault?: boolean }>;
};

export type RoleFormValues = {
	name: string;
	description: string;
	isPublic: boolean;
	isModerator: boolean;
	isAdministrator: boolean;
	isExplorable: boolean;
	asBadge: boolean;
};

export function buildRoleCreatePayload(form: RoleFormValues): Record<string, unknown> {
	return {
		name: form.name.trim(),
		description: form.description,
		color: null,
		iconUrl: null,
		target: 'manual',
		condFormula: {},
		isPublic: form.isPublic,
		isModerator: form.isModerator,
		isAdministrator: form.isAdministrator,
		isExplorable: form.isExplorable,
		asBadge: form.asBadge,
		canEditMembersByModerator: false,
		displayOrder: 0,
		policies: {},
	};
}

export function buildRoleUpdatePayload(editing: RoleEntity, form: RoleFormValues): Record<string, unknown> {
	return {
		roleId: editing.id,
		name: form.name.trim(),
		description: form.description,
		color: editing.color ?? null,
		iconUrl: editing.iconUrl ?? null,
		target: editing.target,
		condFormula: editing.condFormula ?? {},
		isPublic: form.isPublic,
		isModerator: form.isModerator,
		isAdministrator: form.isAdministrator,
		isExplorable: form.isExplorable,
		asBadge: form.asBadge,
		preserveAssignmentOnMoveAccount: editing.preserveAssignmentOnMoveAccount ?? false,
		canEditMembersByModerator: editing.canEditMembersByModerator,
		displayOrder: editing.displayOrder ?? 0,
		policies: editing.policies ?? {},
	};
}
