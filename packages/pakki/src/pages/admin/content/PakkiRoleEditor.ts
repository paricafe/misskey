/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, useEffect, useMemo, useState } from 'react';
import * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSlot } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { deepCloneJson } from '../shared/admin-format.js';
import { PakkiRolePolicyEditor } from './PakkiRolePolicyEditor.js';
import { PakkiRolesFormulaEditor } from './PakkiRolesFormulaEditor.js';
import { createDefaultRolePolicies } from './role-policy-meta.js';
import type { RolePolicyMetaRecord } from './PakkiRolePolicyEditor.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { ReactNode } from 'react';

export type PakkiRolePolicyEntry = {
	value: unknown;
	priority: number;
	useDefault: boolean;
};

export type PakkiRoleEditableData = Pick<
	Misskey.entities.Role,
	| 'name'
	| 'description'
	| 'isAdministrator'
	| 'isModerator'
	| 'color'
	| 'iconUrl'
	| 'target'
	| 'isPublic'
	| 'isExplorable'
	| 'asBadge'
	| 'canEditMembersByModerator'
	| 'displayOrder'
	| 'preserveAssignmentOnMoveAccount'
> & {
	id?: Misskey.entities.Role['id'] | null;
	condFormula: Misskey.entities.Role['condFormula'];
	policies: Record<string, PakkiRolePolicyEntry>;
};

export type PakkiRoleEditorProps = {
	value: PakkiRoleEditableData;
	onChange?: (next: PakkiRoleEditableData) => void;
	readonly?: boolean;
};

function renderFormattedRichCaption(raw: string): ReactNode {
	const lines = raw.split('\n');
	return lines.map((line, lineIdx) => {
		const segments: ReactNode[] = [];
		const regex = /<b>(.*?)<\/b>/g;
		let cursor = 0;
		let match: RegExpExecArray | null;
		let segIdx = 0;
		while ((match = regex.exec(line)) !== null) {
			if (match.index > cursor) {
				segments.push(line.slice(cursor, match.index));
			}
			segments.push(h('strong', { key: `b-${lineIdx}-${segIdx++}` }, match[1]));
			cursor = match.index + match[0].length;
		}
		if (cursor < line.length) {
			segments.push(line.slice(cursor));
		}
		return h(Fragment, { key: `l-${lineIdx}` },
			lineIdx > 0 && h('br'),
			segments,
		);
	});
}

function normalizeRolePoliciesRecord(
	rawPolicies: Record<string, { value?: unknown; priority?: number; useDefault?: boolean }> | undefined,
	defaultPolicies: Misskey.entities.RolePolicies,
): Record<string, PakkiRolePolicyEntry> {
	const out: Record<string, PakkiRolePolicyEntry> = {};
	if (rawPolicies) {
		for (const [k, v] of Object.entries(rawPolicies)) {
			out[k] = {
				useDefault: v?.useDefault ?? true,
				priority: v?.priority ?? 0,
				value: v?.value,
			};
		}
	}
	for (const key of Misskey.rolePolicies) {
		const existing = out[key];
		if (!existing) {
			out[key] = {
				useDefault: true,
				priority: 0,
				value: defaultPolicies[key],
			};
		} else if (existing.value === undefined) {
			out[key] = {
				...existing,
				value: defaultPolicies[key],
			};
		}
	}
	return out;
}

