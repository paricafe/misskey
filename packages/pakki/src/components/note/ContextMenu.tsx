/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PAKKI_SPRINGS, clamp, lerp, runPakkiSpring } from '../../core/motion.js';
import styles from './overlay-controls.module.scss';
import type { PakkiMenuItem } from '../../core/overlay.js';

export function ContextMenu(props: {
	anchorRect: { top: number; left: number; width: number; height: number };
	items: readonly PakkiMenuItem[];
	onClose: () => void;
}) {
	const menuRef = useRef<HTMLDivElement | null>(null);
	const [pos, setPos] = useState({ left: props.anchorRect.left, top: props.anchorRect.top + props.anchorRect.height + 6 });

	useLayoutEffect(() => {
		const el = menuRef.current;
		if (!el || typeof window === 'undefined') return;
		const rect = el.getBoundingClientRect();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const margin = 8;
		const left = clamp(
			props.anchorRect.left + props.anchorRect.width - rect.width,
			margin,
			Math.max(margin, vw - rect.width - margin),
		);
		const belowTop = props.anchorRect.top + props.anchorRect.height + 6;
		const top = belowTop + rect.height <= vh - margin
			? belowTop
			: Math.max(margin, props.anchorRect.top - rect.height - 6);
		setPos({ left, top });

		const motion = runPakkiSpring({
			from: 0,
			to: 1,
			config: PAKKI_SPRINGS.snappy,
			onUpdate: (v) => {
				if (!el.isConnected) return;
				el.style.opacity = clamp(v, 0, 1).toFixed(3);
				el.style.transform = `scale(${lerp(0.92, 1, v).toFixed(4)})`;
			},
		});
		return () => {
			motion.cancel();
		};
	}, [props.anchorRect]);

	useEffect(() => {
		const first = menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
		first?.focus();
	}, []);

	return (
		<div
			ref={menuRef}
			className={styles.menuCard}
			data-pakki-context-menu="true"
			role="menu"
			style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
			onClick={(ev) => ev.stopPropagation()}
		>
			{props.items.map((item) => (
				<button
					key={item.id}
					type="button"
					role="menuitem"
					disabled={item.disabled}
					className={`${styles.menuItem} ${item.danger ? styles.menuItemDanger : ''}`}
					onClick={() => {
						props.onClose();
						item.onSelect();
					}}
				>
					{item.icon ? <i className={`ti ${item.icon}`} aria-hidden="true" /> : null}
					<span>{item.label}</span>
				</button>
			))}
		</div>
	);
}
