/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePakkiTime } from '../mfm/PakkiMfmLeafNodes.js';
import { h } from '../shell/h.js';
import { consumeDismissPress, consumeOutsideEvent } from '../ui/pakki-dismiss-press.js';
import styles from './pakki-note-timestamp.module.scss';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

type Reveal = 'hover' | 'keyboard' | 'touch' | null;

type Props = {
	time: string;
	href: string;
	onNavigate: (ev: ReactMouseEvent<HTMLAnchorElement>) => void;
	mock?: boolean;
	colored?: boolean;
	showOnHover?: boolean;
};

export function PakkiNoteTimestamp({ time, href, onNavigate, mock, colored = true, showOnHover = true }: Props) {
	const { body, absolute, className } = usePakkiTime({ time, colored });
	const [reveal, setReveal] = useState<Reveal>(null);
	const link = useRef<HTMLAnchorElement>(null);
	const relativeText = useRef<HTMLSpanElement>(null);
	const absoluteText = useRef<HTMLSpanElement>(null);
	const pointer = useRef('');
	const expanded = reveal !== null;

	useLayoutEffect(() => {
		const el = link.current;
		const relative = relativeText.current;
		const detail = absoluteText.current;
		if (!expanded || !el || !relative || !detail) return;
		const measure = () => {
			el.style.setProperty('--time-extra-width', `${Math.max(0, detail.offsetWidth - relative.offsetWidth)}px`);
		};
		measure();
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(measure);
		observer.observe(relative);
		observer.observe(detail);
		return () => observer.disconnect();
	}, [expanded]);

	const releasePress = useRef<(() => void) | null>(null);
	useEffect(() => () => releasePress.current?.(), []);
	useEffect(() => {
		if (reveal !== 'touch') return;
		const dismiss = (ev: Event) => {
			if (ev.target instanceof Node && link.current?.contains(ev.target)) return;
			consumeOutsideEvent(ev);
			if (ev.type !== 'click') {
				releasePress.current?.();
				releasePress.current = consumeDismissPress();
			}
			setReveal(null);
		};
		const events = ['pointerdown', 'touchstart', 'click'];
		for (const type of events) window.document.addEventListener(type, dismiss, true);
		return () => {
			for (const type of events) window.document.removeEventListener(type, dismiss, true);
		};
	}, [reveal]);

	if (mock) return h('time', { className, dateTime: time }, body);
	return h('a', {
		ref: link,
		href,
		className: styles.link,
		'data-pakki-note-time': expanded ? 'absolute' : 'relative',
		'data-no-note-menu': 'true',
		onPointerEnter: (ev: ReactPointerEvent<HTMLAnchorElement>) => {
			if (showOnHover && ev.pointerType === 'mouse') setReveal(prev => prev ?? 'hover');
		},
		onPointerLeave: (ev: ReactPointerEvent<HTMLAnchorElement>) => {
			if (ev.pointerType === 'mouse') setReveal(prev => prev === 'hover' ? null : prev);
		},
		onPointerDown: (ev: ReactPointerEvent<HTMLAnchorElement>) => { pointer.current = ev.pointerType; },
		onPointerCancel: () => { pointer.current = ''; },
		onTouchStart: () => { pointer.current = 'touch'; },
		onTouchCancel: () => { pointer.current = ''; },
		onFocus: () => {
			if (!pointer.current) setReveal('keyboard');
		},
		onBlur: () => setReveal(prev => prev === 'hover' ? prev : null),
		onKeyDown: (ev: ReactKeyboardEvent<HTMLAnchorElement>) => {
			pointer.current = '';
			ev.stopPropagation();
			if (ev.key === 'Escape' || ev.key === ' ') {
				ev.preventDefault();
				setReveal(ev.key === ' ' && !expanded ? 'keyboard' : null);
			}
		},
		onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
			ev.stopPropagation();
			const source = pointer.current || (ev.nativeEvent as PointerEvent).pointerType;
			pointer.current = '';
			if (source === 'touch' || source === 'pen') {
				ev.preventDefault();
				setReveal(prev => prev === 'touch' ? null : 'touch');
				return;
			}
			onNavigate(ev);
		},
	}, h('time', { className, dateTime: time },
		h('span', { ref: relativeText, className: styles.relative, 'aria-hidden': expanded }, body),
		h('span', { ref: absoluteText, className: styles.absolute, 'aria-hidden': !expanded }, absolute),
	));
}
