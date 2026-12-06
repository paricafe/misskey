/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiDraggableList } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import {
	ROLE_FORMULA_TYPES,
	createDefaultFormulaNode,
	isFormulaCountNode,
	isFormulaDurationNode,
	isFormulaListNode,
} from './role-formula-meta.js';
import type { RoleCondFormula, RoleCondFormulaType } from './role-formula-meta.js';
import styles from './pakki-admin-content.module.scss';

export type PakkiRolesFormulaEditorProps = {
	value: RoleCondFormula;
	onChange: (next: RoleCondFormula) => void;
	readonly?: boolean;
	draggable?: boolean;
	dragStartProps?: {
		draggable: boolean;
		onDragStart: (ev: DragEvent<HTMLElement>) => void;
	};
	onRemove?: () => void;
	roles?: readonly Misskey.entities.Role[];
};

export function PakkiRolesFormulaEditor({
	value,
	onChange,
	readonly = false,
	draggable = false,
	dragStartProps,
	onRemove,
	roles: rolesProp,
}: PakkiRolesFormulaEditorProps): ReactNode {
	const [fetchedRoles, setFetchedRoles] = useState<Misskey.entities.Role[]>([]);

	useEffect(() => {
		if (rolesProp !== undefined) return undefined;
		let cancelled = false;
		void pakkiApi<Misskey.entities.Role[]>('admin/roles/list', {})
			.then((res) => {
				if (!cancelled) {
					setFetchedRoles(Array.isArray(res) ? res : []);
				}
			})
			.catch(() => {
				if (!cancelled) setFetchedRoles([]);
			});
		return () => {
			cancelled = true;
		};
	}, [rolesProp]);

	const resolvedRoles = rolesProp ?? fetchedRoles;

	const typeItems = useMemo<PakkiSelectItem<string>[]>(
		() => ROLE_FORMULA_TYPES.map((opt) => ({
			label: opt.getLabel(pakkiI18n.ts),
			value: opt.type,
		})),
		[],
	);

	const assignedToItems = useMemo<PakkiSelectItem<string>[]>(
		() => resolvedRoles
			.filter((r) => r.target === 'manual')
			.map((r) => ({ label: r.name, value: r.id })),
		[resolvedRoles],
	);

	const handleTypeChange = (nextType: string) => {
		if (readonly || nextType === value.type) return;
		onChange(createDefaultFormulaNode(nextType as RoleCondFormulaType, value.id));
	};

	const renderBody = (): ReactNode => {
		if (isFormulaListNode(value)) {
			return h('div', { className: '_gaps' },
				h(PakkiDraggableList<RoleCondFormula>, {
					items: value.values,
					direction: 'vertical',
					withGaps: true,
					manualDragStart: true,
					group: 'roleFormula',
					onChange: (nextValues) => {
						if (readonly) return;
						onChange({ ...value, values: nextValues });
					},
					renderItem: (child, { dragStartProps: childDragStart }) => h('div', {
						className: styles.formulaNodeCard,
					},
					h(PakkiRolesFormulaEditor, {
						value: child,
						readonly,
						draggable: !readonly,
						dragStartProps: childDragStart,
						roles: resolvedRoles,
						onChange: (updated) => {
							onChange({
								...value,
								values: value.values.map((entry) => (entry.id === updated.id ? updated : entry)),
							});
						},
						onRemove: () => {
							onChange({
								...value,
								values: value.values.filter((entry) => entry.id !== child.id),
							});
						},
					}),
					),
				}),
				!readonly && h(PakkiButton, {
					rounded: true,
					style: { margin: '0 auto' },
					dataTestId: `formula-add-${value.id}`,
					onClick: () => {
						onChange({
							...value,
							values: [...value.values, createDefaultFormulaNode('isRemote')],
						});
					},
				}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
			);
		}

		if (value.type === 'not') {
			return h('div', { className: styles.formulaNodeCard },
				h(PakkiRolesFormulaEditor, {
					value: value.value,
					readonly,
					roles: resolvedRoles,
					onChange: (nextChild) => onChange({ ...value, value: nextChild }),
				}),
			);
		}

		if (isFormulaDurationNode(value)) {
			return h(PakkiInput, {
				type: 'number',
				value: value.sec,
				disabled: readonly,
				suffix: 'sec',
				onChange: (next) => {
					const parsed = Number(next);
					onChange({ ...value, sec: Number.isFinite(parsed) ? parsed : 0 });
				},
			});
		}

		if (isFormulaCountNode(value)) {
			return h(PakkiInput, {
				type: 'number',
				value: value.value,
				disabled: readonly,
				onChange: (next) => {
					const parsed = Number(next);
					onChange({ ...value, value: Number.isFinite(parsed) ? parsed : 0 });
				},
			});
		}

		if (value.type === 'roleAssignedTo') {
			return h(PakkiSelect, {
				items: assignedToItems,
				value: value.roleId,
				disabled: readonly,
				onChange: (nextRoleId) => {
					onChange({ ...value, roleId: String(nextRoleId ?? '') });
				},
			});
		}

		return null;
	};

	return h('div', {
		className: styles.formulaRoot,
		'data-pakki-formula-type': value.type,
	},
	h('div', { className: styles.formulaHeader },
		h(PakkiSelect, {
			className: styles.formulaTypeSelect,
			items: typeItems,
			value: value.type,
			disabled: readonly,
			ariaLabel: pakkiI18n.ts._role.condition,
			onChange: (next) => handleTypeChange(String(next ?? value.type)),
		}),
		draggable && !readonly && h('button', {
			type: 'button',
			className: cx('_button', styles.formulaIconBtn, styles.formulaDragHandle),
			'aria-label': 'Drag',
			draggable: dragStartProps?.draggable ?? true,
			onDragStart: (ev: DragEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				dragStartProps?.onDragStart(ev);
			},
		}, h('i', { className: 'ti ti-menu-2', 'aria-hidden': true })),
		draggable && !readonly && h('button', {
			type: 'button',
			className: cx('_button', styles.formulaIconBtn),
			'aria-label': pakkiI18n.ts.remove,
			onClick: () => onRemove?.(),
		}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
	),
	renderBody(),
	);
}
