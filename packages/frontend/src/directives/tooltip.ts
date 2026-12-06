/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, ref } from 'vue';
import type { Directive } from 'vue';
import { isTouchUsing } from '@/utility/touch.js';
import { popup, alert } from '@/os.js';

type TooltipDirection = 'top' | 'bottom' | 'right' | 'left';

type TooltipDirectiveState = {
	el: HTMLElement;
	text: string | null | undefined;
	delay: number;
	asMfm: boolean;
	isDialog: boolean;
	direction: TooltipDirection;
	_close: null | (() => void);
	showTimer: number | null;
	hideTimer: number | null;
};

const states = new WeakMap<HTMLElement, TooltipDirectiveState>();
let delegatedInitialized = false;
let activeTooltip: TooltipDirectiveState | null = null;

function findTooltipState(target: EventTarget | null): TooltipDirectiveState | null {
	let cur = target instanceof Element ? target : null;
	while (cur) {
		const st = states.get(cur as HTMLElement);
		if (st) return st;
		cur = cur.parentElement;
	}
	return null;
}

function showTooltipState(state: TooltipDirectiveState) {
	if (!state.el.isConnected) return;
	if (state._close) return;
	if (state.text == null) return;

	const showing = ref(true);
	const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkTooltip.vue')), {
		showing,
		text: state.text,
		asMfm: state.asMfm,
		direction: state.direction,
		anchorElement: state.el,
	}, {
		closed: () => dispose(),
	});

	state._close = () => {
		showing.value = false;
	};
}

function closeTooltipState(state: TooltipDirectiveState) {
	if (state._close) {
		state._close();
		state._close = null;
	}
}

function startHover(state: TooltipDirectiveState) {
	if (state.showTimer) window.clearTimeout(state.showTimer);
	if (state.hideTimer) window.clearTimeout(state.hideTimer);
	state.showTimer = null;
	state.hideTimer = null;
	if (state.delay === 0) {
		showTooltipState(state);
	} else {
		state.showTimer = window.setTimeout(() => showTooltipState(state), state.delay);
	}
}

function endHover(state: TooltipDirectiveState) {
	if (state.showTimer) window.clearTimeout(state.showTimer);
	if (state.hideTimer) window.clearTimeout(state.hideTimer);
	state.showTimer = null;
	state.hideTimer = null;
	if (state.delay === 0) {
		closeTooltipState(state);
	} else {
		state.hideTimer = window.setTimeout(() => closeTooltipState(state), state.delay);
	}
}

function ensureDelegation() {
	if (delegatedInitialized || typeof window === 'undefined') return;
	delegatedInitialized = true;
	const doc = window.document;

	if (isTouchUsing) {
		doc.addEventListener('touchstart', (ev) => {
			const st = findTooltipState(ev.target);
			if (!st) return;
			if (activeTooltip && activeTooltip !== st) {
				endHover(activeTooltip);
			}
			activeTooltip = st;
			startHover(st);
		}, { passive: true });

		doc.addEventListener('touchend', (ev) => {
			const st = findTooltipState(ev.target) ?? activeTooltip;
			if (!st) return;
			endHover(st);
			if (activeTooltip === st) activeTooltip = null;
		}, { passive: true });
	} else {
		doc.addEventListener('mouseover', (ev) => {
			const st = findTooltipState(ev.target);
			if (st === activeTooltip) return;
			if (activeTooltip) endHover(activeTooltip);
			activeTooltip = st;
			if (st) startHover(st);
		}, { passive: true });

		doc.addEventListener('mouseout', (ev) => {
			if (!activeTooltip) return;
			const next = findTooltipState(ev.relatedTarget);
			if (next === activeTooltip) return;
			endHover(activeTooltip);
			activeTooltip = null;
		}, { passive: true });
	}

	doc.addEventListener('selectstart', (ev) => {
		if (findTooltipState(ev.target)) {
			ev.preventDefault();
		}
	});

	doc.addEventListener('click', (ev) => {
		const st = findTooltipState(ev.target);
		if (!st) return;
		if (st.showTimer) {
			window.clearTimeout(st.showTimer);
			st.showTimer = null;
		}
		closeTooltipState(st);
		if (st.isDialog && st.text != null) {
			ev.preventDefault();
			ev.stopPropagation();
			alert({
				type: 'info',
				text: st.text,
			});
		}
	});
}

type TooltipDirectiveModifiers = 'left' | 'right' | 'top' | 'bottom' | 'mfm' | 'noDelay';
type TooltipDirectiveArg = 'dialog';

export const tooltipDirective = {
	mounted(el, binding) {
		ensureDelegation();
		const direction: TooltipDirection = binding.modifiers.left ? 'left' : binding.modifiers.right ? 'right' : binding.modifiers.top ? 'top' : binding.modifiers.bottom ? 'bottom' : 'top';
		states.set(el, {
			el,
			text: binding.value,
			delay: binding.modifiers.noDelay ? 0 : 100,
			asMfm: Boolean(binding.modifiers.mfm),
			isDialog: binding.arg === 'dialog',
			direction,
			_close: null,
			showTimer: null,
			hideTimer: null,
		});
	},

	updated(el, binding) {
		const state = states.get(el);
		if (!state) return;
		state.text = binding.value;
	},

	beforeUnmount(el) {
		const state = states.get(el);
		if (!state) return;

		if (state.showTimer) window.clearTimeout(state.showTimer);
		if (state.hideTimer) window.clearTimeout(state.hideTimer);
		if (activeTooltip === state) activeTooltip = null;

		closeTooltipState(state);
		states.delete(el);
	},
} as Directive<HTMLElement, string | null | undefined, TooltipDirectiveModifiers, TooltipDirectiveArg>;
