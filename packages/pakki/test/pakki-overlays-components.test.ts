/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { setPakkiI18n, setPakkiMotionEnabledGetter } from '../src/index.js';
import {
	renderLazyPakkiOverlay,
	runLazyPakkiOverlayExclusive,
	withLazyPakkiLoadingFeedback,
} from '../src/overlays/lazy-overlay.js';
import { mountPakkiOverlay } from '../src/overlays/PakkiOverlayHost.js';
import { acquirePakkiFocusTrap, subscribePakkiShortcuts } from '../src/overlays/overlay-stack.js';
import { handleOverlayBack } from '../src/runtime/overlay-history.js';
import { rememberPakkiAnchor } from '../src/overlays/popup-anchor.js';
import {
	acquirePakkiOverlayViewport,
	followComposeViewport,
	installPakkiGlobalViewportGuard,
	resetPakkiOverlayViewportForTest,
} from '../src/overlays/compose-viewport.js';
import { schedulePakkiEnterFrame } from '../src/core/pakki-motion.js';
import iconStyles from '../src/overlays/pakki-system-icon.module.scss';
import modalStyles from '../src/overlays/pakki-overlays.module.scss';
import {
	PakkiAnnouncementDialog,
	PakkiContextMenu,
	PakkiCropperDialog,
	PakkiDialog,
	PakkiMediaLightbox,
	PakkiMenu,
	PakkiModal,
	PakkiModalWindow,
	PakkiNotificationToastStack,
	PakkiOverlayHost,
	PakkiPopupMenu,
	PakkiStreamDisconnectToast,
	PakkiSystemIcon,
	PakkiToast,
	PakkiTooltip,
	PakkiTopBanners,
	PakkiUserPopup,
	PakkiWaitingDialog,
	clearPakkiOverlaysForTest,
	pakkiActions,
	pakkiConfirm,
	pakkiInputText,
	pakkiPopupMenu,
	pakkiPromiseDialog,
	pakkiSelectDialog,
	pakkiSuccess,
	pakkiToast,
	pakkiWaiting,
	resetPakkiZIndexesForTest,
} from '../src/overlays/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiModalHandle } from '../src/overlays/index.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(element: React.ReactElement): HTMLDivElement {
	const el = window.document.createElement('div');
	window.document.body.appendChild(el);
	const root = createRoot(el);
	act(() => {
		root.render(element);
	});
	roots.push(root);
	containers.push(el);
	return el;
}

