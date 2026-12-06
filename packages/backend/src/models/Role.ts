/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Entity } from 'typeorm';
import { bool, en, int, jsonb, pkId, ts, vc, vcN } from './util/columns.js';

export type RoleCondFormulaValue = { id: string } & (
	| { type: 'and' | 'or'; values: RoleCondFormulaValue[] }
	| { type: 'not'; value: RoleCondFormulaValue }
	| { type: 'isLocal' | 'isRemote' | 'isSuspended' | 'isLocked' | 'isBot' | 'isCat' | 'isExplorable' }
	| { type: 'roleAssignedTo'; roleId: string }
	| { type: 'createdLessThan' | 'createdMoreThan'; sec: number }
	| { type: 'followersLessThanOrEq' | 'followersMoreThanOrEq' | 'followingLessThanOrEq' | 'followingMoreThanOrEq' | 'notesLessThanOrEq' | 'notesMoreThanOrEq'; value: number }
);

@Entity('role')
export class MiRole {
	@pkId() public id: string;
	@ts({ comment: 'The updated date of the Role.' }) public updatedAt: Date;
	@ts({ comment: 'The last used date of the Role.' }) public lastUsedAt: Date;
	@vc(256) public name: string;
	@vc(1024) public description: string;
	@vcN(256) public color: string | null;
	@vcN(512) public iconUrl: string | null;
	@en(['manual', 'conditional'], { default: 'manual' }) public target: 'manual' | 'conditional';
	@jsonb({}) public condFormula: RoleCondFormulaValue;
	@bool(false) public isPublic: boolean;
	@bool(false) public asBadge: boolean;
	@bool(false) public isModerator: boolean;
	@bool(false) public isAdministrator: boolean;
	@bool(false) public isExplorable: boolean;
	@bool(false) public preserveAssignmentOnMoveAccount: boolean;
	@bool(false) public canEditMembersByModerator: boolean;
	@int(0) public displayOrder: number;
	@jsonb({}) public policies: Record<string, { useDefault: boolean; priority: number; value: any }>;
}
