/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, type CSSProperties } from 'react';
import { i18n } from '@/core/i18n.js';
import { cx } from '@/shell/h.js';
import styles from '@/ui/icon.module.scss';

export type SpinnerSize = 'xs' | 'sm' | 'md' | 'lg' | 'em';

const SIZE_MAP: Record<SpinnerSize, string> = {
	xs: '16px',
	sm: '22px',
	md: '26px',
	lg: '40px',
	em: '1em',
};

function resolveSpinnerStroke(size: SpinnerSize | number, inline: boolean): string {
	if (size === 'xs' || size === 'em') return '1.65';
	if (size === 'sm') return '1.5';
	if (typeof size === 'number') {
		if (size <= 18) return '1.65';
		if (size <= 24) return '1.5';
		return '1.35';
	}
	return inline ? '1.5' : '1.35';
}

export const Spinner = memo(({
	size = 'md',
	inline = false,
	static: isStatic = false,
	label,
	className,
}: {
	size?: SpinnerSize | number;
	inline?: boolean;
	static?: boolean;
	label?: string;
	className?: string;
}) => {
	const resolved = typeof size === 'number' ? `${size}px` : SIZE_MAP[size];
	const resolvedStroke = resolveSpinnerStroke(size, inline);
	return (
		<span
			className={cx(styles.spinner, inline && styles.spinnerInline, className)}
			style={{
				'--pakki-spinner-size': resolved,
				'--pakki-spinner-stroke': resolvedStroke,
			} as CSSProperties}
			data-pakki-spinner="true"
			role="status"
			aria-live="polite"
			aria-label={label ?? i18n.ts.loading}
		>
			<span className={styles.spinnerWrap}>
				<svg
					className={cx(styles.spinnerSvg, isStatic && styles.spinnerStatic)}
					viewBox="0 0 24 24"
					fill="none"
					data-pakki-spinner-arc="true"
					aria-hidden="true"
				>
					<circle className={styles.spinnerTrack} cx="12" cy="12" r="9.25" />
					<circle className={styles.spinnerArc} cx="12" cy="12" r="9.25" />
				</svg>
			</span>
		</span>
	);
});

export type SystemIconKind = 'info' | 'success' | 'warn' | 'error' | 'question' | 'waiting';

export const SystemIcon = memo(({
	kind,
	size = 44,
	className,
}: {
	kind: SystemIconKind;
	size?: number;
	className?: string;
}) => {
	if (kind === 'waiting') {
		return <Spinner size={size} inline className={className} />;
	}
	const colorClass = kind === 'success'
		? styles.systemSuccess
		: kind === 'warn'
			? styles.systemWarn
			: kind === 'error'
				? styles.systemError
				: styles.systemInfo;

	return (
		<span
			className={cx(styles.systemIcon, colorClass, className)}
			style={{ '--pakki-sysicon-size': `${size}px` } as CSSProperties}
			aria-hidden="true"
		>
			<svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
				{kind === 'success' && (
					<>
						<circle cx="12" cy="12" r="9.5" opacity="0.22" />
						<path d="M7.5 12.5 L10.6 15.6 L16.8 9" pathLength={1} className={styles.systemStroke} />
					</>
				)}
				{kind === 'error' && (
					<>
						<circle cx="12" cy="12" r="9.5" opacity="0.22" />
						<path d="M9 9 L15 15" pathLength={1} className={styles.systemStroke} />
						<path d="M15 9 L9 15" pathLength={1} className={styles.systemStrokeDelayed} />
					</>
				)}
				{kind === 'warn' && (
					<>
						<path d="M12 4 L21 19.5 H3 Z" pathLength={1} opacity="0.28" />
						<path d="M12 9.5 V13.8" pathLength={1} className={styles.systemStroke} />
						<circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none" />
					</>
				)}
				{kind === 'info' && (
					<>
						<circle cx="12" cy="12" r="9.5" opacity="0.24" />
						<path d="M12 10.5 V16.2" pathLength={1} className={styles.systemStroke} />
						<circle cx="12" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
					</>
				)}
				{kind === 'question' && (
					<>
						<circle cx="12" cy="12" r="9.5" opacity="0.24" />
						<path d="M9.5 9.2 A2.6 2.6 0 1 1 13.5 11.4 C12.5 12 12 12.6 12 13.6" pathLength={1} className={styles.systemStroke} />
						<circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none" />
					</>
				)}
			</svg>
		</span>
	);
});

export const Skeleton = memo(({
	width = '100%',
	height = 16,
	circle = false,
	radius,
	className,
}: {
	width?: number | string;
	height?: number | string;
	circle?: boolean;
	radius?: number | string;
	className?: string;
}) => (
	<span
		aria-hidden="true"
		className={cx(styles.skeleton, className)}
		style={{
			width: typeof width === 'number' ? `${width}px` : width,
			height: typeof height === 'number' ? `${height}px` : height,
			borderRadius: circle ? '999px' : typeof radius === 'number' ? `${radius}px` : radius,
		}}
	/>
));
