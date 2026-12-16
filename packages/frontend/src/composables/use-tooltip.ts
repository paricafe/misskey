/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, watch, onBeforeUnmount, onDeactivated } from 'vue';
import type { Ref } from 'vue';

type DelegatedTooltipEntry = {
	onMouseover: () => void;
	onMouseleave: () => void;
	onTouchstart: () => void;
	onTouchend: () => void;
	onClick: () => void;
};

const tooltipRegistry = new WeakMap<HTMLElement, DelegatedTooltipEntry>();
let delegationInstalled = false;
let activeHoveredEl: HTMLElement | null = null;
let activeTouchedEl: HTMLElement | null = null;

function resolveRegisteredElement(target: EventTarget | null): HTMLElement | null {
	let cur = target instanceof Element ? target : null;
	while (cur) {
		if (cur instanceof HTMLElement && tooltipRegistry.has(cur)) {
			return cur;
		}
		cur = cur.parentElement;
	}
	return null;
}

function ensureGlobalTooltipDelegation(): void {
	if (delegationInstalled || typeof window === 'undefined') return;
	delegationInstalled = true;
	const doc = window.document;

	doc.addEventListener('mouseover', (ev) => {
		const nextEl = resolveRegisteredElement(ev.target);
		if (nextEl === activeHoveredEl) return;
		if (activeHoveredEl != null) {
			tooltipRegistry.get(activeHoveredEl)?.onMouseleave();
		}
		activeHoveredEl = nextEl;
		if (nextEl != null) {
			tooltipRegistry.get(nextEl)?.onMouseover();
		}
	}, { passive: true });

	doc.addEventListener('mouseout', (ev) => {
		if (activeHoveredEl == null) return;
		const related = ev.relatedTarget;
		if (related instanceof Node && activeHoveredEl.contains(related)) return;
		const nextEl = resolveRegisteredElement(related);
		if (nextEl === activeHoveredEl) return;
		tooltipRegistry.get(activeHoveredEl)?.onMouseleave();
		activeHoveredEl = nextEl;
		if (nextEl != null) {
			tooltipRegistry.get(nextEl)?.onMouseover();
		}
	}, { passive: true });

	doc.addEventListener('touchstart', (ev) => {
		const nextEl = resolveRegisteredElement(ev.target);
		if (activeTouchedEl != null && activeTouchedEl !== nextEl) {
			tooltipRegistry.get(activeTouchedEl)?.onTouchend();
		}
		activeTouchedEl = nextEl;
		if (nextEl != null) {
			tooltipRegistry.get(nextEl)?.onTouchstart();
		}
	}, { passive: true });

	doc.addEventListener('touchend', () => {
		if (activeTouchedEl == null) return;
		tooltipRegistry.get(activeTouchedEl)?.onTouchend();
		activeTouchedEl = null;
	}, { passive: true });

	doc.addEventListener('touchcancel', () => {
		if (activeTouchedEl == null) return;
		tooltipRegistry.get(activeTouchedEl)?.onTouchend();
		activeTouchedEl = null;
	}, { passive: true });

	doc.addEventListener('click', (ev) => {
		const targetEl = resolveRegisteredElement(ev.target);
		if (targetEl != null) {
			tooltipRegistry.get(targetEl)?.onClick();
			if (activeHoveredEl === targetEl) {
				if (!targetEl.isConnected) {
					activeHoveredEl = null;
				} else {
					window.setTimeout(() => {
						if (activeHoveredEl === targetEl && !targetEl.isConnected) {
							activeHoveredEl = null;
						}
					}, 0);
				}
			}
		}
		if (activeHoveredEl != null && activeHoveredEl !== targetEl) {
			tooltipRegistry.get(activeHoveredEl)?.onClick();
			activeHoveredEl = null;
		}
	}, { capture: true, passive: true });
}

