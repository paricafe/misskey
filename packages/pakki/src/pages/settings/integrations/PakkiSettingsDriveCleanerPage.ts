/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { connectPakkiChannel, pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { buildPakkiDriveFileMenu } from '../../../drive/PakkiDriveFile.js';
import {
	emitPakkiDriveEvent,
	usePakkiDriveEvent,
	useResolvedPakkiDriveContext,
} from '../../../drive/PakkiDriveProvider.js';
import { PakkiDriveFileThumbnail } from '../../../note/PakkiDriveFileThumbnail.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import {
	pakkiConfirm,
	pakkiContextMenu,
	pakkiPopupMenu,
	pakkiApiWithDialog,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { formatPakkiFileBytes } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import styles from './pakki-settings-integrations.module.scss';
import type { PakkiSelectOption } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

type DriveCleanerSortMode = 'sizeDesc' | 'createdAtAsc';

function extractDeletedFileIds(payload: unknown): string[] {
	if (typeof payload === 'string') {
		return payload.length > 0 ? [payload] : [];
	}
	if (Array.isArray(payload)) {
		const ids: string[] = [];
		for (const item of payload) {
			ids.push(...extractDeletedFileIds(item));
		}
		return ids;
	}
	if (payload && typeof payload === 'object') {
		const rec = payload as Record<string, unknown>;
		const ids: string[] = [];
		if (typeof rec.id === 'string' && rec.id.length > 0) ids.push(rec.id);
		if (typeof rec.fileId === 'string' && rec.fileId.length > 0) ids.push(rec.fileId);
		if (Array.isArray(rec.fileIds)) ids.push(...extractDeletedFileIds(rec.fileIds));
		if (Array.isArray(rec.files)) ids.push(...extractDeletedFileIds(rec.files));
		return ids;
	}
	return [];
}

function getFileMeterColor(size: number, usage: number): string {
	if (usage <= 0) return 'var(--MI_THEME-accent)';
	const ratio = Math.max(0, Math.min(1, size / usage));
	const hue = Math.round(180 - ratio * 180);
	return `hsl(${hue}, 70%, 45%)`;
}

export function PakkiSettingsDriveCleanerPage() {
	const bridge = useOptionalPakkiBridge();
	const driveCtx = useResolvedPakkiDriveContext();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.drivecleaner,
		icon: 'ti ti-trash',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const [sortModeSelect, setSortModeSelect] = useState<DriveCleanerSortMode>('sizeDesc');
	const [usage, setUsage] = useState<number>(0);
	const [driveFetching, setDriveFetching] = useState(true);
	const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
	const [deleting, setDeleting] = useState(false);

	const isSizeDesc = sortModeSelect === 'sizeDesc';
	const apiSort = isSizeDesc ? '+size' : '-createdAt';

	const paginator = usePakkiPaginator<Misskey.entities.DriveFile>({
		endpoint: 'drive/files',
		initialLimit: isSizeDesc ? 100 : 10,
		subsequentLimit: 10,
		canFetchDetection: 'limit',
		noPaging: isSizeDesc,
		reloadKey: sortModeSelect,
		params: () => ({ sort: apiSort }),
	});
	const { removeWhere, setOrder } = paginator;

	const fetchDriveInfo = useCallback(() => {
		let cancelled = false;
		setDriveFetching(true);
		void pakkiApi<{ capacity: number; usage: number }>('drive').then((info) => {
			if (cancelled) return;
			setUsage(Number(info?.usage ?? 0));
			setDriveFetching(false);
		}).catch(() => {
			if (cancelled) return;
			setDriveFetching(false);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		return fetchDriveInfo();
	}, [fetchDriveInfo, sortModeSelect]);

	useEffect(() => {
		setSelectedIds(new Set());
	}, [sortModeSelect]);

	const removeDeletedIds = useCallback((ids: readonly string[]) => {
		if (ids.length === 0) return;
		const idSet = new Set(ids);
		removeWhere((item) => idSet.has(item.id));
		setSelectedIds((prev) => {
			let changed = false;
			const next = new Set(prev);
			for (const id of idSet) {
				if (next.delete(id)) changed = true;
			}
			return changed ? next : prev;
		});
	}, [removeWhere]);

	usePakkiDriveEvent('driveFilesDeleted', (files) => {
		removeDeletedIds(files.map((f) => f.id));
	});

	useEffect(() => {
		const onDeletedPayload = (payload: unknown) => {
			removeDeletedIds(extractDeletedFileIds(payload));
		};
		const connections: Array<ReturnType<typeof connectPakkiChannel>> = [];

		for (const channelName of ['main', 'drive'] as const) {
			try {
				const conn = connectPakkiChannel(channelName);
				conn.on('driveFilesDeleted', onDeletedPayload);
				conn.on('fileDeleted', onDeletedPayload);
				connections.push(conn);
			} catch {
				// Ignore when realtime stream is unavailable
			}
		}

		return () => {
			for (const conn of connections) {
				conn.off('driveFilesDeleted', onDeletedPayload);
				conn.off('fileDeleted', onDeletedPayload);
				conn.dispose();
			}
		};
	}, [removeDeletedIds]);

	const toggleSelectFile = useCallback((id: string) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});
	}, []);

	const allLoadedSelected = paginator.items.length > 0
		&& paginator.items.every((item) => selectedIds.has(item.id));

	const toggleSelectAll = useCallback(() => {
		if (paginator.items.length === 0) return;
		if (allLoadedSelected) {
			setSelectedIds(new Set());
		} else {
			setSelectedIds(new Set(paginator.items.map((item) => item.id)));
		}
	}, [allLoadedSelected, paginator.items]);

	const handleDeleteSelected = useCallback(async () => {
		const targets = paginator.items.filter((item) => selectedIds.has(item.id));
		if (targets.length === 0 || deleting) return;

		const confirmText = targets.length === 1
			? pakkiI18n.tsx.driveFileDeleteConfirm({ name: targets[0]!.name })
			: pakkiI18n.tsx.deleteAreYouSure({ x: `${targets.length}` });
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: confirmText,
		});
		if (canceled) return;

		setDeleting(true);
		const deletedFiles: Misskey.entities.DriveFile[] = [];
		try {
			for (const file of targets) {
				try {
					await pakkiApiWithDialog('drive/files/delete', { fileId: file.id });
					deletedFiles.push(file);
				} catch {
					// Continue attempting remaining files while pakkiApiWithDialog reports errors
				}
			}
		} finally {
			setDeleting(false);
		}

		if (deletedFiles.length > 0) {
			removeDeletedIds(deletedFiles.map((f) => f.id));
			const freedBytes = deletedFiles.reduce((sum, f) => sum + (Number.isFinite(f.size) ? f.size : 0), 0);
			setUsage((prev) => Math.max(0, prev - freedBytes));
			emitPakkiDriveEvent('driveFilesDeleted', deletedFiles);
		}
	}, [deleting, paginator.items, removeDeletedIds, selectedIds]);

	const openFileMenu = useCallback((ev: ReactMouseEvent<HTMLElement>, file: Misskey.entities.DriveFile) => {
		const anchor = ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
		void pakkiPopupMenu(buildPakkiDriveFileMenu(file, null, driveCtx, bridge), anchor);
	}, [bridge, driveCtx]);

	const handleItemContextMenu = useCallback((ev: ReactMouseEvent<HTMLElement>, file: Misskey.entities.DriveFile) => {
		ev.preventDefault();
		ev.stopPropagation();
		void pakkiContextMenu(buildPakkiDriveFileMenu(file, null, driveCtx, bridge), {
			pageX: ev.pageX,
			pageY: ev.pageY,
		});
	}, [bridge, driveCtx]);

	const sortItems = useMemo<PakkiSelectOption<DriveCleanerSortMode>[]>(() => [
		{ label: pakkiI18n.ts._drivecleaner.orderBySizeDesc, value: 'sizeDesc' },
		{ label: pakkiI18n.ts._drivecleaner.orderByCreatedAtAsc, value: 'createdAtAsc' },
	], []);

	const isLoading = driveFetching || paginator.fetching;

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'drive-cleaner' },
		h('div', { className: styles.cleanerToolbar },
			h('div', { className: styles.cleanerSortBox },
				h(PakkiSelect<DriveCleanerSortMode>, {
					items: sortItems,
					value: sortModeSelect,
					label: pakkiI18n.ts.sort,
					onChange: (next) => {
						setSortModeSelect(next);
						setOrder(next === 'createdAtAsc' ? 'oldest' : 'newest');
					},
				}),
			),
			paginator.items.length > 0 && h('div', { className: styles.cleanerSelectionActions },
				h('span', {
					className: styles.cleanerSelectAllWrap,
					onClick: toggleSelectAll,
				},
				h('input', {
					type: 'checkbox',
					className: styles.cleanerCheckbox,
					checked: allLoadedSelected,
					'aria-label': pakkiI18n.ts.all,
					'data-testid': 'cleaner-select-all',
					onChange: () => {},
				}),
				h('span', null, pakkiI18n.ts.all),
				),
				h(PakkiButton, {
					danger: true,
					inline: true,
					wait: deleting,
					disabled: selectedIds.size === 0 || deleting,
					dataTestId: 'cleaner-delete-selected',
					onClick: () => {
						void handleDeleteSelected();
					},
				}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ` ${pakkiI18n.ts.delete} (${selectedIds.size})`),
			),
		),
		isLoading
			? h(PakkiLoading)
			: paginator.error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							fetchDriveInfo();
							void paginator.init();
						},
					}, pakkiI18n.ts.retry),
				)
				: paginator.items.length === 0
					? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
					: h('div', { className: styles.tightStack },
						paginator.items.map((file) => {
							const isSelected = selectedIds.has(file.id);
							const ratioPercent = usage > 0 ? Math.min(100, (file.size / usage) * 100) : 0;
							return h('div', {
								key: file.id,
								className: cx(styles.cleanerItem, isSelected && styles.cleanerItemSelected),
								'data-cleaner-file-id': file.id,
								onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => handleItemContextMenu(ev, file),
							},
							h('input', {
								type: 'checkbox',
								className: styles.cleanerCheckbox,
								checked: isSelected,
								'aria-label': file.name,
								'data-testid': `cleaner-checkbox-${file.id}`,
								onChange: () => toggleSelectFile(file.id),
							}),
							h('button', {
								type: 'button',
								className: cx('_button', styles.cleanerItemButton),
								onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => openFileMenu(ev, file),
							},
							h(PakkiDriveFileThumbnail, {
								className: styles.cleanerThumb,
								file,
								fit: 'contain',
							}),
							h('div', { className: styles.cleanerBody },
								file.isSensitive && h('div', { className: styles.cleanerSensitiveText }, pakkiI18n.ts.sensitive),
								h('div', { className: styles.cleanerName }, file.name),
								h('div', { className: styles.cleanerMeta },
									h('span', null, file.type),
									h('span', { 'data-testid': `cleaner-size-${file.id}` }, formatPakkiFileBytes(file.size)),
									h('span', null,
										`${pakkiI18n.ts.registeredDate}: `,
										h(PakkiTime, { time: file.createdAt, mode: 'detail' }),
									),
								),
								sortModeSelect === 'sizeDesc' && h('div', { className: styles.cleanerMeter },
									h('div', {
										className: styles.cleanerMeterFill,
										style: {
											transform: `scaleX(${Math.max(0, Math.min(1, ratioPercent / 100)).toFixed(4)})`,
											backgroundColor: getFileMeterColor(file.size, usage),
										},
									}),
								),
							),
							),
							);
						}),
						(!isSizeDesc && paginator.canFetchNewer) && h('div', { className: styles.loadMoreWrap },
							paginator.moreFetching
								? h(PakkiLoading)
								: h(PakkiButton, {
									primary: true,
									rounded: true,
									dataTestId: 'cleaner-load-more',
									onClick: () => {
										void paginator.fetchNewer();
									},
								}, pakkiI18n.ts.loadMore),
						),
					),
	);
}
