/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { consumeDismissPress } from '../src/ui/pakki-dismiss-press.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { computeSpringDampingRatio, setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { resolveMorphPortalHost } from '../src/mfm/morph-popover-portal.js';
import { clearPakkiOverlaysForTest } from '../src/overlays/PakkiOverlayHost.js';
import { resetPakkiOverlayViewportForTest } from '../src/overlays/compose-viewport.js';
import * as drawerUtils from '../src/note/pakki-note-drawer-utils.js';
import {
	PAKKI_NOTE_DRAWER_SPRINGS,
	PakkiNote,
	PakkiNoteActionDrawer,
	PakkiNoteProvider,
	applyPakkiStickyCompensations,
	calibratePakkiSnapshotStickyOffsets,
	canTriggerPakkiNoteContextMenu,
	canTriggerPakkiNoteLongPress,
	computePakkiNoteDrawerFrame,
	computePakkiNoteDrawerLayout,
	isPointOnSelectableText,
	preparePakkiNoteCardSnapshot,
} from '../src/note/index.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiMenuItem, PakkiMenuItemInput } from '../src/overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const containers: HTMLElement[] = [];

function mount(node: ReturnType<typeof createElement>): HTMLDivElement {
	const host = window.document.createElement('div');
	window.document.body.appendChild(host);
	containers.push(host);
	const root = createRoot(host);
	roots.push(root);
	act(() => {
		root.render(node);
	});
	return host;
}

function mockTextRects(rects: Record<string, DOMRect[]>) {
	vi.spyOn(window.Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
		return (rects[this.toString()] ?? []) as unknown as DOMRectList;
	});
}

