/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/shell/h.js';
import baseStyles from '@/ui/ui.module.scss';
import styles from '@/ui/ui-modals.module.scss';

export const Slider = memo(({
	value,
	onChange,
	onDragEnd,
	min = 0,
	max = 100,
	step = 1,
	defaultValue,
	ticks = false,
	formatValue = (v) => String(v),
	label,
	caption,
	disabled = false,
	className,
}: {
	value: number;
	onChange: (next: number) => void;
	onDragEnd?: (finalVal: number) => void;
	min?: number;
	max?: number;
	step?: number;
	defaultValue?: number;
	ticks?: boolean;
	formatValue?: (val: number) => string;
	label?: ReactNode;
	caption?: ReactNode;
	disabled?: boolean;
	className?: string;
}) => {
	const trackRef = useRef<HTMLDivElement | null>(null);
	const [dragging, setDragging] = useState(false);

	const snap = useCallback((raw: number) => {
		const clamped = Math.max(min, Math.min(max, raw));
		const steps = Math.round((clamped - min) / step);
		const precision = String(step).includes('.') ? String(step).split('.')[1].length : 0;
		return Number(Math.min(max, Math.max(min, min + steps * step)).toFixed(precision));
	}, [max, min, step]);

	const pct = max > min ? ((Math.max(min, Math.min(max, value)) - min) / (max - min)) * 100 : 0;
	const zeroOrigin = min < 0 && max > 0;
	const zeroPct = zeroOrigin ? ((0 - min) / (max - min)) * 100 : 0;
	const fillLeft = zeroOrigin ? Math.min(zeroPct, pct) : 0;
	const fillWidth = zeroOrigin ? Math.abs(pct - zeroPct) : pct;

	const tickList = useMemo(() => {
		if (!ticks || step <= 0) return [];
		const count = Math.floor((max - min) / step);
		if (count <= 0 || count > 24) return [];
		return Array.from({ length: count + 1 }, (_, i) => (i / count) * 100);
	}, [max, min, step, ticks]);

	const valueFromClientX = useCallback((clientX: number) => {
		const track = trackRef.current;
		if (!track) return value;
		const rect = track.getBoundingClientRect();
		if (rect.width <= 0) return value;
		const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
		return snap(min + ratio * (max - min));
	}, [max, min, snap, value]);

	const handleKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
		if (disabled) return;
		if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
			ev.preventDefault();
			const n = snap(value + step);
			onChange(n);
			onDragEnd?.(n);
		} else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
			ev.preventDefault();
			const n = snap(value - step);
			onChange(n);
			onDragEnd?.(n);
		} else if (ev.key === 'Home') {
			ev.preventDefault();
			onChange(min);
			onDragEnd?.(min);
		} else if (ev.key === 'End') {
			ev.preventDefault();
			onChange(max);
			onDragEnd?.(max);
		}
	};

	return (
		<div className={cx(baseStyles.fieldWrap, className)}>
			{label != null && (
				<div className={baseStyles.fieldLabelRow}>
					<span className={baseStyles.fieldLabel}>{label}</span>
					<span className={baseStyles.fieldCaption}>{formatValue(value)}</span>
				</div>
			)}
			<div
				ref={trackRef}
				role="slider"
				tabIndex={disabled ? -1 : 0}
				aria-valuemin={min}
				aria-valuemax={max}
				aria-valuenow={value}
				aria-disabled={disabled}
				data-pakki-no-swipe="true"
				className={styles.sliderWrap}
				onKeyDown={handleKeyDown}
				onPointerDown={(ev) => {
					if (disabled || ev.button !== 0) return;
					ev.preventDefault();
					ev.currentTarget.setPointerCapture(ev.pointerId);
					setDragging(true);
					onChange(valueFromClientX(ev.clientX));
				}}
				onPointerMove={(ev) => {
					if (!dragging || disabled) return;
					onChange(valueFromClientX(ev.clientX));
				}}
				onPointerUp={(ev) => {
					if (!dragging) return;
					setDragging(false);
					const next = valueFromClientX(ev.clientX);
					onChange(next);
					onDragEnd?.(next);
				}}
				onDoubleClick={() => {
					if (!disabled && defaultValue != null) {
						onChange(defaultValue);
						onDragEnd?.(defaultValue);
					}
				}}
			>
				<div className={styles.sliderTrack}>
					<div className={styles.sliderFill} style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }} />
					{tickList.map((p) => (
						<span key={p} className={styles.sliderTick} style={{ left: `${p}%` }} />
					))}
					<div className={styles.sliderThumb} style={{ left: `${pct}%` }}>
						{dragging && <span className={styles.sliderBubble}>{formatValue(value)}</span>}
					</div>
				</div>
			</div>
			{caption != null && <div className={baseStyles.fieldCaption}>{caption}</div>}
		</div>
	);
});
