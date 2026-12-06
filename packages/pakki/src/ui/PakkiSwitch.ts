/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import { cx, h } from '../shell/h.js';
import { cancelPakkiWaapi, runPakkiWaapi, usePakkiAnimated } from '../core/pakki-choreography.js';
import { pakkiI18n } from '../core/runtime.js';
import styles from './pakki-ui-form.module.scss';
import type { MouseEvent, ReactNode } from 'react';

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
	const animated = usePakkiAnimated();
	const trackRef = useRef<HTMLSpanElement | null>(null);
	const knobFillRef = useRef<HTMLSpanElement | null>(null);
	const prevCheckedRef = useRef(checked);
	const activeAnimsRef = useRef<Animation[]>([]);
	const title = checked ? pakkiI18n.ts.itsOn : pakkiI18n.ts.itsOff;

	useEffect(() => () => {
		for (const anim of activeAnimsRef.current) {
			cancelPakkiWaapi(anim);
		}
		activeAnimsRef.current = [];
	}, []);

	useEffect(() => {
		if (prevCheckedRef.current === checked) return;
		prevCheckedRef.current = checked;
		for (const anim of activeAnimsRef.current) {
			cancelPakkiWaapi(anim);
		}
		activeAnimsRef.current = [];
		if (!animated) return;

		const trackAnim = runPakkiWaapi(
			trackRef.current,
			[
				{ transform: 'scale(1)' },
				{ transform: 'scale(1.06, 0.94)' },
				{ transform: 'scale(1)' },
			],
			{
				duration: 220,
				easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
			},
		);
		const knobAnim = runPakkiWaapi(
			knobFillRef.current,
			[
				{ transform: 'scale(1, 1)' },
				{ transform: 'scale(1.32, 0.82)', offset: 0.35 },
				{ transform: 'scale(0.92, 1.06)', offset: 0.72 },
				{ transform: 'scale(1, 1)' },
			],
			{
				duration: 280,
				easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
			},
		);
		if (trackAnim) activeAnimsRef.current.push(trackAnim);
		if (knobAnim) activeAnimsRef.current.push(knobAnim);
	}, [animated, checked]);

	const handleClick = useCallback((ev: MouseEvent<HTMLSpanElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		if (disabled) return;
		onToggle?.();
	}, [disabled, onToggle]);

	return h('span', {
		ref: trackRef,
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
	}, h('span', {
		ref: knobFillRef,
		className: styles.switchKnobFill,
	})));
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
