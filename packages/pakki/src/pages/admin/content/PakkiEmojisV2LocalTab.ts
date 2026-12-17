/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { selectFile } from '../../../drive/drive-launchers.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import {
	mountPakkiOverlay,
	pakkiAlert,
	pakkiConfirm,
	pakkiPopupMenu,
	pakkiPromiseDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { deepCloneJson, deepEqualJson } from '../shared/admin-format.js';
import { hasPakkiGridViolations, PakkiDataGrid } from '../shared/PakkiDataGrid.js';
import { PakkiPagingButtons } from '../shared/PakkiPagingButtons.js';
import { pakkiSelectRoles } from '../shared/PakkiRoleSelectDialog.js';
import { PakkiSortOrderEditor } from '../shared/PakkiSortOrderEditor.js';
import {
	GRID_SORT_ORDER_KEYS,
	copyGridRowsToClipboard,
	emptyStrToEmptyArray,
	emptyStrToNull,
	emptyStrToUndefined,
	showPakkiEmojiLogsDialog,
} from './emojis-v2-helpers.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiGridColumn } from '../shared/PakkiDataGrid.js';
import type { RequestLogItem, RoleRefItem } from './emojis-v2-helpers.js';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type * as Misskey from 'misskey-js';

export type EmojiSearchQuery = {
	name: string;
	category: string;
	aliases: string;
	type: string;
	license: string;
	updatedAtFrom: string;
	updatedAtTo: string;
	sensitive: string | null;
	localOnly: string | null;
	roles: RoleRefItem[];
	sortOrders: string[];
	limit: number;
};

type LocalEmojiGridItem = {
	checked: boolean;
	id: string;
	url: string;
	name: string;
	host: string;
	category: string;
	aliases: string;
	license: string;
	isSensitive: boolean;
	localOnly: boolean;
	roleIdsThatCanBeUsedThisEmojiAsReaction: RoleRefItem[];
	fileId?: string;
	updatedAt: string | null;
	publicUrl: string;
	originalUrl: string;
	type: string | null;
};

function createEmptySearchQuery(limit = 100): EmojiSearchQuery {
	return {
		name: '',
		category: '',
		aliases: '',
		type: '',
		license: '',
		updatedAtFrom: '',
		updatedAtTo: '',
		sensitive: null,
		localOnly: null,
		roles: [],
		sortOrders: [],
		limit,
	};
}

function parseStrictTriBool(val: string | null): boolean | undefined {
	if (val === 'true') return true;
	if (val === 'false') return false;
	return undefined;
}

function buildListQueryPayload(q: EmojiSearchQuery): NonNullable<Misskey.entities.V2AdminEmojiListRequest['query']> {
	return {
		name: emptyStrToUndefined(q.name),
		type: emptyStrToUndefined(q.type),
		aliases: emptyStrToUndefined(q.aliases),
		category: emptyStrToUndefined(q.category),
		license: emptyStrToUndefined(q.license),
		isSensitive: parseStrictTriBool(q.sensitive),
		localOnly: parseStrictTriBool(q.localOnly),
		updatedAtFrom: emptyStrToUndefined(q.updatedAtFrom),
		updatedAtTo: emptyStrToUndefined(q.updatedAtTo),
		roleIds: q.roles.map((r) => r.id),
		hostType: 'local',
	};
}

