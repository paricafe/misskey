/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { h } from '../../../shell/h.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiPref,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { isPakkiLockedPrefKey } from '../../../core/pakki-locks.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { PakkiMfmProvider } from '../../../mfm/mfm-context.js';
import {
	pakkiPromiseDialog,
	pakkiSuccess,
	pakkiToast,
} from '../../../overlays/PakkiOverlayHost.js';
import {
	PakkiButton,
	PakkiFolder,
	PakkiFormLink,
	PakkiFormSection,
	PakkiFormSlot,
	PakkiInfo,
	PakkiInput,
	PakkiPreferenceContainer,
	PakkiSelect,
	PakkiSwitch,
} from '../../../ui/index.js';
import type { PakkiSelectItem } from '../../../ui/index.js';
import { PakkiSearchMarker } from '../shell/PakkiSearchMarker.js';
import styles from './pakki-settings-general.module.scss';

export type PakkiSettingsPreferencesPageProps = {
	onNavigate?: (path: string) => void;
};

type DataSaverState = {
	media: boolean;
	avatar: boolean;
	urlPreviewThumbnail: boolean;
	disableUrlPreview: boolean;
	code: boolean;
};

const DEFAULT_DATA_SAVER: DataSaverState = {
	media: false,
	avatar: false,
	urlPreviewThumbnail: false,
	disableUrlPreview: false,
	code: false,
};

type EmojiIndexLang = 'en-US' | 'ja-JP' | 'ja-JP_hira';

const EMOJI_INDEX_LANGS: readonly { lang: EmojiIndexLang; label: string }[] = [
	{ lang: 'ja-JP', label: '日本語' },
	{ lang: 'ja-JP_hira', label: '日本語 (ひらがな)' },
	{ lang: 'en-US', label: 'English' },
];

function useIsPrefLocked(prefKey: string): boolean {
	const bridge = useOptionalPakkiSettingsBridge();
	return isPakkiLockedPrefKey(prefKey) || Boolean(bridge?.prefs.isLocked(prefKey));
}

function PrefWrapper({
	prefKey,
	children,
}: {
	prefKey: string;
	children: (state: { isLocked: boolean }) => ReactNode;
}) {
	const isLocked = useIsPrefLocked(prefKey);

	return h(
		'div',
		{
			'data-pakki-pref-key': prefKey,
			'data-pakki-locked': isLocked ? 'true' : undefined,
		},
		h(
			PakkiPreferenceContainer,
			{ prefKey },
			children({ isLocked }),
		),
	);
}

function PrefSwitchRow({
	prefKey,
	defaultValue = false,
	invert = false,
	label,
	caption,
	keywords,
}: {
	prefKey: string;
	defaultValue?: boolean;
	invert?: boolean;
	label: ReactNode;
	caption?: ReactNode;
	keywords?: readonly string[];
}) {
	const [value, setValue] = usePakkiPref<boolean | undefined>(prefKey, defaultValue);
	const raw = value === undefined ? defaultValue : Boolean(value);
	const checked = invert ? !raw : raw;

	return h(
		PakkiSearchMarker,
		{ keywords: keywords ? [...keywords, prefKey] : [prefKey] },
		h(PrefWrapper, {
			prefKey,
			children: ({ isLocked }) =>
				h(
					PakkiSwitch,
					{
						checked,
						disabled: isLocked,
						onChange: (next) => {
							if (!isLocked) setValue(invert ? !next : next);
						},
						caption,
					},
					label,
				),
		}),
	);
}

