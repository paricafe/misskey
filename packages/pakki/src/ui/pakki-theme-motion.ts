/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { runViewTransition } from '@@/js/view-transition.js';
import type { ViewTransitionLike } from '@@/js/view-transition.js';
import { shouldAnimatePakki } from '../core/pakki-motion.js';

let active: { transition: ViewTransitionLike; settled: Promise<void> } | undefined;

export async function revealPakkiTheme(origin: HTMLElement | undefined, apply: () => void | Promise<void>) {
	if (typeof window === 'undefined') return apply();
	while (active) {
		const prev = active;
		prev.transition.skipTransition?.();
		await prev.settled;
	}

	const doc = origin?.ownerDocument ?? window.document;
	const root = doc.documentElement;
	if (!doc.startViewTransition || doc.hidden || !shouldAnimatePakki() || doc.body.dataset.pakkiAnimate === 'false') return apply();

	const rect = origin?.isConnected ? origin.getBoundingClientRect() : null;
	if (rect?.width && rect.height) {
		const x = rect.left + rect.width / 2;
		const y = rect.top + rect.height / 2;
		const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
		root.style.setProperty('--pakki-theme-point', `${x}px ${y}px`);
		root.style.setProperty('--pakki-theme-radius', `${Math.ceil(radius)}px`);
	} else {
		root.dataset.pakkiThemeSweep = 'true';
	}
	root.classList.add('_themeChanging_');
	const onVisibilityChange = () => {
		if (doc.hidden) {
			active?.transition.skipTransition?.();
		}
	};
	doc.addEventListener('visibilitychange', onVisibilityChange);
	let currentTransition: ViewTransitionLike | undefined;
	const cleanup = () => {
		doc.removeEventListener('visibilitychange', onVisibilityChange);
		if (active?.transition === currentTransition) active = undefined;
		root.classList.remove('_themeChanging_');
		delete root.dataset.pakkiThemeSweep;
		root.style.removeProperty('--pakki-theme-point');
		root.style.removeProperty('--pakki-theme-radius');
	};
	try {
		const run = runViewTransition(doc, apply, cleanup);
		currentTransition = run.transition;
		active = { transition: run.transition, settled: run.finished.catch(() => {}) };
		await run.finished;
	} finally {
		cleanup();
	}
}
