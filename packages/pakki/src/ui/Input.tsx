/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useId, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { i18n } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
import { cx } from '@/shell/h.js';
import { Button } from '@/ui/Button.js';
import { Icon } from '@/ui/Icon.js';
import styles from '@/ui/ui.module.scss';

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'onChange' | 'prefix'> & {
	value: string;
	onChange: (next: string) => void;
	onEnter?: () => void;
	onSave?: (value: string) => Promise<void> | void;
	manualSave?: boolean;
	saveLabel?: string;
	label?: ReactNode;
	caption?: ReactNode;
	error?: ReactNode;
	prefix?: ReactNode;
	suffix?: ReactNode;
	icon?: string;
	clearable?: boolean;
	size?: 'sm' | 'md';
	className?: string;
};

export const Input = memo(({
	value,
	onChange,
	onEnter,
	onSave,
	manualSave = false,
	saveLabel = i18n.ts.save,
	label,
	caption,
	error,
	prefix,
	suffix,
	icon,
	clearable = false,
	size = 'md',
	type = 'text',
	className,
	...rest
}: InputProps) => {
	const inputId = useId();
	const [showPassword, setShowPassword] = useState(false);
	const [saving, setSaving] = useState(false);
	const composingRef = useRef(false);

	const effectiveType = type === 'password' && showPassword ? 'text' : type;

	const handleKeyDown = (ev: KeyboardEvent<HTMLInputElement>) => {
		if (ev.nativeEvent.isComposing || composingRef.current || ev.key === 'Process' || ev.keyCode === 229) {
			return;
		}
		if (ev.key === 'Enter') {
			onEnter?.();
			if (manualSave && onSave) {
				void triggerSave();
			}
		}
		rest.onKeyDown?.(ev);
	};

	const triggerSave = async () => {
		if (!onSave || saving) return;
		setSaving(true);
		try {
			await onSave(value);
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className={cx(styles.fieldWrap, className)}>
			{label != null && (
				<label htmlFor={inputId} className={styles.fieldLabel}>
					{label}
				</label>
			)}
			<div className={cx(styles.inputShell, size === 'sm' && styles.inputShellSm, Boolean(error) && styles.inputShellError)}>
				{icon && (
					<span className={styles.inputAffix}>
						<Icon name={icon} />
					</span>
				)}
				{prefix != null && <span className={styles.inputAffix}>{prefix}</span>}
				<input
					{...rest}
					id={inputId}
					type={effectiveType}
					value={value}
					className={styles.inputCore}
					onCompositionStart={() => { composingRef.current = true; }}
					onCompositionEnd={() => { composingRef.current = false; }}
					onChange={(ev) => onChange(ev.target.value)}
					onKeyDown={handleKeyDown}
				/>
				{clearable && value.length > 0 && (
					<button
						type="button"
						className={styles.inputIconBtn}
						aria-label={pk('清除', 'Clear', 'クリア')}
						onClick={() => onChange('')}
					>
						<Icon name="x" size={14} />
					</button>
				)}
				{type === 'password' && (
					<button
						type="button"
						className={styles.inputIconBtn}
						aria-label={showPassword ? pk('隐藏密码', 'Hide password', 'パスワードを隠す') : pk('显示密码', 'Show password', 'パスワードを表示')}
						onClick={() => setShowPassword((prev) => !prev)}
					>
						<Icon name={showPassword ? 'eye-off' : 'eye'} size={15} />
					</button>
				)}
				{suffix != null && <span className={styles.inputAffix}>{suffix}</span>}
				{manualSave && onSave && (
					<Button size="sm" variant="primary" loading={saving} onClick={() => void triggerSave()}>
						{saveLabel}
					</Button>
				)}
			</div>
			{error != null && <div className={styles.fieldError}>{error}</div>}
			{caption != null && <div className={styles.fieldCaption} data-pakki-caption="true">{caption}</div>}
		</div>
	);
});
