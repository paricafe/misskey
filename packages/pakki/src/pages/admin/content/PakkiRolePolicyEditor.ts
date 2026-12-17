/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiRange } from '../../../ui/PakkiRange.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import {
	ROLE_POLICY_DESCRIPTORS,
	clampPolicyNumericValue,
	createDefaultRolePolicies,
	normalizeRolePolicyMetaRecord,
} from './role-policy-meta.js';
import styles from './pakki-admin-content.module.scss';
import type {
	RolePolicyDescriptor,
	RolePolicyKey,
	RolePolicyMeta,
	RolePolicyMetaRecord,
} from './role-policy-meta.js';
import type * as Misskey from 'misskey-js';
import type { ReactNode } from 'react';

export type { RolePolicyMeta, RolePolicyMetaRecord };

function getPriorityIcon(priority: number): string {
	if (priority === 2) return 'ti ti-arrows-up';
	if (priority === 1) return 'ti ti-arrow-narrow-up';
	return 'ti ti-point';
}

function priorityRangeText(v: number): string {
	if (v === 0) return pakkiI18n.ts._role._priority.low;
	if (v === 1) return pakkiI18n.ts._role._priority.middle;
	if (v === 2) return pakkiI18n.ts._role._priority.high;
	return '';
}

type PakkiRolePolicyFolderProps = {
	label: string;
	valueText: string;
	isBaseRole: boolean;
	policyMeta?: RolePolicyMeta | null;
	readonly?: boolean;
	onUpdateMeta?: (next: RolePolicyMeta) => void;
	renderControl: (disabled: boolean) => ReactNode;
};

function PakkiRolePolicyFolder({
	label,
	valueText,
	isBaseRole,
	policyMeta,
	readonly = false,
	onUpdateMeta,
	renderControl,
}: PakkiRolePolicyFolderProps) {
	const controlDisabled = Boolean(readonly || (!isBaseRole && policyMeta?.useDefault));

	const suffixNode = isBaseRole
		? h('span', null, valueText)
		: policyMeta != null
			? [
				policyMeta.useDefault
					? h('span', { key: 'val', className: styles.policyDefaultLabel }, pakkiI18n.ts._role.useBaseValue)
					: h('span', { key: 'val' }, valueText),
				h('span', { key: 'prio', className: styles.policyPriorityIcon },
					h('i', { className: getPriorityIcon(policyMeta.priority), 'aria-hidden': true }),
				),
			]
			: undefined;

	return h(PakkiFolder, {
		label,
		suffix: suffixNode,
	},
	h('div', { className: '_gaps' },
		!isBaseRole && policyMeta != null && h(PakkiSwitch, {
			checked: policyMeta.useDefault,
			disabled: readonly,
			label: pakkiI18n.ts._role.useBaseValue,
			onChange: (next) => {
				if (policyMeta.useDefault !== next) {
					onUpdateMeta?.({ ...policyMeta, useDefault: next });
				}
			},
		}),
		h('div', null, renderControl(controlDisabled)),
		!isBaseRole && policyMeta != null && h(PakkiRange, {
			value: policyMeta.priority,
			min: 0,
			max: 2,
			step: 1,
			easing: true,
			disabled: readonly,
			label: pakkiI18n.ts._role.priority,
			textConverter: priorityRangeText,
			onChange: (next) => {
				if (policyMeta.priority !== next) {
					onUpdateMeta?.({ ...policyMeta, priority: next });
				}
			},
		}),
	),
	);
}

export type PakkiRolePolicyEditorProps = {
	isBaseRole: boolean;
	rolePolicies: Misskey.entities.RolePolicies;
	onChangeRolePolicies: (next: Misskey.entities.RolePolicies) => void;
	policiesMeta?: RolePolicyMetaRecord;
	onChangePoliciesMeta?: (next: RolePolicyMetaRecord) => void;
	roleQuery?: string;
	readonly?: boolean;
	instanceMaxFileSize?: number;
};

function renderDescriptorCaption(
	descriptor: RolePolicyDescriptor,
	instanceMaxFileSize: number,
): ReactNode | undefined {
	if (!descriptor.getCaption) return undefined;
	const { lines, warnLine } = descriptor.getCaption(pakkiI18n.ts, pakkiI18n.tsx, instanceMaxFileSize);
	return [
		...lines.map((line, idx) => h('div', { key: `line-${idx}` }, line)),
		warnLine != null && h('div', { key: 'warn' },
			h('i', { className: cx('ti ti-alert-triangle', styles.warnIcon), 'aria-hidden': true }),
			' ',
			warnLine,
		),
	];
}

