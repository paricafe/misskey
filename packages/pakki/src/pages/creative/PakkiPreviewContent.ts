/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiCode } from '../../mfm/PakkiMfmLeafNodes.js';
import { pakkiToast } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiRadios } from '../../ui/PakkiRadios.js';
import { PakkiRange } from '../../ui/PakkiRange.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import styles from './pakki-creative.module.scss';

const THEME_TOKENS = [
	{ label: 'bg', cssVar: 'var(--MI_THEME-bg)' },
	{ label: 'fg', cssVar: 'var(--MI_THEME-fg)' },
	{ label: 'panel', cssVar: 'var(--MI_THEME-panel)' },
	{ label: 'accent', cssVar: 'var(--MI_THEME-accent)' },
	{ label: 'divider', cssVar: 'var(--MI_THEME-divider)' },
];

export function PakkiPreviewContent() {
	const [textValue, setTextValue] = useState('Misskey Pakki');
	const [notesText, setNotesText] = useState('Line 1\nLine 2');
	const [switchOn, setSwitchOn] = useState(true);
	const [selectValue, setSelectValue] = useState<'alpha' | 'beta'>('alpha');
	const [radioValue, setRadioValue] = useState<'one' | 'two'>('one');
	const [rangeValue, setRangeValue] = useState(60);

	return h('div', { className: styles.stack },
		h('div', { className: styles.panel },
			h('div', { className: styles.previewGrid },
				THEME_TOKENS.map((item) => h('div', { key: item.label, className: styles.tokenChip },
					h('span', { className: styles.tokenDot, style: { background: item.cssVar } }),
					h('span', null, item.label),
				)),
			),
			h('div', { className: styles.buttonsRow },
				h(PakkiButton, {
					primary: true,
					onClick: () => pakkiToast(pakkiI18n.ts.preview),
				}, pakkiI18n.ts.preview),
				h(PakkiButton, { rounded: true }, 'Rounded'),
				h(PakkiButton, { danger: true }, pakkiI18n.ts.delete),
			),
			h(PakkiSwitch, {
				checked: switchOn,
				onChange: setSwitchOn,
			}, 'PakkiSwitch'),
			h(PakkiInput, {
				value: textValue,
				onChange: (next) => setTextValue(String(next)),
				label: 'PakkiInput',
			}),
			h(PakkiTextarea, {
				value: notesText,
				onChange: setNotesText,
				label: 'PakkiTextarea',
			}),
			h(PakkiSelect, {
				value: selectValue,
				onChange: (next) => {
					if (next === 'alpha' || next === 'beta') setSelectValue(next);
				},
				label: 'PakkiSelect',
				items: [
					{ value: 'alpha', label: 'Alpha' },
					{ value: 'beta', label: 'Beta' },
				],
			}),
			h(PakkiRange, {
				value: rangeValue,
				min: 0,
				max: 100,
				step: 5,
				label: 'PakkiRange',
				onChange: setRangeValue,
			}),
			h(PakkiRadios, {
				value: radioValue,
				onChange: (next) => {
					if (next === 'one' || next === 'two') setRadioValue(next);
				},
				options: [
					{ value: 'one', label: 'Option A' },
					{ value: 'two', label: 'Option B' },
				],
			}),
			h(PakkiInfo, null, h(PakkiMfm, { text: 'Hello **Misskey** $tada!' })),
			h(PakkiFolder, {
				defaultOpen: false,
				label: 'Code preview',
			},
			h(PakkiCode, {
				code: 'const hello = "pakki";',
				lang: 'ts',
				forceShow: true,
			}),
			),
		),
	);
}
