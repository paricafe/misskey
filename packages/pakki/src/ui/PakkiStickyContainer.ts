/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { h } from '../shell/h.js';
import styles from './pakki-ui-layout.module.scss';
import type { CSSProperties, ReactNode } from 'react';

type StickyOffsetContextValue = {
	stickyTop: number;
	stickyBottom: number;
};

const PakkiStickyContext = createContext<StickyOffsetContextValue>({
	stickyTop: 0,
	stickyBottom: 0,
});

export function usePakkiStickyOffsets(): StickyOffsetContextValue {
	return useContext(PakkiStickyContext);
}

export type PakkiStickyContainerProps = {
	header?: ReactNode;
	footer?: ReactNode;
	children?: ReactNode;
	className?: string;
	bodyClassName?: string;
};

export function PakkiStickyContainer({
	header,
	footer,
	children,
	className,
	bodyClassName,
}: PakkiStickyContainerProps) {
	const parentOffsets = useContext(PakkiStickyContext);
	const headerRef = useRef<HTMLDivElement | null>(null);
	const footerRef = useRef<HTMLDivElement | null>(null);
	const [headerHeight, setHeaderHeight] = useState(0);
	const [footerHeight, setFooterHeight] = useState(0);

	const hasHeader = header != null;
	const hasFooter = footer != null;

	const measure = useCallback((entries?: ResizeObserverEntry[]) => {
		let nextHeader: number | undefined;
		let nextFooter: number | undefined;
		if (entries) {
			for (const entry of entries) {
				const blockSize = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
				if (entry.target === headerRef.current) {
					nextHeader = Math.round(blockSize);
				} else if (entry.target === footerRef.current) {
					nextFooter = Math.round(blockSize);
				}
			}
		}
		const resolvedHeader = nextHeader ?? (headerRef.current ? headerRef.current.offsetHeight : 0);
		const resolvedFooter = nextFooter ?? (footerRef.current ? footerRef.current.offsetHeight : 0);
		setHeaderHeight((prev) => (prev === resolvedHeader ? prev : resolvedHeader));
		setFooterHeight((prev) => (prev === resolvedFooter ? prev : resolvedFooter));
	}, []);

	useLayoutEffect(() => {
		measure();
	}, [hasHeader, hasFooter, measure]);

	useEffect(() => {
		if (typeof window.ResizeObserver !== 'function') return;
		const observer = new window.ResizeObserver(measure);
		if (headerRef.current) observer.observe(headerRef.current);
		if (footerRef.current) observer.observe(footerRef.current);
		return () => observer.disconnect();
	}, [measure]);

	const nextContextValue = useMemo<StickyOffsetContextValue>(() => ({
		stickyTop: parentOffsets.stickyTop + headerHeight,
		stickyBottom: parentOffsets.stickyBottom + footerHeight,
	}), [parentOffsets.stickyTop, parentOffsets.stickyBottom, headerHeight, footerHeight]);

	const bodyStyle = useMemo<CSSProperties>(() => ({
		['--MI-stickyTop' as string]: `${nextContextValue.stickyTop}px`,
		['--MI-stickyBottom' as string]: `${nextContextValue.stickyBottom}px`,
	}), [nextContextValue.stickyTop, nextContextValue.stickyBottom]);

	return h('div', { className },
		h('div', {
			ref: headerRef,
			className: styles.stickyHeader,
			'data-sticky-container-header': '',
		}, header),
		h('div', {
			className: bodyClassName ? `${styles.stickyBody} ${bodyClassName}` : styles.stickyBody,
			'data-sticky-container-header-height': String(headerHeight),
			'data-sticky-container-footer-height': String(footerHeight),
			style: bodyStyle,
		},
		h(PakkiStickyContext.Provider, { value: nextContextValue }, children),
		),
		h('div', {
			ref: footerRef,
			className: styles.stickyFooter,
			'data-sticky-container-footer': '',
		}, footer),
	);
}
