/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { setPakkiI18n, setPakkiMotionEnabledGetter } from '../src/index.js';
import { schedulePakkiEnterFrame } from '../src/core/pakki-motion.js';
import {
	PakkiAnnouncementDialog,
	PakkiContextMenu,
	PakkiDialog,
	PakkiMediaLightbox,
	PakkiMenu,
	PakkiModal,
	PakkiModalWindow,
	PakkiNotificationToastStack,
	PakkiOverlayHost,
	PakkiPopupMenu,
	PakkiStreamDisconnectToast,
	PakkiTip,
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
			vi.advanceTimersByTime(120);
		});
		act(() => {
			outerBg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		});
		expect(outerBgClick).toHaveBeenCalledTimes(1);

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

	it('renders PakkiModalWindow in desktop dialog and smartphone drawer modes', () => {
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

		const drawerHost = mount(createElement(PakkiModalWindow, {
			header: 'Mobile Drawer',
			isSmartphone: true,
		}, createElement('span', null, 'Sheet content')));
		void drawerHost;
		const modals = window.document.querySelectorAll('[data-pakki-modal-type]');
		expect(modals[modals.length - 1]?.getAttribute('data-pakki-modal-type')).toBe('drawer');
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

	it('navigates PakkiMenu via keyboard arrows, toggles switches, loads async parent submenus once, and handles drawer hiding handoff', async () => {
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
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(ctxClosed).toHaveBeenCalledTimes(1);
	});

	it('renders PakkiTip dismiss + menu, PakkiTooltip flip, and PakkiUserPopup visibility & actions', () => {
		const onTipClose = vi.fn();
		const onHideAll = vi.fn();
		const tipHost = mount(createElement(PakkiTip, {
			k: 'drive',
			onClose: onTipClose,
			onHideAll,
		}, 'Drag files here'));

		const gotItBtn = Array.from(tipHost.querySelectorAll('button')).find((b) => b.textContent?.includes('Got it'))!;
		act(() => {
			gotItBtn.click();
		});
		expect(onTipClose).toHaveBeenCalledWith('drive');

		const dotsBtn = Array.from(tipHost.querySelectorAll('button')).find((b) => !b.textContent?.includes('Got it'))!;
		act(() => {
			dotsBtn.click();
		});
		const hideAllItem = Array.from(window.document.querySelectorAll('[role="menuitem"]')).find((el) =>
			el.textContent?.includes('Hide all tips'),
		) as HTMLElement;
		expect(hideAllItem).toBeTruthy();
		act(() => {
			hideAllItem.click();
		});
		expect(onHideAll).toHaveBeenCalledTimes(1);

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

	it('hides sourceElement while PakkiMediaLightbox is open and restores it after close morph timing', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);

		const sourceImg = window.document.createElement('img');
		vi.spyOn(sourceImg, 'getBoundingClientRect').mockReturnValue({
			left: 30,
			top: 50,
			width: 160,
			height: 120,
			right: 190,
			bottom: 170,
			x: 30,
			y: 50,
			toJSON: () => ({}),
		} as DOMRect);
		window.document.body.appendChild(sourceImg);
		containers.push(sourceImg);

		const onClosedAnimated = vi.fn();
		const mounted = mount(createElement(PakkiMediaLightbox, {
			portal: false,
			syncHistory: false,
			contents: [{
				id: 'light-1',
				url: 'https://example.test/light-1.jpg',
				type: 'image',
				width: 400,
				height: 300,
				sourceElement: sourceImg,
			}],
			onClosed: onClosedAnimated,
		}));

		expect(sourceImg.style.visibility).toBe('hidden');

		const closeBtn = mounted.querySelector(`[aria-label="${createTestPakkiI18n().ts.close}"]`) as HTMLButtonElement;
		act(() => {
			closeBtn.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(onClosedAnimated).not.toHaveBeenCalled();

		act(() => {
			vi.advanceTimersByTime(220);
		});
		expect(onClosedAnimated).toHaveBeenCalledOnce();
		expect(sourceImg.style.visibility).toBe('');

		setPakkiMotionEnabledGetter(() => false);
		const onClosedStatic = vi.fn();
		const staticMount = mount(createElement(PakkiMediaLightbox, {
			portal: false,
			syncHistory: false,
			contents: [{
				id: 'light-2',
				url: 'https://example.test/light-2.jpg',
				type: 'image',
				width: 400,
				height: 300,
				sourceElement: sourceImg,
			}],
			onClosed: onClosedStatic,
		}));

		expect(sourceImg.style.visibility).toBe('hidden');
		const staticCloseBtn = staticMount.querySelector(`[aria-label="${createTestPakkiI18n().ts.close}"]`) as HTMLButtonElement;
		act(() => {
			staticCloseBtn.click();
		});
		act(() => {
			vi.advanceTimersByTime(10);
		});
		expect(onClosedStatic).toHaveBeenCalledOnce();
		expect(sourceImg.style.visibility).toBe('');
	});
});
