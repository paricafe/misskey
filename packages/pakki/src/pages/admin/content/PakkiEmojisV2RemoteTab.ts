/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiMfmContext } from '../../../mfm/mfm-context.js';
import {
	pakkiAlert,
	pakkiConfirm,
	pakkiPromiseDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiDataGrid } from '../shared/PakkiDataGrid.js';
import { PakkiPagingButtons } from '../shared/PakkiPagingButtons.js';
import { PakkiSortOrderEditor } from '../shared/PakkiSortOrderEditor.js';
import { showPakkiRemoteEmojiEditDialog } from './PakkiEmojiEditDialog.js';
import {
	GRID_SORT_ORDER_KEYS,
	PakkiEmojiLogsView,
	emptyStrToUndefined,
	resolveProxiedEmojiUrl,
} from './emojis-v2-helpers.js';
import styles from './pakki-admin-content.module.scss';
import type { RequestLogItem } from './emojis-v2-helpers.js';
import type { PakkiGridColumn } from '../shared/PakkiDataGrid.js';
import type * as Misskey from 'misskey-js';

type RemoteGridItem = {
	checked: boolean;
	id: string;
	url: string;
	name: string;
	host: string;
	license: string;
	uri: string;
	publicUrl: string;
};

type RemoteSearchCriteria = {
	name: string;
	host: string;
	license: string;
	uri: string;
	publicUrl: string;
	limit: number;
	sortOrders: string[];
};

const EMPTY_CRITERIA: RemoteSearchCriteria = {
	name: '',
	host: '',
	license: '',
	uri: '',
	publicUrl: '',
	limit: 100,
	sortOrders: [],
};

