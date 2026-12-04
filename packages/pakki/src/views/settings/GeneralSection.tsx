/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo } from 'react';
import { i18n, resolveActiveLang, tr } from '@/core/i18n.js';
import { langmap } from '@/core/langmap.js';
import { isPakkiLockedPrefKey } from '@/core/pakki-locks.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { pakkiStorage } from '@/core/storage.js';
import { setPakkiContrastLevel, setPakkiFontPreset } from '@/core/theme.js';
import type { PakkiContrastLevel, PakkiFontPreset } from '@/core/types.js';
import { SectionCard, SegmentedControl, Select, Switch } from '@/ui/index.js';
import { prefLockCaption } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

export const GeneralSection = memo(() => {
	const pakkiFont = usePref('pakkiFont');
	const pakkiFontFamily = usePref('pakkiFontFamily');
	const pakkiSerifPreset = usePref('pakkiSerifPreset');
	const pakkiContrast = usePref('pakkiContrast');

	const animation = usePref('animation');
	const animatedMfm = usePref('animatedMfm');
	const enablePullToRefresh = usePref('enablePullToRefresh');
	const enableInfiniteScroll = usePref('enableInfiniteScroll');
	const noteClickToOpen = usePref('noteClickToOpen');
	const useStickyIcons = usePref('useStickyIcons');
	const showDetailTimeWhenHover = usePref('showDetailTimeWhenHover');
	const alwaysCollapseRenotes = usePref('alwaysCollapseRenotes');
	const collapseNotesRepliedTo = usePref('collapseNotesRepliedTo');
	const imageNewTab = usePref('imageNewTab');
	const nsfw = usePref('nsfw');
	const oneImageAppearance = usePref('mediaListWithOneImageAppearance');
	const mediaGridWide = usePref('showMediaListByGridInWideArea');
	const emojiStyle = usePref('emojiStyle');
	const emojiAutoSpacing = usePref('emojiAutoSpacing');
	const renderEmojiInPostForm = usePref('renderEmojiInPostForm');

	const currentUiLang = pakkiStorage.getItem('lang') ?? resolveActiveLang();
	const uiLangOptions = useMemo(() => {
		const rawList = typeof _LANGS_ !== 'undefined'
			? _LANGS_
			: Object.entries(langmap).map(([code, meta]) => [code, meta.nativeName] as [string, string]);
		return rawList.map(([code, label]) => ({ value: code, label: `${label} (${code})` }));
	}, []);

	return (
		<div className={styles.stack}>
			<SectionCard title={tr(i18n.ts.uiLanguage, 'Language & Typography')} icon="language">
				<div className={styles.stack}>
					<Select
						label={tr(i18n.ts.uiLanguage, 'Interface Language')}
						value={currentUiLang}
						options={uiLangOptions}
						searchable
						onChange={(nextLang) => {
							pakkiStorage.setItem('lang', nextLang);
							window.location.reload();
						}}
					/>

					<div className={styles.stackSm}>
						<span className={styles.mutedText}>Pakki Font Mode</span>
						<SegmentedControl<PakkiFontPreset>
							full
							value={pakkiFont}
							onChange={(next) => setPakkiFontPreset(next)}
							items={[
								{ value: 'serif', label: 'Serif' },
								{ value: 'sans', label: 'Sans' },
								{ value: 'system', label: 'System' },
							]}
						/>
					</div>

					<div className={styles.splitGrid}>
						<Select
							label="Font Family Preference"
							value={pakkiFontFamily}
							onChange={(next) => commitPref('pakkiFontFamily', next)}
							options={[
								{ value: 'sans', label: 'Sans-serif' },
								{ value: 'serif', label: 'Serif' },
								{ value: 'mono', label: 'Monospace' },
							]}
						/>
						<Select
							label="Serif Style Preset"
							value={pakkiSerifPreset}
							onChange={(next) => commitPref('pakkiSerifPreset', next)}
							options={[
								{ value: 'classic', label: 'Classic Editorial' },
								{ value: 'editorial', label: 'Modern Book' },
								{ value: 'system', label: 'System Serif' },
							]}
						/>
					</div>

					<div className={styles.stackSm}>
						<span className={styles.mutedText}>Surface Contrast</span>
						<SegmentedControl<PakkiContrastLevel>
							full
							value={pakkiContrast}
							onChange={(next) => setPakkiContrastLevel(next)}
							items={[
								{ value: 'low', label: 'Low' },
								{ value: 'medium', label: 'Medium' },
								{ value: 'high', label: 'High' },
							]}
						/>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.appearance, 'Behavior & Motion')} icon="adjustments">
				<div className={styles.stackSm}>
					<Switch
						label="UI Animations"
						caption={prefLockCaption('animation')}
						disabled={isPakkiLockedPrefKey('animation')}
						checked={animation}
						onChange={(next) => commitPref('animation', next)}
					/>
					<Switch
						label={tr(i18n.ts.enableAnimatedMfm, 'Animated MFM effects')}
						checked={animatedMfm}
						onChange={(next) => commitPref('animatedMfm', next)}
					/>
					<Switch
						label={tr(i18n.ts._settings.enablePullToRefresh, 'Enable pull to refresh')}
						checked={enablePullToRefresh}
						onChange={(next) => commitPref('enablePullToRefresh', next)}
					/>
					<Switch
						label={tr(i18n.ts.enableInfiniteScroll, 'Enable infinite scroll')}
						caption={prefLockCaption('enableInfiniteScroll')}
						disabled={isPakkiLockedPrefKey('enableInfiniteScroll')}
						checked={enableInfiniteScroll}
						onChange={(next) => commitPref('enableInfiniteScroll', next)}
					/>
					<Switch
						label={tr(i18n.ts.noteClickToOpen, 'Click note body to open detail')}
						caption={prefLockCaption('noteClickToOpen')}
						disabled={isPakkiLockedPrefKey('noteClickToOpen')}
						checked={noteClickToOpen}
						onChange={(next) => commitPref('noteClickToOpen', next)}
					/>
					<Switch
						label={tr(i18n.ts._settings.useStickyIcons, 'Sticky avatars & section headers')}
						checked={useStickyIcons}
						onChange={(next) => commitPref('useStickyIcons', next)}
					/>
					<Switch
						label={tr(i18n.ts.showDetailTimeWhenHover, 'Show full timestamp on hover')}
						caption={prefLockCaption('showDetailTimeWhenHover')}
						disabled={isPakkiLockedPrefKey('showDetailTimeWhenHover')}
						checked={showDetailTimeWhenHover}
						onChange={(next) => commitPref('showDetailTimeWhenHover', next)}
					/>
					<Switch
						label={tr(i18n.ts.alwaysCollapseRenotes, 'Always collapse renotes')}
						checked={alwaysCollapseRenotes}
						onChange={(next) => commitPref('alwaysCollapseRenotes', next)}
					/>
					<Switch
						label={tr(i18n.ts.collapseNotesRepliedTo, 'Collapse parent notes in replies')}
						caption={prefLockCaption('collapseNotesRepliedTo')}
						disabled={isPakkiLockedPrefKey('collapseNotesRepliedTo')}
						checked={collapseNotesRepliedTo}
						onChange={(next) => commitPref('collapseNotesRepliedTo', next)}
					/>
					<Switch
						label={tr(i18n.ts.openImageInNewTab, 'Open clicked images in new tab')}
						checked={imageNewTab}
						onChange={(next) => commitPref('imageNewTab', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.media, 'Media & Emoji')} icon="photo">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
						<Select
							label={tr(i18n.ts.nsfw, 'Sensitive Media (NSFW)')}
							value={nsfw}
							onChange={(next) => commitPref('nsfw', next)}
							options={[
								{ value: 'respect', label: 'Hide with warning (Respect)' },
								{ value: 'force', label: 'Always blur / hide' },
								{ value: 'ignore', label: 'Always show' },
							]}
						/>
						<Select
							label={tr(i18n.ts.mediaListWithOneImageAppearance, 'Single image crop')}
							value={oneImageAppearance}
							onChange={(next) => commitPref('mediaListWithOneImageAppearance', next)}
							options={[
								{ value: 'expand', label: 'Expand (Natural ratio)' },
								{ value: '16_9', label: '16:9' },
								{ value: '1_1', label: '1:1 Square' },
								{ value: '2_3', label: '2:3 Portrait' },
							]}
						/>
						<Select
							label={tr(i18n.ts.emojiStyle, 'Emoji Rendering Style')}
							value={emojiStyle}
							onChange={(next) => commitPref('emojiStyle', next)}
							options={[
								{ value: 'twemoji', label: 'Twemoji' },
								{ value: 'fluentEmoji', label: 'Fluent Emoji' },
								{ value: 'native', label: 'Native System Emoji' },
							]}
						/>
					</div>
					<Switch
						label={tr(i18n.ts.showMediaListByGridInWideArea, 'Grid layout for media galleries in wide view')}
						checked={mediaGridWide}
						onChange={(next) => commitPref('showMediaListByGridInWideArea', next)}
					/>
					<Switch
						label={tr(i18n.ts.emojiAutoSpacing, 'Insert spacing around emojis')}
						caption={prefLockCaption('emojiAutoSpacing')}
						disabled={isPakkiLockedPrefKey('emojiAutoSpacing')}
						checked={emojiAutoSpacing}
						onChange={(next) => commitPref('emojiAutoSpacing', next)}
					/>
					<Switch
						label={tr(i18n.ts.renderEmojiInPostForm, 'Preview custom emojis inside post composer')}
						caption={prefLockCaption('renderEmojiInPostForm')}
						disabled={isPakkiLockedPrefKey('renderEmojiInPostForm')}
						checked={renderEmojiInPostForm}
						onChange={(next) => commitPref('renderEmojiInPostForm', next)}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
