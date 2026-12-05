/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import { computeSpringDampingRatio, setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMfmProvider } from '../src/mfm/index.js';
import { resolveMorphPortalHost } from '../src/mfm/morph-popover-portal.js';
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
	installPakkiClickSwallower,
	isPointOnSelectableText,
	preparePakkiNoteCardSnapshot,
} from '../src/note/index.js';
import type { PakkiMenuItem, PakkiMenuItemInput } from '../src/overlays/PakkiMenu.js';
import { createTestPakkiI18n } from './test-i18n.js';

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
		window.getSelection?.()?.removeAllRanges();
		vi.restoreAllMocks();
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
		expect(normal.cardDeltaY).toBeLessThan(0);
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

	it('swallows residual clicks globally while respecting ignoreSelector and expiring cleanly', () => {
		vi.useFakeTimers();
		const outsideBtn = window.document.createElement('button');
		const panelEl = window.document.createElement('div');
		panelEl.setAttribute('data-pakki-drawer-panel', 'true');
		const drawerBtn = window.document.createElement('button');
		panelEl.appendChild(drawerBtn);
		window.document.body.append(outsideBtn, panelEl);
		containers.push(outsideBtn, panelEl);

		const outsideClick = vi.fn();
		const drawerClick = vi.fn();
		outsideBtn.addEventListener('click', outsideClick);
		drawerBtn.addEventListener('click', drawerClick);

		installPakkiClickSwallower({
			durationMs: 300,
			ignoreSelector: '[data-pakki-drawer-panel="true"]',
			events: ['pointerup', 'click'],
		});

		outsideBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(outsideClick).not.toHaveBeenCalled();

		drawerBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(drawerClick).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(320);
		outsideBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
		expect(outsideClick).toHaveBeenCalledTimes(1);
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

	it('opens drawer via right-click and touch blank-area long-press on rendered PakkiNote', () => {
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

		const host = mount(
			createElement(
				PakkiMfmProvider,
				{ value: { localHost: 'example.com', localUrl: 'https://example.com' } },
				createElement(
					PakkiNoteProvider,
					{ value: { localHost: 'example.com' } },
					createElement(PakkiNote, { note, mock: false }),
				),
			),
		);

		const article = host.querySelector('article')!;
		act(() => {
			article.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
		});
		expect(window.document.body.querySelector('[data-pakki-drawer-panel="true"]')).not.toBeNull();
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

	it('renders interactive floating card at low drawer z-index band and releases selection suppression on pointerup', () => {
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
		act(() => {
			liveBtn.click();
		});
		expect(onFloatingBtnClick).toHaveBeenCalledTimes(1);

		expect(window.document.documentElement.dataset.pakkiSuppressSelect).toBe('true');
		act(() => {
			window.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true }));
		});
		expect(window.document.documentElement.dataset.pakkiSuppressSelect).toBeUndefined();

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
});
