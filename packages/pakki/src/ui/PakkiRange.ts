/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { cx, h } from '../shell/h.js';
import { PakkiTooltipPortal, useAdaptiveBorderColor } from './shared-gesture-state.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode, TouchEvent } from 'react';

export type PakkiRangeProps = {
	value: number;
	min: number;
	max: number;
	step?: number;
	disabled?: boolean;
	textConverter?: (value: number) => string;
	showTicks?: boolean;
	easing?: boolean;
	continuousUpdate?: boolean;
	onChange?: (value: number) => void;
	onDragEnd?: (value: number) => void;
	onThumbDoubleClick?: () => void;
	label?: ReactNode;
	prefix?: ReactNode;
	suffix?: ReactNode;
	caption?: ReactNode;
	className?: string;
	style?: CSSProperties;
	ariaLabel?: string;
};

const DEFAULT_THUMB_WIDTH_PX = 32;

function defaultTextConverter(v: number): string {
	return (Math.round(v * 1000) / 1000).toString();
}

function toRaw(val: number, min: number, max: number): number {
	if (max === min) return 0;
	return Math.max(0, Math.min(1, (val - min) / (max - min)));
}

function quantizeSteppedRaw(raw: number, min: number, max: number, step: number): number {
	if (!step || max === min) return raw;
	const normStep = step / (max - min);
	return normStep * Math.round(raw / normStep);
}

function computeFinalValue(steppedRaw: number, min: number, max: number, step: number): number {
	const rawVal = steppedRaw * (max - min) + min;
	const clamped = Math.max(min, Math.min(max, rawVal));
	return Number.isInteger(step) ? Math.round(clamped) : clamped;
}

