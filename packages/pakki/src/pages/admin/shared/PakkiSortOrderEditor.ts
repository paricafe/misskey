/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiPopupMenu } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import styles from './pakki-admin-shared.module.scss';
import type { PakkiMenuItemInput } from '../../../overlays/pakki-menu-types.js';

export type PakkiSortOrderEntry = {
	key: string;
	direction: '+' | '-';
};

export type PakkiSortOrderEditorProps = {
	keys: readonly string[];
	value: readonly string[];
	labels?: Readonly<Record<string, string>>;
	onChange: (next: string[]) => void;
	className?: string;
};

function parseSortToken(token: string): PakkiSortOrderEntry {
	if (token.startsWith('-')) {
		return { key: token.slice(1), direction: '-' };
	}
	return { key: token.startsWith('+') ? token.slice(1) : token, direction: '+' };
}

export function PakkiSortOrderEditor({
	keys,
	value,
	labels,
	onChange,
	className,
}: PakkiSortOrderEditorProps) {
	const parsed = useMemo(() => value.map(parseSortToken), [value]);
	const usedKeys = useMemo(() => new Set(parsed.map((item) => item.key)), [parsed]);
	const unusedKeys = useMemo(() => keys.filter((k) => !usedKeys.has(k)), [keys, usedKeys]);

	const toggleDirection = (idx: number) => {
		const next = parsed.map((entry, i) => (
			i === idx
				? `${entry.direction === '+' ? '-' : '+'}${entry.key}`
				: `${entry.direction}${entry.key}`
		));
		onChange(next);
	};

	const removeAt = (idx: number) => {
		onChange(parsed.filter((_, i) => i !== idx).map((e) => `${e.direction}${e.key}`));
	};

	const openAddMenu = (anchor: HTMLElement | null) => {
		if (unusedKeys.length === 0) return;
		const items: PakkiMenuItemInput[] = unusedKeys.map((k) => ({
			type: 'button',
			text: labels?.[k] ?? k,
			action: () => {
				onChange([...value, `+${k}`]);
			},
		}));
		void pakkiPopupMenu(items, anchor);
	};

	return h('div', { className: cx(styles.sortEditorRow, className), 'data-pakki-sort-order-editor': 'true' },
		parsed.map((entry, idx) => h('span', { key: entry.key, className: styles.sortPill },
			h('button', {
				type: 'button',
				className: styles.sortPillBtn,
				onClick: () => toggleDirection(idx),
			},
			h('i', {
				className: entry.direction === '+' ? 'ti ti-arrow-up' : 'ti ti-arrow-down',
				'aria-hidden': true,
			}),
			h('span', null, labels?.[entry.key] ?? entry.key),
			),
			h('button', {
				type: 'button',
				className: styles.sortPillBtn,
				'aria-label': `${pakkiI18n.ts.remove} ${entry.key}`,
				onClick: () => removeAt(idx),
			}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
		)),
		unusedKeys.length > 0 && h(PakkiButton, {
			small: true,
			rounded: true,
			onClick: (ev) => openAddMenu(ev.currentTarget),
		}, h('i', { className: 'ti ti-plus', 'aria-hidden': true })),
	);
}
