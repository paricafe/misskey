/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiSelect } from '../ui/PakkiSelect.js';
import { PakkiModal } from './PakkiModal.js';
import { PakkiEllipsis, PakkiSystemIcon } from './PakkiSystemIcon.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalHandle } from './PakkiModal.js';
import type { PakkiSelectItem, PakkiSelectOptionValue } from '../ui/PakkiSelect.js';
import type { KeyboardEvent, ReactNode } from 'react';

export type PakkiDialogResult = string | number | true | null;

export type PakkiDialogReturnType<T = PakkiDialogResult> =
	| { canceled: true; result: undefined }
	| { canceled: false; result: T };

export type PakkiDialogInputSpec = {
	type?: 'text' | 'number' | 'password' | 'email' | 'url' | 'date' | 'time' | 'search' | 'datetime-local';
	placeholder?: string | null;
	autocomplete?: string;
	default: string | number | null;
	minLength?: number;
	maxLength?: number;
};

export type PakkiDialogSelectSpec = {
	items: readonly PakkiSelectItem<PakkiSelectOptionValue>[];
	default: PakkiSelectOptionValue | null;
};

export type PakkiDialogAction = {
	text: string;
	primary?: boolean;
	danger?: boolean;
	callback: (...args: unknown[]) => void;
};

export type PakkiDialogProps = {
	type?: 'success' | 'error' | 'warning' | 'info' | 'question' | 'waiting';
	title?: ReactNode;
	text?: ReactNode;
	input?: PakkiDialogInputSpec;
	select?: PakkiDialogSelectSpec;
	icon?: string;
	actions?: readonly PakkiDialogAction[];
	showOkButton?: boolean;
	showCancelButton?: boolean;
	cancelableByBgClick?: boolean;
	okText?: string;
	cancelText?: string;
	onDone?: (result: PakkiDialogReturnType) => void;
	onClosed?: () => void;
};

