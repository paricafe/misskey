/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { cx, h } from '../../../shell/h.js';
import styles from './pakki-admin-shared.module.scss';

export type PakkiPagingButtonsProps = {
	currentPage: number;
	totalPages: number;
	buttonCount?: number;
	onChangePage: (nextPage: number) => void;
	className?: string;
};

export function PakkiPagingButtons({
	currentPage,
	totalPages,
	buttonCount = 5,
	onChangePage,
	className,
}: PakkiPagingButtonsProps) {
	const pages = useMemo(() => {
		const maxPages = Math.max(1, totalPages);
		const safeCount = Math.max(1, buttonCount);
		const half = Math.floor(safeCount / 2);
		let start = Math.max(1, currentPage - half);
		const end = Math.min(maxPages, start + safeCount - 1);
		start = Math.max(1, end - safeCount + 1);
		const out: number[] = [];
		for (let p = start; p <= end; p += 1) {
			out.push(p);
		}
		return out;
	}, [buttonCount, currentPage, totalPages]);

	const safeTotal = Math.max(1, totalPages);

	return h('div', {
		className: cx(styles.pagingBar, className),
		role: 'navigation',
		'data-pakki-paging-buttons': 'true',
	},
	h('button', {
		type: 'button',
		className: styles.pagingBtn,
		disabled: currentPage <= 1,
		onClick: () => onChangePage(1),
		'aria-label': pakkiI18n.ts._pakki.adminFirstPage,
	}, h('i', { className: 'ti ti-chevrons-left', 'aria-hidden': true })),
	h('button', {
		type: 'button',
		className: styles.pagingBtn,
		disabled: currentPage <= 1,
		onClick: () => onChangePage(Math.max(1, currentPage - 1)),
		'aria-label': pakkiI18n.ts._pakki.adminPreviousPage,
	}, h('i', { className: 'ti ti-chevron-left', 'aria-hidden': true })),
	pages.map((page) => h('button', {
		key: page,
		type: 'button',
		className: cx(styles.pagingBtn, page === currentPage && styles.pagingBtnActive),
		'aria-current': page === currentPage ? 'page' : undefined,
		onClick: () => onChangePage(page),
	}, String(page))),
	h('button', {
		type: 'button',
		className: styles.pagingBtn,
		disabled: currentPage >= safeTotal,
		onClick: () => onChangePage(Math.min(safeTotal, currentPage + 1)),
		'aria-label': pakkiI18n.ts._pakki.adminNextPage,
	}, h('i', { className: 'ti ti-chevron-right', 'aria-hidden': true })),
	h('button', {
		type: 'button',
		className: styles.pagingBtn,
		disabled: currentPage >= safeTotal,
		onClick: () => onChangePage(safeTotal),
		'aria-label': pakkiI18n.ts._pakki.adminLastPage,
	}, h('i', { className: 'ti ti-chevrons-right', 'aria-hidden': true })),
	);
}
