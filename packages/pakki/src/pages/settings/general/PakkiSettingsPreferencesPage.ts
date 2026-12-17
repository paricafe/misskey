/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { Fragment, h } from '../../../shell/h.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiPref,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { isPakkiLockedPrefKey } from '../../../core/pakki-locks.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { DEFAULT_PAKKI_EMOJI_STYLE, pakkiEmojiStyles } from '../../../emoji/emoji-styles.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { PakkiMfmProvider } from '../../../mfm/mfm-context.js';
import {
	pakkiPromiseDialog,
	pakkiSuccess,
	pakkiToast,
} from '../../../overlays/PakkiOverlayHost.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSection, PakkiFormSlot, PakkiPreferenceContainer } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiSearchMarker } from '../shell/PakkiSearchMarker.js';
import styles from './pakki-settings-general.module.scss';
import type { PakkiEmojiStyle } from '../../../emoji/emoji-styles.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { ReactElement, ReactNode } from 'react';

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

export function usePreferenceVisibility() {
	const bridge = useOptionalPakkiSettingsBridge();
	return (prefKey: string) => !isPakkiLockedPrefKey(prefKey) && !bridge?.prefs.isLocked(prefKey);
}

function preferenceRows(visible: (key: string) => boolean, ...rows: ReactElement<{ prefKey: string }>[]) {
	return rows.filter(row => visible(row.props.prefKey)).map(row => {
		const { prefKey } = row.props;
		return h(PakkiSearchMarker, { key: prefKey, markerId: prefKey },
			h('div', { 'data-pakki-pref-key': prefKey },
				h(PakkiPreferenceContainer, { prefKey }, row),
			),
		);
	});
}

function PrefSwitchRow({ prefKey, defaultValue, label, caption }: {
	prefKey: string;
	defaultValue: boolean;
	label: ReactNode;
	caption?: ReactNode;
}) {
	const [value, setValue] = usePakkiPref<boolean | undefined>(prefKey, defaultValue);
	return h(PakkiSwitch, {
		checked: value ?? defaultValue,
		onChange: setValue,
		caption,
	}, label);
}

function PrefSelectRow<T extends string>({ prefKey, defaultValue, label, items }: {
	prefKey: string;
	defaultValue: T;
	label: ReactNode;
	items: readonly PakkiSelectItem<T>[];
}) {
	const [value, setValue] = usePakkiPref<T | undefined>(prefKey, defaultValue);
	return h(PakkiSelect<T>, {
		value: value ?? defaultValue,
		items,
		onChange: setValue,
		label,
	});
}

