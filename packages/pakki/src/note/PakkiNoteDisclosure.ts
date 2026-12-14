/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef, useState } from 'react';
import { PAKKI_EASING } from '../core/pakki-motion.js';
import { h } from '../shell/h.js';
import { usePakkiShouldAnimate } from './note-context.js';
import type { ReactNode } from 'react';

type DisclosureProps = {
	open: boolean;
	body: () => ReactNode;
	summary?: () => ReactNode;
};

export function PakkiNoteDisclosure({ open, body, summary }: DisclosureProps) {
	const animate = usePakkiShouldAnimate();
	const root = useRef<HTMLDivElement>(null);
	const motion = useRef<Animation[]>([]);
	const [settled, setSettled] = useState<boolean | null>(open);
	const moving = animate && settled !== open;

	useLayoutEffect(() => {
		if (!moving) return;
		return () => {
			for (const animation of motion.current) animation.cancel();
			motion.current = [];
		};
	}, [moving]);

	useLayoutEffect(() => {
		const el = root.current;
		const finish = () => setSettled(open);
		if (!moving || !el?.animate) {
			if (settled !== open) finish();
			return;
		}
		if (motion.current.length) {
			for (const animation of motion.current) animation.reverse();
			motion.current[0].onfinish = finish;
			return;
		}
		const content = el.lastElementChild!;
		const preview = content.previousElementSibling;
		const small = preview?.getBoundingClientRect().height ?? 0;
		const large = content.getBoundingClientRect().height;
		if (!large) {
			finish();
			return;
		}
		setSettled(null);
		const options: KeyframeAnimationOptions = {
			duration: open ? 340 : 265,
			direction: open ? 'normal' : 'reverse',
			easing: open ? PAKKI_EASING.move : PAKKI_EASING.exit,
			fill: 'both',
		};
		motion.current = [
			el.animate([{ height: `${small}px` }, { height: `${large}px` }], options),
			content.animate([{ opacity: 0, translate: '0 -6px' }, { opacity: 1, translate: '0 0' }], options),
		];
		if (preview) motion.current.push(preview.animate([{ opacity: 1 }, { opacity: 0, offset: .4 }, { opacity: 0 }], options));
		motion.current[0].onfinish = finish;
	}, [open, moving]);

	// Keep hidden CW media unmounted outside the brief closing transition.
	if (!open && !moving && !summary) return null;
	return h('div', {
		ref: root,
		'data-pakki-disclosure': open ? 'open' : 'closed',
		style: moving ? { position: 'relative', overflow: 'clip' } : undefined,
	},
	summary && (!open || moving) && h('div', {
		inert: open,
		style: moving ? { position: 'absolute', inset: '0 0 auto' } : undefined,
	}, summary()),
	(open || moving) && h('div', { inert: !open, style: { display: 'flow-root' } }, body()),
	);
}

export function renderPakkiCwBody(cw: string | null | undefined, open: boolean, body: () => ReactNode) {
	return cw == null ? body() : h(PakkiNoteDisclosure, { open, body });
}
