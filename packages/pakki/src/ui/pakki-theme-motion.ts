/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shouldAnimatePakki } from '../core/pakki-motion.js';

let active: ViewTransition | undefined;

export async function revealPakkiTheme(origin: HTMLElement | undefined, apply: () => void | Promise<void>) {
	if (typeof window === 'undefined') return apply();
	// Skipping a transition still runs its update callback. Keep rapid toggles in input order.
	while (active) {
		active.skipTransition();
		await active.finished;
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
			active?.skipTransition();
		}
	};
	doc.addEventListener('visibilitychange', onVisibilityChange);
	try {
		active = doc.startViewTransition(async () => { await apply(); });
		await active.finished;
	} finally {
		doc.removeEventListener('visibilitychange', onVisibilityChange);
		active = undefined;
		root.classList.remove('_themeChanging_');
		delete root.dataset.pakkiThemeSweep;
		root.style.removeProperty('--pakki-theme-point');
		root.style.removeProperty('--pakki-theme-radius');
	}
}
