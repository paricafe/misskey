/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiI18n } from '../../../core/runtime.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import type { PakkiFormController } from './usePakkiForm.js';
import styles from './pakki-admin-shared.module.scss';

export type PakkiFormFooterForm = {
	hasModified: boolean;
	modifiedCount: number;
	saving: boolean;
	discard: () => void;
	save: () => Promise<boolean>;
};

export type PakkiFormFooterProps = {
	form: PakkiFormFooterForm;
	canSaving?: boolean;
	fixed?: boolean;
	className?: string;
};

export function PakkiFormFooter({
	form,
	canSaving = true,
	fixed = false,
	className,
}: PakkiFormFooterProps) {
	return h('div', {
		className: cx(styles.formFooter, fixed && styles.formFooterSticky, className),
		'data-pakki-form-footer': 'true',
	},
	form.hasModified && h('span', { className: styles.formFooterStatus },
		pakkiI18n.tsx.thereAreNChanges({ n: form.modifiedCount }),
	),
	h('div', { className: styles.formFooterActions },
		h(PakkiButton, {
			rounded: true,
			disabled: !form.hasModified || form.saving,
			onClick: () => form.discard(),
		}, h('i', { className: 'ti ti-arrow-back-up', 'aria-hidden': true }), ' ', pakkiI18n.ts.discard),
		h(PakkiButton, {
			primary: true,
			rounded: true,
			wait: form.saving,
			disabled: (!form.hasModified && canSaving) || !canSaving || form.saving,
			onClick: () => {
				void form.save();
			},
		}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
	),
	);
}
