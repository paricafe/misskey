/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import styles from './pakki-admin-shared.module.scss';

export type PakkiRoleSelectResult = {
	canceled: boolean;
	selected: Misskey.entities.Role[];
};

export type PakkiRoleSelectDialogProps = {
	title?: string;
	initialRoleIds?: readonly string[];
	publicOnly?: boolean;
	onDone: (res: PakkiRoleSelectResult) => void;
	onClosed: () => void;
};

export function PakkiRoleSelectDialog({
	title,
	initialRoleIds = [],
	publicOnly = false,
	onDone,
	onClosed,
}: PakkiRoleSelectDialogProps) {
	const [roles, setRoles] = useState<Misskey.entities.Role[]>([]);
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialRoleIds));
	const [loading, setLoading] = useState(true);
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		void pakkiApi<Misskey.entities.Role[]>('admin/roles/list', {})
			.then((res) => {
				if (cancelled) return;
				const list = Array.isArray(res) ? res : [];
				setRoles(publicOnly ? list.filter((r) => r.isPublic) : list);
				setLoading(false);
			})
			.catch(() => {
				if (!cancelled) {
					setRoles([]);
					setLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [publicOnly]);

	const toggleRole = (roleId: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(roleId)) next.delete(roleId);
			else next.add(roleId);
			return next;
		});
	};

	const closeWith = (canceled: boolean) => {
		const picked = roles.filter((r) => selectedIds.has(r.id));
		onDone({ canceled, selected: canceled ? [] : picked });
		modalRef.current?.close();
	};

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 420,
		height: 460,
		onClose: () => closeWith(true),
		onClosed,
		header: h('span', null, title ?? pakkiI18n.ts.roles),
	},
	h('div', { className: styles.dialogBody, 'data-pakki-role-select-dialog': 'true' },
		loading
			? h(PakkiLoading)
			: roles.length === 0
				? h('div', { className: styles.numberDiffNeutral }, pakkiI18n.ts._roleSelectDialog.notSelected)
				: h('div', { className: styles.roleList },
					roles.map((role) => {
						const checked = selectedIds.has(role.id);
						return h('button', {
							key: role.id,
							type: 'button',
							className: cx(styles.roleRow, checked && styles.roleRowSelected),
							'aria-pressed': checked,
							onClick: () => toggleRole(role.id),
						},
						h('i', { className: checked ? 'ti ti-checkbox' : 'ti ti-square', 'aria-hidden': true }),
						h('span', { style: role.color ? { color: role.color, fontWeight: 600 } : undefined }, role.name),
						);
					}),
				),
	),
	h('div', { className: styles.dialogFooter },
		h(PakkiButton, { rounded: true, onClick: () => closeWith(true) }, pakkiI18n.ts.cancel),
		h(PakkiButton, { primary: true, rounded: true, onClick: () => closeWith(false) }, pakkiI18n.ts.ok),
	),
	);
}

export function pakkiSelectRoles(opts: {
	title?: string;
	initialRoleIds?: readonly string[];
	publicOnly?: boolean;
} = {}): Promise<PakkiRoleSelectResult> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (res: PakkiRoleSelectResult) => {
			if (settled) return;
			settled = true;
			resolve(res);
		};
		mountPakkiOverlay((dispose) => h(PakkiRoleSelectDialog, {
			title: opts.title,
			initialRoleIds: opts.initialRoleIds,
			publicOnly: opts.publicOnly,
			onDone: finish,
			onClosed: () => {
				finish({ canceled: true, selected: [] });
				dispose();
			},
		}));
	});
}
