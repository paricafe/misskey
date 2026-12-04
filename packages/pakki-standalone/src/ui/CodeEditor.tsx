/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useRef, type KeyboardEvent } from 'react';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { cx } from '@/shell/h.js';
import { Button } from '@/ui/Button.js';
import styles from '@/ui/ui-modals.module.scss';

export const CodeEditor = memo(({
	value,
	onChange,
	language = 'code',
	readOnly = false,
	statusText,
	statusValid = true,
	placeholder,
	minHeight = 220,
	className,
}: {
	value: string;
	onChange?: (next: string) => void;
	language?: string;
	readOnly?: boolean;
	statusText?: string;
	statusValid?: boolean;
	placeholder?: string;
	minHeight?: number;
	className?: string;
}) => {
	const areaRef = useRef<HTMLTextAreaElement | null>(null);
	const lineCount = Math.max(1, value.split('\n').length);

	const handleKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
		if (readOnly || !onChange || ev.key !== 'Tab') return;
		ev.preventDefault();
		const el = areaRef.current;
		if (!el) return;
		const start = el.selectionStart;
		const end = el.selectionEnd;
		const next = `${value.slice(0, start)}\t${value.slice(end)}`;
		onChange(next);
		window.requestAnimationFrame(() => {
			el.selectionStart = start + 1;
			el.selectionEnd = start + 1;
		});
	};

	const copyAll = async () => {
		try {
			await window.navigator.clipboard.writeText(value);
			showToast(i18n.ts.copiedToClipboard, 'success');
		} catch {
		}
	};

	return (
		<div className={cx(styles.codeEditorWrap, className)}>
			<div className={styles.codeEditorHead}>
				<span style={{ opacity: 0.72, fontWeight: 600 }}>
					{language.toUpperCase()} ({pk(`${lineCount} 行`, lineCount === 1 ? '1 line' : `${lineCount} lines`, `${lineCount} 行`)})
				</span>
				<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
					{statusText && (
						<span style={{ color: statusValid ? 'var(--MI_THEME-success)' : 'var(--MI_THEME-error)', fontWeight: 600 }}>
							{statusText}
						</span>
					)}
					<Button size="sm" variant="ghost" icon="copy" onClick={() => void copyAll()}>
						{i18n.ts.copy}
					</Button>
				</span>
			</div>
			<textarea
				ref={areaRef}
				value={value}
				readOnly={readOnly}
				spellCheck={false}
				placeholder={placeholder}
				className={styles.codeEditorTextarea}
				style={{ minHeight: `${minHeight}px` }}
				onKeyDown={handleKeyDown}
				onChange={(ev) => onChange?.(ev.target.value)}
			/>
		</div>
	);
});
