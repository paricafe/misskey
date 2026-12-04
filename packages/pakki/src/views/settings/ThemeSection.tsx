/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { i18n } from '@/core/i18n.js';
import { confirmDialog } from '@/core/overlay.js';
import { commitPref, setStoreVal, usePref, useStoreVal } from '@/core/preferences.js';
import { togglePakkiDarkMode } from '@/core/theme.js';
import { SectionCard, Switch } from '@/ui/index.js';
import styles from '@/views/settings/settings.module.scss';

export const ThemeSection = memo(() => {
	const darkMode = useStoreVal('darkMode');
	const syncDevice = usePref('syncDeviceDarkMode');

	const handleToggleDarkMode = async () => {
		if (syncDevice) {
			const confirmed = await confirmDialog(
				i18n.tsx.switchDarkModeManuallyWhenSyncEnabledConfirm({ x: i18n.ts.syncDeviceDarkMode }),
			);
			if (!confirmed) return;
		}
		togglePakkiDarkMode();
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={i18n.ts.theme} icon="palette">
				<div className={styles.stack}>
					<Switch
						label={i18n.ts.dark}
						checked={darkMode}
						onChange={() => {
							void handleToggleDarkMode();
						}}
					/>
					<Switch
						label={i18n.ts.syncDeviceDarkMode}
						checked={syncDevice}
						onChange={(next) => {
							commitPref('syncDeviceDarkMode', next);
							if (next && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
								setStoreVal('darkMode', window.matchMedia('(prefers-color-scheme: dark)').matches);
							}
						}}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
