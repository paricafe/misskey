/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { i18n } from '@/core/i18n.js';
import type { UiMode } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import styles from '@/shell/pakki-components.module.scss';

type PakkiUiSwitcherProps = {
	currentMode: UiMode;
	onSelect: (mode: UiMode) => void;
};

export const PakkiUiSwitcher = memo<PakkiUiSwitcherProps>(({ currentMode, onSelect }) => {
	const items: ReadonlyArray<{ mode: UiMode; label: string }> = [
		{ mode: 'default', label: i18n.ts.default },
		{ mode: 'deck', label: i18n.ts.deck },
		{ mode: 'pakki', label: i18n.ts.pakki },
		{ mode: 'pakki-standalone', label: i18n.ts.pakkiStandalone },
	];

	return (
		<div className={cx(styles.uiSegmented, styles.uiSegmentedFour)} role="group" aria-label={i18n.ts.switchUi}>
			{items.map((entry) => (
				<button
					key={entry.mode}
					type="button"
					className={cx(styles.uiSegButton, currentMode === entry.mode && styles.uiSegActive)}
					aria-pressed={currentMode === entry.mode}
					onClick={() => onSelect(entry.mode)}
				>
					{entry.label}
				</button>
			))}
		</div>
	);
});