describe('pakki note action drawer & gesture logic', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => false);
		window.document.body.setAttribute('data-ui', 'pakki');
		window.getSelection?.()?.removeAllRanges();
	});

	afterEach(() => {
		while (roots.length > 0) {
			const root = roots.pop();
			if (root) {
				act(() => {
					root.unmount();
				});
			}
		}
		while (containers.length > 0) {
			containers.pop()?.remove();
		}
		clearPakkiOverlaysForTest();
		resetPakkiOverlayViewportForTest();
		window.getSelection?.()?.removeAllRanges();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('filters touch long-press and desktop contextmenu targets accurately', () => {
		const card = window.document.createElement('div');
		const blankP = window.document.createElement('p');
		const textNode = window.document.createTextNode('Selectable body text');
		blankP.appendChild(textNode);
		const link = window.document.createElement('a');
		link.href = '/notes/1';
		const button = window.document.createElement('button');
		const img = window.document.createElement('img');
		const input = window.document.createElement('input');
		card.append(blankP, link, button, img, input);
		window.document.body.appendChild(card);
		containers.push(card);

		const origGetClientRects = window.Range.prototype.getClientRects;
		window.Range.prototype.getClientRects = (() => [
			{ left: 20, top: 30, right: 140, bottom: 50, width: 120, height: 20 },
		] as unknown as DOMRectList);

		try {
			expect(canTriggerPakkiNoteLongPress(blankP, 220, 40)).toBe(true);
			expect(canTriggerPakkiNoteLongPress(blankP, 60, 40)).toBe(false);
			expect(canTriggerPakkiNoteLongPress(link, 220, 40)).toBe(false);
			expect(canTriggerPakkiNoteLongPress(button, 220, 40)).toBe(false);
			expect(canTriggerPakkiNoteLongPress(img, 220, 40)).toBe(false);
			expect(canTriggerPakkiNoteLongPress(input, 220, 40)).toBe(false);

			expect(canTriggerPakkiNoteContextMenu(blankP)).toBe(true);
			expect(canTriggerPakkiNoteContextMenu(link)).toBe(false);
			expect(canTriggerPakkiNoteContextMenu(button)).toBe(false);
			expect(canTriggerPakkiNoteContextMenu(img)).toBe(false);
			expect(canTriggerPakkiNoteContextMenu(input)).toBe(false);

			const spySel = vi.spyOn(window, 'getSelection').mockReturnValue({
				toString: () => 'copied snippet',
			} as unknown as Selection);
			expect(canTriggerPakkiNoteContextMenu(blankP)).toBe(false);
			expect(canTriggerPakkiNoteLongPress(blankP, 220, 40)).toBe(false);
			spySel.mockRestore();
		} finally {
			window.Range.prototype.getClientRects = origGetClientRects;
		}
	});

	it('computes lifted card geometry and caps drawer height cleanly for normal and tall notes', () => {
		const normal = computePakkiNoteDrawerLayout({
			originRect: { left: 20, top: 240, width: 520, height: 180 },
			viewportWidth: 1024,
			viewportHeight: 800,
			measuredDrawerHeight: 280,
		});
		expect(normal.cardDeltaY).toBe(0);
		expect(normal.cardClipped).toBe(false);
		expect(normal.maxDrawerHeight).toBeLessThanOrEqual(340);
		expect(normal.maxDrawerHeight).toBeLessThanOrEqual(Math.round(800 * 0.44));
		expect(normal.drawerTop + normal.effectiveDrawerHeight).toBeLessThanOrEqual(800);

		const tall = computePakkiNoteDrawerLayout({
			originRect: { left: 8, top: 80, width: 374, height: 700 },
			viewportWidth: 390,
			viewportHeight: 844,
			measuredDrawerHeight: 500,
		});
		expect(tall.cardClipped).toBe(true);
		expect(tall.maxDrawerHeight).toBeLessThanOrEqual(340);
		expect(tall.effectiveDrawerHeight).toBeLessThanOrEqual(tall.maxDrawerHeight);
		expect(tall.drawerTop + tall.effectiveDrawerHeight).toBeLessThanOrEqual(844);
	});

	it('keeps an edge-to-edge mobile note at its original text width and insets both edges evenly', () => {
		const layout = computePakkiNoteDrawerLayout({
			originRect: { left: 0, top: 96, width: 390, height: 220 },
			viewportWidth: 390, viewportHeight: 844, measuredDrawerHeight: 280,
			cardCollar: { top: 14, right: 16, bottom: 14, left: 16 },
		});
		for (const progress of [0, 0.25, 0.5, 1]) {
			const frame = computePakkiNoteDrawerFrame({
				layout, cardProgress: progress, drawerProgress: progress, originRadius: 0, liftedRadius: 20, panelHeight: 280,
			});
			expect(frame.stageX + layout.collarLeft).toBe(0);
			expect(frame.stageY + layout.collarTop).toBe(96);
			expect(frame.stageX + frame.clipLeft).toBe(10 * progress);
			expect(frame.stageX + layout.stageWidth - frame.clipRight).toBe(390 - 10 * progress);
			expect(frame.stageX + layout.drawerRelLeft).toBe(layout.drawerLeft);
		}
	});

	it('unveils the menu from the pressed side without sliding labels the full panel height', () => {
		const layout = computePakkiNoteDrawerLayout({
			originRect: { left: 150, top: 400, width: 620, height: 180 },
			viewportWidth: 1280, viewportHeight: 720, measuredDrawerHeight: 310, anchorX: 740,
		});
		const sample = (progress: number, panelHeight = 310) => computePakkiNoteDrawerFrame({
			layout, cardProgress: progress, drawerProgress: progress, originRadius: 0, liftedRadius: 20, panelHeight,
		});
		const start = sample(0);
		const early = sample(0.2);
		const end = sample(1);
		expect(start.drawerOpacity).toBe(0);
		expect(start.drawerReveal).toBe(0);
		expect(early.drawerReveal).toBeGreaterThan(0);
		expect(early.drawerReveal).toBeLessThan(1);
		expect(early.drawerClipLeft).toBeGreaterThan(early.drawerClipRight);
		expect(early.drawerSlideY).toBeGreaterThanOrEqual(-8);
		expect(early.drawerSlideY).toBe(sample(0.2, 145).drawerSlideY);
		expect(end.drawerSlideY).toBe(0);
		expect(end.drawerReveal).toBe(1);
		expect(end.drawerClipLeft + end.drawerClipRight).toBe(0);
		expect(end.stageY + end.curVisualCardBottomRel + 310).toBeLessThanOrEqual(720);
	});

	it('consumes only the original press even if the next tap arrives immediately', () => {
		vi.useFakeTimers();
		const target = window.document.createElement('button');
		window.document.body.append(target);
		containers.push(target);
		const fire = (type: string, pointerId: number) => target.dispatchEvent(Object.assign(
			new window.MouseEvent(type, { bubbles: true, cancelable: true }), { pointerId },
		));
		consumeDismissPress({ pointerId: 7 });
		vi.advanceTimersByTime(1500);
		expect(fire('pointerup', 7)).toBe(false);
		expect(fire('click', 8)).toBe(true);
		expect(fire('click', 7)).toBe(false);
		expect(fire('click', 7)).toBe(true);
		for (const interrupt of ['pointerdown', 'pointercancel', 'keydown']) {
			consumeDismissPress({ pointerId: 7 });
			expect(fire(interrupt, 7)).toBe(true);
			expect(fire('click', 7)).toBe(true);
		}
	});

	it('applies both spring positions once per display frame even when closing mid-lift', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		const pending = new Map<number, FrameRequestCallback>();
		let id = 0;
		let now = 100;
		vi.spyOn(window.performance, 'now').mockImplementation(() => now);
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
			pending.set(++id, cb);
			return id;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((key) => {
			pending.delete(key);
		});
		const frame = () => {
			const callbacks = [...pending.values()];
			pending.clear();
			now += 1000 / 120;
			for (const cb of callbacks) cb(now);
		};

		const origin = window.document.createElement('div');
		vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 220, 480, 160));
		window.document.body.appendChild(origin);
		containers.push(origin);
		const onClose = vi.fn();
		const host = mount(createElement(PakkiNoteActionDrawer, {
			originEl: origin, items: [], onClose, renderPortal: false,
		}));
		const slide = host.querySelector<HTMLElement>('[data-pakki-drawer-slide]');
		const clip = host.querySelector<HTMLElement>('[data-pakki-drawer-card-clip]');
		if (!slide || !clip) throw new Error('Expected both the drawer and the lifted card');
		const initialSlide = slide.style.transform;
		const initialClip = clip.style.clipPath;
		const writes = vi.spyOn(drawerUtils, 'applyPakkiNoteDrawerFrameDom');
		act(() => { frame(); frame(); });
		expect(writes).toHaveBeenCalledTimes(2);
		expect(slide.style.transform).not.toBe(initialSlide);
		expect(slide.style.opacity).toBe('');
		const opacity = writes.mock.lastCall![1].drawerOpacity;
		const layers = host.querySelectorAll<HTMLElement>('[data-pakki-drawer-panel], [data-pakki-drawer-surface]');
		expect(layers).toHaveLength(2);
		for (const el of layers) {
			expect(Number(el.style.opacity)).toBeCloseTo(opacity, 3);
		}
		expect(clip.style.clipPath).not.toBe(initialClip);
		act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
		act(() => { frame(); });
		expect(writes).toHaveBeenCalledTimes(3);
		act(() => {
			for (let i = 0; i < 100 && pending.size; i++) frame();
		});
		expect(pending.size).toBe(0);
		expect(onClose).toHaveBeenCalledOnce();
		expect(origin.style.opacity).toBe('');
	});

	it('lifts cloned card without duplicate ids, drills into submenus, blocks backdrop bleed, and restores origin visibility', () => {
		vi.useFakeTimers();

		const underlyingBtn = window.document.createElement('button');
		underlyingBtn.textContent = 'Other timeline note';
		const underlyingClick = vi.fn();
		underlyingBtn.addEventListener('click', underlyingClick);

		const originCard = window.document.createElement('div');
		originCard.id = 'orig-card';
		originCard.textContent = 'Picked up note body';
		vi.spyOn(originCard, 'getBoundingClientRect').mockReturnValue({
			left: 20,
			top: 220,
			width: 480,
			height: 160,
			right: 500,
			bottom: 380,
			x: 20,
			y: 220,
			toJSON: () => ({}),
		} as DOMRect);

		window.document.body.append(underlyingBtn, originCard);
		containers.push(underlyingBtn, originCard);

		const onClose = vi.fn();
		const items: PakkiMenuItemInput[] = [
			{
				type: 'parent',
				text: 'Clip',
				children: [{ text: 'Favorites', action: vi.fn() }],
			},
			{ text: 'Copy link', action: vi.fn() },
		];

		mount(createElement(PakkiNoteActionDrawer, {
			originEl: originCard,
			items,
			onClose,
			renderPortal: false,
		}));

		expect(originCard.style.opacity).toBe('0');
		expect(originCard.style.pointerEvents).toBe('none');

		const floatingCard = window.document.body.querySelector('[data-pakki-drawer-floating-card="true"]')!;
		expect(floatingCard).not.toBeNull();
		expect(floatingCard.querySelector('#orig-card')).toBeNull();

		const drawerPanel = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-panel="true"]')!;
		expect(drawerPanel).not.toBeNull();
		expect(Number.parseInt(drawerPanel.style.maxHeight, 10)).toBeLessThanOrEqual(340);

		const clipBtn = Array.from(drawerPanel.querySelectorAll('button')).find((b) => b.textContent?.includes('Clip'))!;
		act(() => {
			clipBtn.click();
		});
		expect(drawerPanel.textContent).toContain('Favorites');

		const backBtn = drawerPanel.querySelector('button')!;
		act(() => {
			backBtn.click();
		});
		expect(drawerPanel.textContent).toContain('Copy link');

		const backdrop = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-backdrop="true"]')!;
		act(() => {
			backdrop.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
		});

		underlyingBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(underlyingClick).not.toHaveBeenCalled();

		act(() => {
			vi.advanceTimersByTime(420);
		});
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(originCard.style.opacity).toBe('');
		expect(originCard.style.pointerEvents).toBe('');
	});

	it('extends touch holds 24px inside each edge without covering body text, live selections or form fields', () => {
		const card = window.document.createElement('article');
		vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 40, 360, 180));
		const button = card.appendChild(window.document.createElement('button'));
		const image = card.appendChild(window.document.createElement('img'));
		const link = card.appendChild(window.document.createElement('a'));
		link.href = '/@alice';
		const body = card.appendChild(window.document.createElement('span'));
		body.className = '_selectable';
		body.textContent = 'last word';
		const input = card.appendChild(window.document.createElement('input'));
		vi.spyOn(window.Range.prototype, 'getClientRects').mockReturnValue([
			new DOMRect(300, 120, 52, 20),
		] as unknown as DOMRectList);
		for (const [x, y] of [[34, 130], [346, 130], [180, 64], [180, 196]]) {
			for (const target of [button, image, link]) {
				expect(canTriggerPakkiNoteLongPress(target, x, y, card)).toBe(true);
			}
		}
		expect(canTriggerPakkiNoteLongPress(body, 350, 130, card)).toBe(false);
		expect(canTriggerPakkiNoteLongPress(input, 350, 130, card)).toBe(false);
		expect(canTriggerPakkiNoteLongPress(button, 345, 130, card)).toBe(false);
		expect(canTriggerPakkiNoteLongPress(button, 371, 130, card)).toBe(false);
		button.dataset.noNoteMenu = 'true';
		expect(canTriggerPakkiNoteLongPress(button, 350, 130, card)).toBe(false);
		vi.spyOn(window.getSelection()!, 'toString').mockReturnValue('word');
		expect(canTriggerPakkiNoteLongPress(image, 350, 130, card)).toBe(false);
	});

	it.each(['right-click', 'touch hold', 'footer edge'])('opens the menu at the %s position and restores focus with reduced motion', (gesture) => {
		vi.useFakeTimers();
		const note: Misskey.entities.Note = {
			id: 'note-drawer-e2e',
			createdAt: '2026-12-01T00:00:00.000Z',
			userId: 'u1',
			user: {
				id: 'u1',
				name: 'Alice',
				username: 'alice',
				host: null,
				avatarUrl: '',
				avatarBlurhash: null,
				avatarDecorations: [],
				isBot: false,
				isCat: false,
				emojis: {},
				onlineStatus: 'online',
				badgeRoles: [],
			},
			text: 'Blank press test note',
			cw: null,
			visibility: 'public',
			localOnly: false,
			reactionAcceptance: null,
			renoteCount: 0,
			repliesCount: 0,
			reactions: {},
			reactionCount: 0,
			reactionEmojis: {},
			fileIds: [],
			files: [],
			replyId: null,
			renoteId: null,
			emojis: {},
		};

		const onReply = vi.fn();
		const host = mount(
			createElement(
				PakkiMfmProvider,
				{ value: { localHost: 'example.com', localUrl: 'https://example.com' } },
				createElement(
					PakkiNoteProvider,
					{ value: { localHost: 'example.com', onReply } },
					createElement(PakkiNote, { note, mock: false }),
				),
			),
		);

		const article = host.querySelector('article');
		const origin = article?.parentElement;
		if (!article || !origin) throw new Error('Expected a note');
		vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 120, 390, 150));
		const reply = origin.querySelector<HTMLButtonElement>('footer button')!;
		origin.focus();
		if (gesture === 'right-click') {
			act(() => {
				article.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 42 }));
			});
		} else if (gesture === 'footer edge') {
			const touch = (type: string, clientX = 100, clientY = 250) => {
				reply.dispatchEvent(new window.PointerEvent(type, {
					bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 1, clientX, clientY,
				}));
			};
			act(() => {
				touch('pointerdown');
				vi.advanceTimersByTime(70);
				touch('pointerup');
				reply.click();
			});
			expect(onReply).toHaveBeenCalledOnce();
			for (const cancel of [() => touch('pointermove', 126), () => touch('pointermove', 100, 210), () => touch('pointercancel'), () => window.dispatchEvent(new Event('scroll'))]) {
				act(() => {
					touch('pointerdown');
					expect(origin.dataset.pakkiSuppressSelect).toBe('true');
					expect(window.document.documentElement.dataset.pakkiSuppressSelect).toBeUndefined();
					cancel();
					vi.advanceTimersByTime(400);
				});
				expect(origin.dataset.pakkiSuppressSelect).toBeUndefined();
				expect(window.document.querySelector('[data-pakki-drawer-panel]')).toBeNull();
				expect(window.document.documentElement.dataset.pakkiSuppressSelect).toBeUndefined();
			}
			act(() => {
				touch('pointerdown');
				vi.advanceTimersByTime(379);
			});
			expect(window.document.querySelector('[data-pakki-drawer-panel]')).toBeNull();
			act(() => { vi.advanceTimersByTime(1); });
			act(() => {
				touch('pointerup');
				reply.click();
			});
			expect(onReply).toHaveBeenCalledOnce();
			const text = window.document.querySelector<HTMLElement>('[data-pakki-drawer-live-root] ._selectable')!;
			act(() => {
				text.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 2 }));
			});
			for (const type of ['selectstart', 'contextmenu', 'copy']) {
				expect(text.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }))).toBe(true);
			}
			expect(window.document.documentElement.dataset.pakkiSuppressSelect).toBeUndefined();
		} else {
			const measure = vi.spyOn(origin, 'offsetWidth', 'get');
			act(() => {
				article.dispatchEvent(new window.PointerEvent('pointerdown', {
					bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 42, clientY: 130,
				}));
				vi.advanceTimersByTime(150);
			});
			expect(origin.dataset.pakkiPressHolding).toBe('menu');
			act(() => { vi.advanceTimersByTime(230); });
			expect(origin.dataset.pakkiPressHolding).toBeUndefined();
			expect(measure).not.toHaveBeenCalled();
		}
		const panel = window.document.querySelector<HTMLElement>('[data-pakki-drawer-panel]');
		const surface = window.document.querySelector<HTMLElement>('[data-pakki-drawer-surface]');
		expect(window.document.activeElement).toBe(panel);
		expect(origin.hasAttribute('inert')).toBe(true);
		expect(host.hasAttribute('inert')).toBe(true);
		const replyCount = onReply.mock.calls.length;
		act(() => { panel!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'r', bubbles: true })); });
		expect(onReply).toHaveBeenCalledTimes(replyCount);
		expect(panel?.style.clipPath).toBe('none');
		if (gesture !== 'footer edge') expect(surface?.style.transformOrigin).toBe('28px 12px');
		if (gesture === 'footer edge') {
			const previewFooter = window.document.querySelector<HTMLElement>('[data-pakki-drawer-live-root] footer')!;
			act(() => { previewFooter.click(); });
			expect(onReply).toHaveBeenCalledTimes(replyCount);
		} else {
			act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
		}
		expect(window.document.querySelector('[data-pakki-drawer-panel]')).toBeNull();
		expect(window.document.activeElement).toBe(origin);
		expect(origin.hasAttribute('inert')).toBe(false);
		expect(host.hasAttribute('inert')).toBe(false);
		if (gesture === 'footer edge') {
			act(() => { reply.click(); });
			expect(onReply).toHaveBeenCalledTimes(2);
		}
		act(() => { vi.advanceTimersByTime(700); });
	});

	it('aligns widescreen drawer midpoint with anchorX, eliminates card-drawer gap, and moves grabber handle to bottom', () => {
		const widescreen = computePakkiNoteDrawerLayout({
			originRect: { left: 320, top: 240, width: 620, height: 180 },
			viewportWidth: 1440,
			viewportHeight: 900,
			measuredDrawerHeight: 260,
			anchorX: 740,
			cardCollar: { top: 0, right: 0, bottom: 0, left: 0 },
		});
		expect(widescreen.drawerGap).toBe(0);
		expect(widescreen.drawerLeft + widescreen.drawerWidth / 2).toBeCloseTo(740, 1);

		const clampedRight = computePakkiNoteDrawerLayout({
			originRect: { left: 820, top: 240, width: 580, height: 180 },
			viewportWidth: 1440,
			viewportHeight: 900,
			measuredDrawerHeight: 260,
			anchorX: 1390,
		});
		expect(clampedRight.drawerGap).toBe(0);
		expect(clampedRight.drawerLeft + clampedRight.drawerWidth).toBeLessThanOrEqual(1400);

		const collarLayout = computePakkiNoteDrawerLayout({
			originRect: { left: 100, top: 220, width: 520, height: 140 },
			viewportWidth: 1200,
			viewportHeight: 800,
			measuredDrawerHeight: 240,
			cardCollar: { top: 12, right: 20, bottom: 10, left: 48 },
		});
		expect(collarLayout.originLeft).toBe(100);
		expect(collarLayout.collarLeft).toBe(48);
		expect(collarLayout.collarTop).toBe(12);

		const p = window.document.createElement('p');
		p.appendChild(window.document.createTextNode('Alpha\nBeta'));
		window.document.body.appendChild(p);
		containers.push(p);
		const origGetClientRects = window.Range.prototype.getClientRects;
		window.Range.prototype.getClientRects = (() => [
			{ left: 20, top: 30, right: 110, bottom: 48, width: 90, height: 18 },
		] as unknown as DOMRectList);
		try {
			expect(isPointOnSelectableText(p, 50, 39)).toBe(true);
			expect(isPointOnSelectableText(p, 260, 39)).toBe(false);
		} finally {
			window.Range.prototype.getClientRects = origGetClientRects;
		}

		const card = window.document.createElement('div');
		vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
			left: 24,
			top: 200,
			width: 480,
			height: 140,
			right: 504,
			bottom: 340,
			x: 24,
			y: 200,
			toJSON: () => ({}),
		} as DOMRect);
		window.document.body.appendChild(card);
		containers.push(card);

		mount(createElement(PakkiNoteActionDrawer, {
			originEl: card,
			anchorX: 300,
			items: [{ text: 'Copy link', action: vi.fn() }],
			onClose: vi.fn(),
			renderPortal: false,
		}));
		const drawerPanel = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-panel="true"]')!;
		const children = Array.from(drawerPanel.children);
		expect(children.at(-1)?.className).toMatch(/drawerHandle/);
		expect(children.at(-1)?.getAttribute('aria-hidden')).toBe('true');
	});

	it('maintains single-stage frame invariants, bottom-edge-only overshoot, sticky stripping, and async card stability', async () => {
		expect(computeSpringDampingRatio(PAKKI_NOTE_DRAWER_SPRINGS.cardLift)).toBeGreaterThanOrEqual(1);
		expect(computeSpringDampingRatio(PAKKI_NOTE_DRAWER_SPRINGS.drawerClose)).toBeGreaterThanOrEqual(1);
		expect(computeSpringDampingRatio(PAKKI_NOTE_DRAWER_SPRINGS.drawerOpen)).toBeLessThan(1);

		const layout = computePakkiNoteDrawerLayout({
			originRect: { left: 40, top: 240, width: 520, height: 160 },
			viewportWidth: 1280,
			viewportHeight: 860,
			measuredDrawerHeight: 240,
			pendingAsyncCount: 1,
			cardCollar: { top: 12, right: 16, bottom: 10, left: 48 },
		});
		const f0 = computePakkiNoteDrawerFrame({
			layout,
			cardProgress: 0,
			drawerProgress: 0,
			originRadius: 12,
			liftedRadius: 20,
			panelHeight: 240,
		});
		expect(f0.stageX + layout.collarLeft).toBeCloseTo(layout.originLeft, 2);
		expect(f0.stageY + layout.collarTop).toBeCloseTo(layout.originTop, 2);
		expect(f0.stageY + f0.curVisualCardBottomRel).toBeCloseTo(layout.originTop + layout.originHeight, 2);
		expect(f0.drawerStretchPx).toBe(0);
		expect(f0.drawerStretchScaleY).toBe(1);
		expect(f0.stickyOffsetFactor).toBe(1);

		for (const p of [0.25, 0.75, 1.0, 1.04, 1.08]) {
			const f = computePakkiNoteDrawerFrame({
				layout,
				cardProgress: 1,
				drawerProgress: p,
				originRadius: 12,
				liftedRadius: 20,
				panelHeight: 240,
			});
			expect(f.drawerSlideY).toBeLessThanOrEqual(0);
			if (p > 1) {
				expect(f.drawerStretchPx).toBeGreaterThan(0);
				expect(f.drawerStretchPx).toBeLessThanOrEqual(18);
				expect(f.drawerStretchScaleY).toBeGreaterThan(1);
			} else {
				expect(f.drawerStretchPx).toBe(0);
			}
		}

		const card = window.document.createElement('div');
		const avatar = window.document.createElement('img');
		avatar.setAttribute('loading', 'lazy');
		avatar.decoding = 'async';
		card.appendChild(avatar);
		window.document.body.appendChild(card);
		containers.push(card);

		vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
			left: 24, top: 200, width: 480, height: 140, right: 504, bottom: 340, x: 24, y: 200, toJSON: () => ({}),
		} as DOMRect);
		vi.spyOn(avatar, 'getBoundingClientRect').mockReturnValue({
			left: 46, top: 310, width: 40, height: 40, right: 86, bottom: 350, x: 46, y: 310, toJSON: () => ({}),
		} as DOMRect);
		const origGetComputedStyle = window.getComputedStyle;
		vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
			const real = origGetComputedStyle.call(window, el);
			if (el === avatar) {
				return {
					...real,
					position: 'sticky',
					borderTopLeftRadius: '18px',
					getPropertyValue: (k: string) => real.getPropertyValue(k),
				} as unknown as CSSStyleDeclaration;
			}
			return real;
		});

		const prepared = preparePakkiNoteCardSnapshot(card);
		expect(prepared.clone.getAttribute('data-pakki-drawer-snapshot-root')).toBe('true');
		expect(prepared.stickyNodes).toHaveLength(1);
		const clonedAvatar = prepared.clone.querySelector('img')!;
		expect(clonedAvatar.style.getPropertyValue('position')).toBe('relative');
		expect(clonedAvatar.decoding).toBe('sync');
		expect(clonedAvatar.getAttribute('loading')).toBeNull();

		vi.spyOn(prepared.clone, 'getBoundingClientRect').mockReturnValue({
			left: 24, top: 200, width: 480, height: 140, right: 504, bottom: 340, x: 24, y: 200, toJSON: () => ({}),
		} as DOMRect);
		vi.spyOn(clonedAvatar, 'getBoundingClientRect').mockReturnValue({
			left: 46, top: 222, width: 40, height: 40, right: 86, bottom: 262, x: 46, y: 222, toJSON: () => ({}),
		} as DOMRect);
		const comps = calibratePakkiSnapshotStickyOffsets(prepared.clone, prepared.stickyNodes);
		expect(comps).toHaveLength(1);
		expect(comps[0]?.deltaY).toBeCloseTo(88, 1);
		applyPakkiStickyCompensations(comps, 1);
		expect(clonedAvatar.style.transform).toContain('88.00px');
		applyPakkiStickyCompensations(comps, 0);
		expect(clonedAvatar.style.transform).toBe('');

		vi.restoreAllMocks();
		vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
			left: 24, top: 280, width: 480, height: 140, right: 504, bottom: 420, x: 24, y: 280, toJSON: () => ({}),
		} as DOMRect);

		let resolveAsyncItem!: (item: PakkiMenuItem) => void;
		const asyncMenuPromise = new Promise<PakkiMenuItem>((resolve) => {
			resolveAsyncItem = resolve;
		});
		mount(createElement(PakkiNoteActionDrawer, {
			originEl: card,
			items: [{ text: 'Copy link', action: vi.fn() }, asyncMenuPromise],
			onClose: vi.fn(),
			renderPortal: false,
		}));
		const stageEl = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-stage="true"]')!;
		const initialStageTransform = stageEl.style.transform;

		await act(async () => {
			resolveAsyncItem({ text: 'Clip to favorites', action: vi.fn() });
			await Promise.resolve();
			await Promise.resolve();
		});
		expect(stageEl.style.transform).toBe(initialStageTransform);
	});

	it('uses the latest observed live card height without measuring the card again', () => {
		vi.useFakeTimers();
		const resize = vi.spyOn(window, 'ResizeObserver');
		const origin = window.document.createElement('div');
		vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 200, 460, 150));
		window.document.body.appendChild(origin);
		containers.push(origin);
		const host = mount(createElement(PakkiNoteActionDrawer, {
			originEl: origin, items: [], onClose: vi.fn(), renderPortal: false,
			renderFloatingCard: () => createElement('div', { 'data-pakki-drawer-live-root': 'true' }),
		}));
		const card = host.querySelector<HTMLElement>('[data-pakki-drawer-floating-card]');
		const live = host.querySelector<HTMLElement>('[data-pakki-drawer-live-root]')?.parentElement;
		const notify = resize.mock.calls.at(-1)?.[0];
		const observer = resize.mock.instances.at(-1);
		if (!card || !live || !notify || !observer) throw new Error('Expected an observed live card');
		const startHeight = Number.parseFloat(card.style.height);
		const measure = vi.spyOn(live, 'offsetHeight', 'get');
		act(() => {
			for (const blockSize of [170, 200]) {
				const size = [{ inlineSize: 460, blockSize }];
				notify([{
					target: live,
					borderBoxSize: size,
					contentBoxSize: size,
					devicePixelContentBoxSize: size,
					contentRect: new DOMRect(0, 0, 460, blockSize),
				}], observer);
			}
			vi.advanceTimersToNextFrame();
		});
		expect(measure).not.toHaveBeenCalled();
		expect(Number.parseFloat(card.style.height)).toBe(startHeight + 50);
	});

	it('isolates links, media and late content in a menu preview while preserving text copy and menu actions', async () => {
		const origin = window.document.body.appendChild(window.document.createElement('article'));
		containers.push(origin);
		vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 140, 360, 200));
		const originalLink = origin.appendChild(window.document.createElement('a'));
		originalLink.setAttribute('href', '/@alice');
		const menuAction = vi.fn();
		const close = vi.fn();
		const activate = vi.fn();
		const host = mount(createElement(PakkiNoteActionDrawer, {
			originEl: origin,
			items: [{ text: 'Copy link', action: menuAction }],
			onClose: close,
			renderPortal: false,
			renderFloatingCard: () => createElement('article', { onClick: activate },
				createElement('p', { className: '_selectable' }, 'Hello ',
					createElement('a', { href: '/@alice', tabIndex: 0, onClick: activate, onMouseEnter: activate, onPointerDown: activate }, '@alice'),
				),
				createElement('div', { role: 'button', tabIndex: 0, onClick: activate, onContextMenu: activate },
					createElement('img', { src: 'data:,', onClick: activate }),
				),
			),
		}));
		const preview = host.querySelector<HTMLElement>('[data-pakki-drawer-floating-card] article')!;
		const body = preview.querySelector('p')!;
		const mention = preview.querySelector('a')!;
		const image = preview.querySelector('img')!;
		mockTextRects({ Hello: [new DOMRect(40, 200, 50, 20)], '@alice': [new DOMRect(94, 200, 60, 20)] });
		expect(mention.hasAttribute('href')).toBe(false);
		expect(mention.closest('[inert]')).toBeNull();
		expect(preview.querySelector('[tabindex]')).toBeNull();
		act(() => {
			mention.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
			mention.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
			mention.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 120, clientY: 210 }));
			image.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true }));
			body.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 52, clientY: 210 }));
			body.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 120, clientY: 210 }));
		});
		expect(activate).not.toHaveBeenCalled();
		expect(close).not.toHaveBeenCalled();
		expect(originalLink.getAttribute('href')).toBe('/@alice');
		const range = window.document.createRange();
		range.selectNodeContents(body);
		window.getSelection()!.addRange(range);
		expect(window.getSelection()!.toString()).toBe('Hello @alice');
		expect(body.dispatchEvent(new window.Event('copy', { bubbles: true, cancelable: true }))).toBe(true);

		const lateButton = preview.appendChild(window.document.createElement('button'));
		mention.setAttribute('href', '/@another');
		await vi.waitFor(() => {
			expect(lateButton.hasAttribute('inert')).toBe(true);
			expect(mention.hasAttribute('href')).toBe(false);
		});
		act(() => { host.querySelector<HTMLButtonElement>('[role=menuitem]')!.click(); });
		expect(menuAction).toHaveBeenCalledOnce();
		expect(close).toHaveBeenCalledOnce();
		expect(origin.style.pointerEvents).toBe('');
	});

	it('protects a touch hold between words but treats that gap as a blank tap in the preview', () => {
		const body = window.document.body.appendChild(window.document.createElement('p'));
		containers.push(body);
		body.textContent = 'a     b';
		mockTextRects({
			'a     b': [new DOMRect(10, 20, 60, 20)],
			a: [new DOMRect(10, 20, 10, 20)],
			b: [new DOMRect(60, 20, 10, 20)],
		});
		expect(canTriggerPakkiNoteLongPress(body, 40, 30)).toBe(false);
		expect(isPointOnSelectableText(body, 40, 30, 0)).toBe(false);
	});

	it.each([
		['avatar', 'header img', 20, 40],
		['photo', 'figure img', 120, 210],
		['caption button', '[role="button"]', 120, 210],
		['footer controls', 'footer', 120, 210],
		['trailing space', 'p', 151, 80],
		['word gap', 'p', 85, 80],
		['space between lines', 'p', 65, 95],
	] as const)('dismisses on the preview %s without activating its contents', (_part, selector, x, y) => {
		const origin = window.document.body.appendChild(window.document.createElement('article'));
		containers.push(origin);
		vi.spyOn(origin, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 20, 390, 1200));
		const close = vi.fn();
		const activate = vi.fn();
		const host = mount(createElement(PakkiNoteActionDrawer, {
			originEl: origin, items: [{ text: 'Copy link', action: activate }], onClose: close, renderPortal: false,
			renderFloatingCard: () => createElement('article', { onClick: activate, onPointerDown: activate },
				createElement('header', null, createElement('a', { href: '/user' }, createElement('img', { src: 'data:,' }))),
				createElement('p', { className: '_selectable' }, 'Hello   everyone'),
				createElement('figure', null, createElement('img', { src: 'data:,', onClick: activate })),
				createElement('span', { role: 'button', onClick: activate }, 'Play'),
				createElement('footer', null, createElement('button', { onClick: activate }, '42')),
			),
		}));
		mockTextRects({
			Hello: [new DOMRect(30, 70, 50, 20)],
			everyone: [new DOMRect(90, 70, 60, 20), new DOMRect(30, 100, 40, 20)],
			Play: [new DOMRect(100, 200, 50, 20)],
			'42': [new DOMRect(100, 200, 50, 20)],
		});
		const target = host.querySelector<HTMLElement>(`[data-pakki-drawer-floating-card] ${selector}`)!;
		const click = new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y });
		act(() => {
			target.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y }));
			expect(close).not.toHaveBeenCalled();
			target.dispatchEvent(click);
		});
		expect(click.defaultPrevented).toBe(true);
		expect(activate).not.toHaveBeenCalled();
		expect(close).toHaveBeenCalledOnce();
		expect(origin.style.opacity).toBe('');
		expect(origin.style.pointerEvents).toBe('');
	});

	it('keeps a selection dragged into the margin, then dismisses on a separate blank tap', () => {
		const origin = window.document.body.appendChild(window.document.createElement('article'));
		containers.push(origin);
		const close = vi.fn();
		const host = mount(createElement(PakkiNoteActionDrawer, {
			originEl: origin, items: [], onClose: close, renderPortal: false,
			renderFloatingCard: () => createElement('p', { className: '_selectable' }, '正文'),
		}));
		const text = host.querySelector('p')!;
		mockTextRects({ 正文: [new DOMRect(40, 50, 20, 20)] });
		const down = (x: number) => text.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: x, clientY: 60 }));
		const clickMargin = () => text.dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 200, clientY: 60 }));
		act(() => {
			down(50);
			const range = window.document.createRange();
			range.selectNodeContents(text);
			window.getSelection()!.addRange(range);
			clickMargin();
		});
		expect(close).not.toHaveBeenCalled();
		expect(window.getSelection()!.toString()).toBe('正文');
		expect(text.dispatchEvent(new window.Event('copy', { bubbles: true, cancelable: true }))).toBe(true);
		act(() => {
			down(200);
			clickMargin();
		});
		expect(close).toHaveBeenCalledOnce();
	});

	it('keeps the live menu preview read-only and releases selection suppression on pointerup', () => {
		vi.useFakeTimers();

		const originCard = window.document.createElement('div');
		originCard.textContent = 'Interactive card origin';
		vi.spyOn(originCard, 'getBoundingClientRect').mockReturnValue({
			left: 20, top: 200, width: 460, height: 150, right: 480, bottom: 350, x: 20, y: 200, toJSON: () => ({}),
		} as DOMRect);
		window.document.body.appendChild(originCard);
		containers.push(originCard);

		const onFloatingBtnClick = vi.fn();
		mount(createElement(PakkiNoteActionDrawer, {
			originEl: originCard,
			items: [{ text: 'Copy link', action: vi.fn() }],
			onClose: vi.fn(),
			renderPortal: false,
			renderFloatingCard: () => createElement('div', { 'data-pakki-drawer-live-root': 'true' },
				createElement('button', {
					type: 'button',
					'data-test-live-react': 'true',
					onClick: onFloatingBtnClick,
				}, 'React'),
			),
		}));

		const drawerRoot = window.document.body.querySelector<HTMLElement>('[data-pakki-note-action-drawer-root="true"]')!;
		const drawerZ = Number.parseInt(drawerRoot.style.zIndex, 10);
		expect(drawerZ).toBeGreaterThanOrEqual(1_000_000);
		expect(drawerZ).toBeLessThan(2_000_000);

		const liveBtn = window.document.body.querySelector<HTMLButtonElement>('[data-test-live-react="true"]')!;
		expect(liveBtn).not.toBeNull();
		expect(liveBtn.hasAttribute('inert')).toBe(true);

		expect(window.document.documentElement.dataset.pakkiSuppressSelect).toBe('true');
		act(() => {
			window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
		});
		expect(window.document.documentElement.dataset.pakkiSuppressSelect).toBeUndefined();
		act(() => { liveBtn.click(); });
		expect(onFloatingBtnClick).not.toHaveBeenCalled();

		const parentModal = window.document.createElement('div');
		parentModal.setAttribute('data-pakki-layer-z', '2000100');
		const nestedOrigin = window.document.createElement('div');
		vi.spyOn(nestedOrigin, 'getBoundingClientRect').mockReturnValue({
			left: 20, top: 200, width: 460, height: 150, right: 480, bottom: 350, x: 20, y: 200, toJSON: () => ({}),
		} as DOMRect);
		parentModal.appendChild(nestedOrigin);
		window.document.body.appendChild(parentModal);
		containers.push(parentModal);

		mount(createElement(PakkiNoteActionDrawer, {
			originEl: nestedOrigin,
			items: [{ text: 'Action', action: vi.fn() }],
			onClose: vi.fn(),
			renderPortal: false,
		}));
		const rootsEls = window.document.body.querySelectorAll<HTMLElement>('[data-pakki-note-action-drawer-root="true"]');
		const nestedZ = Number.parseInt(rootsEls[rootsEls.length - 1]!.style.zIndex, 10);
		expect(nestedZ).toBeGreaterThanOrEqual(2_000_150);

		const origUi = window.document.body.dataset.ui;
		window.document.body.dataset.ui = 'pakki';
		try {
			const liftedDrawerHost = rootsEls[rootsEls.length - 1]!;
			const anchorInsideDrawer = window.document.createElement('button');
			liftedDrawerHost.appendChild(anchorInsideDrawer);
			const morphRes = resolveMorphPortalHost(anchorInsideDrawer, () => 5000);
			expect(morphRes.host).toBe(window.document.body);
			expect(morphRes.zIndex).toBeGreaterThanOrEqual(nestedZ + 10);

			const stage = window.document.createElement('div');
			stage.setAttribute('data-pakki-stage', 'true');
			const reactRouteHost = window.document.createElement('div');
			reactRouteHost.setAttribute('data-pakki-react-route', 'notifications');
			const reactScrollable = window.document.createElement('div');
			reactScrollable.className = '_pageScrollable';
			const anchorInReactRoute = window.document.createElement('button');
			reactScrollable.appendChild(anchorInReactRoute);
			reactRouteHost.appendChild(reactScrollable);
			stage.appendChild(reactRouteHost);
			window.document.body.appendChild(stage);
			containers.push(stage);

			const reactRouteRes = resolveMorphPortalHost(anchorInReactRoute, () => 999);
			expect(reactRouteRes.host).toBe(reactScrollable);
			expect(reactRouteRes.zIndex).toBe(1);
		} finally {
			if (origUi !== undefined) window.document.body.dataset.ui = origUi;
			else delete window.document.body.dataset.ui;
		}
	});

	it('pins #misskey_app on keyboard search and smoothly animates the lifted note back to its live origin as the keyboard retracts', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);

		const viewport = Object.assign(new window.EventTarget(), { width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
		vi.stubGlobal('visualViewport', viewport);
		vi.stubGlobal('innerWidth', 390);
		vi.stubGlobal('innerHeight', 844);

		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		const originNote = window.document.createElement('article');
		const triggerBtn = window.document.createElement('button');
		originNote.appendChild(triggerBtn);
		app.appendChild(originNote);
		window.document.body.appendChild(app);
		containers.push(app);

		// Simulate real layout: #misskey_app translate (--pakki-backdrop-offset) shifts originNote's layout-viewport rect
		// by +backdropOffset so its visual-viewport screen Y (rect.top - viewport.offsetTop) stays stationary at 310px.
		const BASE_SCREEN_TOP = 310;
		const readAppOffsetY = () => {
			const raw = app.style.getPropertyValue('--pakki-backdrop-offset').trim();
			if (!raw) return 0;
			const parts = raw.split(/\s+/);
			return Number.parseFloat(parts[1] ?? '0') || 0;
		};
		vi.spyOn(originNote, 'getBoundingClientRect').mockImplementation(() => {
			const top = BASE_SCREEN_TOP + readAppOffsetY();
			return new DOMRect(0, top, 390, 170);
		});

		const onClose = vi.fn();
		let closeDrawer: (() => void) | null = null;
		mount(createElement(PakkiNoteActionDrawer, {
			originEl: originNote,
			items: [],
			panel: {
				label: 'React',
				trigger: triggerBtn,
				animation: true,
				onClosing: () => {},
				render: (close) => {
					closeDrawer = close;
					return createElement('input', { type: 'search', placeholder: 'Search emoji' });
				},
			},
			onClose,
			renderPortal: true,
		}));

		// Let initial open spring settle
		act(() => {
			vi.advanceTimersByTime(500);
		});
		const stageEl = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-stage="true"]')!;
		const drawerRoot = window.document.body.querySelector<HTMLElement>('[data-pakki-note-action-drawer-root="true"]')!;
		const searchInput = drawerRoot.querySelector<HTMLInputElement>('input[type="search"]')!;
		expect(originNote.style.opacity).toBe('0');

		const parseStageY = () => {
			const m = /translate3d\([^,]+,\s*([-\d.]+)px/.exec(stageEl.style.transform);
			return m ? Number.parseFloat(m[1]!) : Number.NaN;
		};

		// Focus search input and open virtual keyboard (visualViewport shrinks to 450px and pans offsetTop=56px)
		act(() => {
			searchInput.focus();
			searchInput.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
			viewport.height = 450;
			viewport.offsetTop = 56;
			viewport.dispatchEvent(new window.Event('resize'));
			viewport.dispatchEvent(new window.Event('scroll'));
			vi.advanceTimersToNextFrame();
		});

		// Underlying #misskey_app is counter-offset by 56px and pinned to 844px so the page does not shift up on screen
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 56px');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		expect(originNote.getBoundingClientRect().top - viewport.offsetTop).toBe(BASE_SCREEN_TOP);

		// Advance through smooth keyboard lift spring
		const liftedMidY = parseStageY();
		act(() => {
			vi.advanceTimersByTime(420);
		});
		const liftedSettledY = parseStageY();
		expect(liftedSettledY).toBeLessThan(liftedMidY);
		// Lifted card screen Y is well above the note's resting screen Y (310 - 14 collar = 296)
		const liftedScreenY = liftedSettledY - viewport.offsetTop;
		expect(liftedScreenY).toBeLessThan(BASE_SCREEN_TOP - 40);

		// Dismiss drawer & keyboard simultaneously: keyboard retracts (offsetTop: 56 -> 28 -> 0) WHILE close spring runs
		act(() => {
			closeDrawer?.();
		});
		// Frame 0 of close must NOT jump away from liftedScreenY
		expect(parseStageY() - viewport.offsetTop).toBeCloseTo(liftedScreenY, 1);

		act(() => {
			viewport.offsetTop = 28;
			viewport.height = 640;
			viewport.dispatchEvent(new window.Event('scroll'));
			viewport.dispatchEvent(new window.Event('resize'));
			vi.advanceTimersByTime(48);
		});
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('0 28px');
		const midCloseScreenY = parseStageY() - viewport.offsetTop;
		// Card is actively animating back down toward BASE_SCREEN_TOP - collarTop (296), neither frozen nor snapped
		expect(midCloseScreenY).toBeGreaterThan(liftedScreenY + 15);
		expect(midCloseScreenY).toBeLessThan(BASE_SCREEN_TOP - 14 - 5);
		expect(onClose).not.toHaveBeenCalled();
		expect(originNote.style.opacity).toBe('0');

		// Keyboard finishes retracting to offsetTop=0 before spring finishes
		act(() => {
			viewport.offsetTop = 0;
			viewport.height = 844;
			viewport.dispatchEvent(new window.Event('scroll'));
			viewport.dispatchEvent(new window.Event('resize'));
			vi.advanceTimersByTime(320);
		});

		expect(onClose).toHaveBeenCalledOnce();
		expect(originNote.style.opacity).toBe('');
		// Final stage position landed directly on originNote (top 310 - collarTop 14 = 296) with zero jump
		expect(parseStageY()).toBeCloseTo(BASE_SCREEN_TOP - 14, 1);
		expect(app.style.getPropertyValue('--pakki-backdrop-offset')).toBe('');
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('');
	});

	it('squeezes the reaction panel height in place without shifting the note card when space remains above the soft keyboard', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
		vi.stubGlobal('innerWidth', 390);
		vi.stubGlobal('innerHeight', 844);
		const viewport = Object.assign(new window.EventTarget(), { width: 390, height: 844, offsetTop: 0, offsetLeft: 0 });
		vi.stubGlobal('visualViewport', viewport);

		const app = window.document.createElement('div');
		app.id = 'misskey_app';
		window.document.body.appendChild(app);
		containers.push(app);

		const originNote = window.document.createElement('article');
		originNote.textContent = 'Note in upper timeline';
		app.appendChild(originNote);
		// Note spans y=160..320; keyboard will rise to y=500 (leaving 500 - 14 - 320 = 166px >= 140px below note)
		const NOTE_TOP = 160;
		const NOTE_HEIGHT = 160;
		vi.spyOn(originNote, 'getBoundingClientRect').mockImplementation(() => new DOMRect(12, NOTE_TOP, 366, NOTE_HEIGHT));

		const trigger = window.document.createElement('button');
		originNote.appendChild(trigger);

		mount(createElement(PakkiNoteActionDrawer, {
			originEl: originNote,
			items: [],
			panel: {
				label: 'Add Reaction',
				trigger,
				animation: true,
				onClosing: () => {},
				render: () => createElement('input', { type: 'search', placeholder: 'Search emoji' }),
			},
			onClose: () => {},
			renderPortal: true,
		}));

		act(() => {
			vi.advanceTimersByTime(500);
		});

		const stageEl = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-stage="true"]')!;
		const panelEl = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-panel="true"]')!;
		const parseStageY = () => {
			const m = /translate3d\([^,]+,\s*([-\d.]+)px/.exec(stageEl.style.transform);
			return m ? Number.parseFloat(m[1]!) : Number.NaN;
		};

		const restingStageY = parseStageY();
		const restingPanelHeight = Number.parseFloat(panelEl.style.height);
		expect(restingStageY).toBeCloseTo(NOTE_TOP - 14, 1);
		expect(restingPanelHeight).toBe(340);

		// Soft keyboard opens (844 -> 500) without panning
		act(() => {
			viewport.height = 500;
			viewport.dispatchEvent(new window.Event('resize'));
			vi.advanceTimersByTime(64);
		});

		// Note card never moves upward even mid-spring; panel height smoothly squeezes from 340 toward 152 (500 - 14 - (320 + 14 collarBottom))
		expect(parseStageY()).toBeCloseTo(restingStageY, 1);
		const midSqueezeHeight = Number.parseFloat(panelEl.style.height);
		expect(midSqueezeHeight).toBeLessThan(restingPanelHeight - 20);
		expect(midSqueezeHeight).toBeGreaterThan(152);

		act(() => {
			vi.advanceTimersByTime(400);
		});
		expect(parseStageY()).toBeCloseTo(restingStageY, 1);
		const squeezedHeight = Number.parseFloat(panelEl.style.height);
		expect(squeezedHeight).toBeGreaterThanOrEqual(140);
		expect(squeezedHeight).toBeLessThanOrEqual(500 - 14 - (NOTE_TOP + NOTE_HEIGHT));

		// Hiding keyboard expands the reaction panel back to 340px while keeping the note stationary
		act(() => {
			viewport.height = 844;
			viewport.dispatchEvent(new window.Event('resize'));
			vi.advanceTimersByTime(550);
		});
		expect(parseStageY()).toBeCloseTo(restingStageY, 1);
		expect(Number.parseFloat(panelEl.style.height)).toBeCloseTo(340, 1);
	});

	it('begins squeezing the reaction panel immediately on iOS WebKit tap before the delayed visualViewport resize arrives', () => {
		vi.useFakeTimers();
		setPakkiMotionEnabledGetter(() => true);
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
		const originNote = window.document.createElement('article');
		vi.spyOn(originNote, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 200, 366, 110));
		const trigger = window.document.createElement('button');
		originNote.appendChild(trigger);
		app.appendChild(originNote);
		window.document.body.appendChild(app);
		containers.push(app);

		mount(createElement(PakkiNoteActionDrawer, {
			originEl: originNote,
			items: [],
			panel: {
				label: 'Reaction',
				trigger,
				animation: true,
				onClosing: () => {},
				render: () => createElement('input', { type: 'search', placeholder: 'Search emoji' }),
			},
			onClose: () => {},
			renderPortal: true,
		}));

		act(() => {
			vi.advanceTimersByTime(500);
		});

		const stageEl = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-stage="true"]')!;
		const panelEl = window.document.body.querySelector<HTMLElement>('[data-pakki-drawer-panel="true"]')!;
		const searchInput = panelEl.querySelector<HTMLInputElement>('input[type="search"]')!;
		vi.spyOn(searchInput, 'getBoundingClientRect').mockReturnValue(new DOMRect(24, 340, 342, 38));

		const parseStageY = () => {
			const m = /translate3d\([^,]+,\s*([-\d.]+)px/.exec(stageEl.style.transform);
			return m ? Number.parseFloat(m[1]!) : Number.NaN;
		};
		const restingStageY = parseStageY();

		// User taps search input; iOS Safari has NOT fired visualViewport.resize yet (height is still 844!)
		act(() => {
			const startEv = new window.Event('touchstart', { bubbles: true, cancelable: true });
			const pt = { clientX: 120, clientY: 356 };
			Object.assign(startEv, { touches: [pt], changedTouches: [pt] });
			searchInput.dispatchEvent(startEv);

			const endEv = new window.Event('touchend', { bubbles: true, cancelable: true });
			Object.assign(endEv, { touches: [], changedTouches: [pt] });
			searchInput.dispatchEvent(endEv);
			vi.advanceTimersByTime(48);
		});

		// Panel already started smoothly compressing BEFORE visualViewport.resize fired, while note & #misskey_app stay still
		expect(app.style.getPropertyValue('--pakki-backdrop-height')).toBe('844px');
		expect(parseStageY()).toBeCloseTo(restingStageY, 1);
		expect(Number.parseFloat(panelEl.style.height)).toBeLessThan(330);
	});
});
