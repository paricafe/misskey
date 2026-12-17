/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../../core/settings-context.js';
import { chooseDriveFile, chooseFileFromPcAndUpload } from '../../../drive/drive-launchers.js';
import {
	pakkiAlert,
	pakkiConfirm,
	pakkiPromiseDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { genAdminLocalId } from '../shared/admin-format.js';
import { hasPakkiGridViolations, PakkiDataGrid } from '../shared/PakkiDataGrid.js';
import { pakkiSelectRoles } from '../shared/PakkiRoleSelectDialog.js';
import {
	PakkiEmojiLogsView,
	copyGridRowsToClipboard,
	emptyStrToEmptyArray,
	emptyStrToNull,
} from './emojis-v2-helpers.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiGridColumn } from '../shared/PakkiDataGrid.js';
import type { RequestLogItem, RoleRefItem } from './emojis-v2-helpers.js';
import type * as Misskey from 'misskey-js';

const MAXIMUM_EMOJI_REGISTER_COUNT = 100;

type FolderItem = {
	id?: string;
	name: string;
};

type RegisterGridItem = {
	localKey: string;
	fileId: string;
	url: string;
	name: string;
	host: string;
	category: string;
	aliases: string;
	license: string;
	isSensitive: boolean;
	localOnly: boolean;
	roleIdsThatCanBeUsedThisEmojiAsReaction: RoleRefItem[];
	type: string | null;
};

function fromDriveFile(it: Misskey.entities.DriveFile): RegisterGridItem {
	return {
		localKey: genAdminLocalId(),
		fileId: it.id,
		url: it.url,
		name: it.name.replace(/(\.[a-zA-Z0-9]+)+$/, '').replaceAll('-', '_').replaceAll(' ', '_'),
		host: '',
		category: '',
		aliases: '',
		license: '',
		isSensitive: it.isSensitive,
		localOnly: false,
		roleIdsThatCanBeUsedThisEmojiAsReaction: [],
		type: it.type,
	};
}

export function PakkiEmojisV2RegisterTab() {
	const settingsBridge = useOptionalPakkiSettingsBridge();
	const [uploadFolders, setUploadFolders] = useState<FolderItem[]>([{ name: '-' }]);
	const [selectedFolderId, setSelectedFolderId] = useState<string>(() => (
		settingsBridge?.prefs.get<string | null>('uploadFolder') ?? ''
	));
	const [directoryToCategory, setDirectoryToCategory] = useState(false);
	const [gridItems, setGridItems] = useState<RegisterGridItem[]>([]);
	const [requestLogs, setRequestLogs] = useState<RequestLogItem[]>([]);

	const gridItemsRef = useRef(gridItems);
	gridItemsRef.current = gridItems;

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<Misskey.entities.DriveFolder[]>('drive/folders', {})
			.then((res) => {
				if (cancelled) return;
				const list = Array.isArray(res) ? res : [];
				setUploadFolders([{ name: '-' }, ...list]);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, []);

	const folderItems = useMemo(
		() => uploadFolders.map((folder) => ({ label: folder.name, value: folder.id ?? '' })),
		[uploadFolders],
	);

	const columns = useMemo<readonly PakkiGridColumn<RegisterGridItem>[]>(() => [
		{ key: 'url', title: pakkiI18n.ts.icon, type: 'image', editable: false, required: true },
		{
			key: 'name',
			title: pakkiI18n.ts.name,
			type: 'string',
			editable: true,
			required: true,
			unique: true,
			regex: /^[a-zA-Z0-9_]+$/,
			width: '140px',
		},
		{ key: 'category', title: pakkiI18n.ts.category, type: 'string', editable: true, width: '140px' },
		{ key: 'aliases', title: pakkiI18n.ts.tags, type: 'string', editable: true, width: '140px' },
		{ key: 'license', title: pakkiI18n.ts.license, type: 'string', editable: true, width: '140px' },
		{ key: 'isSensitive', title: pakkiI18n.ts.sensitive, type: 'boolean', editable: true, width: '90px' },
		{ key: 'localOnly', title: pakkiI18n.ts.localOnly, type: 'boolean', editable: true, width: '90px' },
		{
			key: 'roleIdsThatCanBeUsedThisEmojiAsReaction',
			title: pakkiI18n.ts.role,
			type: 'custom',
			editable: true,
			width: '140px',
			formatDisplay: (val) => (
				Array.isArray(val) ? (val as RoleRefItem[]).map((r) => r.name).join(',') : ''
			),
			onCustomClick: async (rowIndex, row) => {
				const res = await pakkiSelectRoles({
					initialRoleIds: row.roleIdsThatCanBeUsedThisEmojiAsReaction.map((r) => r.id),
					title: pakkiI18n.ts.rolesThatCanBeUsedThisEmojiAsReaction,
					publicOnly: true,
				});
				if (res.canceled) return;
				const nextRoles = res.selected.map((r) => ({ id: r.id, name: r.name }));
				setGridItems((prev) => prev.map((item, idx) => (
					idx === rowIndex ? { ...item, roleIdsThatCanBeUsedThisEmojiAsReaction: nextRoles } : item
				)));
			},
		},
		{ key: 'type', title: pakkiI18n.ts.type, type: 'string', editable: false, width: '90px' },
	], []);

	const hasViolations = useMemo(
		() => hasPakkiGridViolations(columns, gridItems),
		[columns, gridItems],
	);

	const removeRowRange = (startRow: number, endRow: number) => {
		const minR = Math.min(startRow, endRow);
		const maxR = Math.max(startRow, endRow);
		setGridItems((prev) => prev.filter((_, idx) => idx < minR || idx > maxR));
	};

	const handleUploadClick = async () => {
		const files = await chooseFileFromPcAndUpload({
			multiple: true,
			folderId: selectedFolderId || null,
		});
		if (files.length === 0) return;
		setGridItems((prev) => [...prev, ...files.map(fromDriveFile)]);
	};

	const handleDriveClick = async () => {
		const files = await chooseDriveFile({ multiple: true });
		if (files.length === 0) return;
		setGridItems((prev) => [...prev, ...files.map(fromDriveFile)]);
	};

	const handleRegister = async () => {
		const { canceled } = await pakkiConfirm({
			type: 'info',
			text: pakkiI18n.tsx._customEmojisManager._local._register.confirmRegisterEmojisDescription({
				count: MAXIMUM_EMOJI_REGISTER_COUNT,
			}),
		});
		if (canceled) return;

		const batch = gridItems.slice(0, MAXIMUM_EMOJI_REGISTER_COUNT);
		const results = await pakkiPromiseDialog(
			Promise.all(
				batch.map((item) => pakkiApi('admin/emoji/add', {
					name: item.name,
					category: emptyStrToNull(item.category),
					aliases: emptyStrToEmptyArray(item.aliases),
					license: emptyStrToNull(item.license),
					isSensitive: item.isSensitive,
					localOnly: item.localOnly,
					roleIdsThatCanBeUsedThisEmojiAsReaction: item.roleIdsThatCanBeUsedThisEmojiAsReaction.map((r) => r.id),
					fileId: item.fileId,
				}).then(
					() => ({ item, success: true as const, err: undefined }),
					(err: unknown) => ({ item, success: false as const, err }),
				)),
			),
		);

		const failed = results.filter((r) => !r.success);
		if (failed.length > 0) {
			await pakkiAlert({
				type: 'error',
				title: pakkiI18n.ts.somethingHappened,
				text: pakkiI18n.ts._customEmojisManager._gridCommon.alertEmojisRegisterFailedDescription,
			});
		}

		setRequestLogs(results.map((r) => ({
			failed: !r.success,
			url: r.item.url,
			name: r.item.name,
			error: r.err !== undefined ? JSON.stringify(r.err) : undefined,
		})));

		const succeededKeys = new Set(results.filter((r) => r.success).map((r) => r.item.localKey));
		setGridItems((prev) => prev.filter((item) => !succeededKeys.has(item.localKey)));
	};

	const handleClear = async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts._customEmojisManager._local._register.confirmClearEmojisDescription,
		});
		if (!canceled) {
			setGridItems([]);
		}
	};

	return h('div', { className: styles.v2TabRoot, 'data-pakki-emojis-v2-tab': 'register' },
		h(PakkiFolder, {
			icon: h('i', { className: 'ti ti-settings', 'aria-hidden': true }),
			label: pakkiI18n.ts._customEmojisManager._local._register.uploadSettingTitle,
			caption: pakkiI18n.ts._customEmojisManager._local._register.uploadSettingDescription,
		},
		h('div', { className: '_gaps' },
			h(PakkiSelect, {
				value: selectedFolderId,
				items: folderItems,
				label: pakkiI18n.ts.uploadFolder,
				onChange: (v) => setSelectedFolderId(String(v ?? '')),
			}),
			h(PakkiSwitch, {
				checked: directoryToCategory,
				label: pakkiI18n.ts._customEmojisManager._local._register.directoryToCategoryLabel,
				caption: pakkiI18n.ts._customEmojisManager._local._register.directoryToCategoryCaption,
				onChange: setDirectoryToCategory,
			}),
		),
		),
		h(PakkiFolder, {
			icon: h('i', { className: 'ti ti-notes', 'aria-hidden': true }),
			label: pakkiI18n.ts._customEmojisManager._gridCommon.registrationLogs,
			caption: pakkiI18n.ts._customEmojisManager._gridCommon.registrationLogsCaption,
		},
		h(PakkiEmojiLogsView, { logs: requestLogs }),
		),
		h('div', { className: styles.buttonRowCenter },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				dataTestId: 'emojis-v2-register-upload-btn',
				onClick: () => {
					void handleUploadClick();
				},
			}, pakkiI18n.ts.upload),
			h(PakkiButton, {
				primary: true,
				rounded: true,
				dataTestId: 'emojis-v2-register-drive-btn',
				onClick: () => {
					void handleDriveClick();
				},
			}, pakkiI18n.ts.fromDrive),
		),
		gridItems.length > 0 && [
			h('div', { key: 'grid', className: styles.v2GridWrap },
				h(PakkiDataGrid<RegisterGridItem>, {
					columns,
					rows: gridItems,
					rowKey: (row) => row.localKey,
					onChangeRows: setGridItems,
					onDeleteKey: (range) => removeRowRange(range.startRow, range.endRow),
					getRowContextMenu: (rowIndex) => [
						{
							type: 'button',
							text: pakkiI18n.ts._customEmojisManager._gridCommon.copySelectionRows,
							icon: 'ti ti-copy',
							action: () => {
								const row = gridItemsRef.current[rowIndex];
								if (row) copyGridRowsToClipboard([row]);
							},
						},
						{
							type: 'button',
							text: pakkiI18n.ts._customEmojisManager._gridCommon.deleteSelectionRows,
							icon: 'ti ti-trash',
							action: () => removeRowRange(rowIndex, rowIndex),
						},
					],
					getCellContextMenu: (_rowIndex, _colKey, _row, range) => [
						{
							type: 'button',
							text: pakkiI18n.ts._customEmojisManager._gridCommon.copySelectionRanges,
							icon: 'ti ti-copy',
							action: () => {
								const minR = Math.min(range.startRow, range.endRow);
								const maxR = Math.max(range.startRow, range.endRow);
								copyGridRowsToClipboard(gridItemsRef.current.slice(minR, maxR + 1));
							},
						},
						{
							type: 'button',
							text: pakkiI18n.ts._customEmojisManager._gridCommon.deleteSelectionRanges,
							icon: 'ti ti-trash',
							action: () => removeRowRange(range.startRow, range.endRow),
						},
					],
				}),
			),
			h('div', { key: 'footer', className: styles.v2Footer },
				h('div', { className: styles.buttonRow },
					h(PakkiButton, {
						primary: true,
						disabled: hasViolations,
						dataTestId: 'emojis-v2-register-submit-btn',
						onClick: () => {
							void handleRegister();
						},
					}, pakkiI18n.ts.registration),
					h(PakkiButton, {
						dataTestId: 'emojis-v2-register-clear-btn',
						onClick: () => {
							void handleClear();
						},
					}, pakkiI18n.ts.clear),
				),
			),
		],
	);
}
