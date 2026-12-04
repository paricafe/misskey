/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo } from 'react';
import { i18n } from '@/core/i18n.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
import { commitPref, setStoreVal, usePref, useStoreVal } from '@/core/preferences.js';
import { setPakkiContrastLevel, togglePakkiDarkMode } from '@/core/theme.js';
import type { PakkiContrastLevel } from '@/core/types.js';
import { SectionCard, SegmentedControl, Switch } from '@/ui/index.js';
import styles from '@/views/settings/settings.module.scss';

export const ThemeSection = memo(() => {
	const darkMode = useStoreVal('darkMode');
	const syncDevice = usePref('syncDeviceDarkMode');
	const contrast = usePref('pakkiContrast');

	return (
		<div className={styles.stack}>
			<SectionCard title={i18n.ts.theme} icon="palette">
				<div className={styles.stack}>
					<Switch
						label={pk('深色模式', 'Dark Mode', 'ダークモード')}
						checked={darkMode}
						onChange={() => togglePakkiDarkMode()}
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
					<div className={styles.stackSm}>
						<span className={styles.mutedText}>{getPakkiCopy('pakkiContrastSetting')}</span>
						<SegmentedControl<PakkiContrastLevel>
							full
							value={contrast}
							onChange={(next) => setPakkiContrastLevel(next)}
							items={[
								{ value: 'high', label: getPakkiCopy('pakkiContrastHigh') },
								{ value: 'medium', label: getPakkiCopy('pakkiContrastMedium') },
								{ value: 'low', label: getPakkiCopy('pakkiContrastLow') },
							]}
						/>
					</div>
				</div>
			</SectionCard>
		</div>
	);
});