function PrefSelectRow<T extends string | null>({
	prefKey,
	defaultValue,
	label,
	caption,
	items,
	keywords,
}: {
	prefKey: string;
	defaultValue: T;
	label: ReactNode;
	caption?: ReactNode;
	items: readonly PakkiSelectItem<T>[];
	keywords?: readonly string[];
}) {
	const [value, setValue] = usePakkiPref<T | undefined>(prefKey, defaultValue);
	const resolvedValue = value === undefined ? defaultValue : value;

	return h(
		PakkiSearchMarker,
		{ keywords: keywords ? [...keywords, prefKey] : [prefKey] },
		h(PrefWrapper, {
			prefKey,
			children: ({ isLocked }) =>
				h(PakkiSelect<T>, {
					value: resolvedValue,
					items: [...items],
					disabled: isLocked,
					onChange: (next) => {
						if (!isLocked) setValue(next);
					},
					label,
					caption,
				}),
		}),
	);
}

function PrefNumberRow({
	prefKey,
	defaultValue,
	label,
	caption,
	min,
	max,
	keywords,
}: {
	prefKey: string;
	defaultValue: number;
	label: ReactNode;
	caption?: ReactNode;
	min?: number;
	max?: number;
	keywords?: readonly string[];
}) {
	const [value, setValue] = usePakkiPref<number | undefined>(prefKey, defaultValue);
	const resolvedValue =
		typeof value === 'number' && Number.isFinite(value) ? value : defaultValue;
	const [draft, setDraft] = useState<number>(resolvedValue);

	useEffect(() => {
		setDraft(resolvedValue);
	}, [resolvedValue]);

	return h(
		PakkiSearchMarker,
		{ keywords: keywords ? [...keywords, prefKey] : [prefKey] },
		h(PrefWrapper, {
			prefKey,
			children: ({ isLocked }) =>
				h(PakkiInput, {
					value: draft,
					type: 'number',
					min,
					max,
					disabled: isLocked,
					label,
					caption,
					onChange: (next) => {
						const parsed = Number(next);
						setDraft(Number.isFinite(parsed) ? parsed : 0);
						if (isLocked || !Number.isFinite(parsed)) return;
						const clamped = Math.max(
							min ?? -Infinity,
							Math.min(max ?? Infinity, Math.round(parsed)),
						);
						setValue(clamped);
					},
				}),
		}),
	);
}

function DataSaverSwitch({
	field,
	label,
	caption,
}: {
	field: keyof DataSaverState;
	label: ReactNode;
	caption?: ReactNode;
}) {
	const [dataSaver, setDataSaver] = usePakkiPref<DataSaverState>('dataSaver', DEFAULT_DATA_SAVER);
	const isLocked = useIsPrefLocked('dataSaver');
	const current = { ...DEFAULT_DATA_SAVER, ...(dataSaver ?? {}) };

	return h(
		PakkiPreferenceContainer,
		{ prefKey: 'dataSaver' },
		h(
			PakkiSwitch,
			{
				checked: Boolean(current[field]),
				disabled: isLocked,
				caption,
				onChange: (next) => {
					if (isLocked) return;
					setDataSaver({
						...current,
						[field]: next,
					});
				},
			},
			label,
		),
	);
}