function PrefNumberRow({
	prefKey,
	defaultValue,
	label,
	caption,
	min,
	max,
}: {
	prefKey: string;
	defaultValue: number;
	label: ReactNode;
	caption?: ReactNode;
	min?: number;
	max?: number;
}) {
	const [value, setValue] = usePakkiPref<number | undefined>(prefKey, defaultValue);
	const resolvedValue =
		typeof value === 'number' && Number.isFinite(value) ? value : defaultValue;
	const [draft, setDraft] = useState<number>(resolvedValue);

	useEffect(() => {
		setDraft(resolvedValue);
	}, [resolvedValue]);

	return h(PakkiInput, {
		value: draft,
		type: 'number',
		min,
		max,
		label,
		caption,
		onChange: (next) => {
			const parsed = Number(next);
			setDraft(Number.isFinite(parsed) ? parsed : 0);
			if (!Number.isFinite(parsed)) return;
			setValue(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, Math.round(parsed))));
		},
	});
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
	const current = { ...DEFAULT_DATA_SAVER, ...(dataSaver ?? {}) };

	return h(
		PakkiPreferenceContainer,
		{ prefKey: 'dataSaver' },
		h(
			PakkiSwitch,
			{
				checked: Boolean(current[field]),
				caption,
				onChange: (next) => {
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

export function PakkiSettingsDisplayOptions() {
	const visible = usePreferenceVisibility();
	const [savedEmojiStyle] = usePakkiPref<PakkiEmojiStyle | undefined>('emojiStyle', undefined);
	const emojiStyle = savedEmojiStyle ?? DEFAULT_PAKKI_EMOJI_STYLE;
	const emojiStyleItems = Object.entries(pakkiEmojiStyles).map(([value, label]) => ({
		label: label ?? pakkiI18n.ts.native,
		value: value === 'fluent' && emojiStyle === 'fluentEmoji' ? emojiStyle : value,
	}));

	const reactionSizeItems: PakkiSelectItem<'small' | 'medium' | 'large'>[] = [
		{ label: pakkiI18n.ts.small, value: 'small' },
		{ label: pakkiI18n.ts.medium, value: 'medium' },
		{ label: pakkiI18n.ts.large, value: 'large' },
	];

	const displayRows = preferenceRows(visible,
		h(PrefSwitchRow, {
			prefKey: 'disableShowingAnimatedImages',
			defaultValue: false,
			label: pakkiI18n.ts.disableShowingAnimatedImages,
			caption: pakkiI18n.ts.disableShowingAnimatedImages_caption,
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
	);
	const emojiRows = preferenceRows(visible,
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
			defaultValue: DEFAULT_PAKKI_EMOJI_STYLE,
			label: pakkiI18n.ts.emojiStyle,
			items: emojiStyleItems,
		}),
	);

	return h(Fragment, null,
		displayRows.length > 0 && h(PakkiSearchMarker, { markerId: 'display' },
			h(PakkiFormSection, { label: pakkiI18n.ts.display },
				h('div', { className: styles.sectionContent }, displayRows),
			),
		),
		emojiRows.length > 0 && h(PakkiSearchMarker, { markerId: 'emoji-style' },
			h(PakkiFormSection, { label: pakkiI18n.ts.emoji },
				h('div', { className: styles.sectionContent },
					emojiRows,
					visible('emojiStyle') && h(PakkiFormSlot, { label: pakkiI18n.ts.preview },
						h(PakkiMfmProvider, { value: { emojiStyle } },
							h('div', { className: styles.emojiPreviewRow, 'data-pakki-emoji-style': emojiStyle },
								h(PakkiMfm, { text: '👍 ❤️ 😆 🤔 🎉' }),
							),
						),
					),
				),
			),
		),
	);
}

export function PakkiSettingsPreferencesPage() {
	const bridge = useOptionalPakkiSettingsBridge();
	const visible = usePreferenceVisibility();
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

	const behaviorRows = preferenceRows(visible,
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
		h(PrefSelectRow, {
			prefKey: 'nsfw',
			defaultValue: 'respect',
			label: pakkiI18n.ts.displayOfSensitiveMedia,
			items: sensitiveMediaItems,
		}),
	);
	const timelineRows = preferenceRows(visible,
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
	);
	const cacheRows = preferenceRows(visible,
		h(PrefNumberRow, {
			prefKey: 'numberOfPageCache',
			defaultValue: 5,
			min: 0,
			max: 20,
			label: pakkiI18n.ts.numberOfPageCache,
			caption: pakkiI18n.ts.numberOfPageCacheDescription,
		}),
	);

	return h('div', { className: styles.pageStack, 'data-pakki-page': 'preferences' },
		behaviorRows.length > 0 && h(PakkiFolder, {
			label: pakkiI18n.ts.behavior,
			icon: h('i', { className: 'ti ti-click', 'aria-hidden': true }),
			defaultOpen: true,
		}, h('div', { className: styles.sectionContent }, behaviorRows)),
		timelineRows.length > 0 && h(PakkiFolder, {
			label: pakkiI18n.ts._settings.timelineAndNote,
			icon: h('i', { className: 'ti ti-timeline', 'aria-hidden': true }),
		}, h('div', { className: styles.sectionContent }, timelineRows)),
		(cacheRows.length > 0 || visible('dataSaver') || bridge) && h(PakkiFolder, {
			label: pakkiI18n.ts.performance,
			icon: h('i', { className: 'ti ti-bolt', 'aria-hidden': true }),
		},
		h('div', { className: styles.sectionContent },
			cacheRows,
			visible('dataSaver') && h(Fragment, null,
				cacheRows.length > 0 && h('div', { role: 'separator', className: styles.divider }),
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
			),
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
	);
}