export function PakkiRoleEditor({
	value,
	onChange,
	readonly = false,
}: PakkiRoleEditorProps) {
	const { meta } = usePakkiInstanceMeta();
	const [policyQuery, setPolicyQuery] = useState('');
	const [rolesList, setRolesList] = useState<Misskey.entities.Role[]>([]);

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<Misskey.entities.Role[]>('admin/roles/list', {})
			.then((res) => {
				if (!cancelled) setRolesList(Array.isArray(res) ? res : []);
			})
			.catch(() => {
				if (!cancelled) setRolesList([]);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const basePolicies = useMemo(
		() => createDefaultRolePolicies(meta?.policies),
		[meta?.policies],
	);

	const normalizedPolicies = useMemo(
		() => normalizeRolePoliciesRecord(value.policies, basePolicies),
		[basePolicies, value.policies],
	);

	const policyValues = useMemo<Misskey.entities.RolePolicies>(() => {
		const record: Record<string, unknown> = {};
		for (const key of Misskey.rolePolicies) {
			record[key] = normalizedPolicies[key]!.value;
		}
		return createDefaultRolePolicies(record as Partial<Misskey.entities.RolePolicies>);
	}, [normalizedPolicies]);

	const policyMetaRecord = useMemo<RolePolicyMetaRecord>(() => {
		const metaRec = {} as RolePolicyMetaRecord;
		for (const key of Misskey.rolePolicies) {
			const entry = normalizedPolicies[key]!;
			metaRec[key] = {
				useDefault: entry.useDefault,
				priority: entry.priority,
			};
		}
		return metaRec;
	}, [normalizedPolicies]);

	const emitUpdate = (patch: Partial<PakkiRoleEditableData>) => {
		if (readonly || !onChange) return;
		const nextRaw = {
			...deepCloneJson(value),
			policies: deepCloneJson(normalizedPolicies),
			...patch,
		};
		onChange({
			name: nextRaw.name,
			description: nextRaw.description,
			color: nextRaw.color === '' ? null : nextRaw.color,
			iconUrl: nextRaw.iconUrl === '' ? null : nextRaw.iconUrl,
			displayOrder: nextRaw.displayOrder,
			target: nextRaw.target,
			condFormula: nextRaw.condFormula,
			isAdministrator: nextRaw.isAdministrator,
			isModerator: nextRaw.isModerator,
			isPublic: nextRaw.isPublic,
			isExplorable: nextRaw.isExplorable,
			asBadge: nextRaw.asBadge,
			canEditMembersByModerator: nextRaw.canEditMembersByModerator,
			preserveAssignmentOnMoveAccount: nextRaw.preserveAssignmentOnMoveAccount,
			policies: nextRaw.policies,
		});
	};

	const permissionItems = useMemo<PakkiSelectItem<string>[]>(() => [
		{ label: pakkiI18n.ts.normalUser, value: 'normal' },
		{ label: pakkiI18n.ts.moderator, value: 'moderator' },
		{ label: pakkiI18n.ts.administrator, value: 'administrator' },
	], []);

	const targetItems = useMemo<PakkiSelectItem<string>[]>(() => [
		{ label: pakkiI18n.ts._role.manual, value: 'manual' },
		{ label: pakkiI18n.ts._role.conditional, value: 'conditional' },
	], []);

	const currentPermission = value.isAdministrator
		? 'administrator'
		: value.isModerator
			? 'moderator'
			: 'normal';

	return h('div', { className: '_gaps', 'data-pakki-role-editor': readonly ? 'readonly' : 'edit' },
		readonly && value.id != null && h(PakkiInput, {
			value: value.id,
			readonly: true,
			label: 'ID',
		}),
		h(PakkiInput, {
			value: value.name,
			readonly,
			label: pakkiI18n.ts._role.name,
			onChange: (next) => emitUpdate({ name: String(next ?? '') }),
		}),
		h(PakkiTextarea, {
			value: value.description,
			readonly,
			label: pakkiI18n.ts._role.description,
			onChange: (next) => emitUpdate({ description: String(next ?? '') }),
		}),
		h(PakkiInput, {
			type: 'color',
			value: value.color ?? null,
			readonly,
			disabled: readonly,
			label: pakkiI18n.ts.color,
			onChange: (next) => emitUpdate({ color: String(next ?? '') }),
		}),
		h(PakkiInput, {
			type: 'url',
			value: value.iconUrl ?? null,
			readonly,
			label: pakkiI18n.ts._role.iconUrl,
			onChange: (next) => emitUpdate({ iconUrl: String(next ?? '') }),
		}),
		h(PakkiInput, {
			type: 'number',
			value: value.displayOrder,
			readonly,
			label: pakkiI18n.ts._role.displayOrder,
			caption: pakkiI18n.ts._role.descriptionOfDisplayOrder,
			onChange: (next) => {
				const parsed = Number(next);
				emitUpdate({ displayOrder: Number.isFinite(parsed) ? parsed : 0 });
			},
		}),
		h(PakkiSelect, {
			items: permissionItems,
			value: currentPermission,
			readonly,
			label: [
				h('i', { key: 'i', className: 'ti ti-shield-lock', 'aria-hidden': true }),
				' ',
				pakkiI18n.ts._role.permission,
			],
			caption: h('div', null, renderFormattedRichCaption(pakkiI18n.ts._role.descriptionOfPermission)),
			onChange: (next) => emitUpdate({
				isAdministrator: next === 'administrator',
				isModerator: next === 'moderator',
			}),
		}),
		h(PakkiSelect, {
			items: targetItems,
			value: value.target,
			readonly,
			label: [
				h('i', { key: 'i', className: 'ti ti-users', 'aria-hidden': true }),
				' ',
				pakkiI18n.ts._role.assignTarget,
			],
			caption: h('div', null, renderFormattedRichCaption(pakkiI18n.ts._role.descriptionOfAssignTarget)),
			onChange: (next) => emitUpdate({
				target: next === 'conditional' ? 'conditional' : 'manual',
			}),
		}),
		value.target === 'conditional' && h(PakkiFolder, {
			defaultOpen: true,
			label: pakkiI18n.ts._role.condition,
		},
		h('div', { className: '_gaps' },
			h(PakkiRolesFormulaEditor, {
				value: value.condFormula,
				readonly,
				roles: rolesList,
				onChange: (nextFormula) => emitUpdate({ condFormula: nextFormula }),
			}),
		),
		),
		h(PakkiSwitch, {
			checked: value.preserveAssignmentOnMoveAccount,
			disabled: readonly,
			label: pakkiI18n.ts._role.preserveAssignmentOnMoveAccount,
			caption: pakkiI18n.ts._role.preserveAssignmentOnMoveAccount_description,
			onChange: (next) => emitUpdate({ preserveAssignmentOnMoveAccount: next }),
		}),
		h(PakkiSwitch, {
			checked: value.canEditMembersByModerator,
			disabled: readonly,
			label: pakkiI18n.ts._role.canEditMembersByModerator,
			caption: pakkiI18n.ts._role.descriptionOfCanEditMembersByModerator,
			onChange: (next) => emitUpdate({ canEditMembersByModerator: next }),
		}),
		h(PakkiSwitch, {
			checked: value.isPublic,
			disabled: readonly,
			label: pakkiI18n.ts._role.isPublic,
			caption: pakkiI18n.ts._role.descriptionOfIsPublic,
			onChange: (next) => emitUpdate({ isPublic: next }),
		}),
		h(PakkiSwitch, {
			checked: value.asBadge,
			disabled: readonly,
			label: pakkiI18n.ts._role.asBadge,
			caption: pakkiI18n.ts._role.descriptionOfAsBadge,
			onChange: (next) => emitUpdate({ asBadge: next }),
		}),
		h(PakkiSwitch, {
			checked: value.isExplorable,
			disabled: readonly,
			label: pakkiI18n.ts._role.isExplorable,
			caption: pakkiI18n.ts._role.descriptionOfIsExplorable,
			onChange: (next) => emitUpdate({ isExplorable: next }),
		}),
		h(PakkiFormSlot, {
			label: [
				h('i', { key: 'i', className: 'ti ti-license', 'aria-hidden': true }),
				' ',
				pakkiI18n.ts._role.policies,
			],
		},
		h('div', { className: '_gaps_s' },
			h(PakkiInput, {
				type: 'search',
				value: policyQuery,
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				onChange: (next) => setPolicyQuery(String(next ?? '')),
			}),
			h(PakkiRolePolicyEditor, {
				isBaseRole: false,
				rolePolicies: policyValues,
				policiesMeta: policyMetaRecord,
				roleQuery: policyQuery,
				readonly,
				onChangeRolePolicies: (nextPolicies) => {
					const updated: Record<string, PakkiRolePolicyEntry> = {};
					for (const key of Misskey.rolePolicies) {
						updated[key] = {
							...normalizedPolicies[key]!,
							value: nextPolicies[key],
						};
					}
					emitUpdate({ policies: updated });
				},
				onChangePoliciesMeta: (nextMeta) => {
					const updated: Record<string, PakkiRolePolicyEntry> = {};
					for (const key of Misskey.rolePolicies) {
						updated[key] = {
							...normalizedPolicies[key]!,
							useDefault: nextMeta[key].useDefault,
							priority: nextMeta[key].priority,
						};
					}
					emitUpdate({ policies: updated });
				},
			}),
		),
		),
	);
}
