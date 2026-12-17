/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { selectFile } from '../../../drive/drive-launchers.js';
import { buildPakkiCustomEmojiCatalog, usePakkiEmojiPickerRuntime } from '../../../emoji/emoji-catalog.js';
import { usePakkiMfmContext } from '../../../mfm/mfm-context.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import {
	mountPakkiOverlay,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiSelectDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiRolePreview } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { resolveProxiedEmojiUrl } from './emojis-v2-helpers.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiEmojiEditResult = {
	deleted?: boolean;
	updated?: Misskey.entities.EmojiDetailed;
	created?: Misskey.entities.EmojiDetailed;
};

export type PakkiEmojiEditDialogProps = {
	emoji?: Misskey.entities.EmojiDetailed;
	onDone: (res: PakkiEmojiEditResult) => void;
	onClosed: () => void;
};

export function PakkiEmojiEditDialog({
	emoji,
	onDone,
	onClosed,
}: PakkiEmojiEditDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const emojiRuntime = usePakkiEmojiPickerRuntime();

	const [name, setName] = useState(emoji ? emoji.name : '');
	const [category, setCategory] = useState(emoji?.category ?? '');
	const [aliases, setAliases] = useState(emoji ? emoji.aliases.join(' ') : '');
	const [license, setLicense] = useState(emoji?.license ?? '');
	const [isSensitive, setIsSensitive] = useState(emoji ? emoji.isSensitive : false);
	const [localOnly, setLocalOnly] = useState(emoji ? emoji.localOnly : false);
	const [roles, setRoles] = useState<Misskey.entities.Role[]>([]);
	const [file, setFile] = useState<Misskey.entities.DriveFile | undefined>(undefined);
	const [saving, setSaving] = useState(false);

	const categories = useMemo(
		() => buildPakkiCustomEmojiCatalog(emojiRuntime.customEmojis).customEmojiCategories.filter(
			(x): x is string => x != null,
		),
		[emojiRuntime.customEmojis],
	);

	useEffect(() => {
		const ids = emoji?.roleIdsThatCanBeUsedThisEmojiAsReaction ?? [];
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
	}, [emoji]);

	const imgUrl = file ? file.url : emoji ? emoji.url : null;

	const changeImage = async (ev: ReactMouseEvent<HTMLElement>) => {
		const picked = await selectFile({
			anchorElement: ev.currentTarget,
			multiple: false,
		});
		if (!picked) return;
		setFile(picked);
		const candidate = picked.name.replace(/\.(.+)$/, '');
		if (/^[a-z0-9_]+$/.test(candidate)) {
			setName(candidate);
		}
	};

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
			name,
			category: category === '' ? null : category,
			aliases: aliases.split(' ').filter((x) => x !== ''),
			license: license === '' ? null : license,
			isSensitive,
			localOnly,
			roleIdsThatCanBeUsedThisEmojiAsReaction: roles.map((r) => r.id),
			fileId: file ? file.id : undefined,
		};

		if (emoji) {
			setSaving(true);
			try {
				await pakkiApiWithDialog('admin/emoji/update', {
					id: emoji.id,
					...params,
				});
				const updated: Misskey.entities.EmojiDetailed = {
					id: emoji.id,
					aliases: params.aliases,
					name: params.name,
					category: params.category,
					host: emoji.host,
					url: file ? file.url : emoji.url,
					license: params.license,
					isSensitive: params.isSensitive,
					localOnly: params.localOnly,
					roleIdsThatCanBeUsedThisEmojiAsReaction: params.roleIdsThatCanBeUsedThisEmojiAsReaction,
				};
				onDone({ updated });
				modalRef.current?.close();
			} catch {
			} finally {
				setSaving(false);
			}
			return;
		}

		if (params.fileId == null) return;
		setSaving(true);
		try {
			const created = await pakkiApiWithDialog<Misskey.entities.EmojiDetailed>('admin/emoji/add', {
				...params,
				fileId: params.fileId,
			});
			onDone({ created });
			modalRef.current?.close();
		} catch {
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async () => {
		if (!emoji || saving) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: name }),
		});
		if (canceled) return;
		setSaving(true);
		try {
			await pakkiApi('admin/emoji/delete', { id: emoji.id });
			onDone({ deleted: true });
			modalRef.current?.close();
		} catch {
		} finally {
			setSaving(false);
		}
	};

	const closeModal = () => modalRef.current?.close();

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 400,
		height: 500,
		onClose: closeModal,
		onEsc: closeModal,
		onClick: closeModal,
		onClosed,
		header: emoji ? `:${emoji.name}:` : pakkiI18n.ts._pakki.adminEmoji,
		footer: h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: saving,
				dataTestId: 'emoji-edit-submit',
				onClick: () => {
					void handleDone();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', emoji ? pakkiI18n.ts.update : pakkiI18n.ts.create),
		),
	},
	h('div', { className: styles.dialogContent, 'data-pakki-emoji-edit-dialog': emoji?.id ?? 'new' },
		h('div', { className: '_gaps_m' },
			imgUrl != null && h('div', { className: styles.swatchRow },
				[styles.swatchDarkPure, styles.swatchDarkSoft, styles.swatchLightSoft, styles.swatchLightPure].map((bgCls, idx) => (
					h('div', { key: idx, className: cx(styles.swatchBox, bgCls) },
						h('img', { src: imgUrl, alt: name, className: styles.swatchImg }),
					)
				)),
			),
			h(PakkiButton, {
				rounded: true,
				style: { margin: '0 auto' },
				dataTestId: 'emoji-select-file',
				onClick: (ev) => {
					void changeImage(ev);
				},
			}, pakkiI18n.ts.selectFile),
			h(PakkiInput, {
				value: name,
				pattern: '[a-z0-9_]',
				autocapitalize: 'off',
				label: pakkiI18n.ts.name,
				onChange: (v) => setName(String(v ?? '')),
			}),
			h(PakkiInput, {
				value: category,
				datalist: categories,
				label: pakkiI18n.ts.category,
				onChange: (v) => setCategory(String(v ?? '')),
			}),
			h(PakkiInput, {
				value: aliases,
				autocapitalize: 'off',
				label: pakkiI18n.ts.tags,
				caption: [
					pakkiI18n.ts.theKeywordWhenSearchingForCustomEmoji,
					h('br', { key: 'br' }),
					pakkiI18n.ts.setMultipleBySeparatingWithSpace,
				],
				onChange: (v) => setAliases(String(v ?? '')),
			}),
			h(PakkiInput, {
				value: license,
				label: pakkiI18n.ts.license,
				onChange: (v) => setLicense(String(v ?? '')),
			}),
			h(PakkiFolder, {
				label: pakkiI18n.ts.rolesThatCanBeUsedThisEmojiAsReaction,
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
				h(PakkiInfo, null, pakkiI18n.ts.rolesThatCanBeUsedThisEmojiAsReactionEmptyDescription),
				h(PakkiInfo, { warn: true }, pakkiI18n.ts.rolesThatCanBeUsedThisEmojiAsReactionPublicRoleWarn),
			),
			),
			h(PakkiSwitch, {
				checked: isSensitive,
				label: pakkiI18n.ts.sensitive,
				onChange: setIsSensitive,
			}),
			h(PakkiSwitch, {
				checked: localOnly,
				label: pakkiI18n.ts.localOnly,
				onChange: setLocalOnly,
			}),
			emoji && h(PakkiButton, {
				danger: true,
				dataTestId: 'emoji-edit-delete',
				onClick: () => {
					void handleDelete();
				},
			}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
		),
	),
	);
}

