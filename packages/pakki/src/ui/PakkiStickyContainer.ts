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

	const measure = useCallback(() => {
		const nextHeader = headerRef.current ? headerRef.current.offsetHeight : 0;
		const nextFooter = footerRef.current ? footerRef.current.offsetHeight : 0;
		setHeaderHeight(nextHeader);
		setFooterHeight(nextFooter);
	}, []);

	useLayoutEffect(() => {
		measure();
	}, [header, footer, measure]);

	useEffect(() => {
		if (typeof window.ResizeObserver !== 'function') return;
		let timerId: number | null = null;
		const observer = new window.ResizeObserver(() => {
			if (timerId != null) window.clearTimeout(timerId);
			timerId = window.setTimeout(measure, 100);
		});
		if (headerRef.current) observer.observe(headerRef.current);
		if (footerRef.current) observer.observe(footerRef.current);
		return () => {
			if (timerId != null) window.clearTimeout(timerId);
			observer.disconnect();
		};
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
