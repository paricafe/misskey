/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import {
	mountPakkiOverlay,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiSelectDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiRolePreview } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiAvatarUser } from '../../../ui/PakkiAvatar.js';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

export type AvatarDecorationItem = Misskey.entities.AdminAvatarDecorationsListResponse[number];

export type PakkiAvatarDecorationEditResult = {
	deleted?: boolean;
	updated?: AvatarDecorationItem;
	created?: AvatarDecorationItem;
};

export type PakkiAvatarDecorationEditDialogProps = {
	avatarDecoration?: AvatarDecorationItem;
	categories?: readonly string[];
	onDone: (res: PakkiAvatarDecorationEditResult) => void;
	onClosed: () => void;
};

export function PakkiAvatarDecorationEditDialog({
	avatarDecoration,
	categories = [],
	onDone,
	onClosed,
}: PakkiAvatarDecorationEditDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const account = usePakkiAccountDetails();
	const snapshot = useOptionalPakkiSnapshot();

	const [url, setUrl] = useState(avatarDecoration ? avatarDecoration.url : '');
	const [name, setName] = useState(avatarDecoration ? avatarDecoration.name : '');
	const [category, setCategory] = useState(avatarDecoration?.category ?? '');
	const [description, setDescription] = useState(avatarDecoration ? avatarDecoration.description : '');
	const [roles, setRoles] = useState<Misskey.entities.Role[]>([]);
	const [saving, setSaving] = useState(false);

	const previewUser: PakkiAvatarUser = account ?? snapshot?.user ?? {
		username: 'preview',
		avatarUrl: null,
	};

	useEffect(() => {
		const ids = avatarDecoration?.roleIdsThatCanBeUsedThisDecoration ?? [];
		if (ids.length === 0) {
			setRoles([]);
			return undefined;
		}
		let cancelled = false;
		void Promise.all(
			ids.map((roleId) => pakkiApi<Misskey.entities.Role>('admin/roles/show', { roleId }).catch(() => null)),
		).then((resolved) => {
			if (!cancelled) {
				setRoles(resolved.filter((r): r is Misskey.entities.Role => r != null));
			}
		});
		return () => {
			cancelled = true;
		};
	}, [avatarDecoration]);

	const addRole = async () => {
		const allRoles = await pakkiApi<Misskey.entities.Role[]>('admin/roles/list', {});
		const currentIds = new Set(roles.map((r) => r.id));
		const options = allRoles
			.filter((r) => r.isPublic && !currentIds.has(r.id))
			.map((r) => ({ label: r.name, value: r.id }));

		const { canceled, result: roleId } = await pakkiSelectDialog({
			items: options,
		});
		if (canceled || roleId == null) return;
		const matched = allRoles.find((r) => r.id === roleId);
		if (matched) {
			setRoles((prev) => [...prev, matched]);
		}
	};

	const removeRole = (roleId: string) => {
		setRoles((prev) => prev.filter((r) => r.id !== roleId));
	};

	const handleDone = async () => {
		if (saving) return;
		const params = {
			url,
			name,
			description,
			category,
			roleIdsThatCanBeUsedThisDecoration: roles.map((r) => r.id),
		};

		setSaving(true);
		try {
			if (avatarDecoration) {
				await pakkiApiWithDialog('admin/avatar-decorations/update', {
					id: avatarDecoration.id,
					...params,
				});
				onDone({
					updated: {
						...avatarDecoration,
						...params,
					},
				});
			} else {
				const created = await pakkiApiWithDialog<AvatarDecorationItem>('admin/avatar-decorations/create', params);
				onDone({ created });
			}
			modalRef.current?.close();
		} catch {
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async () => {
		if (!avatarDecoration || saving) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: name }),
		});
		if (canceled) return;

		setSaving(true);
		try {
			await pakkiApi('admin/avatar-decorations/delete', { id: avatarDecoration.id });
			onDone({ deleted: true });
			modalRef.current?.close();
		} catch {
		} finally {
			setSaving(false);
		}
	};

	const closeModal = () => modalRef.current?.close();
	const decorations = url !== '' ? [{ url }] : [];

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 400,
		height: 500,
		onClose: closeModal,
		onEsc: closeModal,
		onClick: closeModal,
		onClosed,
		header: avatarDecoration ? avatarDecoration.name : pakkiI18n.ts._pakki.adminDecoration,
		footer: h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				dataTestId: 'deco-edit-submit',
				onClick: () => {
					void handleDone();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', avatarDecoration ? pakkiI18n.ts.update : pakkiI18n.ts.create),
		),
	},
	h('div', { className: styles.dialogContent, 'data-pakki-avatar-deco-dialog': avatarDecoration?.id ?? 'new' },
		h('div', { className: '_gaps_m' },
			h('div', { className: styles.decoPreviewGrid },
				h('div', { className: cx(styles.decoPreviewCell, styles.decoPreviewLight) },
					h(PakkiAvatar, {
						className: styles.decoPreviewAvatar,
						user: previewUser,
						decorations,
						forceShowDecoration: true,
					}),
				),
				h('div', { className: cx(styles.decoPreviewCell, styles.decoPreviewDark) },
					h(PakkiAvatar, {
						className: styles.decoPreviewAvatar,
						user: previewUser,
						decorations,
						forceShowDecoration: true,
					}),
				),
			),
			h(PakkiInput, {
				value: name,
				label: pakkiI18n.ts.name,
				onChange: (v) => setName(String(v ?? '')),
			}),
			h(PakkiInput, {
				value: url,
				label: pakkiI18n.ts.imageUrl,
				onChange: (v) => setUrl(String(v ?? '')),
			}),
			h(PakkiInput, {
				value: category,
				datalist: [...categories],
				label: pakkiI18n.ts.category,
				onChange: (v) => setCategory(String(v ?? '')),
			}),
			h(PakkiTextarea, {
				value: description,
				label: pakkiI18n.ts.description,
				onChange: (v) => setDescription(String(v ?? '')),
			}),
			h(PakkiFolder, {
				label: pakkiI18n.ts.availableRoles,
				suffix: roles.length === 0 ? pakkiI18n.ts.all : String(roles.length),
			},
			h('div', { className: '_gaps' },
				h(PakkiButton, {
					rounded: true,
					onClick: () => {
						void addRole();
					},
				}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
				roles.map((role) => h('div', { key: role.id, className: styles.dialogRoleRow },
					h(PakkiRolePreview, {
						className: styles.dialogRolePreview,
						role,
						forModeration: true,
						detailed: false,
					}),
					role.target === 'manual'
						? h('button', {
							type: 'button',
							className: cx('_button', styles.dialogRoleRemoveBtn),
							'aria-label': pakkiI18n.ts.remove,
							onClick: () => removeRole(role.id),
						}, h('i', { className: 'ti ti-x', 'aria-hidden': true }))
						: h('button', {
							type: 'button',
							className: cx('_button', styles.dialogRoleRemoveBtn),
							disabled: true,
						}, h('i', { className: 'ti ti-ban', 'aria-hidden': true })),
				)),
			),
			),
			avatarDecoration && h(PakkiButton, {
				danger: true,
				dataTestId: 'deco-edit-delete',
				onClick: () => {
					void handleDelete();
				},
			}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
		),
	),
	);
}

export function showPakkiAvatarDecorationEditDialog(opts: {
	avatarDecoration?: AvatarDecorationItem;
	categories?: readonly string[];
} = {}): Promise<PakkiAvatarDecorationEditResult> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (res: PakkiAvatarDecorationEditResult) => {
			if (settled) return;
			settled = true;
			resolve(res);
		};
		mountPakkiOverlay((dispose) => h(PakkiAvatarDecorationEditDialog, {
			avatarDecoration: opts.avatarDecoration,
			categories: opts.categories,
			onDone: finish,
			onClosed: () => {
				finish({});
				dispose();
			},
		}));
	});
}
