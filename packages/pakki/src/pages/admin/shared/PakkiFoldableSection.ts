/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from 'react';
import type { ReactNode } from 'react';
import { cx, h } from '../../../shell/h.js';
import styles from './pakki-admin-shared.module.scss';

export type PakkiFoldableSectionProps = {
	title: ReactNode;
	defaultOpen?: boolean;
	open?: boolean;
	onToggle?: (next: boolean) => void;
	persistKey?: string;
	className?: string;
	children?: ReactNode;
};

export function PakkiFoldableSection({
	title,
	defaultOpen = true,
	open: controlledOpen,
	onToggle,
	className,
	children,
}: PakkiFoldableSectionProps) {
	const [internalOpen, setInternalOpen] = useState(defaultOpen);
	const isOpen = controlledOpen ?? internalOpen;

	const toggle = () => {
		const next = !isOpen;
		if (controlledOpen === undefined) {
			setInternalOpen(next);
		}
		onToggle?.(next);
	};

	return h('section', {
		className: cx(styles.foldableRoot, className),
		'data-pakki-foldable-section': 'true',
		'data-open': isOpen ? 'true' : 'false',
	},
	h('button', {
		type: 'button',
		className: styles.foldableHeader,
		'aria-expanded': isOpen,
		onClick: toggle,
	},
	h('span', { className: styles.foldableTitle }, title),
	h('i', {
		className: cx('ti ti-chevron-down', styles.foldableCaret, isOpen && styles.foldableCaretOpen),
		'aria-hidden': true,
	}),
	),
	isOpen && h('div', { className: styles.foldableBody }, children),
	);
}
