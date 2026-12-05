/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { onBeforeUnmount, watch } from 'vue';
import {
	PAKKI_NOTE_MENU_CANCEL_MOVE_PX,
	PAKKI_NOTE_MENU_LONG_PRESS_MS,
	PAKKI_NOTE_MENU_PRESS_HINT_MS,
	canTriggerPakkiNoteContextMenu,
	canTriggerPakkiNoteLongPress,
	installPakkiClickSwallower,
} from '@pakki/note/pakki-note-drawer-utils.js';

export type UsePakkiNoteCardMenuOptions = {
	getOriginEl: () => HTMLElement | null | undefined;
	isEnabled: () => boolean;
	onOpenDrawer: (originEl: HTMLElement) => void;
};

export function usePakkiNoteCardMenu(options: UsePakkiNoteCardMenuOptions): void {
	let attachedEl: HTMLElement | null = null;
	let hintTimer: number | null = null;
	let triggerTimer: number | null = null;
	let activePointerId: number | null = null;
	let startX = 0;
	let startY = 0;
	let contextBlockTimer: number | null = null;
	let blockTouchContextMenu = false;

	const clearHoldingAttr = () => {
		if (attachedEl) {
			delete attachedEl.dataset.pakkiPressHolding;
		}
	};

	const clearTimers = () => {
		if (hintTimer != null) {
			window.clearTimeout(hintTimer);
			hintTimer = null;
		}
		if (triggerTimer != null) {
			window.clearTimeout(triggerTimer);
			triggerTimer = null;
		}
		activePointerId = null;
		clearHoldingAttr();
	};

	const onWindowTouchContextBlock = (ev: MouseEvent) => {
		if (!blockTouchContextMenu) return;
		ev.preventDefault();
		ev.stopPropagation();
		ev.stopImmediatePropagation?.();
	};

	const clearContextBlocker = () => {
		blockTouchContextMenu = false;
		window.removeEventListener('contextmenu', onWindowTouchContextBlock, true);
		if (contextBlockTimer != null) {
			window.clearTimeout(contextBlockTimer);
			contextBlockTimer = null;
		}
	};

	const onPointerDown = (ev: PointerEvent) => {
		if (!options.isEnabled() || !attachedEl) return;
		if (ev.pointerType === 'mouse' || ev.isPrimary === false) return;
		if (!canTriggerPakkiNoteLongPress(ev.target, ev.clientX, ev.clientY)) return;

		clearTimers();
		activePointerId = ev.pointerId;
		startX = ev.clientX;
		startY = ev.clientY;

		const targetEl = attachedEl;
		hintTimer = window.setTimeout(() => {
			hintTimer = null;
			if (activePointerId === ev.pointerId && attachedEl === targetEl) {
				targetEl.dataset.pakkiPressHolding = 'true';
			}
		}, PAKKI_NOTE_MENU_PRESS_HINT_MS);

		triggerTimer = window.setTimeout(() => {
			triggerTimer = null;
			hintTimer = null;
			activePointerId = null;
			delete targetEl.dataset.pakkiPressHolding;
			clearContextBlocker();
			blockTouchContextMenu = true;
			window.addEventListener('contextmenu', onWindowTouchContextBlock, true);
			contextBlockTimer = window.setTimeout(clearContextBlocker, 650);
			installPakkiClickSwallower({
				durationMs: 500,
				ignoreSelector: '[data-pakki-drawer-panel="true"]',
				events: ['pointerup', 'mouseup', 'touchend', 'click', 'contextmenu'],
			});
			options.onOpenDrawer(targetEl);
		}, PAKKI_NOTE_MENU_LONG_PRESS_MS);
	};

	const onPointerMove = (ev: PointerEvent) => {
		if (activePointerId == null || ev.pointerId !== activePointerId) return;
		if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > PAKKI_NOTE_MENU_CANCEL_MOVE_PX) {
			clearTimers();
		}
	};

	const onPointerEnd = (ev: PointerEvent) => {
		if (activePointerId == null || ev.pointerId !== activePointerId) return;
		clearTimers();
	};

	const onScrollCancel = () => {
		if (activePointerId != null) {
			clearTimers();
		}
	};

	const onContextMenu = (ev: MouseEvent) => {
		if (blockTouchContextMenu) {
			ev.preventDefault();
			ev.stopPropagation();
			return;
		}
		if (!options.isEnabled() || !attachedEl || ev.defaultPrevented) return;
		if (!canTriggerPakkiNoteContextMenu(ev.target)) return;
		ev.preventDefault();
		ev.stopPropagation();
		options.onOpenDrawer(attachedEl);
	};

	const detach = () => {
		clearTimers();
		if (attachedEl) {
			attachedEl.removeEventListener('pointerdown', onPointerDown);
			attachedEl.removeEventListener('pointermove', onPointerMove);
			attachedEl.removeEventListener('pointerup', onPointerEnd);
			attachedEl.removeEventListener('pointercancel', onPointerEnd);
			attachedEl.removeEventListener('contextmenu', onContextMenu);
			attachedEl = null;
		}
		window.removeEventListener('scroll', onScrollCancel, true);
	};

	const attach = (el: HTMLElement | null | undefined) => {
		if (el === attachedEl) return;
		detach();
		if (!el) return;
		attachedEl = el;
		el.addEventListener('pointerdown', onPointerDown, { passive: true });
		el.addEventListener('pointermove', onPointerMove, { passive: true });
		el.addEventListener('pointerup', onPointerEnd, { passive: true });
		el.addEventListener('pointercancel', onPointerEnd, { passive: true });
		el.addEventListener('contextmenu', onContextMenu);
		window.addEventListener('scroll', onScrollCancel, { capture: true, passive: true });
	};

	watch(() => [options.getOriginEl(), options.isEnabled()] as const, ([el, enabled]) => {
		if (enabled && el) {
			attach(el);
		} else {
			detach();
		}
	}, { immediate: true, flush: 'post' });

	onBeforeUnmount(() => {
		detach();
		clearContextBlocker();
	});
}
