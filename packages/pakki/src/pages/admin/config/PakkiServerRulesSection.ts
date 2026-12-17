/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiApiWithDialog } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiDraggableList } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { genAdminLocalId } from '../shared/admin-format.js';
import { useRefreshInstanceMeta } from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';

type ServerRuleItem = {
	id: string;
	text: string;
};

function toRuleItems(rawRules?: readonly string[] | null): ServerRuleItem[] {
	return (rawRules ?? []).map((text) => ({
		id: genAdminLocalId(),
		text,
	}));
}

export function PakkiServerRulesSection({ initialRules }: { initialRules?: readonly string[] }) {
	const snapshot = useOptionalPakkiSnapshot();
	const { meta: instanceMeta } = usePakkiInstanceMeta();
	const refreshInstanceMeta = useRefreshInstanceMeta();

	const resolvedSource = initialRules ?? instanceMeta?.serverRules ?? snapshot?.serverRules;
	const [serverRules, setServerRules] = useState<ServerRuleItem[]>(() => toRuleItems(resolvedSource));
	const [saving, setSaving] = useState(false);
	const editedRef = useRef(false);

	useEffect(() => {
		if (editedRef.current) return;
		const nextSource = initialRules ?? instanceMeta?.serverRules ?? snapshot?.serverRules;
		if (nextSource) {
			setServerRules(toRuleItems(nextSource));
		}
	}, [initialRules, instanceMeta?.serverRules, snapshot?.serverRules]);

	const add = useCallback(() => {
		editedRef.current = true;
		setServerRules((prev) => [...prev, { id: genAdminLocalId(), text: '' }]);
	}, []);

	const remove = useCallback((id: string) => {
		editedRef.current = true;
		setServerRules((prev) => prev.filter((item) => item.id !== id));
	}, []);

	const save = useCallback(async () => {
		if (saving) return;
		setSaving(true);
		try {
			await pakkiApiWithDialog('admin/update-meta', {
				serverRules: serverRules.map((item) => item.text),
			});
			await refreshInstanceMeta();
		} catch {
			// Error dialog is already presented by pakkiApiWithDialog.
		} finally {
			setSaving(false);
		}
	}, [refreshInstanceMeta, saving, serverRules]);

	return h(PakkiSearchMarker, {
		markerId: 'serverRules',
		keywords: ['rules'],
	},
	h(PakkiFolder, {
		icon: h('i', { className: 'ti ti-checkbox', 'aria-hidden': true }),
		label: pakkiI18n.ts.serverRules,
	},
	h('div', { className: '_gaps_m', 'data-pakki-server-rules': 'true' },
		h('div', null, pakkiI18n.ts._serverRules.description),
		h(PakkiDraggableList<ServerRuleItem>, {
			items: serverRules,
			direction: 'vertical',
			withGaps: true,
			manualDragStart: true,
			onChange: (next) => {
				editedRef.current = true;
				setServerRules(next);
			},
			renderItem: (item, { index, dragStartProps }) => h('div', { className: styles.ruleItem },
				h('div', { className: styles.ruleHeader },
					h('div', { className: styles.ruleNumber }, index + 1),
					h('span', {
						className: styles.ruleHandle,
						draggable: dragStartProps.draggable,
						onDragStart: (ev) => {
							ev.stopPropagation();
							dragStartProps.onDragStart(ev);
						},
					}, h('i', { className: 'ti ti-menu', 'aria-hidden': true })),
					h('button', {
						type: 'button',
						className: cx('_button', styles.ruleRemove),
						'aria-label': pakkiI18n.ts.remove,
						onClick: () => remove(item.id),
					}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
				),
				h(PakkiInput, {
					value: item.text,
					onChange: (next) => {
						editedRef.current = true;
						const nextText = String(next ?? '');
						setServerRules((prev) => prev.map((entry) => (
							entry.id === item.id ? { ...entry, text: nextText } : entry
						)));
					},
				}),
			),
		}),
		h('div', { className: styles.commandsRow },
			h(PakkiButton, {
				rounded: true,
				dataTestId: 'server-rules-add',
				onClick: add,
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				dataTestId: 'server-rules-save',
				onClick: () => {
					void save();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
		),
	),
	),
	);
}
