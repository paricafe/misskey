/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
	cancelPakkiWaapi,
	computeElementTransformOrigin,
	consumePakkiInteractionOrigin,
	createPakkiVisualGhost,
	recordPakkiInteractionOrigin,
	runPakkiWaapi,
	spawnPakkiExitGhost,
	spawnPakkiParticleBurst,
	spawnPakkiTapRipple,
	usePakkiExitGhost,
	usePakkiPresence,
} from '../src/core/pakki-choreography.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { usePakkiSlidingIndicator } from '../src/core/use-pakki-sliding-indicator.js';
import {
	getCurrentFullPath,
	initRouter,
	navigateTo,
	subscribeBeforeRouteChange,
} from '../src/runtime/router.js';
import type { PakkiBeforeRouteChangeInfo } from '../src/runtime/router.js';
import type { RefObject } from 'react';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
	return {
		left,
		top,
		width,
		height,
		right: left + width,
		bottom: top + height,
		x: left,
		y: top,
		toJSON: () => ({}),
	} as DOMRect;
}

describe('pakki choreography core', () => {
	beforeEach(() => {
		setPakkiMotionEnabledGetter(() => true);
	});

	afterEach(() => {
		for (const root of roots.splice(0)) {
			act(() => {
				root.unmount();
			});
		}
		for (const container of containers.splice(0)) {
			container.remove();
		}
		for (const ghost of window.document.body.querySelectorAll('[data-pakki-exit-ghost="true"]')) {
			ghost.remove();
		}
		vi.useRealTimers();
		vi.restoreAllMocks();
		setPakkiMotionEnabledGetter(null);
	});

	it('wraps WAAPI calls and absorbs AbortError on cancelPakkiWaapi without unhandled rejections', async () => {
		const el = window.document.createElement('div');
		const originalAnimate = el.animate;

		Object.defineProperty(el, 'animate', {
			value: undefined,
			configurable: true,
		});
		expect(runPakkiWaapi(el, [{ opacity: 0 }, { opacity: 1 }], 120)).toBeNull();

		let rejectFinished!: (reason?: unknown) => void;
		const finishedPromise = new Promise<Animation>((_resolve, reject) => {
			rejectFinished = reject;
		});
		const cancelSpy = vi.fn(() => {
			rejectFinished(new window.DOMException('The animation was canceled.', 'AbortError'));
		});
		const fakeAnim = {
			cancel: cancelSpy,
			finished: finishedPromise,
		} as unknown as Animation;

		Object.defineProperty(el, 'animate', {
			value: vi.fn(() => fakeAnim),
			configurable: true,
		});

		const unhandled: unknown[] = [];
		const onUnhandled = (ev: PromiseRejectionEvent) => {
			unhandled.push(ev.reason);
		};
		window.addEventListener('unhandledrejection', onUnhandled);

		const anim = runPakkiWaapi(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 150 });
		expect(anim).toBe(fakeAnim);

		cancelPakkiWaapi(anim);
		expect(cancelSpy).toHaveBeenCalledOnce();

		await Promise.resolve();
		await Promise.resolve();
		expect(unhandled).toHaveLength(0);
		window.removeEventListener('unhandledrejection', onUnhandled);

		Object.defineProperty(el, 'animate', {
			value: originalAnimate,
			configurable: true,
		});
	});

	it('manages delayed exit in usePakkiPresence when animated and synchronous unmount when static', () => {
		vi.useFakeTimers();
		const onExited = vi.fn();

		function PresenceHarness({ open, animated }: { open: boolean; animated: boolean }) {
			const presence = usePakkiPresence(open, { exitMs: 180, animated, onExited });
			return presence.rendered ? createElement('div', { 'data-entered': String(presence.entered) }, 'panel') : null;
		}

		const el = window.document.createElement('div');
		window.document.body.appendChild(el);
		containers.push(el);
		const root = createRoot(el);
		roots.push(root);

		act(() => {
			root.render(createElement(PresenceHarness, { open: true, animated: true }));
		});
		expect(el.textContent).toBe('panel');

		act(() => {
			root.render(createElement(PresenceHarness, { open: false, animated: true }));
		});
		expect(el.textContent).toBe('panel');
		expect(onExited).not.toHaveBeenCalled();

		act(() => {
			vi.advanceTimersByTime(190);
		});
		expect(el.textContent).toBe('');
		expect(onExited).toHaveBeenCalledOnce();

		act(() => {
			root.render(createElement(PresenceHarness, { open: true, animated: false }));
		});
		expect(el.textContent).toBe('panel');

		act(() => {
			root.render(createElement(PresenceHarness, { open: false, animated: false }));
		});
		expect(el.textContent).toBe('');
	});

	it('spawns sanitized exit ghosts only on open->close transitions, honors zero-rect guards, and preserves live radios', () => {
		vi.useFakeTimers();
		const liveGroupHost = window.document.createElement('div');
		const liveRadio = window.document.createElement('input');
		liveRadio.type = 'radio';
		liveRadio.name = 'shared-group';
		liveRadio.checked = true;
		liveGroupHost.appendChild(liveRadio);
		window.document.body.appendChild(liveGroupHost);
		containers.push(liveGroupHost);

		const zeroEl = window.document.createElement('div');
		vi.spyOn(zeroEl, 'getBoundingClientRect').mockReturnValue(makeRect(0, 0, 0, 0));
		expect(spawnPakkiExitGhost(zeroEl, {
			keyframes: [{ opacity: 1 }, { opacity: 0 }],
			durationMs: 120,
		})).toBeNull();

		const forcedGhost = spawnPakkiExitGhost(zeroEl, {
			keyframes: [{ opacity: 1 }, { opacity: 0 }],
			durationMs: 120,
			allowZeroRect: true,
		});
		expect(forcedGhost).not.toBeNull();
		act(() => {
			vi.advanceTimersByTime(180);
		});
		expect(forcedGhost?.isConnected).toBe(false);

		function GhostHarness({ open }: { open: boolean }) {
			const boxRef = useRef<HTMLDivElement | null>(null);
			usePakkiExitGhost(boxRef, open, {
				exitKeyframes: [{ opacity: 1 }, { opacity: 0 }],
				exitDurationMs: 160,
			});
			if (!open) return null;
			return createElement('div', {
				ref: (el: HTMLDivElement | null) => {
					boxRef.current = el;
					if (el) {
						vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(makeRect(24, 36, 140, 80));
					}
				},
				id: 'dialog-id',
				tabIndex: 0,
				role: 'dialog',
				'aria-label': 'Dialog',
				'data-testid': 'live-panel',
				'data-pakki-timeline-filter-menu': 'true',
			}, createElement('input', {
				type: 'radio',
				name: 'shared-group',
				defaultChecked: true,
			}));
		}

		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		containers.push(host);
		const root = createRoot(host);
		roots.push(root);

		act(() => {
			root.render(createElement(GhostHarness, { open: false }));
		});
		expect(window.document.body.querySelector('[data-pakki-exit-ghost="true"]')).toBeNull();

		act(() => {
			root.render(createElement(GhostHarness, { open: true }));
		});
		expect(window.document.body.querySelector('[data-pakki-exit-ghost="true"]')).toBeNull();

		act(() => {
			root.render(createElement(GhostHarness, { open: false }));
		});
		const ghost = window.document.body.querySelector('[data-pakki-exit-ghost="true"]') as HTMLElement | null;
		expect(ghost).not.toBeNull();
		expect(ghost?.getAttribute('id')).toBeNull();
		expect(ghost?.getAttribute('tabindex')).toBeNull();
		expect(ghost?.getAttribute('role')).toBeNull();
		expect(ghost?.getAttribute('aria-label')).toBeNull();
		expect(ghost?.getAttribute('data-testid')).toBeNull();
		expect(ghost?.getAttribute('data-pakki-timeline-filter-menu')).toBeNull();
		expect(ghost?.querySelector('input')?.getAttribute('name')).toBeNull();
		expect(liveRadio.checked).toBe(true);

		act(() => {
			vi.advanceTimersByTime(220);
		});
		expect(window.document.body.querySelector('[data-pakki-exit-ghost="true"]')).toBeNull();
	});

	it('creates sanitized route ghosts within node budget and applies scrollTop offset', () => {
		const source = window.document.createElement('div');
		source.id = 'page-root';
		const childA = window.document.createElement('span');
		childA.setAttribute('data-testid', 'inner');
		source.appendChild(childA);

		const overBudget = createPakkiVisualGhost(source, { maxNodes: 0 });
		expect(overBudget).toBeNull();

		const ghost = createPakkiVisualGhost(source, { scrollTop: 48, maxNodes: 10 });
		expect(ghost).not.toBeNull();
		expect(ghost?.className).toBe('pakki-route-ghost-host');
		const inner = ghost?.firstElementChild as HTMLElement | null;
		expect(inner?.className).toBe('pakki-route-ghost-inner');
		expect(inner?.style.transform).toBe('translate3d(0, -48px, 0)');
		expect(inner?.firstElementChild?.getAttribute('id')).toBeNull();
		expect(inner?.querySelector('span')?.getAttribute('data-testid')).toBeNull();
	});

	it('records interaction origin once, expires stale origins, and computes clamped transform-origin', () => {
		vi.useFakeTimers();
		vi.setSystemTime(1000);

		const box = window.document.createElement('div');
		vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(makeRect(100, 200, 200, 100));

		recordPakkiInteractionOrigin({ clientX: 150, clientY: 250 });
		const origin = consumePakkiInteractionOrigin(500);
		expect(origin).not.toBeNull();
		expect(computeElementTransformOrigin(box, origin)).toBe('25.0% 50.0%');
		expect(consumePakkiInteractionOrigin(500)).toBeNull();

		recordPakkiInteractionOrigin({ clientX: 999, clientY: -50 });
		act(() => {
			vi.advanceTimersByTime(800);
		});
		expect(consumePakkiInteractionOrigin(400)).toBeNull();

		recordPakkiInteractionOrigin({ clientX: 999, clientY: -50 });
		expect(computeElementTransformOrigin(box, consumePakkiInteractionOrigin(500))).toBe('92.0% 6.0%');
	});

	it('tracks sliding indicator x-only visibility, scaleX ratio, double-rAF ready reset, and separate impulseRef', () => {
		const queue: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			queue.push(cb);
			return queue.length;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

		const impulseAnimateSpy = vi.fn(() => null);
		const indicatorAnimateSpy = vi.fn(() => null);
		const latestStateRef: { current: ReturnType<typeof usePakkiSlidingIndicator> | null } = { current: null };

		function IndicatorHarness({ activeKey }: { activeKey: string }) {
			const containerRef = useRef<HTMLDivElement | null>(null);
			const itemRefs = useRef(new Map<string, HTMLElement>());
			const state = usePakkiSlidingIndicator({
				containerRef: containerRef as RefObject<HTMLElement | null>,
				itemRefs,
				activeKey,
				axis: 'x',
				sizeMode: 'scaleX',
				scaleBasePx: 100,
				animated: true,
				impulseStrength: 0.2,
			});
			latestStateRef.current = state;

			return createElement('div', {
				ref: (el: HTMLDivElement | null) => {
					containerRef.current = el;
					if (el) {
						vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(makeRect(10, 0, 300, 0));
					}
				},
			},
			state.visible && createElement('div', {
				ref: (el: HTMLDivElement | null) => {
					state.indicatorRef.current = el;
					if (el) {
						Object.defineProperty(el, 'animate', { value: indicatorAnimateSpy, configurable: true });
					}
				},
				style: state.style,
			}, createElement('span', {
				ref: (el: HTMLSpanElement | null) => {
					(state.impulseRef as { current: HTMLElement | null }).current = el;
					if (el) {
						Object.defineProperty(el, 'animate', { value: impulseAnimateSpy, configurable: true });
					}
				},
			})),
			createElement('button', {
				type: 'button',
				ref: (el: HTMLButtonElement | null) => {
					if (el) {
						vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(makeRect(26, 4, 80, 32));
						itemRefs.current.set('tab-a', el);
					} else {
						itemRefs.current.delete('tab-a');
					}
				},
			}, 'A'),
			createElement('button', {
				type: 'button',
				ref: (el: HTMLButtonElement | null) => {
					if (el) {
						vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(makeRect(120, 4, 120, 32));
						itemRefs.current.set('tab-b', el);
					} else {
						itemRefs.current.delete('tab-b');
					}
				},
			}, 'B'),
			);
		}

		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		containers.push(host);
		const root = createRoot(host);
		roots.push(root);

		act(() => {
			root.render(createElement(IndicatorHarness, { activeKey: 'tab-a' }));
		});
		expect(latestStateRef.current?.visible).toBe(true);
		expect(latestStateRef.current?.ready).toBe(false);
		expect(latestStateRef.current?.style.width).toBeUndefined();
		expect(latestStateRef.current?.style.transform).toContain('translate3d(16px, 0, 0) scaleX(0.8000)');

		act(() => {
			while (queue.length > 0) queue.shift()?.(16);
		});
		expect(latestStateRef.current?.ready).toBe(true);

		act(() => {
			root.render(createElement(IndicatorHarness, { activeKey: 'tab-b' }));
		});
		expect(latestStateRef.current?.direction).toBe(1);
		expect(latestStateRef.current?.style.transform).toContain('translate3d(110px, 0, 0) scaleX(1.2000)');
		expect(impulseAnimateSpy).not.toHaveBeenCalled();

		act(() => {
			root.render(createElement(IndicatorHarness, { activeKey: 'missing' }));
		});
		expect(latestStateRef.current?.visible).toBe(false);
		expect(latestStateRef.current?.ready).toBe(false);

		function DimensionsHarness({ activeKey }: { activeKey: string }) {
			const containerRef = useRef<HTMLDivElement | null>(null);
			const itemRefs = useRef(new Map<string, HTMLElement>());
			const state = usePakkiSlidingIndicator({
				containerRef: containerRef as RefObject<HTMLElement | null>,
				itemRefs,
				activeKey,
				axis: 'x',
				sizeMode: 'dimensions',
				animated: true,
				impulseStrength: 0.2,
			});

			return createElement('div', {
				ref: (el: HTMLDivElement | null) => {
					containerRef.current = el;
					if (el) {
						vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(makeRect(10, 0, 300, 40));
					}
				},
			},
			createElement('div', {
				ref: (el: HTMLDivElement | null) => {
					state.indicatorRef.current = el;
					if (el) {
						Object.defineProperty(el, 'animate', { value: indicatorAnimateSpy, configurable: true });
					}
				},
				style: state.style,
			}, createElement('span', {
				ref: (el: HTMLSpanElement | null) => {
					(state.impulseRef as { current: HTMLElement | null }).current = el;
					if (el) {
						Object.defineProperty(el, 'animate', { value: impulseAnimateSpy, configurable: true });
					}
				},
			})),
			createElement('button', {
				type: 'button',
				ref: (el: HTMLButtonElement | null) => {
					if (el) {
						vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(makeRect(26, 4, 80, 32));
						itemRefs.current.set('tab-a', el);
					} else {
						itemRefs.current.delete('tab-a');
					}
				},
			}, 'A'),
			createElement('button', {
				type: 'button',
				ref: (el: HTMLButtonElement | null) => {
					if (el) {
						vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(makeRect(120, 4, 120, 32));
						itemRefs.current.set('tab-b', el);
					} else {
						itemRefs.current.delete('tab-b');
					}
				},
			}, 'B'),
			);
		}

		act(() => {
			root.render(createElement(DimensionsHarness, { activeKey: 'tab-a' }));
		});
		act(() => {
			root.render(createElement(DimensionsHarness, { activeKey: 'tab-b' }));
		});
		expect(impulseAnimateSpy).toHaveBeenCalledTimes(1);
		expect(indicatorAnimateSpy).not.toHaveBeenCalled();
	});

	it('notifies before-route listeners on navigateTo and unsubscribes cleanly', () => {
		const dispose = initRouter();
		navigateTo('/', { mode: 'replace' });

		const events: PakkiBeforeRouteChangeInfo[] = [];
		const unsubscribe = subscribeBeforeRouteChange((info) => {
			events.push(info);
		});

		navigateTo('/alpha');
		expect(getCurrentFullPath()).toBe('/alpha');
		expect(events).toHaveLength(1);
		expect(events[0]?.fromPath).toBe('/');
		expect(events[0]?.toPath).toBe('/alpha');
		expect(events[0]?.direction).toBe('forward');

		unsubscribe();
		navigateTo('/beta');
		expect(events).toHaveLength(1);

		navigateTo('/', { mode: 'replace' });
		dispose();
	});

	it('spawns tap ripples and particle bursts when animated and cleans them up after timers', () => {
		vi.useFakeTimers();
		const host = window.document.createElement('button');
		vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(makeRect(10, 10, 80, 36));
		window.document.body.appendChild(host);
		containers.push(host);

		spawnPakkiTapRipple(host, { clientX: 30, clientY: 20 }, { animated: false });
		spawnPakkiParticleBurst(host, { animated: false });
		expect(host.querySelector('.pakki-tap-ripple')).toBeNull();
		expect(host.querySelector('.pakki-burst-host')).toBeNull();

		spawnPakkiTapRipple(host, { clientX: 30, clientY: 20 }, { color: 'rgb(0, 0, 0)', durationMs: 320, animated: true });
		spawnPakkiParticleBurst(host, { count: 6, radiusPx: 16, ring: true, animated: true });

		const ripple = host.querySelector('.pakki-tap-ripple') as HTMLElement | null;
		const burst = host.querySelector('.pakki-burst-host') as HTMLElement | null;
		expect(ripple).not.toBeNull();
		expect(ripple?.style.left).toBe('20px');
		expect(ripple?.style.top).toBe('10px');
		expect(burst).not.toBeNull();
		expect(burst?.querySelectorAll('.pakki-burst-dot').length).toBe(6);
		expect(burst?.querySelectorAll('.pakki-burst-ring').length).toBe(1);

		act(() => {
			vi.advanceTimersByTime(560);
		});
		expect(host.querySelector('.pakki-tap-ripple')).toBeNull();
		expect(host.querySelector('.pakki-burst-host')).toBeNull();
	});
});
