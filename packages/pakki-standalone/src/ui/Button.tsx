/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';
import { Spinner } from '@/ui/Spinner.js';
import styles from '@/ui/ui.module.scss';

export type ButtonVariant = 'default' | 'primary' | 'tonal' | 'ghost' | 'danger' | 'love';
export type ButtonSize = 'sm' | 'md' | 'lg';

export type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
	type?: 'button' | 'submit' | 'reset';
	variant?: ButtonVariant;
	size?: ButtonSize;
	pill?: boolean;
	full?: boolean;
	icon?: string;
	trailingIcon?: string;
	iconOnly?: boolean;
	loading?: boolean;
	children?: ReactNode;
};

export const Button = memo(({
	type = 'button',
	variant = 'default',
	size = 'md',
	pill = false,
	full = false,
	icon,
	trailingIcon,
	iconOnly = false,
	loading = false,
	disabled = false,
	className,
	onClick,
	children,
	...rest
}: ButtonProps) => {
	const variantClass = variant === 'primary'
		? styles.btnPrimary
		: variant === 'tonal'
			? styles.btnTonal
			: variant === 'ghost'
				? styles.btnGhost
				: variant === 'danger'
					? styles.btnDanger
					: variant === 'love'
						? styles.btnLove
						: undefined;

	const sizeClass = size === 'sm' ? styles.btnSm : size === 'lg' ? styles.btnLg : undefined;

	const handleClick = (ev: MouseEvent<HTMLButtonElement>) => {
		if (disabled || loading) return;
		onClick?.(ev);
	};

	return (
		<button
			type={type}
			disabled={disabled || loading}
			className={cx(
				styles.btn,
				variantClass,
				sizeClass,
				pill && styles.btnPill,
				full && styles.btnFull,
				iconOnly && styles.btnIconOnly,
				className,
			)}
			onClick={handleClick}
			{...rest}
		>
			{loading ? <Spinner size="xs" inline /> : icon ? <Icon name={icon} /> : null}
			{children}
			{!loading && trailingIcon && <Icon name={trailingIcon} />}
		</button>
	);
});
