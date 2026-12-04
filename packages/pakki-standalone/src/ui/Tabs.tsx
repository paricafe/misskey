/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef } from 'react';
import { Spring1D, SPRING_PRESETS } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';
import styles from '@/ui/ui-modals.module.scss';

export type TabItem<T extends string = string> = {
	key: T;
	label: string;
	icon?: string;
	badge?: number | string;
};

export function Tabs<T extends string = string>({
	value,
	onChange,
	items,
	ariaLabel = 'Tabs',
	className,
}: {
	value: T;
	onChange: (next: T) => void;
	items: readonly TabItem<T>[];
	ariaLabel?: string;
	className?: string;
}) {
	const barRef = useRef<HTMLDivElement | null>(null);
	const indicatorRef = useRef<HTMLDivElement | null>(null);
	const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
	const xSpringRef = useRef<Spring1D | null>(null);
	const wSpringRef = useRef<Spring1D | null>(null);
	const initRef = useRef(false);

	const syncIndicator = useCallback((immediate = false) => {
		const bar = barRef.current;
		const ind = indicatorRef.current;
		const activeEl = btnRefs.current[value];
		if (!bar || !ind || !activeEl) return;

		const left = activeEl.offsetLeft;
		const width = activeEl.offsetWidth;
		if (!xSpringRef.current) xSpringRef.current = new Spring1D(left);
		if (!wSpringRef.current) wSpringRef.current = new Spring1D(width);

		const right = left + width;
		if (left < bar.scrollLeft) {
			bar.scrollLeft = left;
		} else if (right > bar.scrollLeft + bar.clientWidth) {
			bar.scrollLeft = right - bar.clientWidth;
		}

		const apply = () => {
			ind.style.width = `${Math.max(0, wSpringRef.current?.value ?? width).toFixed(2)}px`;
			ind.style.transform = `translate3d(${(xSpringRef.current?.value ?? left).toFixed(2)}px, 0, 0)`;
		};

		if (immediate || !initRef.current) {
			initRef.current = true;
			xSpringRef.current.setImmediate(left);
			wSpringRef.current.setImmediate(width);
			apply();
			return;
		}
		xSpringRef.current.animateTo({ to: left, config: SPRING_PRESETS.pill, onWrite: apply });
		wSpringRef.current.animateTo({ to: width, config: SPRING_PRESETS.pill, onWrite: apply });
	}, [value]);

	useLayoutEffect(() => {
		syncIndicator(false);
		const bar = barRef.current;
		if (!bar || typeof ResizeObserver === 'undefined') return;
		const obs = new ResizeObserver(() => syncIndicator(true));
		obs.observe(bar);
		return () => {
			obs.disconnect();
			xSpringRef.current?.stop();
			wSpringRef.current?.stop();
		};
	}, [items.length, syncIndicator]);

	return (
		<div
			ref={barRef}
			role="tablist"
			aria-label={ariaLabel}
			className={cx(styles.tabsBar, className)}
			onWheel={(ev) => {
				if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX) && barRef.current) {
					barRef.current.scrollLeft += ev.deltaY;
				}
			}}
		>
			{items.map((item) => {
				const active = item.key === value;
				return (
					<button
						key={item.key}
						ref={(el) => { btnRefs.current[item.key] = el; }}
						type="button"
						role="tab"
						aria-selected={active}
						className={cx(styles.tabBtn, active && styles.tabBtnActive)}
						onClick={() => onChange(item.key)}
					>
						{item.icon && <Icon name={item.icon} size={16} />}
						<span>{item.label}</span>
						{item.badge != null && (
							<span style={{ fontSize: '0.78em', opacity: 0.72 }}>{item.badge}</span>
						)}
					</button>
				);
			})}
			<div ref={indicatorRef} className={styles.tabIndicator} aria-hidden="true" />
		</div>
	);
}
