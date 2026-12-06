/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import styles from './pakki-pages-shared.module.scss';
import type { PakkiSelectOption } from '../../ui/PakkiSelect.js';
import type { PakkiPaginatorHandle } from './use-pakki-paginator.js';
import type { ReactNode } from 'react';

export type PakkiPaginationControlPaginator = Pick<
	PakkiPaginatorHandle,
	'order' | 'initialDate' | 'searchQuery' | 'setOrder' | 'setInitialDate' | 'setSearchQuery' | 'reload'
>;

export type PakkiPaginationControlProps = {
	paginator: PakkiPaginationControlPaginator;
	canSearch?: boolean;
	canFilter?: boolean;
	filterOpened?: boolean;
	onToggleFilter?: () => void;
	children?: ReactNode;
	className?: string;
};

function formatDateInputValue(timestamp: number): string {
	const d = new Date(timestamp);
	if (Number.isNaN(d.getTime())) return '';
	const yyyy = String(d.getFullYear()).padStart(4, '0');
	const mm = String(d.getMonth() + 1).padStart(2, '0');
	const dd = String(d.getDate()).padStart(2, '0');
	return `${yyyy}-${mm}-${dd}`;
}

export function PakkiPaginationControl({
	paginator,
	canSearch = false,
	canFilter = false,
	filterOpened,
	onToggleFilter,
	children,
	className,
}: PakkiPaginationControlProps) {
	const [searchOpened, setSearchOpened] = useState(false);
	const [internalFilterOpened, setInternalFilterOpened] = useState(Boolean(filterOpened));

	const isFilterOpened = onToggleFilter != null ? Boolean(filterOpened) : internalFilterOpened;

	const orderItems: PakkiSelectOption<'newest' | 'oldest'>[] = [
		{ label: pakkiI18n.ts._order.newest, value: 'newest' },
		{ label: pakkiI18n.ts._order.oldest, value: 'oldest' },
	];

	const handleToggleFilter = useCallback(() => {
		if (onToggleFilter) {
			onToggleFilter();
		} else {
			setInternalFilterOpened((prev) => !prev);
		}
	}, [onToggleFilter]);

	const handleToggleDate = useCallback(() => {
		paginator.setInitialDate(paginator.initialDate == null ? Date.now() : null);
	}, [paginator]);

	const handleDateChange = useCallback((raw: string | number) => {
		const rawStr = String(raw);
		if (!rawStr) {
			paginator.setInitialDate(null);
			return;
		}
		const ts = new Date(rawStr).getTime();
		if (Number.isFinite(ts)) {
			paginator.setInitialDate(ts);
		}
	}, [paginator]);

	return h('div', {
		className: cx(styles.paginationControlRoot, className),
		'data-pakki-pagination-control': 'true',
	},
	h('div', { className: styles.paginationControlRow },
		h(PakkiSelect<'newest' | 'oldest'>, {
			className: styles.paginationOrder,
			items: orderItems,
			value: paginator.order,
			ariaLabel: pakkiI18n.ts.sort,
			prefix: h('i', { className: 'ti ti-arrows-sort', 'aria-hidden': true }),
			onChange: (next) => paginator.setOrder(next),
		}),
		canSearch && h(PakkiButton, {
			iconOnly: true,
			transparent: true,
			rounded: true,
			active: searchOpened,
			title: pakkiI18n.ts.search,
			ariaLabel: pakkiI18n.ts.search,
			onClick: () => setSearchOpened((prev) => !prev),
		}, h('i', { className: 'ti ti-search', 'aria-hidden': true })),
		canFilter && h(PakkiButton, {
			iconOnly: true,
			transparent: true,
			rounded: true,
			active: isFilterOpened,
			title: pakkiI18n.ts.filter,
			ariaLabel: pakkiI18n.ts.filter,
			onClick: handleToggleFilter,
		}, h('i', { className: 'ti ti-filter', 'aria-hidden': true })),
		h(PakkiButton, {
			iconOnly: true,
			transparent: true,
			rounded: true,
			active: paginator.initialDate != null,
			title: pakkiI18n.ts.dateAndTime,
			ariaLabel: pakkiI18n.ts.dateAndTime,
			onClick: handleToggleDate,
		}, h('i', { className: 'ti ti-calendar-clock', 'aria-hidden': true })),
		h(PakkiButton, {
			iconOnly: true,
			transparent: true,
			rounded: true,
			title: pakkiI18n.ts.reload,
			ariaLabel: pakkiI18n.ts.reload,
			onClick: () => {
				void paginator.reload();
			},
		}, h('i', { className: 'ti ti-refresh', 'aria-hidden': true })),
	),
	canSearch && searchOpened && h(PakkiInput, {
		type: 'search',
		value: paginator.searchQuery,
		debounce: true,
		label: pakkiI18n.ts.search,
		ariaLabel: pakkiI18n.ts.search,
		prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
		onChange: (next) => paginator.setSearchQuery(String(next)),
	}),
	paginator.initialDate != null && h(PakkiInput, {
		type: 'date',
		value: formatDateInputValue(paginator.initialDate),
		ariaLabel: pakkiI18n.ts.dateAndTime,
		onChange: handleDateChange,
	}),
	isFilterOpened && children,
	);
}