export function PakkiEmojisV2RemoteTab() {
	const mfmCtx = usePakkiMfmContext();
	const { meta } = usePakkiInstanceMeta();

	const [loading, setLoading] = useState(true);
	const [allPages, setAllPages] = useState(1);
	const [currentPage, setCurrentPage] = useState(1);
	const [criteria, setCriteria] = useState<RemoteSearchCriteria>(EMPTY_CRITERIA);
	const [customEmojis, setCustomEmojis] = useState<Misskey.entities.EmojiDetailedAdmin[]>([]);
	const [gridItems, setGridItems] = useState<RemoteGridItem[]>([]);
	const [requestLogs, setRequestLogs] = useState<RequestLogItem[]>([]);

	const prevSerializedQueryRef = useRef<string | undefined>(undefined);
	const gridItemsRef = useRef(gridItems);
	gridItemsRef.current = gridItems;
	const customEmojisRef = useRef(customEmojis);
	customEmojisRef.current = customEmojis;

	const refreshCustomEmojis = useCallback(async (
		targetPage: number,
		nextCriteria: RemoteSearchCriteria = criteria,
	) => {
		setLoading(true);
		const queryPayload: Misskey.entities.V2AdminEmojiListRequest['query'] = {
			name: emptyStrToUndefined(nextCriteria.name),
			host: emptyStrToUndefined(nextCriteria.host),
			license: emptyStrToUndefined(nextCriteria.license),
			uri: emptyStrToUndefined(nextCriteria.uri),
			publicUrl: emptyStrToUndefined(nextCriteria.publicUrl),
			hostType: 'remote',
		};
		const serialized = JSON.stringify(queryPayload);
		const resolvedPage = (prevSerializedQueryRef.current !== undefined && serialized !== prevSerializedQueryRef.current)
			? 1
			: targetPage;

		try {
			const res = await pakkiApi<Misskey.entities.V2AdminEmojiListResponse>('v2/admin/emoji/list', {
				limit: nextCriteria.limit,
				query: queryPayload,
				page: resolvedPage,
				sortKeys: nextCriteria.sortOrders as Misskey.entities.V2AdminEmojiListRequest['sortKeys'],
			});
			const list = res?.emojis ?? [];
			prevSerializedQueryRef.current = serialized;
			setCurrentPage(resolvedPage);
			setAllPages(Math.max(1, res?.allPages ?? 1));
			setCustomEmojis(list);
			setGridItems(list.map((it) => ({
				checked: false,
				id: it.id,
				url: resolveProxiedEmojiUrl(mfmCtx, meta, it.publicUrl),
				name: it.name,
				host: it.host ?? '',
				license: it.license ?? '',
				uri: it.uri ?? '',
				publicUrl: it.publicUrl,
			})));
		} catch {
			setCustomEmojis([]);
			setGridItems([]);
		} finally {
			setLoading(false);
		}
	}, [criteria, meta, mfmCtx]);

	useEffect(() => {
		void refreshCustomEmojis(1, criteria);
	}, []);

	const importEmojis = useCallback(async (targets: readonly RemoteGridItem[]) => {
		if (targets.length === 0) return;
		const { canceled } = await pakkiConfirm({
			type: 'info',
			title: pakkiI18n.ts._customEmojisManager._remote.confirmImportEmojisTitle,
			text: pakkiI18n.tsx._customEmojisManager._remote.confirmImportEmojisDescription({ count: targets.length }),
		});
		if (canceled) return;

		const results = await pakkiPromiseDialog(
			Promise.all(
				targets.map((item) => pakkiApi('admin/emoji/copy', { emojiId: item.id }).then(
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

		await refreshCustomEmojis(currentPage, criteria);
	}, [criteria, currentPage, refreshCustomEmojis]);

	const columns = useMemo<readonly PakkiGridColumn<RemoteGridItem>[]>(() => [
		{ key: 'checked', title: pakkiI18n.ts.import, type: 'boolean', editable: true, width: '44px' },
		{ key: 'url', title: pakkiI18n.ts.icon, type: 'image', editable: false },
		{ key: 'name', title: pakkiI18n.ts.name, type: 'string', editable: false },
		{ key: 'host', title: pakkiI18n.ts.host, type: 'string', editable: false },
		{ key: 'license', title: pakkiI18n.ts.license, type: 'string', editable: false, width: '200px' },
		{ key: 'uri', title: 'URI', type: 'string', editable: false },
		{ key: 'publicUrl', title: pakkiI18n.ts._pakki.adminPublicUrl, type: 'string', editable: false },
	], []);

	const checkedItemsCount = useMemo(
		() => gridItems.filter((it) => it.checked).length,
		[gridItems],
	);

	const triggerSearch = () => {
		void refreshCustomEmojis(currentPage, criteria);
	};

	const resetCriteria = () => {
		setCriteria((prev) => ({
			...EMPTY_CRITERIA,
			limit: prev.limit,
			sortOrders: prev.sortOrders,
		}));
	};

	return h('div', { className: styles.v2TabRoot, 'data-pakki-emojis-v2-tab': 'remote' },
		h(PakkiFolder, {
			icon: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
			label: pakkiI18n.ts._customEmojisManager._gridCommon.searchSettings,
			caption: pakkiI18n.ts._customEmojisManager._gridCommon.searchSettingCaption,
		},
		h('div', { className: '_gaps' },
			h('div', { className: styles.v2SearchGrid },
				h(PakkiInput, {
					value: criteria.name,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.name,
					onEnter: triggerSearch,
					onChange: (v) => setCriteria((p) => ({ ...p, name: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: criteria.host,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.host,
					onEnter: triggerSearch,
					onChange: (v) => setCriteria((p) => ({ ...p, host: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: criteria.license,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts.license,
					onEnter: triggerSearch,
					onChange: (v) => setCriteria((p) => ({ ...p, license: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: criteria.uri,
					type: 'search',
					autocapitalize: 'off',
					label: 'URI',
					onEnter: triggerSearch,
					onChange: (v) => setCriteria((p) => ({ ...p, uri: String(v ?? '') })),
				}),
				h(PakkiInput, {
					value: criteria.publicUrl,
					type: 'search',
					autocapitalize: 'off',
					label: pakkiI18n.ts._pakki.adminPublicUrl,
					onEnter: triggerSearch,
					onChange: (v) => setCriteria((p) => ({ ...p, publicUrl: String(v ?? '') })),
				}),
			),
			h('div', { className: styles.divider }),
			h(PakkiFolder, {
				icon: h('i', { className: 'ti ti-arrows-sort', 'aria-hidden': true }),
				label: pakkiI18n.ts._customEmojisManager._gridCommon.sortOrder,
				spacerMin: 8,
				spacerMax: 8,
			},
			h(PakkiSortOrderEditor, {
				keys: GRID_SORT_ORDER_KEYS,
				value: criteria.sortOrders,
				onChange: (orders) => setCriteria((p) => ({ ...p, sortOrders: orders })),
			}),
			),
			h(PakkiInput, {
				value: criteria.limit,
				type: 'number',
				max: 100,
				label: pakkiI18n.ts._customEmojisManager._gridCommon.searchLimit,
				onChange: (v) => {
					const n = Number(v);
					setCriteria((p) => ({ ...p, limit: Number.isFinite(n) && n > 0 ? Math.min(100, n) : 100 }));
				},
			}),
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					primary: true,
					dataTestId: 'emojis-v2-remote-search-btn',
					onClick: triggerSearch,
				}, pakkiI18n.ts.search),
				h(PakkiButton, {
					dataTestId: 'emojis-v2-remote-reset-btn',
					onClick: resetCriteria,
				}, pakkiI18n.ts.reset),
			),
		),
		),
		h(PakkiFolder, {
			icon: h('i', { className: 'ti ti-notes', 'aria-hidden': true }),
			label: pakkiI18n.ts._customEmojisManager._gridCommon.registrationLogs,
			caption: pakkiI18n.ts._customEmojisManager._gridCommon.registrationLogsCaption,
		},
		h(PakkiEmojiLogsView, { logs: requestLogs }),
		),
		loading
			? h(PakkiLoading)
			: gridItems.length === 0
				? h('div', { className: styles.v2EmptyMsg }, pakkiI18n.ts._customEmojisManager._local._list.emojisNothing)
				: [
					h('div', { key: 'grid', className: styles.v2GridWrap },
						h(PakkiDataGrid<RemoteGridItem>, {
							columns,
							rows: gridItems,
							rowKey: (row) => row.id,
							onChangeRows: setGridItems,
							getRowContextMenu: (rowIndex) => [{
								type: 'button',
								text: pakkiI18n.ts._customEmojisManager._remote.importSelectionRows,
								icon: 'ti ti-download',
								action: () => {
									const row = gridItemsRef.current[rowIndex];
									if (row) void importEmojis([row]);
								},
							}],
							getCellContextMenu: (rowIndex, _colKey, _row, range) => [
								{
									type: 'button',
									text: pakkiI18n.ts._customEmojisManager._remote.selectionRowDetail,
									icon: 'ti ti-info-circle',
									action: () => {
										const target = customEmojisRef.current[rowIndex];
										if (!target) return;
										void showPakkiRemoteEmojiEditDialog({
											id: target.id,
											name: target.name,
											host: target.host ?? '',
											license: target.license ?? null,
											url: target.publicUrl,
										});
									},
								},
								{
									type: 'button',
									text: pakkiI18n.ts._customEmojisManager._remote.importSelectionRangesRows,
									icon: 'ti ti-download',
									action: () => {
										const minR = Math.min(range.startRow, range.endRow);
										const maxR = Math.max(range.startRow, range.endRow);
										void importEmojis(gridItemsRef.current.slice(minR, maxR + 1));
									},
								},
							],
						}),
					),
					h('div', { key: 'footer', className: styles.v2Footer },
						h('div'),
						h(PakkiPagingButtons, {
							currentPage,
							totalPages: allPages,
							buttonCount: 5,
							onChangePage: (p) => {
								void refreshCustomEmojis(p, criteria);
							},
						}),
						h(PakkiButton, {
							primary: true,
							dataTestId: 'emojis-v2-remote-import-btn',
							onClick: () => {
								void importEmojis(gridItems.filter((it) => it.checked));
							},
						}, `${pakkiI18n.ts._customEmojisManager._remote.importEmojisButton} (${checkedItemsCount})`),
					),
				],
	);
}
