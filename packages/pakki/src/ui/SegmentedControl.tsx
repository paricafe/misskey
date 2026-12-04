/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Spring1D, SPRING_PRESETS, hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';
import styles from '@/ui/ui-modals.module.scss';

export type SegmentedItem<T extends string = string> = {
	value: T;
	label: string;
	icon?: string;
	disabled?: boolean;
};

export function SegmentedControl<T extends string = string>({
	value,
	onChange,
	items,
	full = false,
	className,
}: {
	value: T;
	onChange: (next: T) => void;
	items: readonly SegmentedItem<T>[];
	full?: boolean;
	className?: string;
}) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const pillRef = useRef<HTMLDivElement | null>(null);
	const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
	const xSpringRef = useRef<Spring1D | null>(null);
	const wSpringRef = useRef<Spring1D | null>(null);
	const initializedRef = useRef(false);

	const movePill = useCallback((immediate = false) => {
		const pill = pillRef.current;
		const activeBtn = btnRefs.current[value];
		if (!pill || !activeBtn) return;
		const x = activeBtn.offsetLeft;
		const w = activeBtn.offsetWidth;
		if (!xSpringRef.current) xSpringRef.current = new Spring1D(x);
		if (!wSpringRef.current) wSpringRef.current = new Spring1D(w);

		const apply = () => {
			pill.style.width = `${Math.max(0, wSpringRef.current?.value ?? w).toFixed(2)}px`;
			pill.style.transform = `translate3d(${(xSpringRef.current?.value ?? x).toFixed(2)}px, 0, 0)`;
		};

		if (immediate || !initializedRef.current) {
			initializedRef.current = true;
			xSpringRef.current.setImmediate(x);
			wSpringRef.current.setImmediate(w);
			apply();
			return;
		}
		xSpringRef.current.animateTo({ to: x, config: SPRING_PRESETS.pill, onWrite: apply });
		wSpringRef.current.animateTo({ to: w, config: SPRING_PRESETS.pill, onWrite: apply });
	}, [value]);

	useLayoutEffect(() => {
		movePill(false);
		const root = rootRef.current;
		if (!root || typeof ResizeObserver === 'undefined') return;
		const obs = new ResizeObserver(() => movePill(true));
		obs.observe(root);
		return () => {
			obs.disconnect();
			xSpringRef.current?.stop();
			wSpringRef.current?.stop();
		};
	}, [items.length, movePill]);

	const style: CSSProperties | undefined = full ? { width: '100%' } : undefined;

	return (
		<div ref={rootRef} role="radiogroup" className={cx(styles.segmented, className)} style={style}>
			<div ref={pillRef} className={styles.segmentedPill} aria-hidden="true" />
			{items.map((item) => {
				const active = item.value === value;
				return (
					<button
						key={item.value}
						ref={(node) => { btnRefs.current[item.value] = node; }}
						type="button"
						role="radio"
						aria-checked={active}
						disabled={item.disabled}
						className={cx(styles.segmentedBtn, active && styles.segmentedBtnActive)}
						style={full ? { flex: 1, justifyContent: 'center' } : undefined}
						onClick={() => {
							if (item.disabled || item.value === value) return;
							hapticTick('tap');
							onChange(item.value);
						}}
					>
						{item.icon && <Icon name={item.icon} size={15} />}
						<span>{item.label}</span>
					</button>
				);
			})}
		</div>
	);
}