describe('Batch 1.2 overlay React components', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
		for (const root of roots.splice(0)) {
			act(() => {
				root.unmount();
			});
		}
		clearPakkiOverlaysForTest();
		resetPakkiZIndexesForTest();
		for (const container of containers.splice(0)) {
			container.remove();
		}
		window.document.body.innerHTML = '';
		window.document.body.removeAttribute('inert');
		setPakkiMotionEnabledGetter(null);
	});

	it('keeps the same icon through updates and plays a new status only on a state change', () => {
		const host = mount(createElement(PakkiSystemIcon, { type: 'waiting', isStatic: true }));
		const root = roots[roots.length - 1]!;
		const waiting = host.querySelector('svg')!;
		expect(waiting.classList.contains(iconStyles.still)).toBe(true);
		act(() => root.render(createElement(PakkiSystemIcon, { type: 'waiting' })));
		expect(host.querySelector('svg')).toBe(waiting);
		expect(waiting.classList.contains(iconStyles.still)).toBe(false);

		act(() => root.render(createElement(PakkiSystemIcon, { type: 'success' })));
		const done = host.querySelector('[data-pakki-system-icon="success"]');
		expect(done).not.toBeNull();
		expect(done).not.toBe(waiting);
		expect(done?.getAttribute('aria-hidden')).toBe('true');
		act(() => root.render(createElement(PakkiSystemIcon, { type: 'success', className: 'compact' })));
		expect(host.querySelector('svg')).toBe(done);
	});

	it.each([true, false])('returns to the last measurable origin, keeping text unscaled (measurable=%s)', (measurable) => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const origin = window.document.createElement('section');
		const getOrigin = vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 60, 720, 180));
		const modal = createRef<PakkiModalHandle>();
		const onClosed = vi.fn();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: origin, onClosed,
		}, createElement('div', {
			ref: (el: HTMLDivElement | null) => {
				if (el) vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 40, 600, 240));
			},
		}, createElement('p', null, 'Draft'))));
		const dialog = window.document.querySelector('[data-pakki-modal-type="dialog"]')!;
		const surface = dialog.querySelector('p')!.parentElement!;
		expect(dialog.classList.contains(modalStyles.modalMeasuring)).toBe(true);
		expect(surface.style.getPropertyValue('--pakki-origin-transform')).toBe('translate3d(-100px, 20px, 0) scale(1.2, 0.75)');
		expect(surface.style.getPropertyValue('--pakki-origin-offset')).toBe('-40px 20px');
		act(() => { vi.advanceTimersByTime(300); });
		expect(dialog.classList.contains(modalStyles.modalMeasuring)).toBe(false);
		getOrigin.mockReturnValue(measurable ? new DOMRect(200, 44, 720, 360) : new DOMRect());
		act(() => { modal.current?.close(); });
		expect(dialog.classList.contains(modalStyles.modalMeasuring)).toBe(false);
		expect(surface.style.getPropertyValue('--pakki-origin-transform')).toBe(measurable
			? 'translate3d(-100px, 4px, 0) scale(1.2, 1.5)'
			: 'translate3d(-100px, 20px, 0) scale(1.2, 0.75)');
		act(() => { vi.advanceTimersByTime(220); });
		expect(onClosed).not.toHaveBeenCalled();
		act(() => { vi.advanceTimersByTime(20); });
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it.each([false, true])('expands from the compose button and restores it on close (sent=%s)', (sent) => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const button = window.document.createElement('button');
		window.document.body.appendChild(button);
		const rect = vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 444, 204, 44));
		const modal = createRef<PakkiModalHandle>();
		const onClosed = vi.fn();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: button, returnFocusTo: button, onClosed,
		}, createElement('div', {
			ref: (el: HTMLDivElement | null) => {
				if (el) vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(330, 58, 620, 220));
			},
		}, createElement('textarea'))));
		const dialog = window.document.querySelector('[data-pakki-modal-type="dialog"]')!;
		const surface = dialog.querySelector('textarea')!.parentElement!;
		expect(button.classList.contains(modalStyles.originInUse)).toBe(true);
		expect(dialog.classList.contains(modalStyles.modalAnimating)).toBe(true);
		expect(surface.style.getPropertyValue('--pakki-button-inset')).toBe('88px 208px');
		expect(surface.style.getPropertyValue('--pakki-button-offset')).toBe('-522px 298px');
		expect(surface.style.getPropertyValue('--pakki-button-transform')).toBe(`translate3d(-522px, 298px, 0) scale(${204 / 620}, ${44 / 220})`);
		expect(surface.style.getPropertyValue('--pakki-button-form-transform')).toBe(`translate3d(-522px, 298px, 0) scale(${44 / 220})`);
		act(() => { vi.advanceTimersByTime(400); });
		expect(dialog.classList.contains(modalStyles.modalAnimating)).toBe(false);
		rect.mockReturnValue(new DOMRect(16, 424, 204, 44));
		act(() => { modal.current?.close({ useSendAnimation: sent }); });
		expect(dialog.classList.contains(modalStyles.modalSending)).toBe(sent);
		expect(button.classList.contains(modalStyles.originInUse)).toBe(true);
		if (!sent) expect(surface.style.getPropertyValue('--pakki-button-offset')).toBe('-522px 278px');
		act(() => { vi.advanceTimersByTime(sent ? 240 : 300); });
		expect(onClosed).toHaveBeenCalledOnce();
		expect(button.classList.contains(modalStyles.originInUse)).toBe(false);
		expect(window.document.activeElement).toBe(button);
	});

	it('re-applies modalHidden and modalAnimating on close for regular dialogs, keeps modalAnimating across mid-open rerenders, and starts openTimer after enter frame', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const onOpened = vi.fn();
		const onClosed = vi.fn();
		const modal = createRef<PakkiModalHandle>();

		const renderModal = (label: string) => createElement(PakkiModal, {
			ref: modal,
			preferType: 'dialog',
			onOpened,
			onClosed,
		}, createElement('div', null, label));

		const host = mount(renderModal('initial'));
		const dialog = window.document.querySelector('[data-pakki-modal-type="dialog"]')!;

		// Before double-rAF enter frame completes, modal is hidden & animating
		expect(dialog.classList.contains(modalStyles.modalHidden)).toBe(true);
		expect(dialog.classList.contains(modalStyles.modalAnimating)).toBe(true);

		// Advance past 2 rAF frames (~32ms) so enter starts
		act(() => { vi.advanceTimersByTime(40); });
		expect(dialog.classList.contains(modalStyles.modalHidden)).toBe(false);
		expect(dialog.classList.contains(modalStyles.modalAnimating)).toBe(true);
		expect(onOpened).not.toHaveBeenCalled();

		// Rerendering mid-open must NOT strip modalAnimating before durationMs completes
		act(() => {
			roots[roots.length - 1].render(renderModal('rerendered'));
		});
		expect(dialog.classList.contains(modalStyles.modalAnimating)).toBe(true);

		// Wait remaining open duration
		act(() => { vi.advanceTimersByTime(260); });
		expect(onOpened).toHaveBeenCalledOnce();
		expect(dialog.classList.contains(modalStyles.modalAnimating)).toBe(false);
		expect(dialog.classList.contains(modalStyles.modalHidden)).toBe(false);

		// Closing must actually add modalHidden & modalAnimating to the DOM
		act(() => { modal.current?.close(); });
		expect(dialog.classList.contains(modalStyles.modalHidden)).toBe(true);
		expect(dialog.classList.contains(modalStyles.modalAnimating)).toBe(true);
		expect(host).toBeTruthy();

		act(() => { vi.advanceTimersByTime(240); });
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it('keeps compose viewport positioning frozen instead of stripping it on frame 0 of close', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const viewport = Object.assign(new window.EventTarget(), { height: 500, offsetTop: 24 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 844);
		const button = window.document.createElement('button');
		button.dataset.pakkiMobileFab = 'true';
		window.document.body.appendChild(button);
		vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(324, 716, 52, 52));
		const modal = createRef<PakkiModalHandle>();
		const onClosed = vi.fn();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: button, onClosed,
		}, createElement('div', {
			ref: (el: HTMLDivElement | null) => {
				if (el) vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(14, 300, 362, 180));
			},
		}, createElement('textarea'))));
		const surface = window.document.querySelector('textarea')!.parentElement!;
		const modalRoot = surface.closest<HTMLElement>('[data-pakki-modal-type]')!;
		expect(modalRoot.style.getPropertyValue('--pakki-compose-top')).toBe('24px');
		expect(surface.style.getPropertyValue('--pakki-compose-height')).toBe('500px');

		act(() => { vi.advanceTimersByTime(400); });
		act(() => { modal.current?.close(); });
		// Frame 0 of exit must preserve viewport vars rather than jumping back to default
		expect(modalRoot.style.getPropertyValue('--pakki-compose-top')).toBe('24px');
		expect(surface.style.getPropertyValue('--pakki-compose-height')).toBe('500px');

		// Viewport resize while closing must stay frozen until exit finishes
		viewport.height = 844;
		viewport.offsetTop = 0;
		viewport.dispatchEvent(new window.Event('resize'));
		act(() => { vi.advanceTimersByTime(32); });
		expect(modalRoot.style.getPropertyValue('--pakki-compose-top')).toBe('24px');

		act(() => { vi.advanceTimersByTime(300); });
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it('recomputes close morph geometry after surface resizes while open and restores focus once originInUse is removed', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const button = window.document.createElement('button');
		window.document.body.appendChild(button);
		vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 444, 204, 44));
		// Simulate real browser behavior where visibility: hidden (.originInUse) ignores .focus()
		const nativeFocus = button.focus.bind(button);
		vi.spyOn(button, 'focus').mockImplementation((options?: FocusOptions) => {
			if (button.classList.contains(modalStyles.originInUse)) return;
			nativeFocus(options);
		});

		let surfaceRect = new DOMRect(330, 58, 620, 220);
		const modal = createRef<PakkiModalHandle>();
		const onClosed = vi.fn();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: button, returnFocusTo: button, onClosed,
		}, createElement('div', {
			ref: (el: HTMLDivElement | null) => {
				if (el) vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => surfaceRect);
			},
		}, createElement('textarea'))));

		const surface = window.document.querySelector('textarea')!.parentElement!;
		expect(surface.style.getPropertyValue('--pakki-button-inset')).toBe('88px 208px');
		act(() => { vi.advanceTimersByTime(400); });

		// Surface grows (e.g. poll added) while modal is open
		surfaceRect = new DOMRect(330, 58, 620, 420);
		act(() => { modal.current?.close(); });
		expect(surface.style.getPropertyValue('--pakki-button-inset')).toBe('188px 208px');
		expect(surface.style.getPropertyValue('--pakki-button-sy')).toBe(String(44 / 420));

		// Focus must not be lost even though originInUse blocked focus at frame 0 of close
		act(() => { vi.advanceTimersByTime(300); });
		expect(onClosed).toHaveBeenCalledOnce();
		expect(button.classList.contains(modalStyles.originInUse)).toBe(false);
		expect(window.document.activeElement).toBe(button);
	});

	it.each(['visual', 'layout', 'reduced'] as const)('docks above the mobile keyboard without counting its height twice (%s)', (mode) => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => mode !== 'reduced');
		const viewport = Object.assign(new window.EventTarget(), { height: 844, offsetTop: 0 });
		vi.stubGlobal('visualViewport', mode === 'layout' ? null : viewport);
		vi.stubGlobal('innerHeight', 844);
		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		window.document.body.appendChild(app);
		const button = window.document.createElement('button');
		button.dataset.pakkiMobileFab = 'true';
		window.document.body.appendChild(button);
		vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(324, 716, 52, 52));
		const modal = createRef<PakkiModalHandle>();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: button,
		}, createElement('div', {
			ref: (el: HTMLDivElement | null) => {
				if (el) vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(14, 569, 362, 199));
			},
		}, createElement('textarea'))));
		const surface = window.document.querySelector('textarea')!.parentElement!;
		const modalRoot = surface.closest<HTMLElement>('[data-pakki-modal-type]')!;
		const read = (name: string) => surface.style.getPropertyValue(`--pakki-${name}`);
		expect(read('compose-rest')).toBe('768px');
		expect(read('compose-edge')).toBe('768px');
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('');
		act(() => { vi.advanceTimersByTime(400); });
		const resize = (height: number, offsetTop = 0) => {
			if (mode === 'layout') vi.stubGlobal('innerHeight', height);
			viewport.height = height;
			viewport.offsetTop = offsetTop;
			viewport.dispatchEvent(new Event('resize'));
			viewport.dispatchEvent(new Event('scroll'));
			window.dispatchEvent(new Event('resize'));
			act(() => { vi.advanceTimersToNextFrame(); });
		};
		resize(528);
		expect(read('compose-dock')).toBe('516px');
		expect(read('compose-edge')).toBe('516px');
		expect(read('lift-time')).toBe(mode === 'reduced' ? '0ms' : '260ms');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		resize(504, mode === 'layout' ? 0 : 16);
		expect(modalRoot.style.getPropertyValue('--pakki-compose-top')).toBe(mode === 'layout' ? '0px' : '16px');
		expect(read('compose-top')).toBe('0px');
		expect(read('compose-dock')).toBe('492px');
		expect(read('compose-edge')).toBe(mode === 'layout' ? '492px' : '508px');
		expect(read('compose-limit')).toBe('480px');
		expect(read('lift-time')).toBe(mode === 'reduced' ? '0ms' : '260ms');
		act(() => { vi.advanceTimersByTime(260); });
		resize(500, mode === 'layout' ? 0 : 16);
		expect(read('compose-dock')).toBe('488px');
		expect(read('lift-time')).toBe('0ms');
		surface.toggleAttribute('data-pakki-fullscreen', true);
		resize(383, mode === 'layout' ? 0 : 42);
		expect(modalRoot.style.getPropertyValue('--pakki-compose-top')).toBe(mode === 'layout' ? '0px' : '42px');
		expect(read('compose-top')).toBe('0px');
		expect(read('compose-height')).toBe('383px');
		surface.toggleAttribute('data-pakki-fullscreen', false);
		resize(844);
		expect(read('compose-edge')).toBe('768px');
		act(() => { vi.advanceTimersByTime(260); });
		if (mode !== 'layout') {
			const editor = surface.querySelector('textarea')!;
			const focus = vi.spyOn(editor, 'focus');
			editor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
			expect(focus).toHaveBeenCalledWith({ preventScroll: true });
			const bounds = vi.spyOn(modalRoot, 'getBoundingClientRect');
			// The fixed root moves for several frames before the viewport events arrive.
			for (const shift of [18, 53, 108, 0]) {
				bounds.mockReturnValue(new DOMRect(0, -shift, 390, 844));
				act(() => { vi.advanceTimersToNextFrame(); });
				expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe(shift ? `0 ${shift}px` : '');
				expect(read('compose-edge')).toBe(`${768 + shift}px`);
				expect(read('lift-time')).toBe('0ms');
			}
			bounds.mockRestore();
		}
		resize(460);
		expect(read('compose-edge')).toBe('448px');
		act(() => { vi.advanceTimersByTime(260); });
		if (mode !== 'layout') {
			// WebKit moves the fixed root before visualViewport reports the pan.
			vi.stubGlobal('innerHeight', 383);
			vi.stubGlobal('scrollY', 331);
			const bounds = vi.spyOn(modalRoot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -331, 390, 714));
			viewport.height = 383;
			window.dispatchEvent(new Event('scroll'));
			act(() => { vi.advanceTimersToNextFrame(); });
			expect(read('compose-edge')).toBe('702px');
			expect(read('lift-time')).toBe('0ms');
			expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 331px');
			expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
			resize(383, 331);
			expect(read('compose-edge')).toBe('702px');
			expect(read('compose-limit')).toBe('359px');
			bounds.mockRestore();
			vi.stubGlobal('scrollY', 0);
			vi.stubGlobal('innerHeight', 844);
		}
		resize(844);
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('');
		act(() => { modal.current?.close(); });
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('');
		resize(430);
		expect(read('compose-edge')).toBe('768px');
	});

	it('tracks initial WebKit fixed-root shifts when the compose editor autofocused before modal mount effects and covers #misskey_app without inert', () => {
		vi.useFakeTimers();
		const viewport = Object.assign(new window.EventTarget(), { height: 844, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 844);
		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		window.document.body.appendChild(app);

		function AutofocusComposeSurface() {
			return createElement('div', { 'data-pakki-compose-dialog': true },
				createElement('textarea', {
					ref: (el: HTMLTextAreaElement | null) => {
						el?.focus({ preventScroll: true });
					},
				}));
		}

		mount(createElement(PakkiModal, {
			preferType: 'dialog',
			isSmartphone: true,
			isTouchUsing: true,
		}, createElement(AutofocusComposeSurface)));
		expect(app.getAttribute('aria-hidden')).toBe('true');
		expect(app.inert).toBe(false);
		const surface = window.document.querySelector<HTMLElement>('[data-pakki-compose-dialog]')!;
		const root = surface.closest<HTMLElement>('[data-pakki-modal-type]')!;
		const bounds = vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -42, 390, 844));
		viewport.dispatchEvent(new Event('scroll'));
		act(() => { vi.advanceTimersToNextFrame(); });
		expect(root.style.getPropertyValue('--pakki-compose-top')).toBe('42px');
		expect(surface.style.getPropertyValue('--pakki-compose-top')).toBe('42px');
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 42px');
		bounds.mockRestore();
	});

	it('does not refocus a closing confirmation button after autofocus took the initial focus', () => {
		const modal = createRef<PakkiModalHandle>();
		mount(createElement(PakkiModal, { ref: modal, preferType: 'dialog' },
			createElement('div', { role: 'dialog', 'aria-modal': true },
				createElement('button', { autoFocus: true }, 'OK'))));
		const button = window.document.querySelector<HTMLButtonElement>('[role="dialog"] button')!;
		expect(window.document.activeElement).toBe(button);
		const focus = vi.spyOn(button, 'focus');
		button.blur();
		act(() => modal.current?.close());
		expect(focus).not.toHaveBeenCalled();
	});

	it('keeps the app locked as a covered dialog passes focus to a second overlay and back', () => {
		const app = window.document.body.appendChild(window.document.createElement('div'));
		app.id = 'misskey_app';
		const trigger = app.appendChild(window.document.createElement('button'));
		trigger.focus();
		const outer = createRef<PakkiModalHandle>();
		const inner = createRef<PakkiModalHandle>();
		mount(createElement(PakkiModal, {
			ref: outer, preferType: 'dialog', returnFocusTo: trigger,
		}, createElement('div', { role: 'dialog', 'aria-modal': true },
			createElement('button', { autoFocus: true }, 'Outer'))));
		const target = window.document.querySelector<HTMLButtonElement>('[role="dialog"] button')!;
		expect(window.document.activeElement).toBe(target);
		expect(app.getAttribute('aria-hidden')).toBe('true');
		mount(createElement(PakkiModal, {
			ref: inner, preferType: 'dialog', zPriority: 'high', returnFocusTo: target,
		}, createElement('button', null, 'Inner')));
		expect(app.inert).toBe(true);
		act(() => inner.current?.close());
		expect(window.document.activeElement).toBe(target);
		expect(app.inert).toBe(true);
		act(() => outer.current?.close());
		expect(app.inert).toBe(false);
		expect(app.hasAttribute('aria-hidden')).toBe(false);
		expect(window.document.activeElement).toBe(trigger);
		window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab' }));
		expect(app.inert).toBe(false);
	});

	it('takes over only a short WebKit tap to reopen the keyboard and keeps the tapped caret', () => {
		vi.useFakeTimers();
		vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
		vi.spyOn(window.CSS, 'supports').mockReturnValue(true);
		const viewport = Object.assign(new window.EventTarget(), { height: 844, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 844);
		const surface = mount(createElement('div', { contentEditable: true, tabIndex: 0 }));
		const field = surface.firstElementChild as HTMLElement;
		const text = field.appendChild(window.document.createTextNode('hello'));
		const caret = window.document.createRange();
		caret.setStart(text, 2);
		const original = Object.getOwnPropertyDescriptor(window.document, 'caretRangeFromPoint');
		Object.defineProperty(window.document, 'caretRangeFromPoint', { configurable: true, value: () => caret });
		const focus = vi.spyOn(field, 'focus');
		const stop = followComposeViewport(surface, null, false);
		const touch = (type: string, x: number) => {
			const ev = new window.Event(type, { bubbles: true, cancelable: true });
			const point = { clientX: x, clientY: 100 };
			Object.assign(ev, { touches: type === 'touchend' ? [] : [point], changedTouches: [point] });
			field.dispatchEvent(ev);
			return ev.defaultPrevented;
		};
		const resize = (height: number) => {
			viewport.height = height;
			viewport.dispatchEvent(new Event('resize'));
			vi.advanceTimersByTime(50);
		};
		try {
			touch('touchstart', 100);
			expect(touch('touchend', 100)).toBe(false);
			resize(490);
			touch('touchstart', 100);
			expect(touch('touchend', 100)).toBe(false);
			resize(844);
			touch('touchstart', 100);
			touch('touchmove', 130);
			expect(touch('touchend', 100)).toBe(false);
			expect(focus).not.toHaveBeenCalled();
			touch('touchstart', 100);
			expect(touch('touchend', 100)).toBe(true);
			expect(focus).toHaveBeenCalledWith({ preventScroll: true });
			expect(window.getSelection()?.anchorOffset).toBe(2);
		} finally {
			stop();
			if (original) Object.defineProperty(window.document, 'caretRangeFromPoint', original);
			else Reflect.deleteProperty(window.document, 'caretRangeFromPoint');
			window.getSelection()?.removeAllRanges();
		}
		touch('touchstart', 100);
		expect(touch('touchend', 100)).toBe(false);
	});

	it('resamples a reopened keyboard after the last viewport event and cancels the follow-up on close', () => {
		vi.useFakeTimers();
		const viewport = Object.assign(new window.EventTarget(), { height: 844, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 844);
		const button = window.document.createElement('button');
		button.dataset.pakkiMobileFab = 'true';
		window.document.body.appendChild(button);
		vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(324, 716, 52, 52));
		const modal = createRef<PakkiModalHandle>();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: button,
		}, createElement('div', null, createElement('div', { contentEditable: true, tabIndex: 0 }))));
		const editor = window.document.querySelector<HTMLElement>('[contenteditable]')!;
		const readEdge = () => editor.parentElement!.style.getPropertyValue('--pakki-compose-edge');
		const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
		editor.focus();
		viewport.height = 490;
		viewport.dispatchEvent(new Event('resize'));
		wait(650);
		expect(readEdge()).toBe('478px');
		viewport.height = 844;
		viewport.dispatchEvent(new Event('resize'));
		wait(650);
		expect(readEdge()).toBe('768px');

		// Tapping an already-focused editor may not fire focusin again.
		editor.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		wait(160);
		viewport.height = 485;
		viewport.offsetTop = 13;
		wait(16);
		expect(readEdge()).toBe('486px');
		wait(500);
		expect(vi.getTimerCount()).toBe(0);

		editor.blur();
		viewport.height = 844;
		viewport.offsetTop = 0;
		wait(650);
		expect(readEdge()).toBe('768px');
		editor.focus();
		viewport.dispatchEvent(new Event('resize'));
		wait(60);
		viewport.height = 458;
		wait(530);
		expect(readEdge()).toBe('446px');
		editor.blur();
		act(() => modal.current?.close());
		viewport.height = 844;
		wait(650);
		expect(readEdge()).toBe('446px');
	});

	it('launches mobile FAB composer immediately on frame 0 with coordinated 300ms/260ms keyboard sync and single-pass initial read', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const viewport = Object.assign(new window.EventTarget(), { height: 844, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 844);
		const button = window.document.createElement('button');
		button.dataset.pakkiMobileFab = 'true';
		window.document.body.appendChild(button);
		const buttonRectSpy = vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(324, 716, 52, 52));
		const onOpened = vi.fn();

		mount(createElement(PakkiModal, {
			preferType: 'dialog', dialogOrigin: button, onOpened,
		}, createElement('div', null, createElement('div', { contentEditable: true, tabIndex: 0 }))));

		const dialog = window.document.querySelector<HTMLElement>('[data-pakki-modal-type="dialog"]')!;
		const surface = dialog.querySelector<HTMLElement>('[contenteditable]')!.parentElement!;
		expect(dialog.classList.contains(modalStyles.modalMobileEnter)).toBe(true);
		expect(dialog.classList.contains(modalStyles.modalHidden)).toBe(false);
		expect(dialog.style.getPropertyValue('--pakki-button-duration')).toBe('300ms');
		expect(buttonRectSpy).toHaveBeenCalledTimes(1);

		viewport.height = 490;
		viewport.dispatchEvent(new Event('resize'));
		act(() => { vi.advanceTimersByTime(20); });
		expect(surface.style.getPropertyValue('--pakki-compose-dock')).toBe('478px');
		expect(surface.style.getPropertyValue('--pakki-lift-time')).toBe('260ms');

		act(() => { vi.advanceTimersByTime(280); });
		expect(onOpened).toHaveBeenCalledOnce();
		expect(dialog.classList.contains(modalStyles.modalMobileEnter)).toBe(false);
	});

	it('preserves active lift-time across progressive multi-frame iOS keyboard rise and taller IME retargeting without extra root reflows', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const viewport = Object.assign(new window.EventTarget(), { height: 844, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 844);
		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		window.document.body.appendChild(app);
		const button = window.document.createElement('button');
		button.dataset.pakkiMobileFab = 'true';
		window.document.body.appendChild(button);
		vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(324, 716, 52, 52));

		mount(createElement(PakkiModal, {
			preferType: 'dialog', dialogOrigin: button,
		}, createElement('div', {
			ref: (el: HTMLDivElement | null) => {
				if (el) vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(14, 569, 362, 199));
			},
		}, createElement('textarea'))));

		const dialog = window.document.querySelector<HTMLElement>('[data-pakki-modal-type="dialog"]')!;
		const surface = dialog.querySelector('textarea')!.parentElement!;
		const rootRectSpy = vi.spyOn(dialog, 'getBoundingClientRect');
		const setPropSpy = vi.spyOn(surface.style, 'setProperty');

		// Frame 1: progressive iOS keyboard sample crosses 100px threshold with small dock delta (40px <= 64px)
		viewport.height = 740;
		viewport.dispatchEvent(new Event('resize'));
		act(() => { vi.advanceTimersToNextFrame(); });
		expect(surface.style.getPropertyValue('--pakki-compose-dock')).toBe('728px');
		expect(surface.style.getPropertyValue('--pakki-lift-time')).toBe('260ms');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		expect(rootRectSpy).not.toHaveBeenCalled();

		setPropSpy.mockClear();
		// Frame 2 (+40ms): taller third-party IME + QuickType bar reports final height (430px)
		act(() => { vi.advanceTimersByTime(40); });
		viewport.height = 430;
		viewport.dispatchEvent(new Event('resize'));
		act(() => { vi.advanceTimersToNextFrame(); });
		expect(surface.style.getPropertyValue('--pakki-compose-dock')).toBe('418px');
		expect(surface.style.getPropertyValue('--pakki-lift-time')).toBe('260ms');
		// Must not rewrite --pakki-lift-time mid-flight so CoreAnimation retargets smoothly
		expect(setPropSpy.mock.calls.some(([prop]) => prop === '--pakki-lift-time')).toBe(false);
		expect(rootRectSpy).not.toHaveBeenCalled();
	});

	it.each([false, true])('keeps an unanchored reply visible when the keyboard pans the page (mobile=%s)', mobile => {
		vi.useFakeTimers();
		const viewport = Object.assign(new window.EventTarget(), { height: 714, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 714);
		mount(createElement(PakkiModal, {
			preferType: 'dialog', isSmartphone: mobile, isTouchUsing: mobile,
		}, createElement('div', {
			'data-pakki-post-form': true,
			ref: (el: HTMLDivElement | null) => {
				if (el) vi.spyOn(el, 'offsetTop', 'get').mockReturnValue(41);
			},
		}, createElement('textarea'))));
		const form = window.document.querySelector<HTMLElement>('[data-pakki-post-form]')!;
		vi.stubGlobal('innerHeight', 670);
		viewport.height = 383;
		viewport.offsetTop = 44;
		viewport.dispatchEvent(new Event('scroll'));
		act(() => { vi.advanceTimersToNextFrame(); });
		expect(form.style.translate).toBe(mobile ? '0 44px' : '');
		expect(form.style.maxHeight).toBe(mobile ? '330px' : '');
		expect(form.style.overflowY).toBe(mobile ? 'auto' : '');
		vi.stubGlobal('innerHeight', 714);
		viewport.height = 714;
		viewport.offsetTop = 0;
		viewport.dispatchEvent(new Event('resize'));
		act(() => { vi.advanceTimersToNextFrame(); });
		expect(form.style.translate).toBe('');
	});

	it('opens and closes a compose button dialog without animation delay when motion is disabled', () => {
		vi.useFakeTimers();
		const composeButton = window.document.createElement('button');
		window.document.body.appendChild(composeButton);
		const modal = createRef<PakkiModalHandle>();
		const onOpened = vi.fn();
		const onClosed = vi.fn();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: composeButton, returnFocusTo: composeButton, onOpened, onClosed,
		}, createElement('textarea')));
		expect(onOpened).toHaveBeenCalledOnce();
		expect(window.document.querySelector('textarea')).not.toBeNull();

		act(() => { modal.current?.close(); });
		act(() => { vi.advanceTimersByTime(0); });
		expect(onClosed).toHaveBeenCalledOnce();
		expect(window.document.querySelector('textarea')).toBeNull();
		expect(window.document.activeElement).toBe(composeButton);
	});

	it.each([true, false])('keeps send and ordinary close mutually exclusive (animation=%s)', (animated) => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => animated);
		const modal = createRef<PakkiModalHandle>();
		const onClosed = vi.fn();
		mount(createElement(PakkiModal, {
			ref: modal, preferType: 'dialog', dialogOrigin: window.document.createElement('section'), onClosed,
		}, createElement('div', null, 'Editor')));
		const dialog = window.document.querySelector('[data-pakki-modal-type="dialog"]')!;
		expect(dialog.classList.contains(modalStyles.modalFromOrigin)).toBe(animated);
		act(() => { modal.current?.close({ useSendAnimation: true }); });
		expect(dialog.classList.contains(modalStyles.modalHidden)).toBe(!animated);
		expect(dialog.classList.contains(modalStyles.modalSending)).toBe(animated);
		act(() => { vi.advanceTimersByTime(animated ? 240 : 0); });
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it('routes dismissal to the most recent equal layer without letting a lower unmount reclaim focus', () => {
		const trigger = window.document.body.appendChild(window.document.createElement('button'));
		const lower = window.document.body.appendChild(window.document.createElement('div'));
		const upper = window.document.body.appendChild(window.document.createElement('div'));
		const input = upper.appendChild(window.document.createElement('button'));
		lower.style.zIndex = upper.style.zIndex = '10';
		const lowerBack = vi.fn();
		const upperBack = vi.fn();
		const shortcut = vi.fn();
		const unsubscribe = subscribePakkiShortcuts(shortcut);
		trigger.focus();
		const releaseLower = acquirePakkiFocusTrap(lower, { onBack: lowerBack });
		const releaseUpper = acquirePakkiFocusTrap(upper, { onBack: upperBack, returnFocusTo: lower });
		const key = (key: string, isComposing = false) => input.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true }));
		try {
			input.focus();
			key('p');
			key('Escape', true);
			expect(shortcut).not.toHaveBeenCalled();
			expect(upperBack).not.toHaveBeenCalled();
			expect(handleOverlayBack()).toBe(true);
			expect(upperBack).toHaveBeenCalledOnce();
			expect(lowerBack).not.toHaveBeenCalled();
			releaseLower();
			expect(window.document.activeElement).toBe(input);
			key('Escape');
			expect(upperBack).toHaveBeenCalledTimes(2);
			releaseUpper();
			expect(handleOverlayBack()).toBe(false);
			expect(window.document.activeElement).toBe(trigger);
			key('p');
			expect(shortcut).toHaveBeenCalledOnce();
		} finally {
			releaseUpper();
			releaseLower();
			unsubscribe();
		}
	});

	it('renders PakkiModal into body portal with ._modalBg, inert focus trap, nested Escape isolation, and drag-out guard', () => {
		const outsideBtn = window.document.createElement('button');
		outsideBtn.textContent = 'Trigger';
		window.document.body.appendChild(outsideBtn);
		outsideBtn.focus();

		const outerEsc = vi.fn();
		const innerEsc = vi.fn();
		const outerBgClick = vi.fn();
		const outerClosed = vi.fn();
		const outerRef = createRef<PakkiModalHandle>();
		const innerRef = createRef<PakkiModalHandle>();

		mount(createElement('div', null,
			createElement(PakkiModal, {
				ref: outerRef,
				preferType: 'dialog',
				zPriority: 'low',
				returnFocusTo: outsideBtn,
				onEsc: outerEsc,
				onClick: outerBgClick,
				onClosed: outerClosed,
			}, createElement('button', { type: 'button', 'data-testid': 'outer-inner-btn' }, 'Outer body')),
			createElement(PakkiModal, {
				ref: innerRef,
				preferType: 'dialog',
				zPriority: 'high',
				onEsc: innerEsc,
			}, createElement('button', { type: 'button', 'data-testid': 'inner-btn' }, 'Inner body')),
		));

		expect(window.document.querySelectorAll('._modalBg').length).toBe(2);
		expect(outsideBtn.inert).toBe(true);

		act(() => {
			window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		expect(innerEsc).toHaveBeenCalledTimes(1);
		expect(outerEsc).not.toHaveBeenCalled();

		const outerInnerBtn = window.document.querySelector('[data-testid="outer-inner-btn"]') as HTMLElement;
		const outerBg = window.document.querySelectorAll('[data-testid="bg"]')[0] as HTMLElement;
		vi.useFakeTimers();
		act(() => {
			outerInnerBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
			outerBg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});
		expect(outerBgClick).not.toHaveBeenCalled();

		act(() => {
			window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
		});
		act(() => {
			outerBg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});
		expect(outerBgClick).not.toHaveBeenCalled();

		act(() => {
			outerRef.current?.close();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(outerClosed).toHaveBeenCalledTimes(1);
		expect(outsideBtn.inert).toBe(true);
		act(() => {
			innerRef.current?.close();
		});
		expect(outsideBtn.inert).toBe(false);
		expect(window.document.activeElement).toBe(outsideBtn);
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.activeElement).toBe(outsideBtn);
	});

	it('keeps desktop and unprompted mobile windows in dialogs', () => {
		const onClose = vi.fn();
		const onOk = vi.fn();
		mount(createElement(PakkiModalWindow, {
			header: 'Settings Window',
			withOkButton: true,
			isSmartphone: false,
			footer: createElement('div', null, 'Footer slot'),
			onClose,
			onOk,
		}, createElement('p', null, 'Window body')));

		expect(window.document.body.textContent).toContain('Settings Window');
		expect(window.document.body.textContent).toContain('Footer slot');
		const closeBtn = window.document.querySelector('[data-testid="modal-window-close"]') as HTMLButtonElement;
		act(() => {
			closeBtn.click();
		});
		expect(onClose).toHaveBeenCalledTimes(1);

		mount(createElement(PakkiModalWindow, {
			header: 'Unprompted',
			isSmartphone: true,
		}, createElement('span', null, 'Window body')));
		expect(window.document.querySelectorAll('[data-pakki-modal-type="dialog"]')).toHaveLength(2);
	});

	it('places a child popup next to a removed timeline row even after asynchronous loading', () => {
		const row = window.document.createElement('button');
		window.document.body.append(row);
		vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(104, 210, 268, 35));
		rememberPakkiAnchor(row);
		row.remove();
		vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect());
		mount(createElement(PakkiPopupMenu, {
			items: [{ text: 'Pin list', action: vi.fn() }],
			isSmartphone: true,
			anchorElement: row,
		}));
		const panel = window.document.querySelector<HTMLElement>('[data-pakki-modal-type="popup"] .' + modalStyles.modalContent);
		expect(panel?.style.top).toBe('251px');
	});

	it('ignores the exit transform of a menu row while opening the next panel', () => {
		const row = window.document.createElement('button');
		row.setAttribute('role', 'menuitem');
		window.document.body.append(row);
		const measure = vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(104, 244, 268, 35));
		rememberPakkiAnchor(row);
		measure.mockReturnValue(new DOMRect(104, 242.5, 268, 35));
		mount(createElement(PakkiModal, { isSmartphone: true, anchorElement: row }, 'Pin antenna'));
		const panel = window.document.querySelector<HTMLElement>('.' + modalStyles.modalContent);
		expect(panel?.style.top).toBe('285px');
		act(() => window.dispatchEvent(new Event('resize')));
		expect(panel?.style.top).toBe('285px');
	});

	it('realigns a nested popup after the parent moves without resizing the button', async () => {
		const outer = window.document.createElement('div');
		outer.setAttribute('data-pakki-modal-type', 'popup');
		const panel = window.document.createElement('div');
		const trigger = window.document.createElement('button');
		window.document.body.append(outer);
		outer.append(panel);
		panel.append(trigger);
		const measure = vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(14, 260, 36, 34));
		mount(createElement(PakkiModal, { isSmartphone: true, anchorElement: trigger }, 'Drive actions'));
		const nested = window.document.querySelector<HTMLElement>('.' + modalStyles.modalContent);
		expect(nested?.style.top).toBe('300px');
		await act(async () => {
			measure.mockReturnValue(new DOMRect(14, 72, 36, 34));
			panel.style.top = '32px';
			await new Promise(resolve => window.setTimeout(resolve, 5));
		});
		expect(nested?.style.top).toBe('112px');
	});

	it('opens mobile windows at a dismissed menu action, follows a viewport change and expires the origin', () => {
		vi.useFakeTimers();
		vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
		const height = vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(844);
		mount(createElement(PakkiOverlayHost));
		const row = window.document.createElement('button');
		window.document.body.append(row);
		vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 240, 200, 44));
		act(() => row.click());
		row.remove();
		act(() => vi.advanceTimersByTime(200));
		mount(createElement(PakkiModalWindow, { header: 'Drive', isSmartphone: true }));
		const panel = window.document.querySelector<HTMLElement>('[data-pakki-modal-type="popup"] .' + modalStyles.modalContent);
		expect(panel?.style.top).toBe('290px');
		expect(panel?.style.getPropertyValue('--pakki-popup-max-width')).toBe('366px');
		height.mockReturnValue(278);
		act(() => window.dispatchEvent(new Event('resize')));
		expect(panel?.style.getPropertyValue('--pakki-popup-max-height')).toBe('254px');
		act(() => vi.advanceTimersByTime(1500));
		mount(createElement(PakkiModalWindow, { header: 'Automatic', isSmartphone: true }));
		expect(window.document.querySelector('[data-pakki-modal-type="dialog"]')?.textContent).toContain('Automatic');
	});

	it('validates PakkiDialog input min/max length, supports Enter submit, respects cancelableByBgClick false, and renders WaitingDialog', () => {
		const onDone = vi.fn();
		mount(createElement(PakkiDialog, {
			type: 'question',
			title: 'Enter code',
			cancelableByBgClick: false,
			input: { type: 'password', default: 'ab', minLength: 3, maxLength: 5 },
			onDone,
		}));

		const bg = window.document.querySelector('[data-testid="bg"]') as HTMLElement;
		act(() => {
			bg.click();
		});
		expect(onDone).not.toHaveBeenCalled();

		const okBtn = window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement;
		expect(okBtn.disabled).toBe(true);
		expect(window.document.body.textContent).toContain('Min below 2/3');

		const inputEl = window.document.querySelector('input[type="password"]') as HTMLInputElement;
		const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
		act(() => {
			setter.call(inputEl, 'abcd');
			inputEl.dispatchEvent(new window.Event('input', { bubbles: true }));
		});
		expect(okBtn.disabled).toBe(false);

		act(() => {
			inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		});
		expect(onDone).toHaveBeenCalledTimes(1);
		expect(onDone).toHaveBeenCalledWith({ canceled: false, result: 'abcd' });

		mount(createElement(PakkiWaitingDialog, {
			success: false,
			showing: true,
			text: 'Working',
		}));
		expect(window.document.body.textContent).toContain('Working');
	});

	it('navigates desktop menus via keyboard arrows, toggles switches and loads async parent submenus once', async () => {
		const onClose = vi.fn();
		const switchChange = vi.fn();
		const childLoader = vi.fn(async () => [{ text: 'Loaded Leaf', action: vi.fn() }]);

		const host = mount(createElement(PakkiMenu, {
			items: [
				{ type: 'button', text: 'First', action: vi.fn() },
				{ type: 'switch', text: 'Dense mode', checked: false, onChange: switchChange },
				{ type: 'parent', text: 'Nested', children: childLoader },
			],
			onClose,
		}));

		const menuEl = host.querySelector('[role="menu"] > div') as HTMLElement;
		act(() => {
			menuEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		});
		expect((window.document.activeElement as HTMLElement)?.textContent).toContain('First');

		const switchBtn = host.querySelector('[role="menuitemcheckbox"]') as HTMLButtonElement;
		act(() => {
			switchBtn.click();
		});
		expect(switchChange).toHaveBeenCalledWith(true);

		const parentBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Nested'))!;
		await act(async () => {
			parentBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(childLoader).toHaveBeenCalledTimes(1);
		expect(host.textContent).toContain('Loaded Leaf');
		act(() => {
			menuEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		expect(host.textContent).not.toContain('Loaded Leaf');
		expect(onClose).not.toHaveBeenCalled();

		act(() => {
			menuEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		expect(onClose).toHaveBeenCalledWith(false);

		vi.useFakeTimers();
		const ctxClosed = vi.fn();
		mount(createElement(PakkiContextMenu, {
			items: [{ text: 'Copy', action: vi.fn() }],
			x: 40,
			y: 50,
			onClosed: ctxClosed,
		}));
		act(() => {
			window.document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
			window.document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
			expect(window.document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false);
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(ctxClosed).toHaveBeenCalledTimes(1);
	});

	it('keeps touch submenus in one anchored popup and ignores a late response after going back', async () => {
		vi.useFakeTimers();
		const anchor = window.document.body.appendChild(window.document.createElement('button'));
		vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(240, 90, 32, 32));
		const stale = [{ text: 'Stale option', action: vi.fn() }];
		let resolvePending!: (items: typeof stale) => void;
		const pending = new Promise<typeof stale>(resolve => { resolvePending = resolve; });
		const onChange = vi.fn();
		const onClosing = vi.fn();
		const onClosed = vi.fn();
		mount(createElement(PakkiPopupMenu, {
			anchorElement: anchor,
			isSmartphone: true,
			items: [
				{ type: 'parent', text: 'Slow', children: () => pending },
				{ type: 'parent', text: 'More', children: [
					{ type: 'radio', text: 'Order', value: 'asc', onChange, options: [{ label: 'Newest', value: 'desc' }] },
				] },
			],
			onClosing,
			onClosed,
		}));
		const popup = window.document.querySelector<HTMLElement>('[data-pakki-modal-type="popup"]')!;
		const button = (name: string) => Array.from(popup.querySelectorAll('button')).find(b => b.textContent === name)!;
		const list = () => popup.querySelector<HTMLElement>('[role="menu"] > div')!;
		list().scrollTop = 25;
		act(() => button('Slow').click());
		act(() => { list().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
		expect(window.document.activeElement).toBe(button('Slow'));
		expect(list().scrollTop).toBe(25);
		act(() => button('More').click());
		await act(async () => resolvePending(stale));
		expect(popup.textContent).not.toContain('Stale option');
		act(() => button('Order').click());
		expect(window.document.querySelectorAll('[data-pakki-modal-type]')).toHaveLength(1);
		expect(popup.querySelectorAll('[role="menu"]')).toHaveLength(1);
		expect(onClosing).not.toHaveBeenCalled();
		act(() => popup.querySelector<HTMLButtonElement>('[aria-label="Go back"]')!.click());
		expect(window.document.activeElement).toBe(button('Order'));
		act(() => button('Order').click());
		act(() => button('Newest').click());
		act(() => { vi.advanceTimersByTime(50); });
		expect(onChange).toHaveBeenCalledWith('desc');
		expect(onClosing).toHaveBeenCalledOnce();
		expect(onClosed).toHaveBeenCalledOnce();
		expect(window.document.activeElement).toBe(anchor);
	});

	it('renders PakkiTooltip flip and PakkiUserPopup visibility & actions', () => {
		const tooltipClosed = vi.fn();
		mount(createElement(PakkiTooltip, {
			showing: true,
			x: 100,
			y: 20,
			text: 'Tip popup',
			onClosed: tooltipClosed,
		}));
		expect(window.document.body.textContent).toContain('Tip popup');

		const anchor = window.document.createElement('button');
		window.document.body.appendChild(anchor);
		const onFollow = vi.fn();
		const onRetry = vi.fn();
		mount(createElement(PakkiUserPopup, {
			showing: true,
			source: anchor,
			viewer: { id: 'me' },
			user: {
				id: 'u2',
				username: 'bob',
				name: 'Bob',
				notesCount: 12,
				followingCount: 34,
				followersCount: 56,
				followingVisibility: 'private',
				isFollowed: true,
				isFollowing: false,
			},
			onToggleFollow: onFollow,
		}));
		expect(window.document.body.textContent).toContain('Bob');
		expect(window.document.body.textContent).toContain('Follows you');
		expect(window.document.body.textContent).toContain('-');
		const followBtn = window.document.querySelector('button[aria-label="Follow"]') as HTMLButtonElement;
		act(() => {
			followBtn.click();
		});
		expect(onFollow).toHaveBeenCalledTimes(1);

		mount(createElement(PakkiUserPopup, {
			showing: true,
			source: anchor,
			error: true,
			onRetry,
		}));
		const retryBtn = Array.from(window.document.querySelectorAll('button')).find((b) => b.textContent?.includes('Retry'))!;
		act(() => {
			retryBtn.click();
		});
		expect(onRetry).toHaveBeenCalledTimes(1);
	});

	it('navigates PakkiMediaLightbox slides, reveals sensitive media, isolates submenu Escape, and renders banners & toasts', () => {
		vi.useFakeTimers();
		const pushStateSpy = vi.spyOn(window.history, 'pushState');
		const lbClosed = vi.fn();
		mount(createElement(PakkiMediaLightbox, {
			syncHistory: true,
			contents: [
				{ id: 'm1', type: 'image', url: '/a.png', filename: 'first.png', isSensitive: true, width: 800, height: 600 },
				{ id: 'm2', type: 'image', url: '/b.png', filename: 'second.png', width: 640, height: 480 },
			],
			highlightSensitiveMedia: true,
			onClosed: lbClosed,
		}));
		expect(pushStateSpy).toHaveBeenCalledTimes(1);

		expect(window.document.body.textContent).toContain('Sensitive');
		const hiddenCover = window.document.querySelector('[data-gallery-click-action="hidden"]') as HTMLElement;
		act(() => {
			hiddenCover.click();
		});
		expect(window.document.querySelector('[data-gallery-click-action="hidden"]')).toBeNull();

		const menuBtn = window.document.querySelector('[data-testid="lightbox-menu-button"]') as HTMLButtonElement;
		act(() => {
			menuBtn.click();
		});
		expect(window.document.body.textContent).toContain('Pixelated zoom');

		// Pressing Escape closes the open popup menu without closing the lightbox
		act(() => {
			const topMenu = window.document.querySelector('[role="menu"] > div') as HTMLElement;
			topMenu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(lbClosed).not.toHaveBeenCalled();

		act(() => {
			window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		});
		expect(window.document.body.textContent).toContain('second.png');
		expect(pushStateSpy).toHaveBeenCalledTimes(1);

		act(() => {
			window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(lbClosed).toHaveBeenCalledTimes(1);

		const toastClosed = vi.fn();
		mount(createElement(PakkiToast, { message: 'Saved OK', durationMs: 4000, onClosed: toastClosed }));
		expect(window.document.body.textContent).toContain('Saved OK');
		act(() => {
			vi.advanceTimersByTime(4010);
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(toastClosed).toHaveBeenCalledTimes(1);

		mount(createElement(PakkiNotificationToastStack, {
			items: [{ id: 'n1', title: 'Alert', body: 'New reply' }],
			position: 'leftBottom',
		}));
		mount(createElement(PakkiStreamDisconnectToast, { showing: true, onReload: vi.fn(), onDismiss: vi.fn() }));
		mount(createElement(PakkiTopBanners, {
			reloadSuggestion: { showing: true, onReload: vi.fn(), onSkip: vi.fn() },
			preferenceRestore: { showing: true, onRestore: vi.fn(), onSkip: vi.fn() },
			themePreview: { showing: true, onRestore: vi.fn(), onOpenSettings: vi.fn() },
			announcements: { items: [{ id: 'a1', title: 'Notice', text: 'System online', icon: 'info', display: 'banner' }] },
		}));
		expect(window.document.body.textContent).toContain('Reload required to apply settings');
		expect(window.document.body.textContent).toContain('Backup found');
		expect(window.document.body.textContent).toContain('Previewing theme');
		expect(window.document.body.textContent).toContain('System online');

		mount(createElement(PakkiAnnouncementDialog, {
			announcement: { id: 'a2', title: 'Important', text: 'Read carefully', icon: 'warning' },
			onConfirmRead: async () => true,
		}));
		expect(window.document.body.textContent).toContain('Read carefully');
		expect(window.document.body.querySelector('[role="dialog"] [data-pakki-system-icon="warn"]')).not.toBeNull();
	});

	it('drives imperative PakkiOverlayHost helpers for confirm, inputText, select, actions, waiting, success, toast, and popupMenu', async () => {
		vi.useFakeTimers();
		mount(createElement(PakkiOverlayHost));

		let confirmP!: Promise<{ canceled: boolean }>;
		act(() => {
			confirmP = pakkiConfirm({ type: 'question', text: 'Delete item?' });
		});
		expect(window.document.body.textContent).toContain('Delete item?');
		act(() => {
			(window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await expect(confirmP).resolves.toEqual({ canceled: false });

		let inputP!: Promise<{ canceled: boolean; result?: string | null }>;
		act(() => {
			inputP = pakkiInputText({ title: 'Rename', default: 'alpha' });
		});
		act(() => {
			(window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await expect(inputP).resolves.toEqual({ canceled: false, result: 'alpha' });

		let selP!: Promise<{ canceled: boolean; result?: string | number | null }>;
		act(() => {
			selP = pakkiSelectDialog({
				title: 'Pick mode',
				items: [{ value: 'fast', label: 'Fast' }, { value: 'safe', label: 'Safe' }],
				default: 'safe',
			});
		});
		act(() => {
			(window.document.querySelector('[data-testid="modal-dialog-ok"]') as HTMLButtonElement).click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await expect(selP).resolves.toEqual({ canceled: false, result: 'safe' });

		let actP!: Promise<{ canceled: boolean; result?: string }>;
		act(() => {
			actP = pakkiActions({
				title: 'Choose',
				actions: [{ value: 'publish', text: 'Publish', primary: true }],
			});
		});
		act(() => {
			const btn = Array.from(window.document.querySelectorAll('button')).find((b) => b.textContent === 'Publish')!;
			btn.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await expect(actP).resolves.toEqual({ canceled: false, result: 'publish' });

		let doneWait!: (doneOptions?: { success?: boolean }) => void;
		act(() => {
			doneWait = pakkiWaiting({ text: 'Uploading' });
		});
		expect(window.document.body.getAttribute('inert')).toBe('true');
		act(() => {
			doneWait({ success: true });
		});
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.body.hasAttribute('inert')).toBe(false);

		let sucP!: Promise<void>;
		act(() => {
			sucP = pakkiSuccess();
		});
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await expect(sucP).resolves.toBeUndefined();

		act(() => {
			pakkiToast('Quick toast');
		});
		expect(window.document.body.textContent).toContain('Quick toast');
		act(() => {
			vi.advanceTimersByTime(4010);
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.body.textContent).not.toContain('Quick toast');

		const anchor = window.document.createElement('button');
		window.document.body.appendChild(anchor);
		let menuP!: Promise<void>;
		act(() => {
			menuP = pakkiPopupMenu([{ text: 'Item A', action: vi.fn() }], anchor);
		});
		act(() => {
			const itemBtn = Array.from(window.document.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent?.includes('Item A')) as HTMLButtonElement;
			itemBtn.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		await expect(menuP).resolves.toBeUndefined();

		const drawerSubmenuClose = vi.fn();
		mount(createElement(PakkiPopupMenu, {
			items: [{ type: 'parent', text: 'DrawerSub', children: [{ text: 'Leaf', action: vi.fn() }] }],
			isSmartphone: true,
			isTouchUsing: true,
			onClosed: drawerSubmenuClose,
		}));
		const subBtn = Array.from(window.document.querySelectorAll('[role="menuitem"]')).find((b) => b.textContent?.includes('DrawerSub')) as HTMLButtonElement;
		act(() => {
			subBtn.click();
		});
		expect(window.document.body.textContent).toContain('Leaf');
	});

	it('reference-counts inert across overlapping pakkiWaiting calls and scopes inert to #misskey_app when present', () => {
		vi.useFakeTimers();
		mount(createElement(PakkiOverlayHost));

		let doneFirst!: () => void;
		let doneSecond!: () => void;
		act(() => {
			doneFirst = pakkiWaiting({ text: 'First' });
			doneSecond = pakkiWaiting({ text: 'Second' });
		});
		expect(window.document.body.getAttribute('inert')).toBe('true');

		act(() => {
			doneFirst();
			doneFirst();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.body.getAttribute('inert')).toBe('true');

		act(() => {
			doneSecond();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(window.document.body.hasAttribute('inert')).toBe(false);

		const appRoot = window.document.createElement('div');
		appRoot.id = 'misskey_app';
		window.document.body.appendChild(appRoot);

		let doneScoped!: () => void;
		act(() => {
			doneScoped = pakkiWaiting({ text: 'Scoped' });
		});
		expect(appRoot.inert).toBe(true);
		expect(appRoot.hasAttribute('inert')).toBe(true);
		expect(window.document.body.hasAttribute('inert')).toBe(false);

		act(() => {
			doneScoped();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(appRoot.hasAttribute('inert')).toBe(false);
	});

	it('schedulePakkiEnterFrame waits two rAF frames and cancels pending frames cleanly', () => {
		const queue: Array<{ id: number; cb: FrameRequestCallback }> = [];
		let nextId = 1;
		const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			const id = nextId++;
			queue.push({ id, cb });
			return id;
		});
		const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
			const idx = queue.findIndex((item) => item.id === id);
			if (idx >= 0) queue.splice(idx, 1);
		});

		const onEnter = vi.fn();
		schedulePakkiEnterFrame(onEnter);
		expect(onEnter).not.toHaveBeenCalled();
		expect(queue).toHaveLength(1);

		queue.shift()!.cb(16);
		expect(onEnter).not.toHaveBeenCalled();
		expect(queue).toHaveLength(1);

		queue.shift()!.cb(32);
		expect(onEnter).toHaveBeenCalledTimes(1);

		const canceledBeforeFrame1 = vi.fn();
		const cancel1 = schedulePakkiEnterFrame(canceledBeforeFrame1);
		expect(queue).toHaveLength(1);
		cancel1();
		expect(cancelSpy).toHaveBeenCalledTimes(1);
		expect(queue).toHaveLength(0);
		expect(canceledBeforeFrame1).not.toHaveBeenCalled();

		const canceledAfterFrame1 = vi.fn();
		const cancel2 = schedulePakkiEnterFrame(canceledAfterFrame1);
		queue.shift()!.cb(48);
		expect(queue).toHaveLength(1);
		const secondFrameId = queue[0]!.id;
		cancel2();
		expect(cancelSpy).toHaveBeenLastCalledWith(secondFrameId);
		expect(canceledAfterFrame1).not.toHaveBeenCalled();

		rafSpy.mockRestore();
		cancelSpy.mockRestore();
	});

	it('keeps PakkiTooltip idle without polling rAF loop and coalesces scroll reposition requests', () => {
		vi.useFakeTimers();
		const queue: Array<{ id: number; cb: FrameRequestCallback }> = [];
		let nextId = 1;
		const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			const id = nextId++;
			queue.push({ id, cb });
			return id;
		});
		const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
			const idx = queue.findIndex((item) => item.id === id);
			if (idx >= 0) queue.splice(idx, 1);
		});

		const anchor = window.document.createElement('button');
		window.document.body.appendChild(anchor);
		const rectSpy = vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
			left: 20,
			top: 80,
			width: 40,
			height: 20,
			right: 60,
			bottom: 100,
			x: 20,
			y: 80,
			toJSON: () => ({}),
		} as DOMRect);

		mount(createElement(PakkiTooltip, {
			showing: true,
			anchorElement: anchor,
			text: 'Tip text',
			portal: false,
		}));

		expect(rafSpy).not.toHaveBeenCalled();
		act(() => {
			vi.advanceTimersByTime(500);
		});
		expect(rafSpy).not.toHaveBeenCalled();

		const rectCallsBeforeScroll = rectSpy.mock.calls.length;
		act(() => {
			window.dispatchEvent(new Event('scroll'));
			window.dispatchEvent(new Event('scroll'));
		});
		expect(rafSpy).toHaveBeenCalledTimes(1);

		act(() => {
			queue.shift()!.cb(16);
		});
		expect(rectSpy.mock.calls.length).toBeGreaterThan(rectCallsBeforeScroll);
		expect(rafSpy).toHaveBeenCalledTimes(1);

		rafSpy.mockRestore();
		cancelSpy.mockRestore();
	});

	it('releases #misskey_app inert and disposes overlay when pakkiWaiting is closed before PakkiModal commits', async () => {
		const appRoot = window.document.createElement('div');
		appRoot.id = 'misskey_app';
		window.document.body.appendChild(appRoot);
		mount(createElement(PakkiOverlayHost));

		// Case 1: synchronous close within the same act tick before useEffect runs
		act(() => {
			const doneSync = pakkiWaiting({ text: 'Sync close' });
			doneSync();
		});
		expect(appRoot.hasAttribute('inert')).toBe(false);
		expect(window.document.querySelectorAll('[role="dialog"]')).toHaveLength(0);

		// Case 2: microtask close before passive effect commits
		vi.useFakeTimers();
		let doneMicrotask!: () => void;
		await act(async () => {
			doneMicrotask = pakkiWaiting({ text: 'Microtask close' });
			expect(appRoot.getAttribute('inert')).toBe('true');
			await Promise.resolve().then(() => {
				doneMicrotask();
			});
		});
		act(() => {
			vi.advanceTimersByTime(50);
		});
		expect(appRoot.hasAttribute('inert')).toBe(false);
		expect(window.document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
	});

	it('preserves #misskey_app inert held by pakkiWaiting and preexisting external inert across sibling PakkiModal lifecycles', () => {
		vi.useFakeTimers();
		const appRoot = window.document.createElement('div');
		appRoot.id = 'misskey_app';
		window.document.body.appendChild(appRoot);
		mount(createElement(PakkiOverlayHost));

		let doneWait!: () => void;
		act(() => {
			doneWait = pakkiWaiting({ text: 'Waiting' });
		});
		expect(appRoot.getAttribute('inert')).toBe('true');

		const modalRef = createRef<PakkiModalHandle>();
		mount(createElement(PakkiModal, {
			ref: modalRef,
			preferType: 'dialog',
			zPriority: 'low',
		}, createElement('span', null, 'Sibling dialog')));

		act(() => {
			modalRef.current?.close();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(appRoot.hasAttribute('inert')).toBe(true);

		act(() => {
			doneWait();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(appRoot.hasAttribute('inert')).toBe(false);

		// Preexisting external inert must survive modal open & close
		appRoot.setAttribute('inert', 'true');
		const modalRef2 = createRef<PakkiModalHandle>();
		mount(createElement(PakkiModal, {
			ref: modalRef2,
			preferType: 'dialog',
			zPriority: 'low',
		}, createElement('span', null, 'Other modal')));

		act(() => {
			modalRef2.current?.close();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(appRoot.hasAttribute('inert')).toBe(true);
	});

	it('disposes early-settled pakkiPromiseDialog entries cleanly without leaking dialogs', async () => {
		mount(createElement(PakkiOverlayHost));
		const onSuccess = vi.fn();
		const onFailure = vi.fn();

		let okP!: Promise<string>;
		let errP!: Promise<never>;
		await act(async () => {
			okP = pakkiPromiseDialog(Promise.resolve('done'), 'Fast', onSuccess);
			errP = pakkiPromiseDialog(Promise.reject(new Error('boom')), 'Fail', undefined, onFailure);
			await Promise.resolve();
			await Promise.resolve();
		});

		await expect(okP).resolves.toBe('done');
		await expect(errP).rejects.toThrow('boom');
		expect(onSuccess).toHaveBeenCalledWith('done');
		expect(onFailure).toHaveBeenCalledTimes(1);
		expect(window.document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
	});

	it('preserves lazy overlay component identity across sibling overlay mounts and forwards load errors', async () => {
		mount(createElement(PakkiOverlayHost));
		let mounts = 0;

		function DraftDialog({ label }: { label: string }) {
			const [text, setText] = useState('');
			useEffect(() => {
				mounts += 1;
			}, []);
			return createElement('input', {
				'data-testid': 'lazy-draft-input',
				'aria-label': label,
				value: text,
				onChange: (ev) => setText((ev.target as HTMLInputElement).value),
			});
		}

		let firstHandle!: { dispose: () => void };
		await act(async () => {
			firstHandle = mountPakkiOverlay(() => renderLazyPakkiOverlay(
				'test-lazy-draft-overlay',
				async () => DraftDialog,
				{ label: 'Draft' },
			));
			await Promise.resolve();
			await Promise.resolve();
		});

		const inputBefore = window.document.querySelector('[data-testid="lazy-draft-input"]') as HTMLInputElement;
		expect(inputBefore).not.toBeNull();
		expect(mounts).toBe(1);
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
			setter?.call(inputBefore, 'unsaved text');
			inputBefore.dispatchEvent(new Event('input', { bubbles: true }));
		});
		expect(inputBefore.value).toBe('unsaved text');

		let secondHandle!: { dispose: () => void };
		act(() => {
			secondHandle = mountPakkiOverlay(() => createElement('div', { 'data-testid': 'sibling-overlay' }, 'Sibling'));
		});

		const inputAfter = window.document.querySelector('[data-testid="lazy-draft-input"]') as HTMLInputElement;
		expect(inputAfter).toBe(inputBefore);
		expect(inputAfter.value).toBe('unsaved text');
		expect(mounts).toBe(1);

		act(() => {
			secondHandle.dispose();
			firstHandle.dispose();
		});

		const onLoadError = vi.fn();
		await act(async () => {
			mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
				'test-lazy-failing-overlay',
				async () => {
					throw new Error('chunk failed');
				},
				{ label: 'Fail' },
				(err) => {
					onLoadError(err);
					dispose();
				},
			));
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(onLoadError).toHaveBeenCalledTimes(1);
		expect((onLoadError.mock.calls[0]?.[0] as Error).message).toBe('chunk failed');
	});

	it('drops concurrent exclusive lazy overlay actions with busyFallback, releases locks on error, and keeps delayed waiting feedback stable across host re-renders', async () => {
		mount(createElement(PakkiOverlayHost));

		// 1. Exclusive re-entrancy lock returns busyFallback without sharing caller 1's result or rejection.
		let resolveRun!: (value: string) => void;
		let rejectRun!: (reason: Error) => void;
		let calls = 0;

		const p1 = runLazyPakkiOverlayExclusive('test-exclusive-key', () => {
			calls += 1;
			return new Promise<string>((resolve, reject) => {
				resolveRun = resolve;
				rejectRun = reject;
			});
		}, 'busy');
		const p2 = runLazyPakkiOverlayExclusive('test-exclusive-key', () => {
			calls += 1;
			return Promise.resolve('should-not-run');
		}, 'busy');
		expect(calls).toBe(1);
		await expect(p2).resolves.toBe('busy');

		rejectRun(new Error('load failed'));
		await expect(p1).rejects.toThrow('load failed');

		const p3 = runLazyPakkiOverlayExclusive('test-exclusive-key', () => {
			calls += 1;
			return new Promise<string>((resolve) => {
				resolveRun = resolve;
			});
		}, 'busy');
		expect(calls).toBe(2);
		resolveRun('ok');
		await expect(p3).resolves.toBe('ok');

		// 2. Concurrent lazy overlay renders deduplicate loader and keep waiting dialog mounted even with inline loader arrows.
		vi.useFakeTimers();
		try {
			let loaderCalls = 0;
			let resolveComp!: (comp: React.ComponentType<{ label: string }>) => void;
			const slowLoader = () => {
				loaderCalls += 1;
				return new Promise<React.ComponentType<{ label: string }>>((resolve) => {
					resolveComp = resolve;
				});
			};

			function SlowModal({ label }: { label: string }) {
				return createElement('div', { 'data-testid': 'slow-lazy-modal' }, label);
			}

			let handleA!: { dispose: () => void };
			let handleB!: { dispose: () => void };
			act(() => {
				handleA = mountPakkiOverlay(() => renderLazyPakkiOverlay('test-slow-dedup-overlay', () => slowLoader(), { label: 'A' }));
				handleB = mountPakkiOverlay(() => renderLazyPakkiOverlay('test-slow-dedup-overlay', () => slowLoader(), { label: 'B' }));
			});
			expect(loaderCalls).toBe(1);

			// Before 150ms delay, no waiting spinner dialog is shown.
			act(() => {
				vi.advanceTimersByTime(100);
			});
			expect(window.document.querySelector('[role="status"]')).toBeNull();

			// After 150ms delay, waiting feedback mounts and MUST survive PakkiOverlayHost re-render with inline loader arrows.
			act(() => {
				vi.advanceTimersByTime(60);
			});
			const waitingEl = window.document.querySelector('[role="dialog"]');
			expect(waitingEl).not.toBeNull();
			act(() => {
				vi.advanceTimersByTime(160);
			});
			expect(window.document.querySelector('[role="dialog"]')).toBe(waitingEl);

			// Resolving mounts the real component and dismisses waiting feedback cleanly.
			await act(async () => {
				resolveComp(SlowModal);
				await Promise.resolve();
				await Promise.resolve();
			});
			expect(window.document.querySelectorAll('[data-testid="slow-lazy-modal"]')).toHaveLength(2);

			// withLazyPakkiLoadingFeedback clears timer on fast loads without mounting waiting dialog.
			const fastRes = await withLazyPakkiLoadingFeedback(async () => 'fast');
			expect(fastRes).toBe('fast');

			act(() => {
				handleA.dispose();
				handleB.dispose();
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it('stabilizes #misskey_app across non-compose dialog/drawer/popup keyboard pans and tracks keyboard retraction smoothly through and after close', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const viewport = Object.assign(new window.EventTarget(), { width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerWidth', 390);
		vi.stubGlobal('innerHeight', 844);

		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		window.document.body.appendChild(app);
		containers.push(app);

		// 1. Non-compose dialog with type="search" input + stacked inner overlay
		const outerModal = createRef<PakkiModalHandle>();
		const innerModal = createRef<PakkiModalHandle>();
		mount(createElement(PakkiModal, {
			ref: outerModal,
			preferType: 'dialog',
			isSmartphone: true,
			isTouchUsing: true,
		}, createElement('div', { role: 'dialog', 'aria-modal': true },
			createElement('input', { type: 'search', 'aria-label': 'Search' }))));

		const searchInput = window.document.querySelector<HTMLInputElement>('input[type="search"]')!;
		const outerRoot = searchInput.closest<HTMLElement>('[data-pakki-modal-type="dialog"]')!;
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('');

		// Focusing input[type="search"] triggers early WebKit fixed-root shift watch before resize arrives
		act(() => {
			searchInput.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
		});
		const rootBounds = vi.spyOn(outerRoot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -36, 390, 844));
		act(() => { vi.advanceTimersToNextFrame(); });
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 36px');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		expect(outerRoot.style.getPropertyValue('--pakki-modal-vp-top')).toBe('36px');
		rootBounds.mockRestore();

		// VisualViewport settles with keyboard open (height=464, offsetTop=52)
		act(() => {
			viewport.height = 464;
			viewport.offsetTop = 52;
			viewport.dispatchEvent(new window.Event('resize'));
			viewport.dispatchEvent(new window.Event('scroll'));
			vi.advanceTimersToNextFrame();
		});
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 52px');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		expect(outerRoot.style.getPropertyValue('--pakki-modal-vp-top')).toBe('52px');
		expect(outerRoot.style.getPropertyValue('--pakki-modal-vp-bottom')).toBe('328px');

		// Stacked inner overlay closing must NOT strip #misskey_app stabilization while outer overlay remains open
		mount(createElement(PakkiModal, {
			ref: innerModal,
			preferType: 'drawer',
			isSmartphone: false,
			zPriority: 'high',
		}, createElement('div', null, 'Drawer body')));
		const drawerRoot = window.document.querySelector<HTMLElement>('[data-pakki-modal-type="drawer"]')!;
		expect(drawerRoot.style.getPropertyValue('--pakki-modal-vp-bottom')).toBe('328px');
		act(() => {
			innerModal.current?.close();
			vi.advanceTimersByTime(300);
		});
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 52px');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');

		// Closing outer dialog while keyboard retracts mid-exit and finishes settling after modal unmount
		act(() => { outerModal.current?.close(); });
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 52px');

		// Mid-close frame: visualViewport un-pans from 52 -> 22; #misskey_app tracks live without freezing,
		// while closing modal compensates its own fixed coordinates so it does not drift down on screen
		act(() => {
			viewport.offsetTop = 22;
			viewport.height = 640;
			viewport.dispatchEvent(new window.Event('scroll'));
			viewport.dispatchEvent(new window.Event('resize'));
			vi.advanceTimersToNextFrame();
		});
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 22px');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		expect(outerRoot.style.getPropertyValue('--pakki-modal-close-pan')).toBe('0 -30px');

		// Modal finishes unmounting at 200ms while keyboard still has 10px pan remaining
		act(() => {
			viewport.offsetTop = 10;
			viewport.height = 760;
			viewport.dispatchEvent(new window.Event('scroll'));
			vi.advanceTimersByTime(210);
		});
		expect(outerRoot.isConnected).toBe(false);
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 10px');

		// Keyboard finishes retracting to rest (offsetTop=0, height=844): backdrop vars clear cleanly with 0 snap
		act(() => {
			viewport.offsetTop = 0;
			viewport.height = 844;
			viewport.dispatchEvent(new window.Event('resize'));
			viewport.dispatchEvent(new window.Event('scroll'));
			vi.advanceTimersToNextFrame();
		});
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('');
	});

	it('intercepts touch-WebKit first tap on overlay search inputs with preventScroll and pre-pins #misskey_app before keyboard frame 0', () => {
		vi.useFakeTimers();
		vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
		vi.spyOn(window.CSS, 'supports').mockReturnValue(true);
		const viewport = Object.assign(new window.EventTarget(), { width: 390, height: 844, offsetTop: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerHeight', 844);

		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		window.document.body.appendChild(app);

		mount(createElement(PakkiModal, {
			preferType: 'drawer',
			isSmartphone: true,
			isTouchUsing: true,
		}, createElement('div', null,
			createElement('input', { type: 'search', 'aria-label': 'Search emoji' }))));

		const input = window.document.querySelector<HTMLInputElement>('input[type="search"]')!;
		vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 520, 358, 36));
		const focusSpy = vi.spyOn(input, 'focus');

		const dispatchTouch = (type: string, x: number, y = 538) => {
			const ev = new window.Event(type, { bubbles: true, cancelable: true });
			const point = { clientX: x, clientY: y };
			Object.assign(ev, { touches: type === 'touchend' ? [] : [point], changedTouches: [point] });
			input.dispatchEvent(ev);
			return ev.defaultPrevented;
		};

		// touchstart immediately pre-pins --pakki-backdrop-height before Frame 0 of any keyboard resize
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('');
		dispatchTouch('touchstart', 120);
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');

		// touchend intercepts WebKit default tap-to-focus pan and focuses with preventScroll: true
		expect(dispatchTouch('touchend', 120)).toBe(true);
		expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

		// Synchronous visualViewport scroll flush commits --pakki-backdrop-offset immediately without waiting for rAF
		act(() => {
			viewport.offsetTop = 48;
			viewport.height = 500;
			viewport.dispatchEvent(new window.Event('scroll'));
		});
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 48px');

		// While keyboard is already open, tapping inside the search input is NOT intercepted (preserving native caret/clear)
		focusSpy.mockClear();
		dispatchTouch('touchstart', 140);
		expect(dispatchTouch('touchend', 140)).toBe(false);
		expect(focusSpy).not.toHaveBeenCalled();

		// When keyboard closes and search has text, tapping near the trailing clear button is NOT intercepted
		act(() => {
			viewport.offsetTop = 0;
			viewport.height = 844;
			viewport.dispatchEvent(new window.Event('resize'));
			viewport.dispatchEvent(new window.Event('scroll'));
			vi.advanceTimersByTime(600);
		});
		input.value = 'cat';
		dispatchTouch('touchstart', 360);
		expect(dispatchTouch('touchend', 360)).toBe(false);
	});

	it('stabilizes #misskey_app globally for inline page inputs without any overlay open and scrolls only the internal shell', () => {
		vi.useFakeTimers();
		vi.spyOn(window.navigator, 'maxTouchPoints', 'get').mockReturnValue(5);
		vi.spyOn(window.CSS, 'supports').mockReturnValue(true);
		const viewport = Object.assign(new window.EventTarget(), {
			width: 390,
			height: 844,
			offsetTop: 0,
			offsetLeft: 0,
			pageTop: 0,
			scale: 1,
		});
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerWidth', 390);
		vi.stubGlobal('innerHeight', 844);

		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		vi.spyOn(app, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 844));
		const shell = window.document.createElement('div');
		shell.dataset.pakkiShell = 'true';
		shell.scrollTop = 100;
		app.appendChild(shell);

		const topInput = window.document.createElement('input');
		topInput.type = 'text';
		vi.spyOn(topInput, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 120, 358, 40));
		shell.appendChild(topInput);

		// Nest lowerInput inside realistic [data-pakki-react-route] > ._pageContainer > ._pageScrollable (overflow: visible)
		const reactRoute = window.document.createElement('div');
		reactRoute.dataset.pakkiReactRoute = 'true';
		const pageContainer = window.document.createElement('div');
		pageContainer.className = '_pageContainer';
		pageContainer.style.overflow = 'visible';
		const pageScrollable = window.document.createElement('div');
		pageScrollable.className = '_pageScrollable';
		pageScrollable.style.overflow = 'visible';
		const lowerInput = window.document.createElement('input');
		lowerInput.type = 'text';
		vi.spyOn(lowerInput, 'getBoundingClientRect').mockImplementation(() => {
			const scrolled = shell.scrollTop - 100;
			return new DOMRect(16, 660 - scrolled, 358, 40);
		});
		pageScrollable.appendChild(lowerInput);
		pageContainer.appendChild(pageScrollable);
		reactRoute.appendChild(pageContainer);
		shell.appendChild(reactRoute);
		window.document.body.appendChild(app);

		const stopGlobalGuard = installPakkiGlobalViewportGuard();
		const dispatchTap = (target: HTMLElement, y: number) => {
			const mkTouch = (type: string) => {
				const ev = new window.Event(type, { bubbles: true, cancelable: true });
				const pt = { clientX: 120, clientY: y };
				Object.assign(ev, { touches: type === 'touchend' ? [] : [pt], changedTouches: [pt] });
				target.dispatchEvent(ev);
				return ev.defaultPrevented;
			};
			mkTouch('touchstart');
			return mkTouch('touchend');
		};

		try {
			// Upper inline input: #misskey_app height pre-pinned, preventScroll focus used, internal shell scrollTop untouched
			const topFocusSpy = vi.spyOn(topInput, 'focus');
			expect(dispatchTap(topInput, 140)).toBe(true);
			expect(topFocusSpy).toHaveBeenCalledWith({ preventScroll: true });
			expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
			expect(shell.scrollTop).toBe(100);

			// Lower inline input: internal shell scrolls minimally so field sits above keyboard while #misskey_app stays pinned at (0, 0)
			topInput.blur();
			act(() => {
				viewport.height = 844;
				viewport.offsetTop = 0;
				viewport.dispatchEvent(new window.Event('resize'));
				vi.advanceTimersByTime(600);
			});
			const lowerFocusSpy = vi.spyOn(lowerInput, 'focus');
			expect(dispatchTap(lowerInput, 675)).toBe(true);
			expect(lowerFocusSpy).toHaveBeenCalledWith({ preventScroll: true });
			expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
			expect(Number.parseFloat(app.style.getPropertyValue('--pakki-keyboard-inset'))).toBeGreaterThan(200);
			expect(shell.scrollTop).toBeGreaterThan(250);

			// Even if the browser attempts to pan visualViewport upward, #misskey_app is counter-translated synchronously
			act(() => {
				viewport.height = 508;
				viewport.offsetTop = 36;
				viewport.pageTop = 36;
				viewport.dispatchEvent(new window.Event('scroll'));
				viewport.dispatchEvent(new window.Event('resize'));
			});
			expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 36px');
			expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
			expect(app.style.getPropertyValue('--pakki-keyboard-inset')).toBe('336px');

			// Keyboard dismisses -> all global properties clean up cleanly
			lowerInput.blur();
			act(() => {
				viewport.height = 844;
				viewport.offsetTop = 0;
				viewport.pageTop = 0;
				viewport.dispatchEvent(new window.Event('scroll'));
				viewport.dispatchEvent(new window.Event('resize'));
				vi.advanceTimersByTime(600);
			});
			expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('');
			expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('');
			expect(app.style.getPropertyValue('--pakki-keyboard-inset')).toBe('');

			// Populated text input preserves native tap caret placement (no preventDefault on touchend) while still pre-pinning backdrop
			lowerInput.value = 'existing text';
			expect(dispatchTap(lowerInput, 675)).toBe(false);
			expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		} finally {
			stopGlobalGuard();
		}
	});

	it('keeps PakkiCropperDialog OK disabled while cropper loads across img onLoad and cancels delayed re-centering on user interaction', async () => {
		vi.useFakeTimers();
		vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:crop-test');
		vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

		const imageCenter = vi.fn();
		const selectionCenter = vi.fn();
		const cropperDeferred = Promise.withResolvers<new (el: HTMLImageElement, opts?: Record<string, unknown>) => {
			getCropperImage: () => { $center: typeof imageCenter; clientWidth: number; getBoundingClientRect: () => DOMRect };
			getCropperSelection: () => { aspectRatio?: number; initialAspectRatio?: number; outlined?: boolean; $center: typeof selectionCenter; $toCanvas: () => Promise<HTMLCanvasElement>; getBoundingClientRect: () => DOMRect };
		}>();
		const onOk = vi.fn();

		mount(createElement(PakkiCropperDialog, {
			imageFile: new window.File(['img'], 'avatar.png', { type: 'image/png' }),
			aspectRatio: 1,
			loadCropper: () => cropperDeferred.promise,
			onOk,
		}));

		const findOkButton = () => Array.from(window.document.querySelectorAll('button')).find(b => b.textContent?.includes('Done')) as HTMLButtonElement;
		const img = window.document.querySelector<HTMLImageElement>('[data-pakki-cropper-dialog="true"] img')!;
		expect(findOkButton().disabled).toBe(true);
		expect(window.document.querySelector('[data-pakki-cropper-dialog="true"] .' + modalStyles.previewLoadingMask)).not.toBeNull();

		// Local blob img onLoad before loadCropper resolves must NOT hide loading mask or enable OK.
		act(() => {
			img.dispatchEvent(new window.Event('load'));
		});
		expect(findOkButton().disabled).toBe(true);
		expect(window.document.querySelector('[data-pakki-cropper-dialog="true"] .' + modalStyles.previewLoadingMask)).not.toBeNull();
		act(() => {
			findOkButton().click();
		});
		expect(onOk).not.toHaveBeenCalled();

		// Resolving loadCropper initializes cropper, runs initial center, hides loading mask, and enables OK.
		class MockCropper {
			getCropperImage() {
				return { $center: imageCenter, clientWidth: 100, getBoundingClientRect: () => new DOMRect(0, 0, 100, 100) };
			}
			getCropperSelection() {
				return {
					$center: selectionCenter,
					$toCanvas: async () => window.document.createElement('canvas'),
					getBoundingClientRect: () => new DOMRect(0, 0, 100, 100),
				};
			}
		}
		await act(async () => {
			cropperDeferred.resolve(MockCropper);
			await Promise.resolve();
		});
		expect(findOkButton().disabled).toBe(false);
		expect(window.document.querySelector('[data-pakki-cropper-dialog="true"] .' + modalStyles.previewLoadingMask)).toBeNull();
		expect(imageCenter).toHaveBeenCalledTimes(1);
		expect(selectionCenter).toHaveBeenCalledTimes(1);

		// User interacts with cropper container before 100ms -> 100ms and 450ms timers must NOT reset selection.
		const container = window.document.querySelector<HTMLElement>('[data-pakki-cropper-dialog="true"] .' + modalStyles.cropperContainer)!;
		act(() => {
			container.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
		});
		act(() => {
			vi.advanceTimersByTime(500);
		});
		expect(imageCenter).toHaveBeenCalledTimes(1);
		expect(selectionCenter).toHaveBeenCalledTimes(1);
	});

	it('cancels pending global focusin rAF when a viewport lease registers synchronously', () => {
		resetPakkiOverlayViewportForTest();
		let now = 0;
		vi.spyOn(window.performance, 'now').mockImplementation(() => now);
		let nextId = 1;
		const rafQueue = new Map<number, FrameRequestCallback>();
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			const id = nextId++;
			rafQueue.set(id, cb);
			return id;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
			rafQueue.delete(id);
		});

		const releaseGuard = installPakkiGlobalViewportGuard();
		const input = window.document.createElement('input');
		window.document.body.appendChild(input);
		const onViewport = vi.fn();
		let releaseLease = () => {};
		try {
			input.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
			expect(rafQueue.size).toBe(1);
			releaseLease = acquirePakkiOverlayViewport(window.document.body, { onViewport });
			expect(rafQueue.size).toBe(1);
			onViewport.mockClear();

			now += 16;
			const frame1 = [...rafQueue.values()];
			rafQueue.clear();
			for (const cb of frame1) cb(now);
			expect(onViewport).toHaveBeenCalledTimes(1);
			expect(rafQueue.size).toBe(1);

			now += 16;
			const frame2 = [...rafQueue.values()];
			rafQueue.clear();
			for (const cb of frame2) cb(now);
			expect(onViewport).toHaveBeenCalledTimes(2);
		} finally {
			releaseLease();
			releaseGuard();
			input.remove();
			resetPakkiOverlayViewportForTest();
		}
	});
});
