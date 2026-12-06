/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef } from 'react';
import { cx, h } from '../shell/h.js';
import styles from './pakki-condensed-line.module.scss';
import type { CSSProperties, ReactElement, ReactNode } from 'react';

export type PakkiCondensedLineProps = {
	minScale?: number;
	className?: string;
	style?: CSSProperties;
	children?: ReactNode;
};

const trackedMinScale = new WeakMap<HTMLSpanElement, number>();
let sharedObserver: ResizeObserver | null = null;

function applyCondensedScale(contentEl: HTMLSpanElement): void {
	const containerEl = contentEl.parentElement as HTMLSpanElement | null;
	if (!containerEl) return;
	const minScale = trackedMinScale.get(contentEl) ?? 0;
	const contentWidth = contentEl.getBoundingClientRect().width;
	const containerWidth = containerEl.getBoundingClientRect().width;
	if (contentWidth <= 0 || containerWidth <= 0) {
		containerEl.style.transform = '';
		return;
	}
	const ratio = Math.max(minScale, Math.min(1, containerWidth / contentWidth));
	containerEl.style.transform = `scaleX(${ratio})`;
}

function getSharedObserver(): ResizeObserver | null {
	if (typeof ResizeObserver !== 'function') return null;
	if (!sharedObserver) {
		sharedObserver = new ResizeObserver((entries) => {
			const targets: HTMLSpanElement[] = [];
			for (const entry of entries) {
				const target = entry.target as HTMLSpanElement;
				const contentEl = trackedMinScale.has(target)
					? target
					: (target.firstElementChild as HTMLSpanElement | null);
				if (contentEl && trackedMinScale.has(contentEl)) {
					targets.push(contentEl);
				}
			}
			for (const contentEl of targets) {
				applyCondensedScale(contentEl);
			}
		});
	}
	return sharedObserver;
}

export function PakkiCondensedLine({
	minScale = 0,
	className,
	style,
	children,
}: PakkiCondensedLineProps): ReactElement {
	const contentRef = useRef<HTMLSpanElement | null>(null);

	useEffect(() => {
		const contentEl = contentRef.current;
		if (!contentEl) return;
		trackedMinScale.set(contentEl, minScale);
		applyCondensedScale(contentEl);
		const observer = getSharedObserver();
		const containerEl = contentEl.parentElement;
		if (observer) {
			observer.observe(contentEl);
			if (containerEl) {
				observer.observe(containerEl);
			}
		}
		return () => {
			trackedMinScale.delete(contentEl);
			if (observer) {
				observer.unobserve(contentEl);
				if (containerEl) {
					observer.unobserve(containerEl);
				}
			}
		};
	}, [minScale]);

	return h('span', { className: cx(styles.container, className), style },
		h('span', {
			ref: contentRef,
			className: styles.content,
			style: minScale > 0 ? { maxWidth: `${100 / minScale}%` } : undefined,
		}, children),
	);
}