function PakkiEmojisV2SearchDialog({
	initialQuery,
	onApply,
	onClosed,
}: {
	initialQuery: EmojiSearchQuery;
	onApply: (nextQuery: EmojiSearchQuery) => void;
	onClosed: () => void;
}) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const [draft, setDraft] = useState<EmojiSearchQuery>(() => deepCloneJson(initialQuery));

	const rolesText = useMemo(
		() => draft.roles.map((it) => it.name).join(','),
		[draft.roles],
	);

	const triBoolItems = useMemo(() => [
		{ label: '-', value: null },
		{ label: pakkiI18n.ts.yes, value: 'true' },
		{ label: pakkiI18n.ts.no, value: 'false' },
	], []);

	const handleEditRoles = async () => {
		const res = await pakkiSelectRoles({
			initialRoleIds: draft.roles.map((it) => it.id),
			title: pakkiI18n.ts._customEmojisManager._local._list.dialogSelectRoleTitle,
			publicOnly: true,
		});
		if (res.canceled) return;
		setDraft((prev) => ({
			...prev,
			roles: res.selected.map((r) => ({ id: r.id, name: r.name })),
		}));
	};

	const closeModal = () => modalRef.current?.close();

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 420,
		height: 540,
		onClose: closeModal,
		onEsc: closeModal,
		onClick: closeModal,
		onClosed,
		header: [
			h('i', { key: 'i', className: 'ti ti-search', style: { marginRight: '0.5em' }, 'aria-hidden': true }),
			pakkiI18n.ts.search,
		],
		footer: h('div', { className: styles.buttonRow },
			h(PakkiButton, {
				primary: true,
				dataTestId: 'emojis-v2-search-apply',
				onClick: () => {
					onApply(draft);
					closeModal();
				},
			}, pakkiI18n.ts.search),
			h(PakkiButton, {
				dataTestId: 'emojis-v2-search-reset',
				onClick: () => {
					setDraft(createEmptySearchQuery(draft.limit));
				},
			}, pakkiI18n.ts.reset),
		),
	},
	h('div', { className: styles.dialogContent, 'data-pakki-emojis-v2-search': 'true' },
		h('div', { className: '_gaps' },
			h('div', { className: '_gaps_s' },
				h(PakkiInput, {
					value: draft.name,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.name,
					onChange: (v) => setDraft((p) => ({ ...p, name: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: draft.category,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.category,
					onChange: (v) => setDraft((p) => ({ ...p, category: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: draft.aliases,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.tags,
					onChange: (v) => setDraft((p) => ({ ...p, aliases: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: draft.type,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.type,
					onChange: (v) => setDraft((p) => ({ ...p, type: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: draft.license,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.license,
					onChange: (v) => setDraft((p) => ({ ...p, license: String(v ?? '') })),
				}),
				h(PakkiSelect, {
					value: draft.sensitive,
					items: triBoolItems,
					label: pakkiI18n.ts.sensitive,
					onChange: (v) => setDraft((p) => ({ ...p, sensitive: v == null ? null : String(v) })),
				}),
				h(PakkiSelect, {
					value: draft.localOnly,
					items: triBoolItems,
					label: pakkiI18n.ts.localOnly,
					onChange: (v) => setDraft((p) => ({ ...p, localOnly: v == null ? null : String(v) })),
				}),
				h(PakkiInput, {
					value: draft.updatedAtFrom,
					type: 'date',
					autocapitalize: 'off',
					label: pakkiI18n.ts._pakki.adminUpdatedFrom,
					onChange: (v) => setDraft((p) => ({ ...p, updatedAtFrom: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: draft.updatedAtTo,
					type: 'date',
					autocapitalize: 'off',
					label: pakkiI18n.ts._pakki.adminUpdatedTo,
					onChange: (v) => setDraft((p) => ({ ...p, updatedAtTo: String(v ?? '') })),
				}),
				h('div', {
					role: 'button',
					tabIndex: 0,
					onClick: () => {
						void handleEditRoles();
					},
					onKeyDown: (ev) => {
						if (ev.key === 'Enter' || ev.key === ' ') {
							ev.preventDefault();
							void handleEditRoles();
						}
					},
				},
				h(PakkiInput, {
					value: rolesText,
					readonly: true,
					autocapitalize: 'off',
					label: pakkiI18n.ts.role,
					suffix: h('i', { className: 'ti ti-pencil', 'aria-hidden': true }),
				}),
				),
			),
			h(PakkiFolder, {
				icon: h('i', { className: 'ti ti-arrows-sort', 'aria-hidden': true }),
				label: pakkiI18n.ts._customEmojisManager._gridCommon.sortOrder,
				spacerMin: 8,
				spacerMax: 8,
			},
			h(PakkiSortOrderEditor, {
				keys: GRID_SORT_ORDER_KEYS,
				value: draft.sortOrders,
				onChange: (orders) => setDraft((p) => ({ ...p, sortOrders: orders })),
			}),
			),
		),
	),
	);
}

export function PakkiEmojisV2LocalTab() {
	const [loading, setLoading] = useState(true);
	const [allPages, setAllPages] = useState(1);
	const [currentPage, setCurrentPage] = useState(1);
	const [searchQuery, setSearchQuery] = useState<EmojiSearchQuery>(() => createEmptySearchQuery(100));
	const [requestLogs, setRequestLogs] = useState<RequestLogItem[]>([]);
	const [gridItems, setGridItems] = useState<LocalEmojiGridItem[]>([]);
	const [originGridItems, setOriginGridItems] = useState<LocalEmojiGridItem[]>([]);

	const prevSerializedQueryRef = useRef<string | undefined>(undefined);
	const gridItemsRef = useRef(gridItems);
	gridItemsRef.current = gridItems;

	const refreshCustomEmojis = useCallback(async (
		targetPage: number,
		nextQuery: EmojiSearchQuery = searchQuery,
	) => {
		setLoading(true);
		const queryPayload = buildListQueryPayload(nextQuery);
		const serialized = JSON.stringify(queryPayload);
		const resolvedPage = (prevSerializedQueryRef.current !== undefined && serialized !== prevSerializedQueryRef.current)
			? 1
			: targetPage;

		try {
			const res = await pakkiApi<Misskey.entities.V2AdminEmojiListResponse>('v2/admin/emoji/list', {
				query: queryPayload,
				limit: nextQuery.limit,
				page: resolvedPage,
				sortKeys: nextQuery.sortOrders as Misskey.entities.V2AdminEmojiListRequest['sortKeys'],
			});
			const rows: LocalEmojiGridItem[] = (res?.emojis ?? []).map((it) => ({
				checked: false,
				id: it.id,
				fileId: undefined,
				url: it.publicUrl,
				name: it.name,
				host: it.host ?? '',
				category: it.category ?? '',
				aliases: it.aliases.join(' '),
				license: it.license ?? '',
				isSensitive: it.isSensitive,
				localOnly: it.localOnly,
				roleIdsThatCanBeUsedThisEmojiAsReaction: it.roleIdsThatCanBeUsedThisEmojiAsReaction,
				updatedAt: it.updatedAt,
				publicUrl: it.publicUrl,
				originalUrl: it.originalUrl,
				type: it.type,
			}));
			prevSerializedQueryRef.current = serialized;
			setCurrentPage(resolvedPage);
			setAllPages(Math.max(1, res?.allPages ?? 1));
			setGridItems(rows);
			setOriginGridItems(deepCloneJson(rows));
		} catch {
			setGridItems([]);
			setOriginGridItems([]);
		} finally {
			setLoading(false);
		}
	}, [searchQuery]);

	useEffect(() => {
		void refreshCustomEmojis(1, searchQuery);
	}, []);

	const columns = useMemo<readonly PakkiGridColumn<LocalEmojiGridItem>[]>(() => [
		{ key: 'checked', title: pakkiI18n.ts.delete, type: 'boolean', editable: true, width: '44px' },
		{
			key: 'url',
			title: pakkiI18n.ts.icon,
			type: 'image',
			editable: true,
			required: true,
			onCustomClick: async (rowIndex, _row, _col, anchorElement) => {
				const picked = await selectFile({ anchorElement, multiple: false });
				if (!picked) return;
				setGridItems((prev) => prev.map((row, idx) => (
					idx === rowIndex ? { ...row, url: picked.url, fileId: picked.id } : row
				)));
			},
		},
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
		{ key: 'updatedAt', title: pakkiI18n.ts.updatedAt, type: 'string', editable: false },
		{ key: 'publicUrl', title: pakkiI18n.ts._pakki.adminPublicUrl, type: 'string', editable: false, width: '180px' },
		{ key: 'originalUrl', title: pakkiI18n.ts._pakki.adminOriginalUrl, type: 'string', editable: false, width: '180px' },
	], []);

	const hasViolations = useMemo(
		() => hasPakkiGridViolations(columns, gridItems),
		[columns, gridItems],
	);

	const updatedItemsCount = useMemo(
		() => gridItems.filter((it, idx) => !it.checked && !deepEqualJson(it, originGridItems[idx])).length,
		[gridItems, originGridItems],
	);

	const deleteItemsCount = useMemo(
		() => gridItems.filter((it) => it.checked).length,
		[gridItems],
	);

	const handleUpdate = async () => {
		const updatedItems = gridItems.filter((it, idx) => !it.checked && !deepEqualJson(it, originGridItems[idx]));
		if (updatedItems.length === 0) {
			await pakkiAlert({
				type: 'info',
				text: pakkiI18n.ts._customEmojisManager._local._list.alertUpdateEmojisNothingDescription,
			});
			return;
		}
		const { canceled } = await pakkiConfirm({
			type: 'info',
			text: pakkiI18n.tsx._customEmojisManager._local._list.confirmUpdateEmojisDescription({ count: updatedItems.length }),
		});
		if (canceled) return;

		const results = await pakkiPromiseDialog(
			Promise.all(
				updatedItems.map((item) => pakkiApi('admin/emoji/update', {
					id: item.id,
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

		await refreshCustomEmojis(currentPage, searchQuery);
	};

	const handleDelete = async () => {
		const deleteItems = gridItems.filter((it) => it.checked);
		if (deleteItems.length === 0) {
			await pakkiAlert({
				type: 'info',
				text: pakkiI18n.ts._customEmojisManager._local._list.alertDeleteEmojisNothingDescription,
			});
			return;
		}
		const { canceled } = await pakkiConfirm({
			type: 'info',
			text: pakkiI18n.tsx._customEmojisManager._local._list.confirmDeleteEmojisDescription({ count: deleteItems.length }),
		});
		if (canceled) return;

		await pakkiPromiseDialog(
			pakkiApi('admin/emoji/delete-bulk', { ids: deleteItems.map((it) => it.id) }),
		);
		await refreshCustomEmojis(currentPage, searchQuery);
	};

	const handleReset = async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.resetAreYouSure,
			text: pakkiI18n.ts._customEmojisManager._local._list.confirmResetDescription,
		});
		if (canceled) return;
		setGridItems(deepCloneJson(originGridItems));
	};

	const handlePageChanged = async (pageNumber: number) => {
		if (updatedItemsCount > 0) {
			const { canceled } = await pakkiConfirm({
				type: 'warning',
				title: pakkiI18n.ts._customEmojisManager._local._list.confirmMovePage,
				text: pakkiI18n.ts._customEmojisManager._local._list.confirmMovePageDesciption,
			});
			if (canceled) return;
		}
		await refreshCustomEmojis(pageNumber, searchQuery);
	};

	const openSearchDialog = () => {
		mountPakkiOverlay((dispose) => h(PakkiEmojisV2SearchDialog, {
			initialQuery: searchQuery,
			onApply: (nextQuery) => {
				setSearchQuery(nextQuery);
				void refreshCustomEmojis(currentPage, nextQuery);
			},
			onClosed: dispose,
		}));
	};

	const openLimitMenu = (anchor: HTMLElement | null) => {
		const changeSearchLimit = async (to: number) => {
			if (updatedItemsCount > 0) {
				const { canceled } = await pakkiConfirm({
					type: 'warning',
					title: pakkiI18n.ts._customEmojisManager._local._list.confirmChangeView,
					text: pakkiI18n.ts._customEmojisManager._local._list.confirmMovePageDesciption,
				});
				if (canceled) return;
			}
			const nextQuery = { ...searchQuery, limit: to };
			setSearchQuery(nextQuery);
			await refreshCustomEmojis(1, nextQuery);
		};

		void pakkiPopupMenu([25, 50, 100].map((val) => ({
			type: 'radioOption' as const,
			text: String(val),
			active: searchQuery.limit === val,
			action: () => {
				void changeSearchLimit(val);
			},
		})), anchor);
	};

	const markRowsForDelete = (startRow: number, endRow: number) => {
		const minR = Math.min(startRow, endRow);
		const maxR = Math.max(startRow, endRow);
		setGridItems((prev) => prev.map((row, idx) => (
			idx >= minR && idx <= maxR ? { ...row, checked: true } : row
		)));
	};

	return h('div', { className: styles.v2TabRoot, 'data-pakki-emojis-v2-tab': 'local' },
		h('div', { className: styles.v2Toolbar },
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					small: true,
					rounded: true,
					dataTestId: 'emojis-v2-search-btn',
					onClick: openSearchDialog,
				}, h('i', { className: 'ti ti-search', 'aria-hidden': true }), ' ', pakkiI18n.ts.search),
				h(PakkiButton, {
					small: true,
					rounded: true,
					dataTestId: 'emojis-v2-limit-btn',
					onClick: (ev) => openLimitMenu(ev.currentTarget),
				}, h('i', { className: 'ti ti-list-numbers', 'aria-hidden': true }), ` ${pakkiI18n.ts._customEmojisManager._gridCommon.searchLimit} (${searchQuery.limit})`),
				h(PakkiButton, {
					small: true,
					rounded: true,
					dataTestId: 'emojis-v2-logs-btn',
					onClick: () => showPakkiEmojiLogsDialog(requestLogs),
				}, h('i', { className: 'ti ti-notes', 'aria-hidden': true }), ' ', pakkiI18n.ts._customEmojisManager._gridCommon.registrationLogs),
			),
		),
		loading
			? h(PakkiLoading)
			: gridItems.length === 0
				? h('div', { className: styles.v2EmptyMsg }, pakkiI18n.ts._customEmojisManager._local._list.emojisNothing)
				: [
					h('div', { key: 'grid', className: styles.v2GridWrap },
						h(PakkiDataGrid<LocalEmojiGridItem>, {
							columns,
							rows: gridItems,
							initialRows: originGridItems,
							rowKey: (row) => row.id,
							onChangeRows: setGridItems,
							onDeleteKey: (range) => markRowsForDelete(range.startRow, range.endRow),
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
									text: pakkiI18n.ts._customEmojisManager._local._list.markAsDeleteTargetRows,
									icon: 'ti ti-trash',
									action: () => markRowsForDelete(rowIndex, rowIndex),
								},
							],
							getCellContextMenu: (_rowIndex, colKey, _row, range) => [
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
									action: () => {
										const minR = Math.min(range.startRow, range.endRow);
										const maxR = Math.max(range.startRow, range.endRow);
										setGridItems((prev) => prev.map((item, idx) => {
											if (idx < minR || idx > maxR) return item;
											if (colKey === 'roleIdsThatCanBeUsedThisEmojiAsReaction') {
												return { ...item, roleIdsThatCanBeUsedThisEmojiAsReaction: [] };
											}
											if (colKey === 'checked' || colKey === 'isSensitive' || colKey === 'localOnly') {
												return { ...item, [colKey]: false };
											}
											return { ...item, [colKey]: '' };
										}));
									},
								},
								{
									type: 'button',
									text: pakkiI18n.ts._customEmojisManager._local._list.markAsDeleteTargetRanges,
									icon: 'ti ti-trash',
									action: () => markRowsForDelete(range.startRow, range.endRow),
								},
							],
						}),
					),
					h('div', { key: 'footer', className: styles.v2Footer },
						h(PakkiButton, {
							danger: true,
							dataTestId: 'emojis-v2-delete-btn',
							onClick: () => {
								void handleDelete();
							},
						}, `${pakkiI18n.ts.delete} (${deleteItemsCount})`),
						h(PakkiPagingButtons, {
							currentPage,
							totalPages: allPages,
							buttonCount: 5,
							onChangePage: (p) => {
								void handlePageChanged(p);
							},
						}),
						h('div', { className: styles.buttonRow },
							h(PakkiButton, {
								primary: true,
								disabled: hasViolations,
								dataTestId: 'emojis-v2-update-btn',
								onClick: () => {
									void handleUpdate();
								},
							}, `${pakkiI18n.ts.update} (${updatedItemsCount})`),
							h(PakkiButton, {
								dataTestId: 'emojis-v2-reset-btn',
								onClick: () => {
									void handleReset();
								},
							}, pakkiI18n.ts.reset),
						),
					),
				],
	);
}
