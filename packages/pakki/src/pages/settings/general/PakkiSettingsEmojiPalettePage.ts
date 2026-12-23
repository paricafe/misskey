/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef } from 'react';
import { DEFAULT_EMOJIS } from '@@/js/const.js';
import { h } from '../../../shell/h.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiPref,
} from '../../../core/settings-context.js';
import {
	pakkiConfirm,
	pakkiInputText,
	pakkiToast,
} from '../../../overlays/PakkiOverlayHost.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiDraggableList, PakkiFormSection, PakkiFormSlot } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiSearchMarker } from '../shell/PakkiSearchMarker.js';
import styles from './pakki-settings-general.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';

export type PakkiEmojiPalette = {
	id: string;
	name: string;
	emojis: string[];
};

type DraggableEmojiItem = {
	id: string;
	emoji: string;
};

function createDefaultPalettes(): PakkiEmojiPalette[] {
	return [
		{
			id: 'default',
			name: '',
			emojis: [...DEFAULT_EMOJIS],
		},
	];
}

function normalizePalettes(raw: unknown): PakkiEmojiPalette[] | null {
	if (!Array.isArray(raw)) return null;
	return raw
		.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
		.map((item, idx) => ({
			id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `palette-${idx}`,
			name: typeof item.name === 'string' ? item.name : '',
			emojis: Array.isArray(item.emojis)
				? item.emojis.filter((emoji): emoji is string => typeof emoji === 'string' && emoji.length > 0)
				: [],
		}));
}

