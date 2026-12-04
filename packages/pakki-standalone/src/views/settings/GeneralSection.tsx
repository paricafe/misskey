/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo } from 'react';
import { i18n, resolveActiveLang } from '@/core/i18n.js';
import { langmap } from '@/core/langmap.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { pakkiStorage } from '@/core/storage.js';
import { setPakkiContrastLevel, setPakkiFontPreset } from '@/core/theme.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '@/core/types.js';
import { SectionCard, SegmentedControl, Select, Switch } from '@/ui/index.js';
import styles from '@/views/settings/settings.module.scss';

export const GeneralSection = memo(() => {
	const pakkiFont = usePref('pakkiFont');
	const pakkiContrast = usePref('pakkiContrast');

	const animatedMfm = usePref('animatedMfm');
	const enablePullToRefresh = usePref('enablePullToRefresh');
	const useStickyIcons = usePref('useStickyIcons');
	const alwaysCollapseRenotes = usePref('alwaysCollapseRenotes');
	const imageNewTab = usePref('imageNewTab');
	const nsfw = usePref('nsfw');
	const oneImageAppearance = usePref('mediaListWithOneImageAppearance');
	const mediaGridWide = usePref('showMediaListByGridInWideArea');
	const emojiStyle = usePref('emojiStyle');

	const currentUiLang = pakkiStorage.getItem('lang') ?? resolveActiveLang();
	const uiLangOptions = useMemo(() => {
		const rawList = typeof _LANGS_ !== 'undefined'
			? _LANGS_
			: Object.entries(langmap).map(([code, meta]) => [code, meta.nativeName] as [string, string]);
		return rawList.map(([code, label]) => ({ value: code, label: `${label} (${code})` }));
	}, []);

	return (
		<div className={styles.stack}>
			<SectionCard title={i18n.ts.uiLanguage} icon="language">
				<div className={styles.stack}>
					<Select
						label={i18n.ts.uiLanguage}
						value={currentUiLang}
						options={uiLangOptions}
						searchable
						onChange={(nextLang) => {
							pakkiStorage.setItem('lang', nextLang);
							window.location.reload();
						}}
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
								{ value: 'low', label: getPakkiCopy('pakkiContrastLow') },
								{ value: 'medium', label: getPakkiCopy('pakkiContrastMedium') },
								{ value: 'high', label: getPakkiCopy('pakkiContrastHigh') },
							]}
						/>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.appearance} icon="adjustments">
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts.enableAnimatedMfm}
						checked={animatedMfm}
						onChange={(next) => commitPref('animatedMfm', next)}
					/>
					<Switch
						label={i18n.ts._settings.enablePullToRefresh}
						checked={enablePullToRefresh}
						onChange={(next) => commitPref('enablePullToRefresh', next)}
					/>
					<Switch
						label={i18n.ts._settings.useStickyIcons}
						checked={useStickyIcons}
						onChange={(next) => commitPref('useStickyIcons', next)}
					/>
					<Switch
						label={pk('始终折叠转帖', 'Always collapse renotes', 'リノートを常に折りたたむ')}
						checked={alwaysCollapseRenotes}
						onChange={(next) => commitPref('alwaysCollapseRenotes', next)}
					/>
					<Switch
						label={i18n.ts.openImageInNewTab}
						checked={imageNewTab}
						onChange={(next) => commitPref('imageNewTab', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title={pk('媒体与表情符号', 'Media & Emoji', 'メディアと絵文字')} icon="photo">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Select
							label={i18n.ts.displayOfSensitiveMedia}
							value={nsfw}
							onChange={(next) => commitPref('nsfw', next)}
							options={[
								{ value: 'respect', label: i18n.ts._displayOfSensitiveMedia.respect },
								{ value: 'force', label: i18n.ts._displayOfSensitiveMedia.force },
								{ value: 'ignore', label: i18n.ts._displayOfSensitiveMedia.ignore },
							]}
						/>
						<Select
							label={i18n.ts.mediaListWithOneImageAppearance}
							value={oneImageAppearance}
							onChange={(next) => commitPref('mediaListWithOneImageAppearance', next)}
							options={[
								{ value: 'expand', label: pk('展开（原始比例）', 'Expand (Natural ratio)', '展開（元の比率）') },
								{ value: '16_9', label: '16:9' },
								{ value: '1_1', label: pk('1:1 正方形', '1:1 Square', '1:1 正方形') },
								{ value: '2_3', label: pk('2:3 竖图', '2:3 Portrait', '2:3 縦長') },
							]}
						/>
						<Select
							label={i18n.ts.emojiStyle}
							value={emojiStyle}
							onChange={(next) => commitPref('emojiStyle', next)}
							options={[
								{ value: 'twemoji', label: 'Twemoji' },
								{ value: 'fluentEmoji', label: 'Fluent Emoji' },
								{ value: 'native', label: i18n.ts.native },
							]}
						/>
					</div>
					<Switch
						label={i18n.ts.showMediaListByGridInWideArea}
						checked={mediaGridWide}
						onChange={(next) => commitPref('showMediaListByGridInWideArea', next)}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
