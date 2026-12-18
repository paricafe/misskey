/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiContextMenu } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { formatDateTimeLocalInput, deepEqualJson } from './admin-format.js';
import styles from './pakki-data-grid.module.scss';
import type { PakkiMenuItemInput } from '../../../overlays/pakki-menu-types.js';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiGridColumnType = 'boolean' | 'string' | 'image' | 'date' | 'custom';

export type PakkiGridColumn<T extends Record<string, unknown>> = {
	key: keyof T & string;
	title: string;
	type: PakkiGridColumnType;
	editable?: boolean;
	required?: boolean;
	regex?: RegExp;
	unique?: boolean;
	width?: string;
	formatDisplay?: (value: unknown, row: T) => string;
	parsePaste?: (raw: string, row: T) => unknown;
	onCustomClick?: (rowIndex: number, row: T, col: PakkiGridColumn<T>, anchor: HTMLElement) => void;
};

export type PakkiGridSelectionRange = {
	startRow: number;
	endRow: number;
	colKey: string;
};

export type PakkiDataGridProps<T extends Record<string, unknown>> = {
	columns: readonly PakkiGridColumn<T>[];
	rows: readonly T[];
	initialRows?: readonly T[];
	rowKey: (row: T, index: number) => string;
	onChangeRows?: (nextRows: T[]) => void;
	getRowContextMenu?: (rowIndex: number, row: T) => PakkiMenuItemInput[];
	getCellContextMenu?: (rowIndex: number, colKey: string, row: T, range: PakkiGridSelectionRange) => PakkiMenuItemInput[];
	onDeleteKey?: (range: PakkiGridSelectionRange) => void;
	onValidationChange?: (hasErrors: boolean) => void;
	className?: string;
};

function getCellError<T extends Record<string, unknown>>(
	row: T,
	rowIndex: number,
	col: PakkiGridColumn<T>,
	allRows: readonly T[],
): string | null {
	const raw = row[col.key];
	const str = raw == null ? '' : String(raw);
	if (col.required && str.trim() === '') {
		return pakkiI18n.ts._gridComponent._error.requiredValue;
	}
	if (col.regex && str !== '' && !col.regex.test(str)) {
		return pakkiI18n.tsx._gridComponent._error.patternNotMatch({ pattern: col.regex.source });
	}
	if (col.unique && str.trim() !== '') {
		const dup = allRows.some((other, idx) => idx !== rowIndex && String(other[col.key] ?? '') === str);
		if (dup) return pakkiI18n.ts._gridComponent._error.notUnique;
	}
	return null;
}

export function hasPakkiGridViolations<T extends Record<string, unknown>>(
	columns: readonly PakkiGridColumn<T>[],
	rows: readonly T[],
): boolean {
	return rows.some((row, rowIndex) => columns.some((col) => getCellError(row, rowIndex, col, rows) !== null));
}

