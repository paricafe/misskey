/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useRef, useState } from 'react';
import { url as localUrl } from '@@/js/config.js';
import { MediaProxy } from '@@/js/media-proxy.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { PakkiModalWindow } from '../../../overlays/PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiDataGrid } from '../shared/PakkiDataGrid.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiGridColumn } from '../shared/PakkiDataGrid.js';
import type { PakkiModalWindowHandle } from '../../../overlays/PakkiModalWindow.js';
import type { PakkiMfmContextValue } from '../../../mfm/mfm-context.js';
import type * as Misskey from 'misskey-js';

export type RequestLogItem = {
	failed: boolean;
	url: string;
	name: string;
	error?: string;
};

export const GRID_SORT_ORDER_KEYS = [
	'name',
	'category',
	'aliases',
	'type',
	'license',
	'host',
	'uri',
	'publicUrl',
	'isSensitive',
	'localOnly',
	'updatedAt',
] as const;

export type GridSortOrderKey = (typeof GRID_SORT_ORDER_KEYS)[number];

export type RoleRefItem = {
	id: string;
	name: string;
};

export function emptyStrToUndefined(value: string | null | undefined): string | undefined {
	return value ? value : undefined;
}

export function emptyStrToNull(value: string): string | null {
	return value === '' ? null : value;
}

export function emptyStrToEmptyArray(value: string): string[] {
	return value === '' ? [] : value.split(' ').map((it) => it.trim()).filter((it) => it !== '');
}

export function roleIdsParser(text: string): RoleRefItem[] {
	try {
		const obj = JSON.parse(text) as unknown;
		if (!Array.isArray(obj)) return [];
		if (!obj.every((it) => it != null && typeof it === 'object' && 'id' in it && 'name' in it)) {
			return [];
		}
		return obj.map((it) => ({
			id: String((it as { id: unknown }).id),
			name: String((it as { name: unknown }).name),
		}));
	} catch (ex) {
		console.warn(ex);
		return [];
	}
}

export function resolveProxiedEmojiUrl(
	mfmCtx: PakkiMfmContextValue | null,
	meta: Misskey.entities.MetaLite | null,
	rawUrl: string,
): string {
	if (!rawUrl) return rawUrl;
	if (mfmCtx?.getProxiedImageUrl) {
		return mfmCtx.getProxiedImageUrl(rawUrl, 'emoji');
	}
	if (meta?.mediaProxy) {
		try {
			const proxy = new MediaProxy(meta as unknown as Misskey.entities.MetaDetailed, localUrl);
			return proxy.getProxiedImageUrl(rawUrl, 'emoji');
		} catch {
			return rawUrl;
		}
	}
	return rawUrl;
}

export function copyGridRowsToClipboard<T extends Record<string, unknown>>(rows: readonly T[]): void {
	copyPakkiClipboardText(JSON.stringify(rows, null, 2));
	pakkiToast(pakkiI18n.ts.copiedToClipboard);
}

export type PakkiEmojiLogsViewProps = {
	logs: readonly RequestLogItem[];
};

export function PakkiEmojiLogsView({ logs }: PakkiEmojiLogsViewProps) {
	const [showingSuccessLogs, setShowingSuccessLogs] = useState(false);

	const filteredLogs = useMemo(
		() => logs.filter((log) => showingSuccessLogs || log.failed),
		[logs, showingSuccessLogs],
	);

	const columns = useMemo<readonly PakkiGridColumn<RequestLogItem>[]>(() => [
		{ key: 'failed', title: pakkiI18n.ts._pakki.adminFailed, type: 'boolean', editable: false, width: '60px' },
		{ key: 'url', title: pakkiI18n.ts.icon, type: 'image', editable: false, width: '60px' },
		{ key: 'name', title: pakkiI18n.ts.name, type: 'string', editable: false, width: '140px' },
		{ key: 'error', title: pakkiI18n.ts.logs, type: 'string', editable: false },
	], []);

	if (logs.length === 0) {
		return h('div', { 'data-pakki-emoji-logs': 'empty' }, pakkiI18n.ts._customEmojisManager._logs.logNothing);
	}

	return h('div', { className: '_gaps', 'data-pakki-emoji-logs': 'true' },
		h(PakkiSwitch, {
			checked: showingSuccessLogs,
			label: pakkiI18n.ts._customEmojisManager._logs.showSuccessLogSwitch,
			onChange: setShowingSuccessLogs,
		}),
		filteredLogs.length > 0
			? h(PakkiDataGrid<RequestLogItem>, {
				columns,
				rows: filteredLogs,
				rowKey: (row, idx) => `${row.name}-${idx}`,
				getRowContextMenu: (rowIndex) => [{
					type: 'button',
					text: pakkiI18n.ts._customEmojisManager._gridCommon.copySelectionRows,
					icon: 'ti ti-copy',
					action: () => {
						const row = filteredLogs[rowIndex];
						if (row) copyGridRowsToClipboard([row]);
					},
				}],
				getCellContextMenu: (_rowIndex, _colKey, _row, range) => [{
					type: 'button',
					text: pakkiI18n.ts._customEmojisManager._gridCommon.copySelectionRanges,
					icon: 'ti ti-copy',
					action: () => {
						const minR = Math.min(range.startRow, range.endRow);
						const maxR = Math.max(range.startRow, range.endRow);
						copyGridRowsToClipboard(filteredLogs.slice(minR, maxR + 1));
					},
				}],
			})
			: h('div', null, pakkiI18n.ts._customEmojisManager._logs.failureLogNothing),
	);
}

export function showPakkiEmojiLogsDialog(logs: readonly RequestLogItem[]): void {
	mountPakkiOverlay((dispose) => h(PakkiEmojiLogsDialog, { logs, onClosed: dispose }));
}

function PakkiEmojiLogsDialog({
	logs,
	onClosed,
}: {
	logs: readonly RequestLogItem[];
	onClosed: () => void;
}) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 480,
		height: 500,
		onClose: () => modalRef.current?.close(),
		onEsc: () => modalRef.current?.close(),
		onClick: () => modalRef.current?.close(),
		onClosed,
		header: [
			h('i', { key: 'i', className: 'ti ti-notes', style: { marginRight: '0.5em' }, 'aria-hidden': true }),
			pakkiI18n.ts._customEmojisManager._gridCommon.registrationLogs,
		],
	},
	h('div', { className: styles.dialogContent },
		h(PakkiEmojiLogsView, { logs }),
	),
	);
}
