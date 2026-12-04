/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import { i18n } from '@/core/i18n.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
import {
	DEFAULT_FONT_SIZE,
	MAX_FONT_SIZE,
	MIN_FONT_SIZE,
	applyFontSize,
	getFontSize,
	setPakkiContrastLevel,
	setPakkiFontPreset,
	subscribeThemeRuntime,
} from '@/core/theme.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '@/core/types.js';
import { SectionCard, SegmentedControl, Slider, Switch } from '@/ui/index.js';
import styles from '@/views/settings/settings.module.scss';

const FONT_SIZE_PREVIEW_TEXT = [
	'A quick brown fox jumps over the lazy dog',
	'一只敏捷的棕色狐狸跳过那只懒狗',
	'機敏な茶色のキツネが怠惰な犬を飛び越える',
].join('\n');

export const PariPlusSection = memo(() => {
	const [fontSize, setFontSize] = useState<number>(() => getFontSize());
	const pakkiFont = usePref('pakkiFont');
	const pakkiContrast = usePref('pakkiContrast');
	const enableTranslateButton = usePref('enableTranslateButton');
	const alwaysCollapseRenotes = usePref('alwaysCollapseRenotes');
	const disableReactionsViewer = usePref('disableReactionsViewer');

	useEffect(() => (
		subscribeThemeRuntime(() => {
			setFontSize(getFontSize());
		})
	), []);

	const fontSizePx = fontSize + 14;

	return (
		<div className={styles.stack}>
			<SectionCard title={i18n.ts.pariPlusAppearanceSettings} icon="sparkles">
				<div className={styles.stack}>
					<Slider
						label={i18n.ts.fontSize}
						value={fontSize}
						min={MIN_FONT_SIZE}
						max={MAX_FONT_SIZE}
						step={1}
						defaultValue={DEFAULT_FONT_SIZE}
						ticks
						formatValue={(v) => `${v + 14}px`}
						onChange={(next) => {
							const applied = applyFontSize(next);
							setFontSize(applied);
						}}
						caption={(
							<div
								style={{ fontSize: `${fontSizePx}px`, lineHeight: 1.5, color: 'var(--MI_THEME-fg)', whiteSpace: 'pre-line' }}
								data-pakki-keep-caption="true"
							>
								{FONT_SIZE_PREVIEW_TEXT}
							</div>
						)}
					/>

					<div className={styles.stackSm}>
						<span className={styles.mutedText}>{getPakkiCopy('pakkiFontSetting')}</span>
						<SegmentedControl<PakkiFontPreset>
							full
							value={pakkiFont}
							onChange={(next) => setPakkiFontPreset(next)}
							items={[
								{ value: 'serif', label: getPakkiCopy('pakkiFontSerif') },
								{ value: 'sans', label: getPakkiCopy('pakkiFontSans') },
								{ value: 'system', label: getPakkiCopy('pakkiFontSystem') },
							]}
						/>
					</div>

					<div className={styles.stackSm}>
						<span className={styles.mutedText}>{getPakkiCopy('pakkiContrastSetting')}</span>
						<SegmentedControl<PakkiContrastLevel>
							full
							value={pakkiContrast}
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

			<SectionCard title={i18n.ts.pariPlusNoteSettings} icon="notes">
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts.enableTranslateButton}
						checked={enableTranslateButton}
						onChange={(next) => commitPref('enableTranslateButton', next)}
					/>
					<Switch
						label={i18n.ts.alwaysCollapseRenotes}
						checked={alwaysCollapseRenotes}
						onChange={(next) => commitPref('alwaysCollapseRenotes', next)}
					/>
					<Switch
						label={i18n.ts.disableReactionsViewer}
						checked={disableReactionsViewer}
						onChange={(next) => commitPref('disableReactionsViewer', next)}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