export function useTooltip(
	elRef: Ref<HTMLElement | { $el: HTMLElement } | null | undefined>,
	onShow: (showing: Ref<boolean>) => void,
	delay = 300,
): void {
	let isHovering = false;

	let shouldIgnoreMouseover = false;

	let timeoutId: number | undefined;

	let changeShowingState: (() => void) | null;

	let autoHidingTimer: number | null = null;

	const clearPendingOpen = () => {
		if (timeoutId != null) {
			window.clearTimeout(timeoutId);
			timeoutId = undefined;
		}
	};

	const open = () => {
		timeoutId = undefined;
		close();
		if (!isHovering) return;
		if (elRef.value == null) return;
		const el = elRef.value instanceof Element ? elRef.value : elRef.value.$el;
		if (!el.isConnected) return;

		const showing = ref(true);
		onShow(showing);
		changeShowingState = () => {
			showing.value = false;
		};

		autoHidingTimer = window.setInterval(() => {
			const current = elRef.value == null ? null : (elRef.value instanceof Element ? elRef.value : elRef.value.$el);
			if (current == null || !current.isConnected) {
				if (boundEl != null && activeHoveredEl === boundEl) activeHoveredEl = null;
				if (!isHovering) {
					if (autoHidingTimer != null) {
						window.clearInterval(autoHidingTimer);
						autoHidingTimer = null;
					}
					return;
				}
				isHovering = false;
				clearPendingOpen();
				close();
			}
		}, 1000);
	};

	const close = () => {
		if (autoHidingTimer != null) {
			window.clearInterval(autoHidingTimer);
			autoHidingTimer = null;
		}
		if (changeShowingState != null) {
			changeShowingState();
			changeShowingState = null;
		}
	};

	const onMouseover = () => {
		if (isHovering) return;
		if (shouldIgnoreMouseover) return;
		isHovering = true;
		clearPendingOpen();
		timeoutId = window.setTimeout(open, delay);
	};

	const onMouseleave = () => {
		if (!isHovering) return;
		isHovering = false;
		clearPendingOpen();
		close();
	};

	const onTouchstart = () => {
		shouldIgnoreMouseover = true;
		if (isHovering) return;
		isHovering = true;
		clearPendingOpen();
		timeoutId = window.setTimeout(open, delay);
	};

	const onTouchend = () => {
		if (!isHovering) return;
		isHovering = false;
		clearPendingOpen();
		close();
	};

	const onClick = () => {
		isHovering = false;
		clearPendingOpen();
		close();
	};

	const entry: DelegatedTooltipEntry = {
		onMouseover,
		onMouseleave,
		onTouchstart,
		onTouchend,
		onClick,
	};

	const registerElement = (el: HTMLElement) => {
		ensureGlobalTooltipDelegation();
		tooltipRegistry.set(el, entry);
	};

	const unregisterElement = (el: HTMLElement) => {
		if (tooltipRegistry.get(el) === entry) {
			tooltipRegistry.delete(el);
		}
		if (activeHoveredEl === el) activeHoveredEl = null;
		if (activeTouchedEl === el) activeTouchedEl = null;
	};

	let boundEl: HTMLElement | null = null;

	watch(() => elRef.value == null ? null : elRef.value instanceof Element ? elRef.value : elRef.value.$el, (el) => {
		if (el === boundEl) return;
		if (boundEl != null) {
			unregisterElement(boundEl);
			onMouseleave();
		}
		boundEl = el;
		if (boundEl != null) registerElement(boundEl);
	}, {
		immediate: true,
		flush: 'post',
	});

	onDeactivated(() => {
		isHovering = false;
		clearPendingOpen();
		close();
		if (boundEl != null) {
			if (activeHoveredEl === boundEl) activeHoveredEl = null;
			if (activeTouchedEl === boundEl) activeTouchedEl = null;
		}
	});

	onBeforeUnmount(() => {
		isHovering = false;
		clearPendingOpen();
		close();
		if (boundEl != null) {
			unregisterElement(boundEl);
			boundEl = null;
		}
	});
}
