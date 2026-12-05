/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { cx, h } from '../shell/h.js';
import { pakkiI18n } from '../core/runtime.js';
import styles from './pakki-ui-form.module.scss';

export type PakkiSwitchProps = {
	checked: boolean;
	onChange?: (next: boolean) => void;
	disabled?: boolean;
	helpText?: string;
	onHelpClick?: (helpText: string, anchorEl: HTMLElement | null) => void;
	noBody?: boolean;
	label?: ReactNode;
	caption?: ReactNode;
	children?: ReactNode;
	className?: string;
	ariaLabel?: string;
};

export function PakkiSwitchButton({
	checked,
	disabled = false,
	onToggle,
}: {
	checked: boolean;
	disabled?: boolean;
	onToggle?: () => void;
}) {
	const title = checked ? pakkiI18n.ts.itsOn : pakkiI18n.ts.itsOff;

	const handleClick = useCallback((ev: MouseEvent<HTMLSpanElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (disabled) return;
		onToggle?.();
	}, [disabled, onToggle]);

	return h('span', {
		className: cx(
			styles.switchTrack,
			checked && styles.switchTrackChecked,
			disabled && styles.switchTrackDisabled,
		),
		'data-testid': 'switch-toggle',
		title,
		onClick: handleClick,
	}, h('div', {
		className: cx(styles.switchKnob, checked && styles.switchKnobChecked),
	}));
}

export function PakkiSwitch({
	checked,
	onChange,
	disabled = false,
	helpText,
	onHelpClick,
	noBody = false,
	label,
	caption,
	children,
	className,
	ariaLabel,
}: PakkiSwitchProps) {
	const inputRef = useRef<HTMLInputElement | null>(null);

	const toggle = useCallback(() => {
		if (disabled) return;
		onChange?.(!checked);
	}, [checked, disabled, onChange]);

	const handleLabelClick = useCallback(() => {
		toggle();
	}, [toggle]);

	const handleHelpClick = useCallback((ev: MouseEvent<HTMLSpanElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (!helpText) return;
		onHelpClick?.(helpText, ev.currentTarget);
	}, [helpText, onHelpClick]);

	return h('div', {
		className: cx(styles.switchRoot, disabled && styles.switchDisabled, className),
	},
	h('input', {
		ref: inputRef,
		type: 'checkbox',
		checked,
		disabled,
		className: styles.switchInput,
		'aria-label': ariaLabel,
		onChange: toggle,
	}),
	h(PakkiSwitchButton, {
		checked,
		disabled,
		onToggle: toggle,
	}),
	!noBody && h('span', { className: styles.switchBody },
		h('span', { className: styles.switchLabel, onClick: handleLabelClick },
			h('span', null, label, children),
			helpText && h('span', {
				className: cx('_button', '_help', styles.switchHelp),
				title: helpText,
				onClick: handleHelpClick,
			}, h('i', { className: 'ti ti-help-circle' })),
		),
		h('p', {
			className: styles.switchCaption,
			'data-pakki-caption': 'true',
		}, caption),
	),
	);
}
