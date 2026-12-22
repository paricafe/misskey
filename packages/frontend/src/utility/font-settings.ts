/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref, watch } from 'vue';
import { loadFontStyle, normalizeFontFaceId } from './load-font.js';
import type { Ref } from 'vue';
import { miLocalStorage } from '@/local-storage.js';
import { i18n } from '@/i18n.js';

export const DEFAULT_FONT_ID = 'default';

function getFontList() {
	return [
		{ id: DEFAULT_FONT_ID, name: i18n.ts.default },
		{ id: 'system-ui', name: i18n.ts.useSystemFont },
		{ id: 'maokentangyuan', name: '猫啃糖圆' },
		{ id: 'chillroundgothic', name: '寒蝉圆黑' },
		{ id: 'lxgw-wenkai', name: '霞鹜文楷' },
		{ id: 'lxgw-marker-gothic', name: '霞鹜漫黑' },
		{ id: 'clearsans', name: '思源屏显臻宋' },
		{ id: 'genryomin2', name: '源流明體' },
		{ id: 'genwanmin2', name: '源雲明體' },
		{ id: 'jinghualaosong', name: '京華老宋體' },
		{ id: 'fusion-pixel', name: '缝合像素体' },
		{ id: 'misskey-biz', name: 'BIZ UDGothic' },
		{ id: 'roboto', name: 'Roboto' },
		{ id: 'arial', name: 'Arial' },
		{ id: 'times', name: 'Times' },
		{ id: 'yishanbeizhuan', name: '峄山碑篆体' },
		{ id: 'chongxiseal', name: '崇羲篆體' },
	];
}

function getFontOptionsList(val: string): { id: string, name: string, default?: boolean }[] {
	switch (val) {
		case 'fusion-pixel':
			return [
				{ name: '8px', id: '8' },
				{ name: '10px', id: '10' },
				{ name: '12px', id: '12', default: true },
			];
		case 'chillroundgothic':
			return [
				{ name: 'Extra Light', id: 'EL' },
				{ name: 'Light', id: 'L' },
				{ name: 'Normal', id: 'N', default: true },
				{ name: 'Regular', id: 'R' },
				{ name: 'Middle', id: 'M' },
				{ name: 'Bold', id: 'B' },
			];
		default:
			return [];
	}
}

function getFontId(name: string, option: string) {
	const optionsList = getFontOptionsList(name);
	if (optionsList.length === 0) {
		return `${name}`;
	}
	const resolvedOption = optionsList.some((v) => v.id === option)
		? option
		: (optionsList.find((v) => v.default)?.id ?? optionsList[0].id);
	return `${name}_${resolvedOption}`;
}

export function getDefaultFontSettings() {
	const normalizedSaved = normalizeFontFaceId(miLocalStorage.getItem('defaultFontFace'));
	const def_arr = normalizedSaved !== DEFAULT_FONT_ID ? normalizedSaved.split('_') : undefined;
	const fontFace = ref(def_arr?.[0] || DEFAULT_FONT_ID);
	const fontFaceType = ref(def_arr?.[1] ?? '');
	const availableTypes = computed(() => getFontOptionsList(fontFace.value));

	async function setDefaultFont() {
		for (const klass of [...window.document.documentElement.classList.values()]) {
			if (klass.startsWith('default-font-')) {
				window.document.documentElement.classList.remove(klass);
			}
		}
		if (!fontFace.value || fontFace.value === DEFAULT_FONT_ID) {
			miLocalStorage.removeItem('defaultFontFace');
			return;
		}
		const newFontId = getFontId(fontFace.value, fontFaceType.value);
		miLocalStorage.setItem('defaultFontFace', newFontId);
		window.document.documentElement.classList.add(`default-font-${newFontId}`);

		await loadFontStyle(newFontId);
	}

	watch(fontFace, (newVal) => {
		const optionsList = getFontOptionsList(newVal);
		const nextType = optionsList.length !== 0
			? (optionsList.find((v) => v.default)?.id ?? '')
			: '';
		if (fontFaceType.value !== nextType) {
			fontFaceType.value = nextType;
		} else {
			setDefaultFont();
		}
	});
	watch(fontFaceType, () => {
		setDefaultFont();
	});

	return ref({
		fontList: getFontList(),
		fontFace,
		fontFaceType,
		availableTypes,
	}) as Ref<{
		fontList: {
			id: string;
			name: string;
		}[];
		fontFace: string;
		fontFaceType: string;
		availableTypes: {
			id: string;
			name: string;
			default?: boolean;
		}[];
	}>;
}