export function PakkiSettingsPreferencesPage({
	onNavigate,
}: PakkiSettingsPreferencesPageProps) {
	const bridge = useOptionalPakkiSettingsBridge();
	const [emojiStyle] = usePakkiPref<string>('emojiStyle', 'twemoji');
	const [additionalIndexes] = usePakkiStoreValue<Record<string, unknown>>(
		'additionalUnicodeEmojiIndexes',
		{},
	);

	const handleDownloadEmojiIndex = useCallback(
		async (lang: EmojiIndexLang) => {
			if (!bridge?.downloadEmojiIndex) return;
			await pakkiPromiseDialog(bridge.downloadEmojiIndex(lang));
			pakkiSuccess();
		},
		[bridge],
	);

	const handleRemoveEmojiIndex = useCallback(
		async (lang: EmojiIndexLang) => {
			if (!bridge?.removeEmojiIndex) return;
			await bridge.removeEmojiIndex(lang);
			pakkiToast(pakkiI18n.ts.done);
		},
		[bridge],
	);

	const deviceItems: PakkiSelectItem<'auto' | 'desktop' | 'tablet' | 'smartphone'>[] = [
		{ label: pakkiI18n.ts.auto, value: 'auto' },
		{ label: pakkiI18n.ts.desktop, value: 'desktop' },
		{ label: pakkiI18n.ts.tablet, value: 'tablet' },
		{ label: pakkiI18n.ts.smartphone, value: 'smartphone' },
	];

	const emojiStyleItems: PakkiSelectItem<'native' | 'twemoji' | 'fluent'>[] = [
		{ label: pakkiI18n.ts.native, value: 'native' },
		{ label: 'Twemoji', value: 'twemoji' },
		{ label: 'Fluent Emoji', value: 'fluent' },
	];

	const fontSizeItems: PakkiSelectItem<'0.9' | '1' | '1.1' | '1.2'>[] = [
		{ label: pakkiI18n.ts.small, value: '0.9' },
		{ label: pakkiI18n.ts.medium, value: '1' },
		{ label: pakkiI18n.ts.large, value: '1.1' },
		{ label: `${pakkiI18n.ts.large}+`, value: '1.2' },
	];

	const instanceTickerItems: PakkiSelectItem<'none' | 'remote' | 'always'>[] = [
		{ label: pakkiI18n.ts._instanceTicker.none, value: 'none' },
		{ label: pakkiI18n.ts._instanceTicker.remote, value: 'remote' },
		{ label: pakkiI18n.ts._instanceTicker.always, value: 'always' },
	];

	const reactionSizeItems: PakkiSelectItem<'small' | 'medium' | 'large'>[] = [
		{ label: pakkiI18n.ts.small, value: 'small' },
		{ label: pakkiI18n.ts.medium, value: 'medium' },
		{ label: pakkiI18n.ts.large, value: 'large' },
	];

	const visibilityItems: PakkiSelectItem<'public' | 'home' | 'followers' | 'specified'>[] = [
		{ label: pakkiI18n.ts._visibility.public, value: 'public' },
		{ label: pakkiI18n.ts._visibility.home, value: 'home' },
		{ label: pakkiI18n.ts._visibility.followers, value: 'followers' },
		{ label: pakkiI18n.ts._visibility.specified, value: 'specified' },
	];

	const sensitiveMediaItems: PakkiSelectItem<'respect' | 'force' | 'ignore'>[] = [
		{ label: pakkiI18n.ts._displayOfSensitiveMedia.respect, value: 'respect' },
		{ label: pakkiI18n.ts._displayOfSensitiveMedia.force, value: 'force' },
		{ label: pakkiI18n.ts._displayOfSensitiveMedia.ignore, value: 'ignore' },
	];

	return h(
		'div',
		{ className: styles.pageStack, 'data-pakki-page': 'preferences' },
		h(PakkiSearchMarker, {
			keywords: ['general', 'device', 'display'],
			children: ({ isParentOfTarget }) =>
				h(
					PakkiFolder,
					{
						key: isParentOfTarget ? 'general-match' : 'general',
						label: pakkiI18n.ts.general,
						icon: h('i', { className: 'ti ti-adjustments', 'aria-hidden': true }),
						defaultOpen: true,
					},
					h(
						PakkiFormSection,
						null,
						h(
							'div',
							{ className: styles.sectionContent },
							h(PrefSelectRow, {
								prefKey: 'overridedDeviceKind',
								defaultValue: 'auto',
								label: pakkiI18n.ts.overridedDeviceKind,
								items: deviceItems,
								keywords: ['device', 'mobile', 'desktop'],
							}),
							h(PrefSwitchRow, {
								prefKey: 'showTitlebar',
								defaultValue: true,
								label: pakkiI18n.ts.showTitlebar,
							}),
							h(PrefSwitchRow, {
								prefKey: 'showAvatarDecorations',
								defaultValue: true,
								label: pakkiI18n.ts.showAvatarDecorations,
							}),
							h(PrefSwitchRow, {
								prefKey: 'alwaysConfirmFollow',
								defaultValue: false,
								label: pakkiI18n.ts.alwaysConfirmFollow,
							}),
							h(PrefSwitchRow, {
								prefKey: 'highlightSensitiveMedia',
								defaultValue: true,
								label: pakkiI18n.ts.highlightSensitiveMedia,
							}),
							h(PrefSwitchRow, {
								prefKey: 'confirmWhenRevealingSensitiveMedia',
								defaultValue: false,
								label: pakkiI18n.ts.confirmWhenRevealingSensitiveMedia,
							}),
							h(PrefSwitchRow, {
								prefKey: 'advancedMfm',
								defaultValue: true,
								label: pakkiI18n.ts.enableAdvancedMfm,
							}),
							onNavigate
								? h(
										PakkiFormLink,
										{
											icon: h('i', { className: 'ti ti-list-details', 'aria-hidden': true }),
											onClick: () => onNavigate('/settings/navbar'),
										},
										pakkiI18n.ts.navbar,
									)
								: null,
						),
					),
				),
		}),
		h(PakkiSearchMarker, {
			keywords: ['appearance', 'font', 'blur', 'avatar', 'emoji', 'animation'],
			children: ({ isParentOfTarget }) =>
				h(
					PakkiFolder,
					{
						key: isParentOfTarget ? 'appearance-match' : 'appearance',
						label: pakkiI18n.ts.appearance,
						icon: h('i', { className: 'ti ti-sparkles', 'aria-hidden': true }),
						defaultOpen: isParentOfTarget,
					},
					h(
						PakkiFormSection,
						null,
						h(
							'div',
							{ className: styles.sectionContent },
							h(PrefSwitchRow, {
								prefKey: 'useSystemFont',
								defaultValue: false,
								label: pakkiI18n.ts.useSystemFont,
							}),
							h(PrefSelectRow, {
								prefKey: 'fontSize',
								defaultValue: '1',
								label: pakkiI18n.ts.fontSize,
								items: fontSizeItems,
							}),
							h(PrefSwitchRow, {
								prefKey: 'squareAvatars',
								defaultValue: false,
								label: pakkiI18n.ts.squareAvatars,
							}),
							h(PrefSwitchRow, {
								prefKey: 'disableShowingAnimatedImages',
								defaultValue: false,
								label: pakkiI18n.ts.disableShowingAnimatedImages,
								caption: pakkiI18n.ts.disableShowingAnimatedImages_caption,
							}),
							h(PrefSwitchRow, {
								prefKey: 'animation',
								defaultValue: true,
								invert: true,
								label: pakkiI18n.ts.reduceUiAnimation,
							}),
							h(PrefSwitchRow, {
								prefKey: 'animatedMfm',
								defaultValue: true,
								label: pakkiI18n.ts.enableAnimatedMfm,
							}),
							h(PrefSwitchRow, {
								prefKey: 'useBlurEffect',
								defaultValue: true,
								label: pakkiI18n.ts.useBlurEffect,
							}),
							h(PrefSwitchRow, {
								prefKey: 'useBlurEffectForModal',
								defaultValue: true,
								label: pakkiI18n.ts.useBlurEffectForModal,
							}),
							h(PrefSelectRow, {
								prefKey: 'instanceTicker',
								defaultValue: 'remote',
								label: pakkiI18n.ts.instanceTicker,
								items: instanceTickerItems,
							}),
							h(PrefSelectRow, {
								prefKey: 'reactionsDisplaySize',
								defaultValue: 'medium',
								label: pakkiI18n.ts.reactionsDisplaySize,
								items: reactionSizeItems,
							}),
							h(PrefSwitchRow, {
								prefKey: 'limitWidthOfReaction',
								defaultValue: false,
								label: pakkiI18n.ts.limitWidthOfReaction,
							}),
							h(PrefSelectRow, {
								prefKey: 'emojiStyle',
								defaultValue: 'twemoji',
								label: pakkiI18n.ts.emojiStyle,
								items: emojiStyleItems,
							}),
							h(
								PakkiFormSlot,
								{ label: pakkiI18n.ts.preview },
								h(
									PakkiMfmProvider,
									{ value: { emojiStyle: emojiStyle || 'twemoji' } },
									h(
										'div',
										{
											className: styles.emojiPreviewRow,
											'data-pakki-emoji-style': emojiStyle,
										},
										h(PakkiMfm, { text: '👍 ❤️ 😆 🤔 🎉' }),
									),
								),
							),
							onNavigate
								? h(
										PakkiFormLink,
										{
											icon: h('i', { className: 'ti ti-code', 'aria-hidden': true }),
											onClick: () => onNavigate('/settings/custom-css'),
										},
										pakkiI18n.ts.customCss,
									)
								: null,
						),
					),
				),
		}),
		h(PakkiSearchMarker, {
			keywords: ['behavior', 'postForm', 'visibility', 'sensitive'],
			children: ({ isParentOfTarget }) =>
				h(
					PakkiFolder,
					{
						key: isParentOfTarget ? 'behavior-match' : 'behavior',
						label: pakkiI18n.ts.behavior,
						icon: h('i', { className: 'ti ti-click', 'aria-hidden': true }),
						defaultOpen: isParentOfTarget,
					},
					h(
						PakkiFormSection,
						null,
						h(
							'div',
							{ className: styles.sectionContent },
							h(PrefSelectRow, {
								prefKey: 'defaultNoteVisibility',
								defaultValue: 'public',
								label: pakkiI18n.ts.defaultNoteVisibility,
								items: visibilityItems,
							}),
							h(PrefSwitchRow, {
								prefKey: 'rememberNoteVisibility',
								defaultValue: false,
								label: pakkiI18n.ts.rememberNoteVisibility,
							}),
							h(PrefSwitchRow, {
								prefKey: 'defaultNoteLocalOnly',
								defaultValue: false,
								label: pakkiI18n.ts._visibility.disableFederation,
							}),
							h(PrefSwitchRow, {
								prefKey: 'keepCw',
								defaultValue: false,
								label: pakkiI18n.ts.keepCw,
							}),
							h(PrefSwitchRow, {
								prefKey: 'confirmOnReact',
								defaultValue: false,
								label: pakkiI18n.ts.confirmOnReact,
							}),
							h(PrefSelectRow, {
								prefKey: 'nsfw',
								defaultValue: 'respect',
								label: pakkiI18n.ts.displayOfSensitiveMedia,
								items: sensitiveMediaItems,
							}),
						),
					),
				),
		}),
		h(PakkiSearchMarker, {
			keywords: ['timeline', 'scroll', 'postForm', 'notes'],
			children: ({ isParentOfTarget }) =>
				h(
					PakkiFolder,
					{
						key: isParentOfTarget ? 'timeline-match' : 'timeline',
						label: pakkiI18n.ts._settings.timelineAndNote,
						icon: h('i', { className: 'ti ti-timeline', 'aria-hidden': true }),
						defaultOpen: isParentOfTarget,
					},
					h(
						PakkiFormSection,
						null,
						h(
							'div',
							{ className: styles.sectionContent },
							h(PrefSwitchRow, {
								prefKey: 'enableInfiniteScroll',
								defaultValue: true,
								label: pakkiI18n.ts.enableInfiniteScroll,
							}),
							h(PrefSwitchRow, {
								prefKey: 'showFixedPostForm',
								defaultValue: false,
								label: pakkiI18n.ts.showFixedPostForm,
							}),
							h(PrefSwitchRow, {
								prefKey: 'showFixedPostFormInChannel',
								defaultValue: true,
								label: pakkiI18n.ts.showFixedPostFormInChannel,
							}),
							h(PrefSwitchRow, {
								prefKey: 'collapseRenotes',
								defaultValue: true,
								label: pakkiI18n.ts.collapseRenotes,
								caption: pakkiI18n.ts.collapseRenotesDescription,
							}),
							h(PrefSwitchRow, {
								prefKey: 'showNoteActionsOnlyHover',
								defaultValue: true,
								label: pakkiI18n.ts.showNoteActionsOnlyHover,
							}),
							h(PrefSwitchRow, {
								prefKey: 'showClipButtonInNoteFooter',
								defaultValue: false,
								label: pakkiI18n.ts.showClipButtonInNoteFooter,
							}),
							h(PrefSwitchRow, {
								prefKey: 'showReactionsCount',
								defaultValue: false,
								label: pakkiI18n.ts.showReactionsCount,
							}),
						),
					),
				),
		}),
		h(PakkiSearchMarker, {
			keywords: ['performance', 'cache', 'dataSaver', 'emojiDictionary'],
			children: ({ isParentOfTarget }) =>
				h(
					PakkiFolder,
					{
						key: isParentOfTarget ? 'performance-match' : 'performance',
						label: pakkiI18n.ts.performance,
						icon: h('i', { className: 'ti ti-bolt', 'aria-hidden': true }),
						defaultOpen: isParentOfTarget,
					},
					h(
						PakkiFormSection,
						null,
						h(
							'div',
							{ className: styles.sectionContent },
							h(PrefNumberRow, {
								prefKey: 'numberOfPageCache',
								defaultValue: 5,
								min: 0,
								max: 20,
								label: pakkiI18n.ts.numberOfPageCache,
								caption: pakkiI18n.ts.numberOfPageCacheDescription,
							}),
							h('div', { role: 'separator', className: styles.divider }),
							h(
								PakkiInfo,
								null,
								pakkiI18n.ts.dataSaver,
							),
							h(DataSaverSwitch, {
								field: 'media',
								label: pakkiI18n.ts._dataSaver._media.title,
								caption: pakkiI18n.ts._dataSaver._media.description,
							}),
							h(DataSaverSwitch, {
								field: 'avatar',
								label: pakkiI18n.ts._dataSaver._avatar.title,
								caption: pakkiI18n.ts._dataSaver._avatar.description,
							}),
							h(DataSaverSwitch, {
								field: 'urlPreviewThumbnail',
								label: pakkiI18n.ts._dataSaver._urlPreviewThumbnail.title,
								caption: pakkiI18n.ts._dataSaver._urlPreviewThumbnail.description,
							}),
							h(DataSaverSwitch, {
								field: 'disableUrlPreview',
								label: pakkiI18n.ts._dataSaver._disableUrlPreview.title,
								caption: pakkiI18n.ts._dataSaver._disableUrlPreview.description,
							}),
							h(DataSaverSwitch, {
								field: 'code',
								label: pakkiI18n.ts._dataSaver._code.title,
								caption: pakkiI18n.ts._dataSaver._code.description,
							}),
							bridge
								? h(
										PakkiFormSlot,
										{ label: pakkiI18n.ts.additionalEmojiDictionary },
										h(
											'div',
											{ className: styles.rowActions },
											EMOJI_INDEX_LANGS.map(({ lang, label }) => {
												const installed = Boolean(additionalIndexes?.[lang]);
												return installed
													? h(
															PakkiButton,
															{
																key: lang,
																danger: true,
																onClick: () => {
																	void handleRemoveEmojiIndex(lang);
																},
															},
															h('i', { className: 'ti ti-trash', 'aria-hidden': true }),
															' ',
															`${pakkiI18n.ts.remove} (${label})`,
														)
													: h(
															PakkiButton,
															{
																key: lang,
																onClick: () => {
																	void handleDownloadEmojiIndex(lang);
																},
															},
															h('i', { className: 'ti ti-download', 'aria-hidden': true }),
															' ',
															label,
														);
											}),
										),
									)
								: null,
						),
					),
				),
		}),
	);
}
