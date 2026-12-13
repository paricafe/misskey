/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useState } from 'react';
import type { KeyboardEvent } from 'react';

export type SearchResultEntry = {
	id: string;
	path: string;
	label: string;
	icon?: string;
	isRoot: boolean;
	parentLabels: string[];
};

export const MAX_SEARCH_RESULTS = 20;

export function useShellSearchSelection(
	results: readonly SearchResultEntry[],
	onSelect: (entry: SearchResultEntry) => void,
	onEscape: () => void,
	{ tabToAdvance = false } = {},
) {
	// Both shells rebuild the entries when either the query or the search index changes.
	const [selected, setSelected] = useState<SearchResultEntry | null>(null);
	const searchSelectedIndex = selected ? results.indexOf(selected) : -1;

	const handleSearchKeyDown = useCallback((ev: KeyboardEvent<HTMLInputElement>) => {
		if (ev.key === 'Escape') {
			ev.preventDefault();
			onEscape();
			return;
		}
		if (results.length === 0) return;
		if (ev.key === 'Enter') {
			const entry = results[searchSelectedIndex] ?? results[0];
			if (!entry) return;
			ev.preventDefault();
			onSelect(entry);
			return;
		}
		const down = ev.key === 'ArrowDown' || (tabToAdvance && ev.key === 'Tab');
		if (!down && ev.key !== 'ArrowUp') return;
		ev.preventDefault();
		setSelected(previous => {
			const index = previous ? results.indexOf(previous) : -1;
			const next = down ? (index + 1) % results.length : index <= 0 ? results.length - 1 : index - 1;
			return results[next] ?? null;
		});
	}, [onEscape, onSelect, results, searchSelectedIndex, tabToAdvance]);

	return { searchSelectedIndex, handleSearchKeyDown };
}