export function showPakkiEmojiEditDialog(emoji?: Misskey.entities.EmojiDetailed): Promise<PakkiEmojiEditResult> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (res: PakkiEmojiEditResult) => {
			if (settled) return;
			settled = true;
			resolve(res);
		};
		mountPakkiOverlay((dispose) => h(PakkiEmojiEditDialog, {
			emoji,
			onDone: finish,
			onClosed: () => {
				finish({});
				dispose();
			},
		}));
	});
}

export type PakkiRemoteEmojiItem = {
	id: string;
	name: string;
	host: string;
	license: string | null;
	url: string;
};

export type PakkiRemoteEmojiEditDialogProps = {
	emoji: PakkiRemoteEmojiItem;
	onDone: () => void;
	onClosed: () => void;
};

export function PakkiRemoteEmojiEditDialog({
	emoji,
	onDone,
	onClosed,
}: PakkiRemoteEmojiEditDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const mfmCtx = usePakkiMfmContext();
	const { meta } = usePakkiInstanceMeta();
	const [importing, setImporting] = useState(false);

	const imgUrl = useMemo(
		() => resolveProxiedEmojiUrl(mfmCtx, meta, emoji.url),
		[emoji.url, meta, mfmCtx],
	);

	const handleImport = async () => {
		if (importing) return;
		setImporting(true);
		try {
			await pakkiApiWithDialog('admin/emoji/copy', { emojiId: emoji.id });
			onDone();
			modalRef.current?.close();
		} catch {
		} finally {
			setImporting(false);
		}
	};

	const closeModal = () => modalRef.current?.close();

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 400,
		height: 500,
		onClose: closeModal,
		onEsc: closeModal,
		onClick: closeModal,
		onClosed,
		header: `:${emoji.name}:`,
		footer: h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				wait: importing,
				dataTestId: 'remote-emoji-import-btn',
				onClick: () => {
					void handleImport();
				},
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.import),
		),
	},
	h('div', { className: styles.dialogContent, 'data-pakki-remote-emoji-dialog': emoji.id },
		h('div', { className: '_gaps_m' },
			imgUrl != null && h('div', { className: styles.swatchRow },
				[styles.swatchDarkPure, styles.swatchDarkSoft, styles.swatchLightSoft, styles.swatchLightPure].map((bgCls, idx) => (
					h('div', { key: idx, className: cx(styles.swatchBox, bgCls) },
						h('img', { src: imgUrl, alt: emoji.name, className: styles.swatchImg }),
					)
				)),
			),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.name,
				value: emoji.name,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.host,
				value: emoji.host,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.license,
				value: emoji.license ?? '',
			}),
		),
	),
	);
}

export function showPakkiRemoteEmojiEditDialog(emoji: PakkiRemoteEmojiItem): Promise<void> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			resolve();
		};
		mountPakkiOverlay((dispose) => h(PakkiRemoteEmojiEditDialog, {
			emoji,
			onDone: finish,
			onClosed: () => {
				finish();
				dispose();
			},
		}));
	});
}
