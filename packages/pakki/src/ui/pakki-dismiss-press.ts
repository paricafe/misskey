/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function consumeOutsideEvent(ev: Event): void {
	// Allow a touch to turn into native scrolling without starting a gesture on the note.
	if (ev.type !== 'touchstart') ev.preventDefault();
	ev.stopImmediatePropagation();
}

export function consumeDismissPress(): () => void {
	// The click can arrive after the portal has gone, especially with reduced motion.
	const controller = new AbortController();
	const opts = { capture: true, passive: false, signal: controller.signal };
	let timer: number | undefined;
	const release = () => {
		window.clearTimeout(timer);
		controller.abort();
	};
	const consume = (ev: Event) => {
		consumeOutsideEvent(ev);
		if (ev.type === 'click' || ev.type === 'auxclick') {
			release();
		} else if (ev.type === 'pointerup' || ev.type === 'touchend' || ev.type === 'mouseup') {
			window.clearTimeout(timer);
			timer = window.setTimeout(release, 400);
		}
	};
	for (const type of ['pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'auxclick', 'contextmenu']) {
		window.addEventListener(type, consume, opts);
	}
	for (const type of ['pointerdown', 'pointercancel', 'touchcancel', 'keydown']) {
		window.addEventListener(type, release, opts);
	}
	window.addEventListener('blur', release, { signal: controller.signal });
	return release;
}
