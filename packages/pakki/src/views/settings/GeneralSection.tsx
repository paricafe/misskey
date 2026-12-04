/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useMemo } from 'react';
import { canAccessDirectMessages } from '@/core/direct-message.js';
import { i18n, resolveActiveLang } from '@/core/i18n.js';
import { langmap } from '@/core/langmap.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { useSession } from '@/core/session.js';
import { pakkiStorage } from '@/core/storage.js';
import type { PakkiNoteVisibility } from '@/core/types.js';
import { SectionCard, Select, Switch } from '@/ui/index.js';
import styles from '@/views/settings/settings.module.scss';

export const GeneralSection = memo(() => {
	const { account: me, instance: inst } = useSession();

	const emojiStyle = usePref('emojiStyle');
	const keepCw = usePref('keepCw');
	const rememberNoteVisibility = usePref('rememberNoteVisibility');
	const defaultNoteVisibility = usePref('defaultNoteVisibility');
	const defaultNoteLocalOnly = usePref('defaultNoteLocalOnly');
	const nsfw = usePref('nsfw');
	const oneImageAppearance = usePref('mediaListWithOneImageAppearance');
	const mediaGridWide = usePref('showMediaListByGridInWideArea');
	const showClipFooter = usePref('showClipButtonInNoteFooter');
	const imageNewTab = usePref('imageNewTab');
	const expandUrlPreview = usePref('expandUrlPreviewAutomatically');
	const autoplayEmbededPlayer = usePref('autoplayEmbededPlayerOfUrlPreview');
	const chatShowSenderName = usePref('chat.showSenderName');
	const chatSendOnEnter = usePref('chat.sendOnEnter');
	const animatedMfm = usePref('animatedMfm');
	const enableHorizontalSwipe = usePref('enableHorizontalSwipe');
	const enablePullToRefresh = usePref('enablePullToRefresh');
	const makeSelectable = usePref('makeEveryTextElementsSelectable');
	const contextMenu = usePref('contextMenu');
	const useBlurEffect = usePref('useBlurEffect');
	const useBlurEffectForModal = usePref('useBlurEffectForModal');
	const highQualityPlaceholder = usePref('enableHighQualityImagePlaceholders');
	const useStickyIcons = usePref('useStickyIcons');

	const currentUiLang = pakkiStorage.getItem('lang') ?? resolveActiveLang();
	const uiLangOptions = useMemo(() => {
		const rawList = typeof _LANGS_ !== 'undefined'
			? _LANGS_
			: Object.entries(langmap).map(([code, meta]) => [code, meta.nativeName] as [string, string]);
		return rawList.map(([code, label]) => ({ value: code, label: `${label} (${code})` }));
	}, []);

	const defaultNoteVisOptions: { value: PakkiNoteVisibility; label: string }[] = [
		{ value: 'public', label: i18n.ts._visibility.public },
		{ value: 'home', label: i18n.ts._visibility.home },
		{ value: 'followers', label: i18n.ts._visibility.followers },
		{ value: 'specified', label: i18n.ts._visibility.specified },
	];

	const showChatSection = !me || canAccessDirectMessages(me, inst.federation);

	return (
		<div className={styles.stack}>
			<SectionCard title={i18n.ts.general} icon="settings">
				<div className={styles.stack}>
					<div className={styles.splitGrid}>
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
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.postForm} icon="edit">
				<div className={styles.stack}>
					<div className={styles.stackSm}>
						<Switch
							label={i18n.ts.keepCw}
							checked={keepCw}
							onChange={(next) => commitPref('keepCw', next)}
						/>
						<Switch
							label={i18n.ts.rememberNoteVisibility}
							checked={rememberNoteVisibility}
							onChange={(next) => commitPref('rememberNoteVisibility', next)}
						/>
					</div>
					<div className={styles.splitGrid}>
						<Select
							label={i18n.ts.defaultNoteVisibility}
							value={defaultNoteVisibility}
							disabled={rememberNoteVisibility}
							options={defaultNoteVisOptions}
							onChange={(next) => commitPref('defaultNoteVisibility', next)}
						/>
					</div>
					<Switch
						label={i18n.ts._visibility.disableFederation}
						checked={defaultNoteLocalOnly}
						disabled={rememberNoteVisibility}
						onChange={(next) => commitPref('defaultNoteLocalOnly', next)}
					/>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts._settings.timelineAndNote} icon="notes">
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
								{ value: 'expand', label: i18n.ts.default },
								{ value: '16_9', label: i18n.tsx.limitTo({ x: '16:9' }) },
								{ value: '1_1', label: i18n.tsx.limitTo({ x: '1:1' }) },
								{ value: '2_3', label: i18n.tsx.limitTo({ x: '2:3' }) },
							]}
						/>
					</div>
					<div className={styles.stackSm}>
						<Switch
							label={i18n.ts.showMediaListByGridInWideArea}
							checked={mediaGridWide}
							onChange={(next) => commitPref('showMediaListByGridInWideArea', next)}
						/>
						<Switch
							label={i18n.ts.showClipButtonInNoteFooter}
							checked={showClipFooter}
							onChange={(next) => commitPref('showClipButtonInNoteFooter', next)}
						/>
						<Switch
							label={i18n.ts.openImageInNewTab}
							checked={imageNewTab}
							onChange={(next) => commitPref('imageNewTab', next)}
						/>
						<Switch
							label={i18n.ts._settings.expandUrlPreviewAutomatically}
							checked={expandUrlPreview}
							onChange={(next) => commitPref('expandUrlPreviewAutomatically', next)}
						/>
						<Switch
							label={i18n.ts._settings.autoplayEmbededPlayerOfUrlPreview}
							checked={autoplayEmbededPlayer}
							onChange={(next) => commitPref('autoplayEmbededPlayerOfUrlPreview', next)}
						/>
					</div>
				</div>
			</SectionCard>

			{showChatSection && (
				<SectionCard title={i18n.ts.directMessage} icon="messages">
					<div className={styles.stackSm}>
						<Switch
							label={i18n.ts._settings._chat.showSenderName}
							checked={chatShowSenderName}
							onChange={(next) => commitPref('chat.showSenderName', next)}
						/>
						<Switch
							label={i18n.ts._settings._chat.sendOnEnter}
							checked={chatSendOnEnter}
							onChange={(next) => commitPref('chat.sendOnEnter', next)}
						/>
					</div>
				</SectionCard>
			)}

			<SectionCard title={i18n.ts.accessibility} icon="accessible">
				<div className={styles.stack}>
					<div className={styles.stackSm}>
						<Switch
							label={i18n.ts.enableAnimatedMfm}
							checked={animatedMfm}
							onChange={(next) => commitPref('animatedMfm', next)}
						/>
						<Switch
							label={i18n.ts.enableHorizontalSwipe}
							checked={enableHorizontalSwipe}
							onChange={(next) => commitPref('enableHorizontalSwipe', next)}
						/>
						<Switch
							label={i18n.ts._settings.enablePullToRefresh}
							checked={enablePullToRefresh}
							onChange={(next) => commitPref('enablePullToRefresh', next)}
						/>
						<Switch
							label={i18n.ts._settings.makeEveryTextElementsSelectable}
							checked={makeSelectable}
							onChange={(next) => commitPref('makeEveryTextElementsSelectable', next)}
						/>
					</div>
					<Select<'app' | 'appWithShift' | 'native'>
						label={i18n.ts._contextMenu.title}
						value={contextMenu}
						onChange={(next) => commitPref('contextMenu', next)}
						options={[
							{ value: 'app', label: i18n.ts._contextMenu.app },
							{ value: 'appWithShift', label: i18n.ts._contextMenu.appWithShift },
							{ value: 'native', label: i18n.ts._contextMenu.native },
						]}
					/>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.performance} icon="bolt">
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts.useBlurEffect}
						checked={useBlurEffect}
						onChange={(next) => commitPref('useBlurEffect', next)}
					/>
					<Switch
						label={i18n.ts.useBlurEffectForModal}
						checked={useBlurEffectForModal}
						onChange={(next) => commitPref('useBlurEffectForModal', next)}
					/>
					<Switch
						label={i18n.ts._settings.enableHighQualityImagePlaceholders}
						checked={highQualityPlaceholder}
						onChange={(next) => commitPref('enableHighQualityImagePlaceholders', next)}
					/>
					<Switch
						label={i18n.ts._settings.useStickyIcons}
						checked={useStickyIcons}
						onChange={(next) => commitPref('useStickyIcons', next)}
					/>
				</div>
			</SectionCard>
		</div>
	);
});
