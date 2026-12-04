/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useId, useRef, useState, type KeyboardEvent, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cx } from '@/shell/h.js';
import { Button } from '@/ui/Button.js';
import { useAutosizeTextarea } from '@/ui/use-autosize-textarea.js';
import styles from '@/ui/ui.module.scss';

export type TextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
	value: string;
	onChange: (next: string) => void;
	onSave?: (value: string) => Promise<void> | void;
	manualSave?: boolean;
	saveLabel?: string;
	code?: boolean;
	tall?: boolean;
	autosize?: boolean;
	maxHeight?: number;
	label?: ReactNode;
	caption?: ReactNode;
	error?: ReactNode;
	footerLeft?: ReactNode;
	className?: string;
};

export const Textarea = memo(({
	value,
	onChange,
	onSave,
	manualSave = false,
	saveLabel = 'Save',
	code = false,
	tall = false,
	autosize = true,
	maxHeight = 320,
	label,
	caption,
	error,
	footerLeft,
	className,
	...rest
}: TextareaProps) => {
	const id = useId();
	const [saving, setSaving] = useState(false);
	const composingRef = useRef(false);
	const areaRef = useRef<HTMLTextAreaElement | null>(null);

	useAutosizeTextarea(areaRef, value, {
		enabled: autosize,
		minHeight: tall ? 200 : 92,
		maxHeight,
	});

	const triggerSave = async () => {
		if (!onSave || saving) return;
		setSaving(true);
		try {
			await onSave(value);
		} finally {
			setSaving(false);
		}
	};

	const handleKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
		if (ev.nativeEvent.isComposing || composingRef.current || ev.key === 'Process' || ev.keyCode === 229) {
			return;
		}
		if (code && ev.key === 'Tab') {
			ev.preventDefault();
			const el = areaRef.current;
			if (el) {
				const start = el.selectionStart;
				const end = el.selectionEnd;
				const next = `${value.slice(0, start)}\t${value.slice(end)}`;
				onChange(next);
				window.requestAnimationFrame(() => {
					el.selectionStart = start + 1;
					el.selectionEnd = start + 1;
				});
			}
			return;
		}
		if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter' && manualSave && onSave) {
			ev.preventDefault();
			void triggerSave();
		}
		rest.onKeyDown?.(ev);
	};

	return (
		<div className={cx(styles.fieldWrap, className)}>
			{label != null && (
				<label htmlFor={id} className={styles.fieldLabel}>
					{label}
				</label>
			)}
			<div className={cx(styles.inputShell, styles.textareaShell, Boolean(error) && styles.inputShellError)}>
				<textarea
					{...rest}
					ref={areaRef}
					id={id}
					value={value}
					className={cx(
						styles.textareaCore,
						code && styles.textareaCode,
						tall && styles.textareaTall,
						autosize && styles.textareaAutosize,
					)}
					onCompositionStart={() => { composingRef.current = true; }}
					onCompositionEnd={() => { composingRef.current = false; }}
					onChange={(ev) => onChange(ev.target.value)}
					onKeyDown={handleKeyDown}
				/>
				{(manualSave || footerLeft != null) && (
					<div className={styles.textareaBar}>
						<div>{footerLeft}</div>
						{manualSave && onSave && (
							<Button size="sm" variant="primary" loading={saving} onClick={() => void triggerSave()}>
								{saveLabel}
							</Button>
						)}
					</div>
				)}
			</div>
			{error != null && <div className={styles.fieldError}>{error}</div>}
			{caption != null && <div className={styles.fieldCaption} data-pakki-caption="true">{caption}</div>}
		</div>
	);
});