export function PakkiSettingsEmojiPalettePage() {
	const bridge = useOptionalPakkiSettingsBridge();
	const previewBtnRef = useRef<HTMLButtonElement | null>(null);

	const [rawPalettes, setRawPalettes] = usePakkiPref<PakkiEmojiPalette[] | undefined>(
		'emojiPalettes',
		undefined,
	);
	const [legacyRawPalettes, setLegacyRawPalettes] = usePakkiPref<
		PakkiEmojiPalette[] | undefined
	>('emojiPalette', undefined);
	const [paletteForMain, setPaletteForMain] = usePakkiPref<string | null>(
		'emojiPaletteForMain',
		null,
	);
	const [paletteForReaction, setPaletteForReaction] = usePakkiPref<string | null>(
		'emojiPaletteForReaction',
		null,
	);
	const [rawPickerScale, setPickerScale] = usePakkiPref<number>('emojiPickerScale', 2);
	const [rawPickerWidth, setPickerWidth] = usePakkiPref<number>('emojiPickerWidth', 2);
	const [rawPickerHeight, setPickerHeight] = usePakkiPref<number>('emojiPickerHeight', 4);
	const [rawPickerStyle, setPickerStyle] = usePakkiPref<'auto' | 'popup' | 'drawer'>(
		'emojiPickerStyle',
		'auto',
	);
	const [rawShowRandom, setShowRandom] = usePakkiPref<boolean>(
		'emojiPickerShowRandom',
		true,
	);
	const pickerScale = rawPickerScale ?? 2;
	const pickerWidth = rawPickerWidth ?? 2;
	const pickerHeight = rawPickerHeight ?? 4;
	const pickerStyle = rawPickerStyle ?? 'auto';
	const showRandom = rawShowRandom ?? true;

	const palettes = useMemo(() => {
		const primary = normalizePalettes(rawPalettes);
		if (primary && primary.length > 0) return primary;
		const legacy = normalizePalettes(legacyRawPalettes);
		if (legacy && legacy.length > 0) return legacy;
		return createDefaultPalettes();
	}, [legacyRawPalettes, rawPalettes]);

	const commitPalettes = useCallback(
		(next: PakkiEmojiPalette[]) => {
			setRawPalettes(next);
			if (bridge?.prefs.get('emojiPalette') !== undefined) {
				setLegacyRawPalettes(next);
			}
		},
		[bridge, setLegacyRawPalettes, setRawPalettes],
	);

	const handleCreatePalette = useCallback(async () => {
		const res = await pakkiInputText({
			title: pakkiI18n.ts.create,
			text: pakkiI18n.ts.name,
			default: '',
		});
		if (res.canceled) return;
		const nextPalette: PakkiEmojiPalette = {
			id: `palette-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
			name: (res.result ?? '').trim(),
			emojis: [],
		};
		commitPalettes([...palettes, nextPalette]);
		pakkiToast(pakkiI18n.ts.saved);
	}, [commitPalettes, palettes]);

	const handleRenamePalette = useCallback(
		async (palette: PakkiEmojiPalette) => {
			const res = await pakkiInputText({
				title: pakkiI18n.ts.rename,
				text: pakkiI18n.ts.name,
				default: palette.name,
			});
			if (res.canceled) return;
			const nextName = (res.result ?? '').trim();
			commitPalettes(
				palettes.map((item) => (item.id === palette.id ? { ...item, name: nextName } : item)),
			);
		},
		[commitPalettes, palettes],
	);

	const handleDeletePalette = useCallback(
		async (palette: PakkiEmojiPalette) => {
			const label = palette.name || palette.id;
			const confirmed = await pakkiConfirm({
				type: 'warning',
				text: pakkiI18n.tsx.deleteAreYouSure({ x: label }),
			});
			if (confirmed.canceled) return;
			const next = palettes.filter((item) => item.id !== palette.id);
			commitPalettes(next);
			if (paletteForMain === palette.id) setPaletteForMain(null);
			if (paletteForReaction === palette.id) setPaletteForReaction(null);
		},
		[
			commitPalettes,
			paletteForMain,
			paletteForReaction,
			palettes,
			setPaletteForMain,
			setPaletteForReaction,
		],
	);

	const handleAddEmoji = useCallback(
		async (palette: PakkiEmojiPalette) => {
			const res = await pakkiInputText({
				title: pakkiI18n.ts.add,
				text: pakkiI18n.ts.emoji,
				default: '',
			});
			if (res.canceled) return;
			const token = (res.result ?? '').trim();
			if (!token || palette.emojis.includes(token)) return;
			commitPalettes(
				palettes.map((item) =>
					item.id === palette.id ? { ...item, emojis: [...item.emojis, token] } : item,
				),
			);
		},
		[commitPalettes, palettes],
	);

	const handleEditEmoji = useCallback(
		async (palette: PakkiEmojiPalette, index: number, currentEmoji: string) => {
			const res = await pakkiInputText({
				title: pakkiI18n.ts.edit,
				text: pakkiI18n.ts.emoji,
				default: currentEmoji,
			});
			if (res.canceled) return;
			const nextEmoji = (res.result ?? '').trim();
			if (!nextEmoji) return;
			commitPalettes(
				palettes.map((item) => {
					if (item.id !== palette.id) return item;
					const nextEmojis = [...item.emojis];
					nextEmojis[index] = nextEmoji;
					return { ...item, emojis: nextEmojis };
				}),
			);
		},
		[commitPalettes, palettes],
	);

	const handleRemoveEmoji = useCallback(
		(palette: PakkiEmojiPalette, index: number) => {
			commitPalettes(
				palettes.map((item) => {
					if (item.id !== palette.id) return item;
					return {
						...item,
						emojis: item.emojis.filter((_, idx) => idx !== index),
					};
				}),
			);
		},
		[commitPalettes, palettes],
	);

	const handleReorderPaletteEmojis = useCallback(
		(palette: PakkiEmojiPalette, nextItems: DraggableEmojiItem[]) => {
			commitPalettes(
				palettes.map((item) =>
					item.id === palette.id
						? { ...item, emojis: nextItems.map((entry) => entry.emoji) }
						: item,
				),
			);
		},
		[commitPalettes, palettes],
	);

	const handlePreview = useCallback(() => {
		const el = previewBtnRef.current;
		if (!el) return;
		if (bridge?.previewEmojiPicker) {
			bridge.previewEmojiPicker(el);
			return;
		}
		pakkiToast(pakkiI18n.ts.preview);
	}, [bridge]);

	const paletteSelectItems: PakkiSelectItem<string>[] = useMemo(
		() => [
			{ label: `(${pakkiI18n.ts.auto})`, value: '' },
			...palettes.map((palette) => ({
				label: palette.name === '' ? `(${pakkiI18n.ts.noName})` : palette.name,
				value: palette.id,
			})),
		],
		[palettes],
	);

	const scaleItems: PakkiSelectItem<number>[] = [
		{ label: pakkiI18n.ts.small, value: 1 },
		{ label: pakkiI18n.ts.medium, value: 2 },
		{ label: pakkiI18n.ts.large, value: 3 },
		{ label: `${pakkiI18n.ts.large}+`, value: 4 },
		{ label: `${pakkiI18n.ts.large}++`, value: 5 },
	];

	const widthItems: PakkiSelectItem<number>[] = [
		{ label: '5', value: 1 },
		{ label: '6', value: 2 },
		{ label: '7', value: 3 },
		{ label: '8', value: 4 },
	];

	const heightItems: PakkiSelectItem<number>[] = [
		{ label: pakkiI18n.ts.small, value: 1 },
		{ label: pakkiI18n.ts.medium, value: 2 },
		{ label: pakkiI18n.ts.large, value: 3 },
		{ label: `${pakkiI18n.ts.large}+`, value: 4 },
	];

	const styleItems: PakkiSelectItem<'auto' | 'popup' | 'drawer'>[] = [
		{ label: pakkiI18n.ts.auto, value: 'auto' },
		{ label: pakkiI18n.ts.popup, value: 'popup' },
		{ label: pakkiI18n.ts.drawer, value: 'drawer' },
	];

	return h(
		'div',
		{ className: styles.pageStack, 'data-pakki-page': 'emoji-palette' },
		h(
			PakkiSearchMarker,
			{ keywords: ['emojiPalette', 'emojiPicker', 'palette'] },
			h(
				PakkiFormSection,
				{ label: pakkiI18n.ts.emojiPalette },
				h(
					'div',
					{ className: styles.sectionContent },
					h(PakkiSelect<string>, {
						label: pakkiI18n.ts._emojiPalette.paletteForMain,
						value: paletteForMain ?? '',
						items: paletteSelectItems,
						onChange: (next) => setPaletteForMain(next || null),
					}),
					h(PakkiSelect<string>, {
						label: pakkiI18n.ts._emojiPalette.paletteForReaction,
						value: paletteForReaction ?? '',
						items: paletteSelectItems,
						onChange: (next) => setPaletteForReaction(next || null),
					}),
					h(PakkiSelect<number>, {
						label: pakkiI18n.ts.size,
						value: pickerScale,
						items: scaleItems,
						onChange: setPickerScale,
					}),
					h(PakkiSelect<number>, {
						label: pakkiI18n.ts.width,
						value: pickerWidth,
						items: widthItems,
						onChange: setPickerWidth,
					}),
					h(PakkiSelect<number>, {
						label: pakkiI18n.ts.height,
						value: pickerHeight,
						items: heightItems,
						onChange: setPickerHeight,
					}),
					h(PakkiSelect<'auto' | 'popup' | 'drawer'>, {
						label: pakkiI18n.ts.style,
						caption: pakkiI18n.ts.needReloadToApply,
						value: pickerStyle,
						items: styleItems,
						onChange: setPickerStyle,
					}),
					h(PakkiSwitch, {
						checked: showRandom,
						onChange: setShowRandom,
						label: pakkiI18n.ts._emojiPalette.showRandomEmojis,
					}),
					h(
						PakkiFormSlot,
						{ label: pakkiI18n.ts.preview },
						h(
							'div',
							{ className: styles.rowActions },
							h(
								'div',
								{
									ref: (node: HTMLDivElement | null) => {
										previewBtnRef.current = node?.querySelector('button') ?? null;
									},
								},
								h(
									PakkiButton,
									{
										onClick: handlePreview,
									},
									h('i', { className: 'ti ti-mood-smile', 'aria-hidden': 'true' }),
									' ',
									pakkiI18n.ts.preview,
								),
							),
							h(
								PakkiButton,
								{
									primary: true,
									onClick: () => {
										void handleCreatePalette();
									},
								},
								h('i', { className: 'ti ti-plus', 'aria-hidden': 'true' }),
								' ',
								pakkiI18n.ts.create,
							),
						),
					),
				),
			),
		),
		h(
			PakkiFormSection,
			{ label: pakkiI18n.ts._emojiPalette.palettes },
			h(
				'div',
				{ className: styles.sectionContent },
				palettes.length === 0
					? h(PakkiInfo, null, pakkiI18n.ts.nothing)
					: palettes.map((palette) => {
						const title = palette.name === '' ? `(${pakkiI18n.ts.noName})` : palette.name;
						const dragItems: DraggableEmojiItem[] = palette.emojis.map((emoji, idx) => ({
							id: `${palette.id}:${idx}:${emoji}`,
							emoji,
						}));
						return h(
							'div',
							{
								key: palette.id,
								className: styles.paletteCard,
								'data-pakki-palette-id': palette.id,
							},
							h(
								'div',
								{ className: styles.paletteHeader },
								h('span', { className: styles.paletteTitle }, title),
								h(
									'div',
									{ className: styles.rowActions },
									h(
										PakkiButton,
										{
											onClick: () => {
												void handleAddEmoji(palette);
											},
										},
										h('i', { className: 'ti ti-plus', 'aria-hidden': 'true' }),
										' ',
										pakkiI18n.ts.add,
									),
									h(
										PakkiButton,
										{
											onClick: () => {
												void handleRenamePalette(palette);
											},
										},
										h('i', { className: 'ti ti-pencil', 'aria-hidden': 'true' }),
										' ',
										pakkiI18n.ts.rename,
									),
									h(
										PakkiButton,
										{
											danger: true,
											onClick: () => {
												void handleDeletePalette(palette);
											},
										},
										h('i', { className: 'ti ti-trash', 'aria-hidden': 'true' }),
										' ',
										pakkiI18n.ts.delete,
									),
								),
							),
							h(PakkiDraggableList<DraggableEmojiItem>, {
								items: dragItems,
								direction: 'horizontal',
								className: styles.paletteChipsWrap,
								onChange: (nextItems) =>
									handleReorderPaletteEmojis(palette, nextItems),
								renderItem: (entry, { index: itemIdx }) =>
									h(
										'div',
										{ className: styles.emojiChip },
										h(
											'button',
											{
												type: 'button',
												className: styles.emojiChipRemove,
												'aria-label': `${pakkiI18n.ts.edit} ${entry.emoji}`,
												onClick: () => {
													void handleEditEmoji(palette, itemIdx, entry.emoji);
												},
											},
											entry.emoji,
										),
										h(
											'button',
											{
												type: 'button',
												className: styles.emojiChipRemove,
												'aria-label': `${pakkiI18n.ts.remove} ${entry.emoji}`,
												onClick: () => handleRemoveEmoji(palette, itemIdx),
											},
											'×',
										),
									),
							}),
						);
					}),
			),
		),
	);
}
