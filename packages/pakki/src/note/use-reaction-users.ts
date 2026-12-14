/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { acquirePakkiFocusTrap, isTopPakkiFocusTrap } from '../overlays/overlay-stack.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { pakkiApi } from '../core/api-client.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiToast } from '../overlays/PakkiOverlayHost.js';
import { consumeDismissPress, consumeOutsideEvent } from '../ui/pakki-dismiss-press.js';
import { usePakkiNoteContext } from './note-context.js';
import { PAKKI_NOTE_MENU_CANCEL_MOVE_PX, PAKKI_NOTE_MENU_LONG_PRESS_MS } from './pakki-note-drawer-utils.js';
import type { entities } from 'misskey-js';
import type { MouseEvent, PointerEvent } from 'react';

export function useReactionUsers(noteId: string, reaction: string | null, enabled: boolean) {
	const fetchReactions = usePakkiNoteContext()?.fetchNoteReactions;
	const [users, setUsers] = useState<entities.UserLite[] | null>(null);
	const [showing, setShowing] = useState(false);
	const active = useRef<AbortController | null>(null);
	const touch = useRef(false);

	const close = useCallback(() => {
		active.current?.abort();
		active.current = null;
		setShowing(false);
	}, []);

	useEffect(() => {
		if (active.current) close();
		return () => active.current?.abort();
	}, [close, enabled, noteId, reaction]);

	const schedule = (press?: PointerEvent<HTMLButtonElement>) => {
		active.current?.abort();
		const controller = new AbortController();
		active.current = controller;
		const { signal } = controller;
		const opts = { capture: true, passive: true, signal };
		let held = false;
		const trigger = press?.currentTarget;

		const load = async () => {
			try {
				const rows = fetchReactions
					? await fetchReactions(noteId, reaction ?? '❤️', 10)
					: await pakkiApi<entities.NoteReaction[]>('notes/reactions', { noteId, ...(reaction && { type: reaction }), limit: 10 });
				if (signal.aborted) return;
				if (!rows.length) return close();
				setUsers(rows.map(row => row.user));
				setShowing(true);
			} catch (error) {
				if (signal.aborted) return;
				close();
				if (press) pakkiToast(error instanceof Error ? error.message : pakkiI18n.ts.somethingHappened);
			}
		};
		const timer = window.setTimeout(() => {
			if (press && trigger) {
				held = true;
				const release = acquirePakkiFocusTrap(trigger, { isolate: false, onBack: close, returnFocusTo: null });
				signal.addEventListener('abort', release, { once: true });
				consumeDismissPress(press, ['click', 'contextmenu']);
			}
			void load();
		}, press ? PAKKI_NOTE_MENU_LONG_PRESS_MS : 100);
		signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
		if (!press) return;

		window.addEventListener('pointermove', ev => {
			if (ev.pointerId === press.pointerId && Math.hypot(ev.clientX - press.clientX, ev.clientY - press.clientY) > PAKKI_NOTE_MENU_CANCEL_MOVE_PX) close();
		}, opts);
		window.addEventListener('pointercancel', close, opts);
		window.addEventListener('pointerup', () => { if (!held) close(); }, opts);
		window.addEventListener('pointerdown', ev => {
			if (held) {
				if (!trigger || !isTopPakkiFocusTrap(trigger)) return;
				consumeOutsideEvent(ev);
				consumeDismissPress(ev);
			}
			close();
		}, { capture: true, signal });
		window.addEventListener('scroll', close, opts);
		window.addEventListener('blur', close, opts);
		window.addEventListener('keydown', () => { if (!held) close(); }, opts);
	};

	const handlers = enabled ? {
		'data-no-note-menu': 'true',
		onPointerOver: (ev: PointerEvent<HTMLButtonElement>) => { touch.current = ev.pointerType === 'touch' || ev.pointerType === 'pen'; },
		onPointerDown: (ev: PointerEvent<HTMLButtonElement>) => {
			touch.current = ev.pointerType === 'touch' || ev.pointerType === 'pen';
			if (touch.current && ev.isPrimary && ev.button === 0) schedule(ev);
		},
		onContextMenuCapture: (ev: MouseEvent<HTMLButtonElement>) => {
			if (!touch.current) return;
			ev.preventDefault();
			ev.stopPropagation();
		},
		onMouseEnter: () => { if (!touch.current) schedule(); },
		onMouseLeave: () => { if (!touch.current) close(); },
	} : undefined;

	return { users, showing, handlers, onClosed: () => setUsers(null) };
}