export function PakkiRange({
	value,
	min,
	max,
	step = 1,
	disabled = false,
	textConverter = defaultTextConverter,
	showTicks = false,
	easing = false,
	continuousUpdate = false,
	onChange,
	onDragEnd,
	onThumbDoubleClick,
	label,
	prefix,
	suffix,
	caption,
	className,
	style,
	ariaLabel,
}: PakkiRangeProps) {
	const bodyRef = useRef<HTMLDivElement | null>(null);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const thumbRef = useRef<HTMLDivElement | null>(null);
	const adaptiveBorderColor = useAdaptiveBorderColor(bodyRef);

	const [rawValue, setRawValue] = useState(() => toRaw(value, min, max));
	const [thumbPosition, setThumbPosition] = useState(0);
	const [hoverTooltipOpen, setHoverTooltipOpen] = useState(false);
	const [dragTooltipOpen, setDragTooltipOpen] = useState(false);

	const lastClickTimeRef = useRef<number | null>(null);
	const dragStyleElRef = useRef<HTMLStyleElement | null>(null);
	const dragCleanupRef = useRef<(() => void) | null>(null);

	useEffect(() => {
		const nextRaw = toRaw(value, min, max);
		setRawValue((prev) => (prev === nextRaw ? prev : nextRaw));
	}, [max, min, value]);

	const steppedRaw = useMemo(() => quantizeSteppedRaw(rawValue, min, max, step), [max, min, rawValue, step]);
	const finalValue = useMemo(() => computeFinalValue(steppedRaw, min, max, step), [max, min, step, steppedRaw]);

	const minRatio = useMemo(() => {
		const negAbs = Math.abs(Math.min(0, min));
		const denom = max + negAbs;
		return denom !== 0 ? negAbs / denom : 0;
	}, [max, min]);

	const rightTrackWidth = `${Number((Math.max(0, steppedRaw - minRatio) * 100).toFixed(4))}%`;
	const leftTrackWidth = `${Number((Math.max(0, minRatio - steppedRaw) * 100).toFixed(4))}%`;
	const rightTrackPosition = `${Number((minRatio * 100).toFixed(4))}%`;
	const leftTrackPosition = `${Number((Math.min(minRatio, steppedRaw) * 100).toFixed(4))}%`;

	const steps = useMemo(() => (step && max !== min ? Math.floor((max - min) / step) : 0), [max, min, step]);

	const recalcThumbPosition = useCallback(() => {
		const container = containerRef.current;
		if (!container) {
			setThumbPosition(0);
			return;
		}
		const thumbWidth = thumbRef.current?.offsetWidth || DEFAULT_THUMB_WIDTH_PX;
		setThumbPosition(Math.max(0, container.offsetWidth - thumbWidth) * steppedRaw);
	}, [steppedRaw]);

	useLayoutEffect(() => {
		recalcThumbPosition();
	}, [recalcThumbPosition]);

	useEffect(() => {
		if (typeof window.ResizeObserver !== 'function' || !containerRef.current) return;
		const observer = new window.ResizeObserver(recalcThumbPosition);
		observer.observe(containerRef.current);
		return () => observer.disconnect();
	}, [recalcThumbPosition]);

	useEffect(() => () => {
		dragCleanupRef.current?.();
		setDragTooltipOpen(false);
		setHoverTooltipOpen(false);
	}, []);

	const handleMouseEnter = useCallback(() => {
		if (window.matchMedia?.('(pointer: coarse)').matches) return;
		setHoverTooltipOpen(true);
		const thumb = thumbRef.current;
		if (!thumb) return;
		const onLeave = () => setHoverTooltipOpen(false);
		thumb.addEventListener('mouseleave', onLeave, { once: true, passive: true });
	}, []);

	const handlePressStart = useCallback((ev: MouseEvent<HTMLDivElement> | TouchEvent<HTMLDivElement>) => {
		if (disabled) return;
		ev.preventDefault();

		dragCleanupRef.current?.();
		setDragTooltipOpen(true);

		const dragStyleEl = window.document.createElement('style');
		dragStyleEl.appendChild(
			window.document.createTextNode('* { cursor: grabbing !important; } body * { pointer-events: none !important; }'),
		);
		window.document.head.appendChild(dragStyleEl);
		dragStyleElRef.current = dragStyleEl;

		const thumbWidth = thumbRef.current?.offsetWidth || DEFAULT_THUMB_WIDTH_PX;
		const startValue = finalValue;
		let latestValue = finalValue;

		const onDrag = (moveEv: globalThis.MouseEvent | globalThis.TouchEvent) => {
			if (moveEv.cancelable) moveEv.preventDefault();
			const container = containerRef.current;
			if (!container) return;
			const rect = container.getBoundingClientRect();
			const clientX = 'touches' in moveEv && moveEv.touches.length > 0
				? moveEv.touches[0]!.clientX
				: 'clientX' in moveEv
					? moveEv.clientX
					: 0;
			const usableWidth = Math.max(1, container.offsetWidth - thumbWidth);
			const nextRaw = Math.min(1, Math.max(0, (clientX - (rect.left + thumbWidth / 2)) / usableWidth));
			setRawValue(nextRaw);

			const nextStepped = quantizeSteppedRaw(nextRaw, min, max, step);
			const nextFinal = computeFinalValue(nextStepped, min, max, step);
			if (continuousUpdate && nextFinal !== latestValue) {
				latestValue = nextFinal;
				onChange?.(nextFinal);
			} else {
				latestValue = nextFinal;
			}
		};

		const cleanup = () => {
			dragCleanupRef.current = null;
			if (dragStyleElRef.current) {
				dragStyleElRef.current.remove();
				dragStyleElRef.current = null;
			}
			setDragTooltipOpen(false);
			window.removeEventListener('mousemove', onDrag);
			window.removeEventListener('touchmove', onDrag);
			window.removeEventListener('mouseup', onRelease);
			window.removeEventListener('touchend', onRelease);
			window.removeEventListener('touchcancel', onRelease);
		};

		const onRelease = () => {
			cleanup();
			if (startValue !== latestValue) {
				onChange?.(latestValue);
				onDragEnd?.(latestValue);
			}
		};

		dragCleanupRef.current = cleanup;
		window.addEventListener('mousemove', onDrag);
		window.addEventListener('touchmove', onDrag, { passive: false });
		window.addEventListener('mouseup', onRelease, { once: true });
		window.addEventListener('touchend', onRelease, { once: true });
		window.addEventListener('touchcancel', onRelease, { once: true });

		const now = Date.now();
		if (lastClickTimeRef.current != null && now - lastClickTimeRef.current < 300) {
			lastClickTimeRef.current = null;
			onThumbDoubleClick?.();
		} else {
			lastClickTimeRef.current = now;
		}
	}, [continuousUpdate, disabled, finalValue, max, min, onChange, onDragEnd, onThumbDoubleClick, step]);

	const handleThumbKeyDown = useCallback((ev: KeyboardEvent<HTMLDivElement>) => {
		if (disabled) return;
		const delta = step || (max - min) / 100;
		let nextVal: number | null = null;
		if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
			nextVal = Math.min(max, finalValue + delta);
		} else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
			nextVal = Math.max(min, finalValue - delta);
		} else if (ev.key === 'Home') {
			nextVal = min;
		} else if (ev.key === 'End') {
			nextVal = max;
		}
		if (nextVal != null) {
			ev.preventDefault();
			const nextRaw = toRaw(nextVal, min, max);
			setRawValue(nextRaw);
			const nextFinal = computeFinalValue(quantizeSteppedRaw(nextRaw, min, max, step), min, max, step);
			if (nextFinal !== finalValue) {
				onChange?.(nextFinal);
			}
		}
	}, [disabled, finalValue, max, min, onChange, step]);

	const tooltipText = textConverter(finalValue);
	const showTooltip = dragTooltipOpen || hoverTooltipOpen;

	return h('div', {
		className: cx(
			styles.rangeRoot,
			disabled && styles.rangeDisabled,
			easing && styles.rangeEasing,
			className,
		),
		style,
	},
	h('div', { className: styles.fieldLabel }, label),
	h('div', {
		ref: bodyRef,
		className: cx(styles.rangeBody, disabled && styles.rangeBodyDisabled),
		style: adaptiveBorderColor ? { borderColor: adaptiveBorderColor } : undefined,
	},
	prefix,
	h('div', { ref: containerRef, className: styles.rangeContainer },
		h('div', { className: styles.rangeTrack },
			h('div', {
				className: cx(styles.rangeHighlight, styles.rangeHighlightRight),
				style: { width: rightTrackWidth, left: rightTrackPosition },
			}, h('div', { className: cx(styles.rangeShine, styles.rangeShineRight) })),
			h('div', {
				className: cx(styles.rangeHighlight, styles.rangeHighlightLeft),
				style: { width: leftTrackWidth, left: leftTrackPosition },
			}, h('div', { className: cx(styles.rangeShine, styles.rangeShineLeft) })),
		),
		steps > 0 && showTicks && h('div', { className: styles.rangeTicks },
			Array.from({ length: steps + 1 }, (_, i) => h('div', {
				key: i,
				className: styles.rangeTick,
				style: { left: `${(i / steps) * 100}%` },
			})),
		),
		h('div', {
			ref: thumbRef,
			tabIndex: disabled ? -1 : 0,
			role: 'slider',
			'aria-label': ariaLabel,
			'aria-valuemin': min,
			'aria-valuemax': max,
			'aria-valuenow': finalValue,
			'aria-valuetext': tooltipText,
			'aria-disabled': Boolean(disabled),
			className: styles.rangeThumb,
			style: { transform: `translate3d(${thumbPosition}px, 0, 0)` },
			onMouseEnter: handleMouseEnter,
			onMouseDown: handlePressStart,
			onTouchStart: handlePressStart,
			onKeyDown: handleThumbKeyDown,
		}, h('div', { className: styles.rangeThumbInner })),
	),
	suffix,
	),
	h('div', {
		className: styles.fieldCaption,
		'data-pakki-caption': 'true',
	}, caption),
	h(PakkiTooltipPortal, {
		showing: showTooltip,
		anchorEl: thumbRef.current,
		text: tooltipText,
	}),
	);
}
