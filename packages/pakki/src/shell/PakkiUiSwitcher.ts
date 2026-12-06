/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { i18n } from '../core/runtime.js';
import { cx, h } from './h.js';
import styles from './pakki-components.module.scss';
import type { UiMode } from '../core/types.js';

type PakkiUiSwitcherProps = {
	currentMode: UiMode;
	onSelect: (mode: UiMode) => void;
};

export const PakkiUiSwitcher = memo<PakkiUiSwitcherProps>(({ currentMode, onSelect }) => {
	const items: ReadonlyArray<{ mode: UiMode; label: string }> = [
		{ mode: 'default', label: i18n.ts.default },
		{ mode: 'deck', label: i18n.ts.deck },
		{ mode: 'pakki', label: i18n.ts.pakki },
	];

	return h('div', {
		className: styles.uiSegmented,
		role: 'group',
		'aria-label': i18n.ts.switchUi,
	}, items.map((entry) => h('button', {
		key: entry.mode,
		type: 'button',
		className: cx(styles.uiSegButton, currentMode === entry.mode && styles.uiSegActive),
		'aria-pressed': currentMode === entry.mode,
		onClick: () => onSelect(entry.mode),
	}, entry.label)));
});
