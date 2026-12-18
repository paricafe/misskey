/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	forwardRef,
	useCallback,
	useEffect,
	useId,
	useImperativeHandle,
	useRef,
	useState,
} from 'react';
import { cx, h } from '../shell/h.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiButton } from './PakkiButton.js';
import styles from './pakki-ui-form.module.scss';
import type { ChangeEvent, CSSProperties, KeyboardEvent, ReactNode } from 'react';

export type PakkiInputType =
	| 'text'
	| 'password'
	| 'email'
	| 'url'
	| 'tel'
	| 'number'
	| 'search'
	| 'date'
	| 'time'
	| 'datetime-local'
	| 'color';

export type PakkiInputValue<T extends PakkiInputType> = T extends 'number' ? number : string;

export type PakkiInputHandle = {
	focus: () => void;
	getInputElement: () => HTMLInputElement | null;
};

export type PakkiInputProps<T extends PakkiInputType = 'text'> = {
	value: PakkiInputValue<T> | null;
	onChange?: (value: PakkiInputValue<T>) => void;
	onInputEvent?: (ev: ChangeEvent<HTMLInputElement>) => void;
	onKeyDown?: (ev: KeyboardEvent<HTMLInputElement>) => void;
	onEnter?: (ev: KeyboardEvent<HTMLInputElement>) => void;
	onSavingStateChange?: (changed: boolean, invalid: boolean) => void;
	type?: T;
	required?: boolean;
	readonly?: boolean;
	disabled?: boolean;
	pattern?: string;
	placeholder?: string;
	autofocus?: boolean;
	autocomplete?: string;
	autocapitalize?: string;
	spellcheck?: boolean;
	inputmode?: string;
	step?: number | string;
	datalist?: string[];
	min?: number;
	max?: number;
	maxlength?: number;
	withPasswordToggle?: boolean;
	inline?: boolean;
	debounce?: boolean | number;
	throttle?: boolean | number;
	manualSave?: boolean;
	small?: boolean;
	large?: boolean;
	label?: ReactNode;
	prefix?: ReactNode;
	suffix?: ReactNode;
	caption?: ReactNode;
	className?: string;
	style?: CSSProperties;
	name?: string;
	ariaLabel?: string;
};

function resolveExternalValue(val: string | number | null | undefined): string {
	return val == null ? '' : String(val);
}