export function PakkiDialog({
	type = 'info',
	title,
	text,
	input,
	select,
	icon,
	actions,
	showOkButton = true,
	showCancelButton = false,
	cancelableByBgClick = true,
	okText,
	cancelText,
	onDone,
	onClosed,
}: PakkiDialogProps) {
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const doneFiredRef = useRef(false);
	const [inputValue, setInputValue] = useState<string | number | null>(input?.default ?? null);
	const [selectedValue, setSelectedValue] = useState<PakkiSelectOptionValue>(select?.default ?? null);

	const okButtonDisabledReason = useMemo<null | 'charactersExceeded' | 'charactersBelow'>(() => {
		if (!input) return null;
		const len = inputValue == null ? 0 : String(inputValue).length;
		if (input.minLength && len < input.minLength) {
			return 'charactersBelow';
		}
		if (input.maxLength && inputValue != null && len > input.maxLength) {
			return 'charactersExceeded';
		}
		return null;
	}, [input, inputValue]);

	const finish = useCallback((payload: PakkiDialogReturnType) => {
		if (!doneFiredRef.current) {
			doneFiredRef.current = true;
			onDone?.(payload);
		}
		modalRef.current?.close();
	}, [onDone]);

	const ok = useCallback(() => {
		if (!showOkButton || okButtonDisabledReason != null) return;
		const result: PakkiDialogResult = input
			? (inputValue ?? null)
			: select
				? (selectedValue as PakkiDialogResult)
				: true;
		finish({ canceled: false, result });
	}, [finish, input, inputValue, okButtonDisabledReason, select, selectedValue, showOkButton]);

	const cancel = useCallback(() => {
		finish({ canceled: true, result: undefined });
	}, [finish]);

	const handleInputKeyDown = useCallback((ev: KeyboardEvent<HTMLInputElement>) => {
		if (ev.key === 'Enter' && okButtonDisabledReason == null) {
			ev.preventDefault();
			ev.stopPropagation();
			ok();
		}
	}, [ok, okButtonDisabledReason]);

	const handleBgClick = useCallback(() => {
		if (!cancelableByBgClick) return;
		cancel();
	}, [cancel, cancelableByBgClick]);

	const sysIconType = type === 'warning' ? 'warn' : type;

	const inputCaption = okButtonDisabledReason === 'charactersExceeded' && input
		? pakkiI18n.tsx._dialog.charactersExceeded({
			current: inputValue == null ? 0 : String(inputValue).length,
			max: input.maxLength ?? 'NaN',
		})
		: okButtonDisabledReason === 'charactersBelow' && input
			? pakkiI18n.tsx._dialog.charactersBelow({
				current: inputValue == null ? 0 : String(inputValue).length,
				min: input.minLength ?? 'NaN',
			})
			: undefined;

	return h(PakkiModal, {
		ref: modalRef,
		preferType: 'dialog',
		zPriority: 'high',
		escInInputs: true,
		onClick: handleBgClick,
		onEsc: cancel,
		onClosed,
	},
	h('div', {
		role: 'dialog',
		'aria-modal': true,
		className: styles.dialogRoot,
	},
	icon
		? h('div', { className: styles.dialogIcon }, h('i', { className: icon }))
		: (!input && !select) && h('div', { className: styles.dialogIcon },
			type === 'waiting'
				? h(PakkiLoading, { em: true, className: styles.dialogIconInner })
				: h(PakkiSystemIcon, { type: sysIconType, className: styles.dialogIconInner }),
		),
	title != null && h('header', { className: cx('_selectable', styles.dialogTitle) }, title),
	text != null && h('div', { className: cx('_selectable', styles.dialogText) }, text),
	input && h('div', { className: styles.dialogControl },
		h(PakkiInput, {
			value: inputValue,
			onChange: (val) => setInputValue(val),
			onKeyDown: handleInputKeyDown,
			autofocus: true,
			type: (input.type || 'text') as 'text',
			placeholder: input.placeholder || undefined,
			autocomplete: input.autocomplete,
			prefix: input.type === 'password' ? h('i', { className: 'ti ti-lock' }) : undefined,
			caption: inputCaption,
		}),
	),
	select && h('div', { className: styles.dialogControl },
		h(PakkiSelect, {
			value: selectedValue,
			items: select.items,
			autofocus: true,
			onChange: (val: PakkiSelectOptionValue) => setSelectedValue(val),
		}),
	),
	(showOkButton || showCancelButton) && !actions && h('div', { className: styles.dialogButtons },
		showOkButton && h(PakkiButton, {
			dataTestId: 'modal-dialog-ok',
			inline: true,
			primary: true,
			rounded: true,
			autofocus: !input && !select,
			disabled: okButtonDisabledReason != null,
			onClick: ok,
		}, okText ?? ((showCancelButton || input || select) ? pakkiI18n.ts.ok : pakkiI18n.ts.gotIt)),
		(showCancelButton || input || select) && h(PakkiButton, {
			dataTestId: 'modal-dialog-cancel',
			inline: true,
			rounded: true,
			onClick: cancel,
		}, cancelText ?? pakkiI18n.ts.cancel),
	),
	actions && h('div', { className: styles.dialogButtons },
		actions.map((action) => h(PakkiButton, {
			key: action.text,
			inline: true,
			rounded: true,
			primary: action.primary,
			danger: action.danger,
			onClick: () => {
				action.callback();
				modalRef.current?.close();
			},
		}, action.text)),
	),
	),
	);
}

export type PakkiWaitingDialogProps = {
	success: boolean;
	showing: boolean;
	text?: string | null;
	onOpening?: () => void;
	onDone?: () => void;
	onClosed?: () => void;
};

export function PakkiWaitingDialog({
	success,
	showing,
	text = null,
	onOpening,
	onDone,
	onClosed,
}: PakkiWaitingDialogProps) {
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const doneFiredRef = useRef(false);

	const done = useCallback(() => {
		if (!doneFiredRef.current) {
			doneFiredRef.current = true;
			onDone?.();
		}
		modalRef.current?.close();
	}, [onDone]);

	useEffect(() => {
		if (showing) {
			doneFiredRef.current = false;
			return;
		}
		done();
	}, [done, showing]);

	const iconOnly = text == null || success;

	return h(PakkiModal, {
		ref: modalRef,
		manualShowing: showing,
		preferType: 'dialog',
		zPriority: 'high',
		onOpening,
		onClick: () => {
			if (success) done();
		},
		onClosed,
	},
	h('div', {
		role: 'dialog',
		'aria-modal': true,
		className: cx(styles.waitingRoot, iconOnly && styles.waitingIconOnly),
	},
	success
		? h(PakkiSystemIcon, { type: 'success', className: styles.waitingIcon })
		: h(PakkiLoading, { em: true, className: cx(styles.waitingIcon, styles.waitingPending) }),
	text && !success && h('div', { className: styles.waitingText },
		text,
		h(PakkiEllipsis),
	),
	),
	);
}
