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
import { cx, h } from '../shell/h.js';
import { schedulePakkiEnterFrame, shouldAnimatePakki } from '../core/pakki-motion.js';
import { PakkiStickyContainer } from './PakkiStickyContainer.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties, ReactNode } from 'react';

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
	const [accordionOpen, setAccordionOpen] = useState(defaultOpen);

	const firstRenderRef = useRef(true);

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
		if (!openedAtLeastOnce) return undefined;
		if (!opened || !shouldAnimatePakki()) {
			setAccordionOpen(opened);
			return undefined;
		}
		return schedulePakkiEnterFrame(() => {
			setAccordionOpen(true);
		});
	}, [opened, openedAtLeastOnce]);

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
		'data-telemetry-region': 'foldable',
		className: cx(styles.folderRoot, className),
		style,
	},
	h(PakkiStickyContainer, {
		header: headerEl,
	},
	openedAtLeastOnce && h('div', {
		className: styles.folderBody,
		'aria-hidden': !opened,
		inert: !opened ? true : undefined,
		style: maxHeight ? { maxHeight: `${maxHeight}px`, overflow: 'auto' } : undefined,
	},
	h('div', {
		className: cx(
			styles.folderBodyAccordion,
			accordionOpen && styles.folderBodyAccordionOpen,
		),
	},
	h('div', { className: styles.folderBodyInner },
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
	),
	);
}
