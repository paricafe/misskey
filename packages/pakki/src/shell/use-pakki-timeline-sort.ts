/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { PAKKI_EASING, clamp, shouldAnimatePakki } from '../core/pakki-motion.js';
import { syncPointerCapture } from './drawer-gesture.js';
import type { KeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { PakkiBridgeActions, PakkiSnapshot, PakkiTimelineSrc } from '../core/types.js';

const HOLD_MS = 380;
const SLOP = 8;
const EDGE = 24;

function moveKey(keys: PakkiTimelineSrc[], from: number, to: number) {
	const next = keys.slice();
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
}

export function usePakkiTimelineSort(snapshot: PakkiSnapshot, actions: PakkiBridgeActions, enabled: boolean) {
	const cancel = useRef<(() => void) | null>(null);
	const suppressClick = useRef(false);
	const keys = snapshot.timelineTabs.map(tab => tab.key);
	const minSortable = Math.max(0, snapshot.timelineTabs.findIndex(tab => !tab.nonSortable));
	const signature = keys.join('|');
	const save = actions.setTimelineTabOrder;
	const canSort = enabled && keys.length - minSortable > 1 && save != null;
	const animated = snapshot.animation && shouldAnimatePakki();

	useLayoutEffect(() => () => cancel.current?.(), [
		canSort, signature, snapshot.isTimelineRoute, snapshot.viewport, snapshot.user?.id, snapshot.timelineSrc,
	]);

	function start(ev: ReactPointerEvent<HTMLButtonElement>) {
		if (ev.button !== 0 || ev.isPrimary === false || cancel.current) return;
		suppressClick.current = false;
		if (!canSort) return;
		const button = ev.currentTarget;
		const list = button.parentElement!;
		const wrap = list.parentElement!;
		const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
		const from = tabs.indexOf(button);
		if (from < minSortable || tabs.length !== keys.length) return;
		const { pointerId, clientX: startX, clientY: startY } = ev;
		const controller = new window.AbortController();
		const options = { signal: controller.signal, capture: true };
		let target = from;
		let active = false;
		let pointerX = startX;
		let initialScroll = 0;
		let scrollable = false;
		let offset: number[] = [];
		let step = 0;
		let bounds: DOMRect;
		let frame = 0;
		let lastTime = 0;

		// Keep the actual buttons under the same pointer until release, even for unequal tab widths.
		function position(touchMove = false) {
			const dx = clamp(pointerX - startX + wrap.scrollLeft - initialScroll, offset[minSortable]!, offset[offset.length - 1]!);
			button.style.setProperty('--sort-x', dx + 'px');
			let next = target;
			while (next < offset.length - 1 && dx > (offset[next]! + offset[next + 1]!) / 2 + 3) next++;
			while (next > minSortable && dx < (offset[next]! + offset[next - 1]!) / 2 - 3) next--;
			if (next === target) return;
			target = next;
			if (touchMove) actions.triggerHaptic?.('step');
			tabs.forEach((tab, i) => {
				if (i === from) return;
				const shift = i > from && i <= target ? -step : i < from && i >= target ? step : 0;
				tab.style.setProperty('--sort-x', shift + 'px');
			});
		}

		function autoScroll(time: number) {
			frame = 0;
			const speed = clamp((pointerX - (bounds.right - EDGE)) / EDGE, 0, 1)
				- clamp((bounds.left + EDGE - pointerX) / EDGE, 0, 1);
			if (speed === 0) return;
			const before = wrap.scrollLeft;
			const elapsed = clamp(time - lastTime, 0, 32);
			wrap.scrollLeft += Math.sign(speed) * Math.max(1, Math.abs(speed) * 0.48 * elapsed);
			lastTime = time;
			if (before === wrap.scrollLeft) return;
			position();
			frame = window.requestAnimationFrame(autoScroll);
		}

		const timer = window.setTimeout(() => {
			const rects = tabs.map(tab => tab.getBoundingClientRect());
			const source = rects[from]!;
			if (!source.width) return finish(false);
			bounds = wrap.getBoundingClientRect();
			initialScroll = wrap.scrollLeft;
			scrollable = wrap.scrollWidth > wrap.clientWidth;
			offset = rects.map((rect, i) => i <= from ? rect.left - source.left : rect.right - source.right);
			step = source.width + (rects[1]!.left - rects[0]!.right);
			active = true;
			suppressClick.current = true;
			syncPointerCapture(button, pointerId, true);
			list.dataset.sorting = animated ? 'move' : 'instant';
			button.dataset.grabbed = '';
			if (ev.pointerType === 'touch') actions.triggerHaptic?.('hold');
		}, HOLD_MS);

		function finish(commit: boolean) {
			cancel.current = null;
			controller.abort();
			window.clearTimeout(timer);
			window.cancelAnimationFrame(frame);
			if (!active) return;
			syncPointerCapture(button, pointerId, false);
			const before = animated && list.isConnected ? tabs.map(tab => tab.getBoundingClientRect()) : [];
			list.dataset.sorting = 'settle';
			delete button.dataset.grabbed;
			for (const tab of tabs) tab.style.removeProperty('--sort-x');
			if (commit && from !== target && save) flushSync(() => save(moveKey(keys, from, target)));
			const indicator = list.querySelector<HTMLElement>(':scope > div[aria-hidden="true"]');
			const final = tabs.map(tab => tab.getBoundingClientRect());
			delete list.dataset.sorting;
			before.forEach((rect, i) => {
				const end = final[i]!;
				const delta = rect.left - end.left + (rect.width - end.width) / 2;
				if (!end.width || (Math.abs(delta) < 0.5 && i !== from)) return;
				const tab = tabs[i]!;
				const frames = [
					{ transform: `translateX(${delta}px) scale(${rect.width / end.width})` },
					{ transform: 'translateX(0) scale(1)' },
				];
				const timing = { duration: 200, easing: PAKKI_EASING.settle };
				tab.animate?.(frames, timing);
				if (tab.getAttribute('aria-selected') === 'true') indicator?.animate?.(frames, timing);
			});
		}

		const stop = () => finish(false);
		cancel.current = stop;
		window.addEventListener('pointermove', move => {
			if (move.pointerId !== pointerId) return;
			if (!active) {
				if (Math.hypot(move.clientX - startX, move.clientY - startY) > SLOP) {
					suppressClick.current = true;
					stop();
				}
				return;
			}
			pointerX = move.clientX;
			position(ev.pointerType === 'touch');
			if (!frame && scrollable) {
				lastTime = performance.now();
				frame = window.requestAnimationFrame(autoScroll);
			}
		}, options);
		window.addEventListener('pointerup', up => {
			if (up.pointerId !== pointerId) return;
			if (active) {
				pointerX = up.clientX;
				position();
			}
			finish(true);
		}, options);
		window.addEventListener('pointercancel', stop, options);
		window.addEventListener('pointerdown', stop, options);
		window.addEventListener('keydown', key => { if (key.key === 'Escape') stop(); }, options);
		window.addEventListener('blur', stop, options);
		window.addEventListener('resize', stop, options);
		button.addEventListener('lostpointercapture', stop, options);
		button.addEventListener('contextmenu', event => event.preventDefault(), options);
		list.addEventListener('touchmove', event => {
			if (active && event.cancelable) event.preventDefault();
		}, { ...options, passive: false });
	}

	function onKeyDown(ev: KeyboardEvent<HTMLButtonElement>, key: PakkiTimelineSrc) {
		if (ev.key === 'Enter' || ev.key === ' ') suppressClick.current = false;
		if (!canSort || cancel.current || !ev.altKey || !ev.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
		ev.preventDefault();
		ev.stopPropagation();
		const from = keys.indexOf(key);
		if (from < minSortable) return;
		const to = from + (ev.key === 'ArrowLeft' ? -1 : 1);
		if (to < minSortable || to >= keys.length) return;
		flushSync(() => save(moveKey(keys, from, to)));
		ev.currentTarget.focus({ preventScroll: true });
	}

	function onClickCapture(ev: MouseEvent) {
		if (!suppressClick.current) return;
		suppressClick.current = false;
		ev.stopPropagation();
		ev.preventDefault();
	}

	return { start, onClickCapture, onKeyDown, canSort };
}
