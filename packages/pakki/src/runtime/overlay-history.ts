/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

let sequence = 0;
let active: { id: number; back: () => void } | null = null;
let unwinding = false;

export function setHistoryUnwinding(value: boolean): void {
	unwinding = value;
}

export function isStaleOverlayEntry(): boolean {
	const state = window.history.state;
	return state?.pakkiCompose != null || (state?.pakkiOverlay != null && state.pakkiOverlay !== active?.id);
}

export function handleOverlayBack(): boolean {
	if (!active) return false;
	active.back();
	return true;
}

// All layers share one same-URL entry. Back may leave a parent, an editor
// awaiting confirmation, or the same dialog after exiting fullscreen.
export function holdOverlayHistory(back: () => void, syncHistory?: boolean): () => void {
	const base = window.history.state;
	const entry = { id: base?.pakkiOverlay ?? ++sequence, back };
	const shouldPush = syncHistory ?? Boolean(base?.pakkiKey);
	active = entry;
	const push = () => {
		if (!unwinding && shouldPush && window.history.state?.pakkiOverlay == null) {
			window.history.pushState({ ...base, pakkiOverlay: entry.id }, '');
		}
	};
	const atBase = () => window.history.state?.pakkiKey === base?.pakkiKey && window.history.state?.pakkiOverlay == null;
	const pop = () => {
		if (unwinding || !atBase()) return;
		back();
		queueMicrotask(() => {
			if (active === entry && atBase()) push();
		});
	};
	push();
	window.addEventListener('popstate', pop);
	return () => {
		if (active !== entry) return;
		active = null;
		window.removeEventListener('popstate', pop);
		// A menu can hand off to another dialog or navigate in this same turn.
		queueMicrotask(() => {
			if (!active && !unwinding && window.history.state?.pakkiOverlay === entry.id) window.history.back();
		});
	};
}
