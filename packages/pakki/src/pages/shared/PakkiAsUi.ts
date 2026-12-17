/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { cx, h } from '../../shell/h.js';
import { PakkiPostForm } from '../../composer/PakkiPostForm.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import styles from './pakki-as-ui.module.scss';
import type { PakkiAsUiComponent, PakkiAsUiRoot } from '../../core/types.js';
import type { CSSProperties, ReactNode } from 'react';

export type PakkiAsUiProps = {
	component: PakkiAsUiComponent | PakkiAsUiRoot;
	size?: 'small' | 'medium' | 'large';
	align?: 'left' | 'center' | 'right';
};

function getFontClassName(font?: 'serif' | 'sans-serif' | 'monospace'): string | undefined {
	if (font === 'serif') return styles.fontSerif;
	if (font === 'monospace') return styles.fontMonospace;
	return undefined;
}

export function PakkiAsUi({
	component,
	size = 'medium',
	align = 'left',
}: PakkiAsUiProps): ReactNode {
	const bridge = useOptionalPakkiBridge();

	const switchDefault = component.type === 'switch' ? Boolean(component.default) : false;
	const [switchVal, setSwitchVal] = useState<boolean>(switchDefault);
	useEffect(() => {
		if (component.type === 'switch') {
			setSwitchVal(Boolean(component.default));
		}
	}, [component.type, component.id, switchDefault]);

	const textDefault = (component.type === 'textarea' || component.type === 'textInput') ? (component.default ?? '') : '';
	const [textVal, setTextVal] = useState<string>(textDefault);
	useEffect(() => {
		if (component.type === 'textarea' || component.type === 'textInput') {
			setTextVal(component.default ?? '');
		}
	}, [component.type, component.id, textDefault]);

	const numDefault = component.type === 'numberInput' ? (component.default ?? null) : null;
	const [numVal, setNumVal] = useState<number | null>(numDefault);
	useEffect(() => {
		if (component.type === 'numberInput') {
			setNumVal(component.default ?? null);
		}
	}, [component.type, component.id, numDefault]);

	const selectDefault = component.type === 'select' ? (component.default ?? null) : null;
	const [selectVal, setSelectVal] = useState<string | null>(selectDefault);
	useEffect(() => {
		if (component.type === 'select') {
			setSelectVal(component.default ?? null);
		}
	}, [component.type, component.id, selectDefault]);

	const small = size === 'small';

	switch (component.type) {
		case 'root':
			return h('div', { className: styles.root },
				(component.children ?? []).map((child, idx): ReactNode =>
					!child.hidden
						? h(PakkiAsUi, {
							key: `${child.id}:${child.type}:${idx}`,
							component: child,
							size,
						})
						: null,
				),
			);

		case 'container': {
			const isBordered = component.borderWidth ?? component.borderColor ?? component.borderStyle;
			const containerStyle: CSSProperties = {
				textAlign: component.align,
				backgroundColor: component.bgColor,
				color: component.fgColor,
				padding: component.padding ? `${component.padding}px` : 0,
				borderRadius: `${component.borderRadius ?? (component.rounded ? 8 : 0)}px`,
				...(isBordered ? {
					borderWidth: `${component.borderWidth ?? 1}px`,
					borderColor: component.borderColor ?? 'var(--MI_THEME-divider)',
					borderStyle: component.borderStyle ?? 'solid',
				} : undefined),
			};
			return h('div', {
				className: cx(styles.container, getFontClassName(component.font)),
				style: containerStyle,
			},
			(component.children ?? []).map((child, idx): ReactNode =>
				!child.hidden
					? h(PakkiAsUi, {
						key: `${child.id}:${child.type}:${idx}`,
						component: child,
						size,
						align: component.align ?? align,
					})
					: null,
			),
			);
		}

		case 'text':
			return h('span', {
				className: getFontClassName(component.font),
				style: {
					fontSize: component.size ? `${component.size * 100}%` : undefined,
					fontWeight: component.bold ? 'bold' : undefined,
					color: component.color,
				},
			}, component.text ?? '');

		case 'mfm':
			return h(PakkiMfm, {
				className: getFontClassName(component.font),
				style: {
					fontSize: component.size ? `${component.size * 100}%` : undefined,
					fontWeight: component.bold ? 'bold' : undefined,
					color: component.color,
				},
				text: component.text ?? '',
				onClickEv: component.onClickEv,
			});

		case 'button':
			return h(PakkiButton, {
				primary: component.primary,
				rounded: component.rounded,
				disabled: component.disabled,
				small,
				inline: true,
				onClick: () => {
					void component.onClick?.();
				},
			}, component.text ?? '');

		case 'buttons':
			return h('div', {
				className: styles.buttonsRow,
				style: { justifyContent: align },
			},
			(component.buttons ?? []).map((btn, idx) => h(PakkiButton, {
				key: `${component.id}-btn-${idx}`,
				primary: btn.primary,
				rounded: btn.rounded,
				disabled: btn.disabled,
				small,
				inline: true,
				onClick: () => {
					void btn.onClick?.();
				},
			}, btn.text ?? '')),
			);

		case 'switch':
			return h(PakkiSwitch, {
				checked: switchVal,
				onChange: (next) => {
					setSwitchVal(next);
					void component.onChange?.(next);
				},
				label: component.label,
				caption: component.caption,
			});

		case 'textarea':
			return h(PakkiTextarea, {
				value: textVal,
				onChange: (next) => {
					setTextVal(next);
					void component.onInput?.(next);
				},
				label: component.label,
				caption: component.caption,
			});

		case 'textInput':
			return h(PakkiInput, {
				small,
				value: textVal,
				onChange: (next) => {
					const str = String(next);
					setTextVal(str);
					void component.onInput?.(str);
				},
				label: component.label,
				caption: component.caption,
			});

		case 'numberInput':
			return h(PakkiInput, {
				type: 'number',
				small,
				value: numVal,
				onChange: (next) => {
					const num = typeof next === 'number' ? next : Number.parseFloat(String(next));
					const valid = Number.isFinite(num);
					setNumVal(valid ? num : null);
					if (valid) {
						void component.onInput?.(num);
					}
				},
				label: component.label,
				caption: component.caption,
			});

		case 'select':
			return h(PakkiSelect, {
				small,
				items: (component.items ?? []).map((item) => ({
					value: item.value,
					label: item.text,
				})),
				value: selectVal,
				onChange: (next) => {
					const val = next == null ? '' : String(next);
					setSelectVal(val);
					void component.onChange?.(val);
				},
				label: component.label,
				caption: component.caption,
			});

		case 'postFormButton':
			return h(PakkiButton, {
				primary: component.primary,
				rounded: component.rounded,
				small,
				inline: true,
				onClick: () => {
					if (!component.form || !bridge?.actions.openCompose) return;
					void bridge.actions.openCompose({
						initialText: component.form.text,
						initialCw: component.form.cw,
						initialVisibility: component.form.visibility,
						initialLocalOnly: component.form.localOnly,
						instant: true,
					});
				},
			}, component.text ?? '');

		case 'postForm':
			return h('div', { className: styles.postForm },
				h(PakkiPostForm, {
					fixed: true,
					instant: true,
					initialText: component.form?.text,
					initialCw: component.form?.cw,
					initialVisibility: component.form?.visibility,
					initialLocalOnly: component.form?.localOnly,
				}),
			);

		case 'folder':
			return h(PakkiFolder, {
				defaultOpen: Boolean(component.opened),
				label: component.title,
			},
			(component.children ?? []).map((child, idx): ReactNode =>
				!child.hidden
					? h(PakkiAsUi, {
						key: `${child.id}:${child.type}:${idx}`,
						component: child,
						size,
					})
					: null,
			),
			);

		default:
			return null;
	}
}