export function PakkiDataGrid<T extends Record<string, unknown>>({
	columns,
	rows,
	initialRows,
	rowKey,
	onChangeRows,
	getRowContextMenu,
	getCellContextMenu,
	onDeleteKey,
	className,
}: PakkiDataGridProps<T>) {
	const [selection, setSelection] = useState<PakkiGridSelectionRange | null>(null);
	const [editingCell, setEditingCell] = useState<{ rowIndex: number; colKey: string } | null>(null);

	const errorsMatrix = useMemo(() => (
		rows.map((row, rIdx) => {
			const map = new Map<string, string>();
			for (const col of columns) {
				const err = getCellError(row, rIdx, col, rows);
				if (err) map.set(col.key, err);
			}
			return map;
		})
	), [columns, rows]);

	const updateCell = (rowIndex: number, colKey: string, nextValue: unknown) => {
		if (!onChangeRows) return;
		const next = rows.map((row, idx) => (idx === rowIndex ? { ...row, [colKey]: nextValue } : row));
		onChangeRows(next);
	};

	const isSelected = (rowIndex: number, colKey: string): boolean => {
		if (!selection || selection.colKey !== colKey) return false;
		const minR = Math.min(selection.startRow, selection.endRow);
		const maxR = Math.max(selection.startRow, selection.endRow);
		return rowIndex >= minR && rowIndex <= maxR;
	};

	const handleCellClick = (ev: ReactMouseEvent<HTMLElement>, rowIndex: number, col: PakkiGridColumn<T>) => {
		if (ev.shiftKey && selection && selection.colKey === col.key) {
			setSelection({ startRow: selection.startRow, endRow: rowIndex, colKey: col.key });
		} else {
			setSelection({ startRow: rowIndex, endRow: rowIndex, colKey: col.key });
		}
		if (col.type === 'custom' && col.editable && col.onCustomClick) {
			col.onCustomClick(rowIndex, rows[rowIndex]!, col, ev.currentTarget);
		} else if (col.type === 'string' && col.editable) {
			setEditingCell({ rowIndex, colKey: col.key });
		}
	};

	const handleKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
		if ((ev.key === 'Delete' || ev.key === 'Backspace') && selection && editingCell == null) {
			onDeleteKey?.(selection);
		}
	};

	const handleCellContext = (ev: ReactMouseEvent<HTMLElement>, rowIndex: number, col: PakkiGridColumn<T>) => {
		const row = rows[rowIndex];
		if (!row) return;
		const activeRange: PakkiGridSelectionRange = selection && selection.colKey === col.key && isSelected(rowIndex, col.key)
			? selection
			: { startRow: rowIndex, endRow: rowIndex, colKey: col.key };
		const cellItems = getCellContextMenu ? getCellContextMenu(rowIndex, col.key, row, activeRange) : [];
		const rowItems = getRowContextMenu ? getRowContextMenu(rowIndex, row) : [];
		const merged: PakkiMenuItemInput[] = [
			...cellItems,
			...(cellItems.length > 0 && rowItems.length > 0 ? [{ type: 'divider' } as PakkiMenuItemInput] : []),
			...rowItems,
		];
		if (merged.length === 0) return;
		ev.preventDefault();
		void pakkiContextMenu(merged, { pageX: ev.pageX, pageY: ev.pageY });
	};

	const renderCell = (row: T, rowIndex: number, col: PakkiGridColumn<T>): ReactNode => {
		const rawVal = row[col.key];
		if (col.type === 'boolean') {
			return h('input', {
				type: 'checkbox',
				checked: Boolean(rawVal),
				disabled: !col.editable,
				onChange: (ev: { currentTarget: HTMLInputElement }) => updateCell(rowIndex, col.key, ev.currentTarget.checked),
			});
		}
		if (col.type === 'image') {
			const src = typeof rawVal === 'string' ? rawVal : '';
			const imgNode = src ? h('img', { src, alt: '', className: styles.gridThumb }) : h('span', null, '-');
			if (col.editable && col.onCustomClick) {
				return h('button', {
					type: 'button',
					className: styles.gridCustomBtn,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						ev.stopPropagation();
						col.onCustomClick?.(rowIndex, row, col, ev.currentTarget);
					},
				}, imgNode);
			}
			return imgNode;
		}
		if (col.type === 'date') {
			return h('span', null, formatDateTimeLocalInput(rawVal as string | number | null) || String(rawVal ?? ''));
		}
		if (col.type === 'custom') {
			const display = col.formatDisplay ? col.formatDisplay(rawVal, row) : String(rawVal ?? '');
			return h('button', {
				type: 'button',
				className: styles.gridCustomBtn,
				disabled: !col.editable,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					ev.stopPropagation();
					col.onCustomClick?.(rowIndex, row, col, ev.currentTarget);
				},
			}, display || '\u00a0');
		}
		const text = col.formatDisplay ? col.formatDisplay(rawVal, row) : String(rawVal ?? '');
		if (editingCell?.rowIndex === rowIndex && editingCell.colKey === col.key && col.editable) {
			return h('input', {
				ref: (el: HTMLInputElement | null) => {
					if (el && el.ownerDocument.activeElement !== el) {
						el.focus({ preventScroll: true });
					}
				},
				type: 'text',
				className: styles.gridCellInput,
				value: text,
				onChange: (ev: { currentTarget: HTMLInputElement }) => updateCell(rowIndex, col.key, ev.currentTarget.value),
				onBlur: () => setEditingCell(null),
				onKeyDown: (ev: ReactKeyboardEvent<HTMLInputElement>) => {
					if (ev.key === 'Enter' || ev.key === 'Escape') {
						setEditingCell(null);
					}
				},
			});
		}
		return h('span', null, text || '\u00a0');
	};

	return h('div', {
		className: cx(styles.gridWrap, className),
		tabIndex: 0,
		'data-pakki-data-grid': 'true',
		onKeyDown: handleKeyDown,
	},
	h('table', { className: styles.gridTable },
		h('thead', null,
			h('tr', null,
				columns.map((col) => h('th', {
					key: col.key,
					className: styles.gridTh,
					style: col.width ? { width: col.width } : undefined,
				}, col.title)),
			),
		),
		h('tbody', null,
			rows.map((row, rowIndex) => {
				const errMap = errorsMatrix[rowIndex]!;
				const orig = initialRows?.[rowIndex];
				const isDirty = orig != null && !deepEqualJson(row, orig);
				const hasErr = errMap.size > 0;
				return h('tr', {
					key: rowKey(row, rowIndex),
					className: cx(
						styles.gridRow,
						isDirty && styles.gridRowDirty,
						hasErr && styles.gridRowError,
					),
				},
				columns.map((col) => {
					const err = errMap.get(col.key);
					const selected = isSelected(rowIndex, col.key);
					return h('td', {
						key: col.key,
						className: cx(
							styles.gridTd,
							selected && styles.gridTdSelected,
							err && styles.gridTdError,
						),
						onClick: (ev: ReactMouseEvent<HTMLTableCellElement>) => handleCellClick(ev, rowIndex, col),
						onContextMenu: (ev: ReactMouseEvent<HTMLTableCellElement>) => handleCellContext(ev, rowIndex, col),
					},
					renderCell(row, rowIndex, col),
					err && h('div', { className: styles.gridErrNote }, err),
					);
				}),
				);
			}),
		),
	),
	);
}
