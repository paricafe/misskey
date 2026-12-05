/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useId, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { cx, h } from '../shell/h.js';
import { useAdaptiveBorderColor } from './shared-gesture-state.js';
import styles from './pakki-ui-form.module.scss';

export type PakkiRadioValue = string | number | boolean | null;

export type PakkiRadiosOption<T extends PakkiRadioValue = PakkiRadioValue> = {
	value: T;
	slotId?: string;
	label?: string;
	labelStyle?: CSSProperties;
	icon?: string;
	iconStyle?: CSSProperties;
	caption?: string;
	disabled?: boolean;
};

export type PakkiRadiosProps<T extends PakkiRadioValue = PakkiRadioValue> = {
	options: readonly PakkiRadiosOption<T>[];
	value: T;
	onChange?: (value: T) => void;
	vertical?: boolean;
	label?: ReactNode;
	caption?: ReactNode;
	renderOption?: (option: PakkiRadiosOption<T>) => ReactNode;
	className?: string;
	style?: CSSProperties;
};

function OptionCard<T extends PakkiRadioValue>({
	groupName,
	option,
	checked,
	onSelect,
	renderOption,
}: {
	groupName: string;
	option: PakkiRadiosOption<T>;
	checked: boolean;
	onSelect: (option: PakkiRadiosOption<T>) => void;
	renderOption?: (option: PakkiRadiosOption<T>) => ReactNode;
}) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const adaptiveBorderColor = useAdaptiveBorderColor(rootRef);

	return h('div', {
		ref: rootRef,
		role: 'radio',
		'aria-checked': checked,
		'aria-disabled': Boolean(option.disabled),
		className: cx(
			styles.radioOption,
			option.disabled && styles.radioOptionDisabled,
			checked && styles.radioOptionChecked,
		),
		style: adaptiveBorderColor ? { borderColor: adaptiveBorderColor } : undefined,
		onClick: () => {
			if (option.disabled) return;
			onSelect(option);
		},
	},
	h('input', {
		type: 'radio',
		name: groupName,
		checked,
		disabled: option.disabled,
		className: styles.radioInput,
		onChange: () => {
			if (option.disabled) return;
			onSelect(option);
		},
	}),
	h('span', { className: styles.radioDot }, h('span', null)),
	h('div', { className: styles.radioContent },
		option.icon && h('i', {
			className: cx(styles.radioOptionIcon, option.icon),
			style: option.iconStyle,
		}),
		h('div', null,
			option.slotId != null && renderOption
				? renderOption(option)
				: [
					h('div', { key: 'label', style: option.labelStyle },
						option.label ?? (option.value === null ? 'null' : String(option.value)),
					),
					option.caption && h('div', {
						key: 'caption',
						className: styles.radioOptionCaption,
						'data-pakki-caption': 'true',
					}, option.caption),
				],
		),
	),
	);
}

export function PakkiRadios<T extends PakkiRadioValue = PakkiRadioValue>({
	options,
	value,
	onChange,
	vertical,
	label,
	caption,
	renderOption,
	className,
	style,
}: PakkiRadiosProps<T>) {
	const groupName = useId();

	const handleSelect = (option: PakkiRadiosOption<T>) => {
		if (option.disabled) return;
		if (option.value !== value) {
			onChange?.(option.value);
		}
	};

	return h('div', {
		className: cx(styles.radiosRoot, vertical && styles.radiosVertical, className),
		style,
	},
	h('div', { className: styles.fieldLabel }, label),
	h('div', {
		className: styles.radiosBody,
		role: 'radiogroup',
		'aria-orientation': vertical ? 'vertical' : 'horizontal',
	},
	options.map((option) => h(OptionCard<T>, {
		key: option.value === null ? '___null___' : String(option.value),
		groupName,
		option,
		checked: value === option.value,
		onSelect: handleSelect,
		renderOption,
	})),
	),
	h('div', {
		className: styles.fieldCaption,
		'data-pakki-caption': 'true',
	}, caption),
	);
}
