/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Spring1D, SPRING_PRESETS, motionEnabled } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';
import styles from '@/ui/ui-modals.module.scss';

export const SectionCard = memo(({
	title,
	icon,
	actions,
	children,
	className,
}: {
	title?: ReactNode;
	icon?: string;
	actions?: ReactNode;
	children: ReactNode;
	className?: string;
}) => (
	<section className={cx(styles.sectionCard, className)}>
		{(title != null || actions != null) && (
			<div className={styles.sectionHeader}>
				{title != null && (
					<div className={styles.sectionTitle}>
						{icon && <Icon name={icon} size={17} />}
						<span>{title}</span>
					</div>
				)}
				{actions}
			</div>
		)}
		{children}
	</section>
));

export const Folder = memo(({
	title,
	icon,
	defaultOpen = false,
	summary,
	children,
	className,
}: {
	title: ReactNode;
	icon?: string;
	defaultOpen?: boolean;
	summary?: ReactNode;
	children: ReactNode;
	className?: string;
}) => {
	const [open, setOpen] = useState(defaultOpen);
	const [everOpened, setEverOpened] = useState(defaultOpen);
	const outerRef = useRef<HTMLDivElement | null>(null);
	const innerRef = useRef<HTMLDivElement | null>(null);
	const heightSpringRef = useRef<Spring1D | null>(null);
	const initRef = useRef(false);

	useLayoutEffect(() => {
		const outer = outerRef.current;
		const inner = innerRef.current;
		if (!outer) return;

		if (!initRef.current) {
			initRef.current = true;
			if (!open) {
				outer.style.height = '0px';
				outer.style.opacity = '0';
				outer.style.display = 'none';
			}
			return;
		}

		if (open) {
			outer.style.display = 'block';
			const targetH = inner?.offsetHeight ?? outer.scrollHeight;
			if (!motionEnabled()) {
				outer.style.height = '';
				outer.style.opacity = '1';
				return;
			}
			if (!heightSpringRef.current) heightSpringRef.current = new Spring1D(0);
			const currentH = outer.getBoundingClientRect().height;
			heightSpringRef.current.setImmediate(currentH);
			heightSpringRef.current.animateTo({
				to: targetH,
				config: SPRING_PRESETS.expand,
				onWrite: (h) => {
					const ratio = targetH > 0 ? Math.max(0, Math.min(1, h / targetH)) : 1;
					outer.style.height = `${Math.max(0, h).toFixed(1)}px`;
					outer.style.opacity = ratio.toFixed(3);
				},
				onComplete: () => {
					outer.style.height = '';
					outer.style.opacity = '1';
				},
			});
		} else {
			const startH = inner?.offsetHeight ?? outer.getBoundingClientRect().height;
			if (!motionEnabled() || startH <= 0) {
				outer.style.height = '0px';
				outer.style.opacity = '0';
				outer.style.display = 'none';
				return;
			}
			if (!heightSpringRef.current) heightSpringRef.current = new Spring1D(startH);
			heightSpringRef.current.setImmediate(startH);
			heightSpringRef.current.animateTo({
				to: 0,
				config: SPRING_PRESETS.expand,
				onWrite: (h) => {
					const ratio = startH > 0 ? Math.max(0, Math.min(1, h / startH)) : 0;
					outer.style.height = `${Math.max(0, h).toFixed(1)}px`;
					outer.style.opacity = ratio.toFixed(3);
				},
				onComplete: () => {
					outer.style.display = 'none';
					outer.style.height = '0px';
					outer.style.opacity = '0';
				},
			});
		}

		return () => {
			heightSpringRef.current?.stop();
		};
	}, [open]);

	return (
		<div className={cx(styles.folderCard, className)}>
			<button
				type="button"
				aria-expanded={open}
				className={styles.folderTrigger}
				onClick={() => {
					setEverOpened(true);
					setOpen((prev) => !prev);
				}}
			>
				<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
					{icon && <Icon name={icon} size={17} />}
					<span>{title}</span>
				</span>
				<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
					{summary && <span style={{ fontSize: '0.82rem', fontWeight: 400, color: 'var(--pakki-fg-muted)' }}>{summary}</span>}
					<Icon
						name="chevron-down"
						size={16}
						style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)' }}
					/>
				</span>
			</button>
			<div ref={outerRef} className={styles.folderBodyOuter}>
				{everOpened && (
					<div ref={innerRef} className={styles.folderBodyInner}>
						{children}
					</div>
				)}
			</div>
		</div>
	);
});
