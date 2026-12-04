/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, type ReactNode } from 'react';
import { hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';
import baseStyles from '@/ui/ui.module.scss';
import styles from '@/ui/ui-modals.module.scss';

export type RadioOption<T extends string = string> = {
	value: T;
	label: string;
	caption?: ReactNode;
	icon?: string;
	disabled?: boolean;
};

export function RadioGroup<T extends string = string>({
	value,
	onChange,
	options,
	vertical = false,
	label,
	className,
}: {
	value: T;
	onChange: (next: T) => void;
	options: readonly RadioOption<T>[];
	vertical?: boolean;
	label?: ReactNode;
	className?: string;
}) {
	return (
		<div className={cx(baseStyles.fieldWrap, className)}>
			{label != null && <span className={baseStyles.fieldLabel}>{label}</span>}
			<div role="radiogroup" className={cx(styles.radioGrid, vertical && styles.radioGridVertical)}>
				{options.map((opt) => {
					const active = opt.value === value;
					return (
						<button
							key={opt.value}
							type="button"
							role="radio"
							aria-checked={active}
							disabled={opt.disabled}
							className={cx(styles.radioCard, active && styles.radioCardActive)}
							onClick={() => {
								if (opt.disabled) return;
								hapticTick('tap');
								onChange(opt.value);
							}}
						>
							<span className={styles.radioDot}>
								<span className={styles.radioDotInner} />
							</span>
							<span style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: 1 }}>
								<span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '0.91rem' }}>
									{opt.icon && <Icon name={opt.icon} size={16} />}
									<span>{opt.label}</span>
								</span>
								{opt.caption != null && <span className={baseStyles.fieldCaption}>{opt.caption}</span>}
							</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}

export const Checkbox = memo(({
	checked,
	onChange,
	label,
	disabled = false,
	className,
}: {
	checked: boolean;
	onChange: (next: boolean) => void;
	label?: ReactNode;
	disabled?: boolean;
	className?: string;
}) => (
	<button
		type="button"
		role="checkbox"
		aria-checked={checked}
		disabled={disabled}
		className={cx(baseStyles.switchRow, disabled && baseStyles.switchRowDisabled, className)}
		style={{ background: 'transparent', border: 'none', padding: '6px 0', width: '100%', textAlign: 'left', color: 'inherit', font: 'inherit' }}
		onClick={() => {
			if (disabled) return;
			hapticTick('tap');
			onChange(!checked);
		}}
	>
		<span style={{
			width: '18px',
			height: '18px',
			borderRadius: '6px',
			border: `2px solid ${checked ? 'var(--MI_THEME-accent)' : 'var(--pakki-fg-muted)'}`,
			background: checked ? 'var(--MI_THEME-accent)' : 'transparent',
			color: 'var(--pakki-cta-fg)',
			display: 'inline-flex',
			alignItems: 'center',
			justifyContent: 'center',
			flexShrink: 0,
			transition: 'background-color 140ms ease, border-color 140ms ease',
		}}>
			{checked && <Icon name="check" size={13} strokeWidth={2.6} />}
		</span>
		{label != null && <span className={baseStyles.switchLabel}>{label}</span>}
	</button>
));