export function PakkiRolePolicyEditor({
	isBaseRole,
	rolePolicies,
	onChangeRolePolicies,
	policiesMeta,
	onChangePoliciesMeta,
	roleQuery = '',
	readonly = false,
	instanceMaxFileSize,
}: PakkiRolePolicyEditorProps) {
	const { meta: instanceMeta } = usePakkiInstanceMeta();
	const maxFileSize = instanceMaxFileSize ?? instanceMeta?.maxFileSize ?? 0;

	const normalizedPolicies = useMemo(
		() => createDefaultRolePolicies(rolePolicies),
		[rolePolicies],
	);
	const normalizedMeta = useMemo(
		() => normalizeRolePolicyMetaRecord(policiesMeta),
		[policiesMeta],
	);

	const normalizedQuery = roleQuery.trim().toLowerCase();

	const updateField = (key: RolePolicyKey, nextVal: unknown) => {
		onChangeRolePolicies({
			...normalizedPolicies,
			[key]: nextVal,
		});
	};

	const updateMeta = (key: RolePolicyKey, nextMeta: RolePolicyMeta) => {
		onChangePoliciesMeta?.({
			...normalizedMeta,
			[key]: nextMeta,
		});
	};

	const visibleDescriptors = useMemo(() => {
		if (normalizedQuery === '') return ROLE_POLICY_DESCRIPTORS;
		return ROLE_POLICY_DESCRIPTORS.filter((descriptor) => (
			descriptor.keywords(pakkiI18n.ts).some((kw) => kw.toLowerCase().includes(normalizedQuery))
		));
	}, [normalizedQuery]);

	return h('div', { className: '_gaps_s', 'data-pakki-role-policy-editor': isBaseRole ? 'base' : 'role' },
		visibleDescriptors.map((descriptor) => {
			const val = normalizedPolicies[descriptor.key];
			const caption = renderDescriptorCaption(descriptor, maxFileSize);

			const renderControl = (disabled: boolean): ReactNode => {
				switch (descriptor.control) {
					case 'range':
						return h(PakkiRange, {
							value: typeof val === 'number' ? val : 1,
							min: descriptor.min ?? 0,
							max: descriptor.max ?? 1,
							step: descriptor.step ?? 0.1,
							disabled,
							textConverter: (v) => `${Math.round(v * 100)}%`,
							caption,
							onChange: (next) => updateField(descriptor.key, next),
						});
					case 'select':
						return h(PakkiSelect, {
							value: typeof val === 'string' ? val : 'available',
							items: descriptor.selectOptions ? descriptor.selectOptions(pakkiI18n.ts) : [],
							label: pakkiI18n.ts.enable,
							disabled,
							onChange: (next) => updateField(descriptor.key, String(next ?? 'unavailable')),
						});
					case 'textarea':
						return h(PakkiTextarea, {
							value: Array.isArray(val) ? val.join('\n') : '',
							disabled,
							caption,
							onChange: (next) => updateField(descriptor.key, next.split('\n')),
						});
					case 'number':
						return h(PakkiInput, {
							type: 'number',
							value: typeof val === 'number' ? val : 0,
							min: descriptor.min,
							max: descriptor.max,
							disabled,
							suffix: descriptor.suffix ? descriptor.suffix(pakkiI18n.ts) : undefined,
							caption,
							onChange: (next) => {
								const clamped = clampPolicyNumericValue(descriptor, Number(next));
								updateField(descriptor.key, clamped);
							},
						});
					case 'switch':
						return h(PakkiSwitch, {
							checked: Boolean(val),
							disabled,
							label: pakkiI18n.ts.enable,
							onChange: (next) => updateField(descriptor.key, next),
						});
				}
			};

			return h(PakkiRolePolicyFolder, {
				key: descriptor.key,
				label: descriptor.getLabel(pakkiI18n.ts),
				valueText: descriptor.getValueText(val, pakkiI18n.ts),
				isBaseRole,
				policyMeta: isBaseRole ? null : normalizedMeta[descriptor.key],
				readonly,
				onUpdateMeta: (nextMeta) => updateMeta(descriptor.key, nextMeta),
				renderControl,
			});
		}),
	);
}
