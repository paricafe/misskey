/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo } from 'react';
import { i18n, resolveActiveLang, tr } from '@/core/i18n.js';
import { langmap } from '@/core/langmap.js';
import { getPakkiCopy, pk } from '@/core/pakki-copy.js';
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

			<SectionCard title={tr(i18n.ts.appearance, 'Behavior & Motion')} icon="adjustments">
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts._settings.uiAnimations}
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
						label={pk('点击帖文内容打开详情', 'Click note body to open detail', 'ノート本文をクリックして詳細を開く')}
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
						label={pk('悬停时显示完整时间', 'Show full timestamp on hover', 'ホバー時に詳細な日時を表示')}
						caption={prefLockCaption('showDetailTimeWhenHover')}
						disabled={isPakkiLockedPrefKey('showDetailTimeWhenHover')}
						checked={showDetailTimeWhenHover}
						onChange={(next) => commitPref('showDetailTimeWhenHover', next)}
					/>
					<Switch
						label={pk('始终折叠转帖', 'Always collapse renotes', 'リノートを常に折りたたむ')}
						checked={alwaysCollapseRenotes}
						onChange={(next) => commitPref('alwaysCollapseRenotes', next)}
					/>
					<Switch
						label={pk('折叠回复中的原帖', 'Collapse parent notes in replies', '返信先のノートを折りたたむ')}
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
							label={tr(i18n.ts.mediaListWithOneImageAppearance, 'Single image crop')}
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
							label={tr(i18n.ts.emojiStyle, 'Emoji Rendering Style')}
							value={emojiStyle}
							onChange={(next) => commitPref('emojiStyle', next)}
							options={[
								{ value: 'twemoji', label: pk('Twemoji', 'Twemoji', 'Twemoji') },
								{ value: 'fluentEmoji', label: pk('Fluent Emoji', 'Fluent Emoji', 'Fluent Emoji') },
								{ value: 'native', label: i18n.ts.native },
							]}
						/>
					</div>
					<Switch
						label={tr(i18n.ts.showMediaListByGridInWideArea, 'Grid layout for media galleries in wide view')}
						checked={mediaGridWide}
						onChange={(next) => commitPref('showMediaListByGridInWideArea', next)}
					/>
					<Switch
						label={pk('在表情符号周围自动插入空格', 'Insert spacing around emojis', '絵文字の前後に自動でスペースを挿入')}
						caption={prefLockCaption('emojiAutoSpacing')}
						disabled={isPakkiLockedPrefKey('emojiAutoSpacing')}
						checked={emojiAutoSpacing}
						onChange={(next) => commitPref('emojiAutoSpacing', next)}
					/>
					<Switch
						label={pk('在发帖框中实时预览自定义表情', 'Preview custom emojis inside post composer', '投稿フォーム内でカスタム絵文字をプレビュー')}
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
