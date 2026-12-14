/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function consumeOutsideEvent(ev: Event): void {
	// Allow a touch to turn into native scrolling without starting a gesture on the note.
	if (ev.type !== 'touchstart') ev.preventDefault();
	ev.stopImmediatePropagation();
}

type Press = { pointerId?: number };

let releasePendingPress: (() => void) | undefined;
const DISMISS_EVENTS = ['pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'auxclick', 'contextmenu'];

// The closing portal may disappear before touchend and its compatibility click.
// A new press or keyboard activation always starts a separate interaction.
export function consumeDismissPress(
	press: Event | Press,
	events: readonly string[] = DISMISS_EVENTS,
): () => void {
	releasePendingPress?.();
	const pointerId = 'pointerId' in press ? press.pointerId : undefined;
	const controller = new AbortController();
	const opts = { capture: true, passive: false, signal: controller.signal };
	const release = () => {
		controller.abort();
		if (releasePendingPress === release) releasePendingPress = undefined;
	};
	releasePendingPress = release;
	const matches = (ev: Event) => pointerId == null || !('pointerId' in ev) || ev.pointerId === pointerId || ev.pointerId === 0;
	const consume = (ev: Event) => {
		if (ev.type === 'click' && ev.isTrusted && ev instanceof MouseEvent && ev.detail === 0) return;
		if (!matches(ev)) return;
		// Let an existing drag settle when a long press claimed it after touchstart.
		if (ev.type === 'touchend' && !events.includes('touchstart')) {
			ev.preventDefault();
			return;
		}
		if (ev.type === 'click' || ev.type === 'auxclick') release();
		consumeOutsideEvent(ev);
	};
	for (const type of events) window.addEventListener(type, consume, opts);
	window.addEventListener('pointercancel', ev => { if (matches(ev)) release(); }, opts);
	for (const type of ['pointerdown', 'touchcancel', 'keydown']) window.addEventListener(type, release, opts);
	window.addEventListener('blur', release, { signal: controller.signal });
	return release;
}
