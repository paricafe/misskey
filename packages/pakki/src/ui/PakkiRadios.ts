/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useId, useRef } from 'react';
import { cx, h } from '../shell/h.js';
import {
	spawnPakkiParticleBurst,
	spawnPakkiTapRipple,
	triggerPakkiItemActivation,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { usePakkiSlidingIndicator } from '../core/use-pakki-sliding-indicator.js';
import { useAdaptiveBorderColor } from './shared-gesture-state.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties, ReactNode, RefObject } from 'react';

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

function toOptionKey(val: PakkiRadioValue): string {
	return val === null ? '___null___' : String(val);
}

function OptionCard<T extends PakkiRadioValue>({
	groupName,
	optionKey,
	option,
	checked,
	animated,
	onSelect,
	registerItem,
	registerDot,
	renderOption,
}: {
	groupName: string;
	optionKey: string;
	option: PakkiRadiosOption<T>;
	checked: boolean;
	animated: boolean;
	onSelect: (option: PakkiRadiosOption<T>) => void;
	registerItem: (key: string, el: HTMLDivElement | null) => void;
	registerDot: (key: string, el: HTMLSpanElement | null) => void;
	renderOption?: (option: PakkiRadiosOption<T>) => ReactNode;
}) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const dotRef = useRef<HTMLSpanElement | null>(null);
	const adaptiveBorderColor = useAdaptiveBorderColor(rootRef);

	const setRootRef = useCallback((el: HTMLDivElement | null) => {
		rootRef.current = el;
		registerItem(optionKey, el);
	}, [optionKey, registerItem]);

	const setDotRef = useCallback((el: HTMLSpanElement | null) => {
		dotRef.current = el;
		registerDot(optionKey, el);
	}, [optionKey, registerDot]);

	return h('div', {
		ref: setRootRef,
		role: 'radio',
		'aria-checked': checked,
		'aria-disabled': Boolean(option.disabled),
		className: cx(
			styles.radioOption,
			option.disabled && styles.radioOptionDisabled,
			checked && styles.radioOptionChecked,
		),
		style: adaptiveBorderColor ? { borderColor: adaptiveBorderColor } : undefined,
		onClick: (ev) => {
			if (option.disabled) return;
			spawnPakkiTapRipple(rootRef.current, ev, { animated });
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
	h('span', { ref: setDotRef, className: styles.radioDot }, h('span', null)),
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
	const animated = usePakkiAnimated();
	const bodyRef = useRef<HTMLDivElement | null>(null);
	const itemRefs = useRef(new Map<string, HTMLElement>());
	const dotRefs = useRef(new Map<string, HTMLElement>());
	const activeKey = toOptionKey(value);
	const prevKeyRef = useRef(activeKey);

	const registerItem = useCallback((key: string, el: HTMLDivElement | null) => {
		if (el) {
			itemRefs.current.set(key, el);
		} else {
			itemRefs.current.delete(key);
		}
	}, []);

	const registerDot = useCallback((key: string, el: HTMLSpanElement | null) => {
		if (el) {
			dotRefs.current.set(key, el);
		} else {
			dotRefs.current.delete(key);
		}
	}, []);

	const indicator = usePakkiSlidingIndicator({
		containerRef: bodyRef,
		itemRefs,
		activeKey,
		axis: 'xy',
		sizeMode: 'dimensions',
		animated,
		layoutKey: `${vertical ? 'v' : 'h'}:${options.length}`,
	});

	useEffect(() => {
		if (prevKeyRef.current === activeKey) return;
		const previousEl = itemRefs.current.get(prevKeyRef.current) ?? null;
		const currentEl = itemRefs.current.get(activeKey) ?? null;
		const currentDotEl = dotRefs.current.get(activeKey) ?? null;
		prevKeyRef.current = activeKey;
		if (!animated) return;
		triggerPakkiItemActivation({
			currentEl,
			previousEl,
			animated,
		});
		spawnPakkiParticleBurst(currentDotEl, {
			color: 'var(--MI_THEME-accent)',
			count: 6,
			radiusPx: 14,
			ring: true,
			animated,
		});
	}, [activeKey, animated]);

	const handleSelect = useCallback((option: PakkiRadiosOption<T>) => {
		if (option.disabled) return;
		if (option.value !== value) {
			onChange?.(option.value);
		}
	}, [onChange, value]);

	return h('div', {
		className: cx(styles.radiosRoot, vertical && styles.radiosVertical, className),
		style,
	},
	h('div', { className: styles.fieldLabel }, label),
	h('div', {
		ref: bodyRef,
		className: cx(styles.radiosBody, indicator.visible && styles.radiosHasIndicator),
		role: 'radiogroup',
		'aria-orientation': vertical ? 'vertical' : 'horizontal',
	},
	indicator.visible && h('div', {
		key: '__indicator__',
		ref: indicator.indicatorRef,
		className: cx(styles.radioIndicator, !indicator.ready && styles.radioIndicatorInstant),
		style: indicator.style,
		'aria-hidden': true,
		'data-pakki-radio-indicator': 'true',
	}, h('div', {
		ref: indicator.impulseRef as RefObject<HTMLDivElement | null>,
		className: styles.radioIndicatorFill,
	})),
	options.map((option) => {
		const optionKey = toOptionKey(option.value);
		return h(OptionCard<T>, {
			key: optionKey,
			groupName,
			optionKey,
			option,
			checked: value === option.value,
			animated,
			onSelect: handleSelect,
			registerItem,
			registerDot,
			renderOption,
		});
	}),
	),
	h('div', {
		className: styles.fieldCaption,
		'data-pakki-caption': 'true',
	}, caption),
	);
}