export const PakkiInput = forwardRef<PakkiInputHandle, PakkiInputProps<PakkiInputType>>((
	{
		value,
		onChange,
		onInputEvent,
		onKeyDown,
		onEnter,
		onSavingStateChange,
		type = 'text',
		required,
		readonly,
		disabled,
		pattern,
		placeholder,
		autofocus,
		autocomplete,
		autocapitalize,
		spellcheck,
		inputmode,
		step,
		datalist,
		min,
		max,
		maxlength,
		withPasswordToggle,
		inline,
		debounce,
		throttle,
		manualSave,
		small,
		large,
		label,
		prefix,
		suffix,
		caption,
		className,
		style,
		name,
		ariaLabel,
	},
	ref,
) => {
	const datalistId = useId();
	const inputRef = useRef<HTMLInputElement | null>(null);
	const prefixRef = useRef<HTMLDivElement | null>(null);
	const suffixRef = useRef<HTMLDivElement | null>(null);

	const [draft, setDraft] = useState<string>(() => resolveExternalValue(value));
	const [focused, setFocused] = useState(false);
	const [changed, setChanged] = useState(false);
	const [invalid, setInvalid] = useState(false);
	const [passwordVisible, setPasswordVisible] = useState(false);

	const debounceTimerRef = useRef<number | null>(null);
	const throttleTimerRef = useRef<number | null>(null);
	const lastThrottleTimeRef = useRef(0);
	const latestDraftRef = useRef(draft);
	latestDraftRef.current = draft;

	const emitCommit = useCallback((raw: string) => {
		setChanged(false);
		if (!onChange) return;
		if (type === 'number') {
			const parsed = Number.parseFloat(raw);
			onChange(parsed as PakkiInputValue<PakkiInputType>);
		} else {
			onChange(raw as PakkiInputValue<PakkiInputType>);
		}
	}, [onChange, type]);

	useEffect(() => {
		const next = resolveExternalValue(value);
		if (next !== latestDraftRef.current) {
			setDraft(next);
			setChanged(false);
		}
	}, [value]);

	useEffect(() => {
		if (autofocus && inputRef.current) {
			inputRef.current.focus({ preventScroll: true });
		}
	}, [autofocus]);

	const syncValidity = useCallback(() => {
		const isBad = inputRef.current?.validity?.badInput ?? false;
		setInvalid(isBad);
	}, []);

	useEffect(() => {
		syncValidity();
	}, [draft, syncValidity]);

	useEffect(() => {
		onSavingStateChange?.(changed, invalid);
	}, [changed, invalid, onSavingStateChange]);

	useEffect(() => {
		if (typeof window.ResizeObserver !== 'function') return;
		const observer = new window.ResizeObserver((entries) => {
			const inputEl = inputRef.current;
			if (!inputEl) return;
			for (const entry of entries) {
				const width = entry.borderBoxSize?.[0]?.inlineSize
					?? entry.target.getBoundingClientRect().width;
				if (entry.target === prefixRef.current) {
					inputEl.style.paddingLeft = width > 0 ? `${width}px` : '';
				} else if (entry.target === suffixRef.current) {
					inputEl.style.paddingRight = width > 0 ? `${width}px` : '';
				}
			}
		});
		if (prefixRef.current) observer.observe(prefixRef.current);
		if (suffixRef.current) observer.observe(suffixRef.current);
		return () => observer.disconnect();
	}, [prefix, suffix, withPasswordToggle]);

	useEffect(() => () => {
		if (debounceTimerRef.current != null) window.clearTimeout(debounceTimerRef.current);
		if (throttleTimerRef.current != null) window.clearTimeout(throttleTimerRef.current);
	}, []);

	const focusInput = useCallback(() => {
		inputRef.current?.focus({ preventScroll: true });
	}, []);

	useImperativeHandle(ref, () => ({
		focus: focusInput,
		getInputElement: () => inputRef.current,
	}), [focusInput]);

	const scheduleCommit = useCallback((nextRaw: string) => {
		if (manualSave) return;
		if (throttle) {
			const interval = typeof throttle === 'number' ? throttle : 1000;
			const now = Date.now();
			const elapsed = now - lastThrottleTimeRef.current;
			if (elapsed >= interval) {
				lastThrottleTimeRef.current = now;
				emitCommit(nextRaw);
			} else {
				if (throttleTimerRef.current != null) window.clearTimeout(throttleTimerRef.current);
				throttleTimerRef.current = window.setTimeout(() => {
					throttleTimerRef.current = null;
					lastThrottleTimeRef.current = Date.now();
					emitCommit(latestDraftRef.current);
				}, interval - elapsed);
			}
			return;
		}
		if (debounce) {
			const delay = typeof debounce === 'number' ? debounce : 1000;
			if (debounceTimerRef.current != null) window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = window.setTimeout(() => {
				debounceTimerRef.current = null;
				emitCommit(latestDraftRef.current);
			}, delay);
			return;
		}
		emitCommit(nextRaw);
	}, [debounce, emitCommit, manualSave, throttle]);

	const handleInput = useCallback((ev: ChangeEvent<HTMLInputElement>) => {
		const nextRaw = ev.target.value;
		latestDraftRef.current = nextRaw;
		setDraft(nextRaw);
		setChanged(true);
		setInvalid(ev.target.validity?.badInput ?? false);
		onInputEvent?.(ev);
		scheduleCommit(nextRaw);
	}, [onInputEvent, scheduleCommit]);

	const handleKeyDown = useCallback((ev: KeyboardEvent<HTMLInputElement>) => {
		const nativeEv = ev.nativeEvent as globalThis.KeyboardEvent | undefined;
		if (nativeEv?.isComposing || ev.key === 'Process' || nativeEv?.keyCode === 229) return;
		onKeyDown?.(ev);
		if (ev.code === 'Enter') {
			onEnter?.(ev);
		}
	}, [onEnter, onKeyDown]);

	const effectiveType = type === 'password' && passwordVisible ? 'text' : type;

	return h('div', {
		className: cx('_selectable', className),
		style,
	},
	h('div', {
		className: styles.fieldLabel,
		onClick: focusInput,
	}, label),
	h('div', {
		'data-pakki-input-wrap': 'true',
		className: cx(
			styles.fieldWrap,
			small && styles.fieldHeightSm,
			large && styles.fieldHeightLg,
			inline && styles.fieldWrapInline,
			disabled && styles.fieldWrapDisabled,
			focused && styles.fieldWrapFocused,
		),
	},
	h('div', { ref: prefixRef, className: styles.fieldPrefix }, prefix),
	h('input', {
		ref: inputRef,
		className: styles.fieldCore,
		type: effectiveType,
		name,
		value: draft,
		list: datalist && datalist.length > 0 ? datalistId : undefined,
		disabled,
		required,
		readOnly: readonly,
		pattern,
		placeholder,
		autoComplete: autocomplete,
		autoCapitalize: autocapitalize,
		spellCheck: spellcheck,
		inputMode: inputmode,
		step,
		min,
		max,
		maxLength: maxlength,
		'aria-label': ariaLabel,
		onFocus: () => setFocused(true),
		onBlur: () => setFocused(false),
		onChange: handleInput,
		onKeyDown: handleKeyDown,
	}),
	datalist && datalist.length > 0 && h('datalist', { id: datalistId },
		datalist.map((entry) => h('option', { key: entry, value: entry })),
	),
	h('div', { ref: suffixRef, className: styles.fieldSuffix },
		type === 'password' && withPasswordToggle && h('button', {
			type: 'button',
			className: cx('_button', styles.passwordToggle),
			'aria-label': passwordVisible ? pakkiI18n.ts._signup.hidePassword : pakkiI18n.ts._signup.showPassword,
			onClick: () => setPasswordVisible((prev) => !prev),
		}, h('i', { className: passwordVisible ? 'ti ti-eye-off' : 'ti ti-eye' })),
		suffix,
	),
	),
	h('div', {
		className: styles.fieldCaption,
		'data-pakki-caption': 'true',
	}, caption),
	manualSave && changed && h(PakkiButton, {
		primary: true,
		className: styles.fieldSave,
		onClick: () => emitCommit(latestDraftRef.current),
	}, h('i', { className: 'ti ti-check' }), ' ', pakkiI18n.ts.save),
	);
});
