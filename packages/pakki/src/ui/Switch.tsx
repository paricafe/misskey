/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, type ReactNode } from 'react';
import { hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import styles from '@/ui/ui.module.scss';

export const Switch = memo(({
	checked,
	onChange,
	label,
	caption,
	disabled = false,
	className,
}: {
	checked: boolean;
	onChange: (next: boolean) => void;
	label?: ReactNode;
	caption?: ReactNode;
	disabled?: boolean;
	className?: string;
}) => {
	const toggle = () => {
		if (disabled) return;
		hapticTick('tap');
		onChange(!checked);
	};

	const trackEl = (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={typeof label === 'string' ? label : undefined}
			disabled={disabled}
			className={cx(styles.switchTrack, checked && styles.switchTrackOn)}
			onClick={(ev) => {
				ev.stopPropagation();
				toggle();
			}}
		>
			<span className={styles.switchThumb} />
		</button>
	);

	if (label == null && caption == null) {
		return trackEl;
	}

	return (
		<div
			className={cx(styles.switchRow, disabled && styles.switchRowDisabled, className)}
			onClick={toggle}
		>
			<div className={styles.switchCopy}>
				{label != null && <span className={styles.switchLabel}>{label}</span>}
				{caption != null && <span className={styles.switchCaption} data-pakki-caption="true">{caption}</span>}
			</div>
			{trackEl}
		</div>
	);
});
