/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from 'react';
import { cx, h } from '../shell/h.js';
import { pakkiI18n } from '../core/runtime.js';
import { PakkiButton } from './PakkiButton.js';
import styles from './pakki-ui-form.module.scss';
import type { ChangeEvent, CSSProperties, KeyboardEvent, ReactNode } from 'react';

export type PakkiTextareaHandle = {
	focus: () => void;
	getTextareaElement: () => HTMLTextAreaElement | null;
};

export type PakkiTextareaProps = {
	value: string | null;
	onChange?: (value: string) => void;
	onInputEvent?: (ev: ChangeEvent<HTMLTextAreaElement>) => void;
	onKeyDown?: (ev: KeyboardEvent<HTMLTextAreaElement>) => void;
	onEnter?: () => void;
	onSavingStateChange?: (changed: boolean, invalid: boolean) => void;
	required?: boolean;
	readonly?: boolean;
	disabled?: boolean;
	placeholder?: string;
	autofocus?: boolean;
	autocomplete?: string;
	spellcheck?: boolean;
	maxlength?: number;
	debounce?: boolean;
	manualSave?: boolean;
	code?: boolean;
	tall?: boolean;
	pre?: boolean;
	mfmPreview?: boolean;
	renderPreview?: (text: string) => ReactNode;
	label?: ReactNode;
	caption?: ReactNode;
	className?: string;
	style?: CSSProperties;
	name?: string;
	ariaLabel?: string;
};

export const PakkiTextarea = forwardRef<PakkiTextareaHandle, PakkiTextareaProps>((
	{
		value,
		onChange,
		onInputEvent,
		onKeyDown,
		onEnter,
		onSavingStateChange,
		required,
		readonly,
		disabled,
		placeholder,
		autofocus,
		autocomplete,
		spellcheck,
		maxlength,
		debounce,
		manualSave,
		code,
		tall,
		pre,
		mfmPreview,
		renderPreview,
		label,
		caption,
		className,
		style,
		name,
		ariaLabel,
	},
	ref,
) => {
	const inputRef = useRef<HTMLTextAreaElement | null>(null);
	const [draft, setDraft] = useState<string>(() => value ?? '');
	const [focused, setFocused] = useState(false);
	const [changed, setChanged] = useState(false);
	const [invalid, setInvalid] = useState(false);
	const [previewOpen, setPreviewOpen] = useState(false);

	const debounceTimerRef = useRef<number | null>(null);
	const latestDraftRef = useRef(draft);
	latestDraftRef.current = draft;

	const emitCommit = useCallback((raw: string) => {
		setChanged(false);
		onChange?.(raw);
	}, [onChange]);

	useEffect(() => {
		const next = value ?? '';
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

	useEffect(() => {
		const isBad = inputRef.current?.validity?.badInput ?? false;
		setInvalid(isBad);
	}, [draft]);

	useEffect(() => {
		onSavingStateChange?.(changed, invalid);
	}, [changed, invalid, onSavingStateChange]);

	useEffect(() => () => {
		if (debounceTimerRef.current != null) window.clearTimeout(debounceTimerRef.current);
	}, []);

	const focusTextarea = useCallback(() => {
		inputRef.current?.focus({ preventScroll: true });
	}, []);

	useImperativeHandle(ref, () => ({
		focus: focusTextarea,
		getTextareaElement: () => inputRef.current,
	}), [focusTextarea]);

	const scheduleCommit = useCallback((nextRaw: string) => {
		if (manualSave) return;
		if (debounce) {
			if (debounceTimerRef.current != null) window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = window.setTimeout(() => {
				debounceTimerRef.current = null;
				emitCommit(latestDraftRef.current);
			}, 1000);
			return;
		}
		emitCommit(nextRaw);
	}, [debounce, emitCommit, manualSave]);

	const handleChange = useCallback((ev: ChangeEvent<HTMLTextAreaElement>) => {
		const nextRaw = ev.target.value;
		latestDraftRef.current = nextRaw;
		setDraft(nextRaw);
		setChanged(true);
		setInvalid(ev.target.validity?.badInput ?? false);
		onInputEvent?.(ev);
		scheduleCommit(nextRaw);
	}, [onInputEvent, scheduleCommit]);

	const handleKeyDown = useCallback((ev: KeyboardEvent<HTMLTextAreaElement>) => {
		const nativeEv = ev.nativeEvent as globalThis.KeyboardEvent | undefined;
		if (nativeEv?.isComposing || ev.key === 'Process' || nativeEv?.keyCode === 229) return;
		onKeyDown?.(ev);
		if (ev.code === 'Enter') {
			onEnter?.();
		}
		if (code && ev.key === 'Tab') {
			ev.preventDefault();
			const el = inputRef.current;
			if (!el) return;
			const start = el.selectionStart ?? draft.length;
			const end = el.selectionEnd ?? draft.length;
			const nextVal = `${draft.slice(0, start)}\t${draft.slice(end)}`;
			latestDraftRef.current = nextVal;
			setDraft(nextVal);
			setChanged(true);
			scheduleCommit(nextVal);
			window.requestAnimationFrame(() => {
				el.setSelectionRange(start + 1, start + 1);
			});
		}
	}, [code, draft, onEnter, onKeyDown, scheduleCommit]);

	return h('div', {
		className: cx('_selectable', className),
		style,
	},
	h('div', {
		className: styles.fieldLabel,
		onClick: focusTextarea,
	}, label),
	h('div', {
		className: cx(
			styles.fieldWrap,
			styles.textareaWrap,
			disabled && styles.fieldWrapDisabled,
			focused && styles.fieldWrapFocused,
			tall && styles.textareaTall,
			pre && styles.textareaPre,
		),
	},
	h('textarea', {
		ref: inputRef,
		className: cx(styles.textareaCore, code && '_monospace'),
		name,
		value: draft,
		disabled,
		required,
		readOnly: readonly,
		placeholder,
		autoComplete: autocomplete,
		spellCheck: spellcheck,
		maxLength: maxlength,
		'aria-label': ariaLabel,
		onFocus: () => setFocused(true),
		onBlur: () => setFocused(false),
		onChange: handleChange,
		onKeyDown: handleKeyDown,
	}),
	),
	h('div', {
		className: styles.fieldCaption,
		'data-pakki-caption': 'true',
	}, caption),
	mfmPreview && h('button', {
		type: 'button',
		className: cx('_textButton', styles.textareaPreviewToggle),
		onClick: () => setPreviewOpen((prev) => !prev),
	}, pakkiI18n.ts.preview),
	mfmPreview && previewOpen && h('div', {
		className: styles.mfmPreview,
	}, renderPreview ? renderPreview(draft) : draft),
	manualSave && changed && h(PakkiButton, {
		primary: true,
		className: styles.fieldSave,
		onClick: () => emitCommit(latestDraftRef.current),
	}, h('i', { className: 'ti ti-device-floppy' }), ' ', pakkiI18n.ts.save),
	);
});
