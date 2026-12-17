/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { PAKKI_EASING } from '../core/pakki-motion.js';
import { usePakkiShouldAnimate } from '../note/note-context.js';
import styles from './pakki-post-form.module.scss';

const expanded = 'data-pakki-fullscreen';

function setLayout(surface: HTMLElement, fullscreen: boolean): void {
	if (surface.hasAttribute(expanded) === fullscreen) return;
	const body = surface.querySelector<HTMLElement>(`.${styles.editorBody}`)!;
	const selection = window.getSelection();
	const range = selection?.rangeCount && body.contains(selection.focusNode) ? selection.getRangeAt(0) : null;
	const caret = range?.getBoundingClientRect?.();
	const rect = body.getBoundingClientRect();
	const offset = caret && rect.height > 0 ? (caret.top - rect.top) / rect.height : -1;
	const progress = body.scrollTop / Math.max(1, body.scrollHeight - body.clientHeight);

	if (fullscreen) surface.style.removeProperty('--pakki-lift-time');
	surface.toggleAttribute(expanded, fullscreen);
	if (range && offset >= 0 && offset < 1) {
		const next = body.getBoundingClientRect();
		body.scrollTop += range.getBoundingClientRect().top - next.top - offset * next.height;
	} else {
		body.scrollTop = progress * (body.scrollHeight - body.clientHeight);
	}
}

export function usePostFormFullscreen() {
	const surfaceRef = useRef<HTMLDivElement>(null);
	const [fullscreen, setFullscreen] = useState(false);
	const animated = usePakkiShouldAnimate();
	const motion = useRef<Animation[]>([]);

	useLayoutEffect(() => {
		const body = surfaceRef.current?.querySelector<HTMLElement>(`.${styles.editorBody}`);
		const editor = body?.querySelector<HTMLElement>(`.${styles.text}`);
		if (!body || !editor) return;
		const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
			if (window.document.activeElement !== editor || body.scrollHeight <= body.clientHeight) return;
			const selection = window.getSelection();
			if (!selection?.isCollapsed || !selection.rangeCount || !editor.contains(selection.focusNode)) return;
			const caret = selection.getRangeAt(0).getBoundingClientRect?.();
			if (!caret?.height) return;
			const bounds = body.getBoundingClientRect();
			if (caret.bottom > bounds.bottom) body.scrollTop += caret.bottom - bounds.bottom + 8;
			else if (caret.top < bounds.top) body.scrollTop -= bounds.top - caret.top + 8;
		}) : null;
		observer?.observe(body);
		observer?.observe(editor);
		return () => {
			observer?.disconnect();
			for (const animation of motion.current) animation.cancel();
		};
	}, []);

	const toggleFullscreen = useCallback(() => {
		const surface = surfaceRef.current;
		if (!surface) return;
		const opening = !fullscreen;
		setFullscreen(opening);
		if (motion.current.length > 0) {
			for (const animation of motion.current) animation.reverse();
			return;
		}
		if (!animated || !surface.animate) {
			setLayout(surface, opening);
			return;
		}

		const preferCompositor = window.document.body?.dataset?.pakkiViewport === 'mobile'
			|| Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse) and (max-width: 767px)')?.matches);

		// Paint at full size in both directions. On mobile use a single compositor transform to avoid full-screen clip-path repaints.
		const rows = preferCompositor
			? []
			: [...surface.querySelectorAll<HTMLElement>(
				`.${styles.headerLeft}, .${styles.headerRight}, .${styles.editorBody}, .${styles.footer}, .${styles.footerLeft} > *, .${styles.footerRight}`,
			)];
		setLayout(surface, false);
		const card = surface.getBoundingClientRect();
		const compact = rows.map(row => row.getBoundingClientRect());
		const popup = preferCompositor ? null : (surface.querySelector<HTMLElement>(':scope > ._popup') ?? surface);
		const radius = popup ? (window.getComputedStyle(popup).borderTopLeftRadius || '20px') : '20px';
		setLayout(surface, true);
		const screen = surface.getBoundingClientRect();
		const full = rows.map(row => row.getBoundingClientRect());
		const inset = [card.top - screen.top, screen.right - card.right, screen.bottom - card.bottom, card.left - screen.left]
			.map(value => `${value}px`).join(' ');
		const options: KeyframeAnimationOptions = {
			duration: preferCompositor ? (opening ? 220 : 180) : (opening ? 290 : 235),
			easing: opening ? PAKKI_EASING.move : PAKKI_EASING.exit,
			direction: opening ? 'normal' : 'reverse',
			fill: 'both',
		};
		const mask = preferCompositor && screen.width > 0 && screen.height > 0
			? surface.animate([
				{
					transformOrigin: 'top left',
					transform: `translate3d(${card.left - screen.left}px, ${card.top - screen.top}px, 0) scale(${card.width / screen.width}, ${card.height / screen.height})`,
					opacity: 0.88,
				},
				{
					transformOrigin: 'top left',
					transform: 'translate3d(0, 0, 0) scale(1, 1)',
					opacity: 1,
				},
			], options)
			: surface.animate([
				{ clipPath: `inset(${inset} round ${radius})` },
				{ clipPath: 'inset(0px round 0px)' },
			], options);
		if (preferCompositor) {
			motion.current = [mask];
		} else {
			const footer = rows.findIndex(row => row.classList.contains(styles.footer));
			const footerY = compact[footer].top - full[footer].top;
			motion.current = [mask, ...rows.map((row, index) => {
				const edge = row.classList.contains(styles.headerRight) || row.classList.contains(styles.footerRight) ? 'right' : 'left';
				const x = index === footer ? 0 : compact[index][edge] - full[index][edge];
				const y = compact[index].top - full[index].top - (index > footer ? footerY : 0);
				return row.animate([{ transform: `translate3d(${x}px, ${y}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }], options);
			})];
		}
		mask.onfinish = () => {
			setLayout(surface, (mask.playbackRate > 0) === opening);
			for (const animation of motion.current) animation.cancel();
			motion.current = [];
		};
	}, [animated, fullscreen]);

	return { surfaceRef, fullscreen, toggleFullscreen };
}
