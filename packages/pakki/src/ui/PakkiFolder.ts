/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { cx, h } from '../shell/h.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';
import { PakkiStickyContainer } from './PakkiStickyContainer.js';
import styles from './pakki-ui-form.module.scss';

export type PakkiFolderProps = {
	defaultOpen?: boolean;
	maxHeight?: number | null;
	withSpacer?: boolean;
	spacerMin?: number;
	spacerMax?: number;
	active?: boolean;
	icon?: ReactNode;
	label?: ReactNode;
	caption?: ReactNode;
	suffix?: ReactNode;
	header?: ReactNode;
	footer?: ReactNode;
	onOpened?: () => void;
	onClosed?: () => void;
	className?: string;
	style?: CSSProperties;
	children?: ReactNode;
};

export function PakkiFolder({
	defaultOpen = false,
	maxHeight = null,
	withSpacer = true,
	spacerMin = 14,
	spacerMax = 22,
	active = false,
	icon,
	label,
	caption,
	suffix,
	header,
	footer,
	onOpened,
	onClosed,
	className,
	style,
	children,
}: PakkiFolderProps) {
	const [opened, setOpened] = useState(defaultOpen);
	const [openedAtLeastOnce, setOpenedAtLeastOnce] = useState(defaultOpen);
	const [animHeight, setAnimHeight] = useState<string | undefined>(undefined);
	const [isTransitioning, setIsTransitioning] = useState(false);

	const bodyContentRef = useRef<HTMLDivElement | null>(null);
	const firstRenderRef = useRef(true);
	const timerRef = useRef<number | null>(null);

	useEffect(() => {
		if (firstRenderRef.current) {
			firstRenderRef.current = false;
			return;
		}
		if (opened) {
			onOpened?.();
		} else {
			onClosed?.();
		}
	}, [onClosed, onOpened, opened]);

	useLayoutEffect(() => {
		if (firstRenderRef.current) return;
		const el = bodyContentRef.current;
		if (!el || !shouldAnimatePakki()) {
			setIsTransitioning(false);
			setAnimHeight(undefined);
			return;
		}
		if (timerRef.current != null) window.clearTimeout(timerRef.current);

		const measured = Math.min(el.scrollHeight, maxHeight ?? Infinity);
		setIsTransitioning(true);
		if (opened) {
			setAnimHeight('0px');
			void el.offsetHeight;
			setAnimHeight(`${measured}px`);
			timerRef.current = window.setTimeout(() => {
				setIsTransitioning(false);
				setAnimHeight(undefined);
			}, 300);
		} else {
			setAnimHeight(`${measured}px`);
			void el.offsetHeight;
			setAnimHeight('0px');
			timerRef.current = window.setTimeout(() => {
				setIsTransitioning(false);
				setAnimHeight(undefined);
			}, 300);
		}
	}, [maxHeight, opened]);

	useEffect(() => () => {
		if (timerRef.current != null) window.clearTimeout(timerRef.current);
	}, []);

	const toggle = useCallback(() => {
		if (!opened) {
			setOpenedAtLeastOnce(true);
		}
		setOpened((prev) => !prev);
	}, [opened]);

	const headerEl = h('button', {
		type: 'button',
		className: cx(
			'_button',
			styles.folderHeader,
			opened && styles.folderHeaderOpened,
			active && styles.folderHeaderActive,
		),
		'data-testid': 'folder-header',
		onClick: toggle,
	},
	h('div', { className: styles.folderHeaderIcon }, icon),
	h('div', { className: styles.folderHeaderText },
		h('div', { className: styles.folderHeaderMain }, label),
		h('div', {
			className: styles.folderHeaderSub,
			'data-pakki-caption': 'true',
		}, caption),
	),
	h('div', { className: styles.folderHeaderRight },
		h('span', { className: styles.folderHeaderRightText }, suffix),
		h('i', { className: opened ? 'ti ti-chevron-up' : 'ti ti-chevron-down' }),
	),
	);

	const spacerStyle: CSSProperties | undefined = withSpacer
		? {
			['--MI_SPACER-min' as string]: `${spacerMin}px`,
			['--MI_SPACER-max' as string]: `${spacerMax}px`,
		}
		: undefined;

	return h('div', {
		role: 'group',
		'aria-expanded': opened,
		className: cx(styles.folderRoot, className),
		style,
	},
	h(PakkiStickyContainer, {
		header: headerEl,
	},
	openedAtLeastOnce && h('div', {
		className: styles.folderBody,
		'aria-hidden': !opened,
		style: maxHeight ? { maxHeight: `${maxHeight}px`, overflow: 'auto' } : undefined,
	},
	h('div', {
		ref: bodyContentRef,
		className: cx(
			isTransitioning && styles.folderBodyAnimated,
			!opened && !isTransitioning && styles.folderBodyClosed,
		),
		style: animHeight != null ? { height: animHeight } : undefined,
	},
	h(PakkiStickyContainer, {
		header: header ? h('div', { className: styles.folderInBodyHeader }, header) : undefined,
		footer: footer ? h('div', { className: styles.folderInBodyFooter }, footer) : undefined,
	},
	withSpacer
		? h('div', { className: '_spacer', style: spacerStyle }, children)
		: h('div', null, children),
	),
	),
	),
	),
	);
}
