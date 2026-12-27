/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMediaLightbox } from '../src/overlays/PakkiMediaLightbox.js';
import styles from '../src/overlays/pakki-lightbox.module.scss';
import { createTestPakkiI18n } from './test-i18n.js';
import type { PakkiLightboxContent } from '../src/overlays/PakkiMediaLightbox.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let viewport: DOMRect;
const motions: { target: HTMLElement; frames: PropertyIndexedKeyframes; animation: Animation }[] = [];

function makeImage(id: string, fit: 'cover' | 'contain' = 'cover') {
	const tile = window.document.createElement('div');
	tile.dataset.pakkiLightboxSource = id;
	tile.style.borderTopLeftRadius = '14px';
	tile.style.visibility = 'visible';
	const img = window.document.createElement('img');
	img.style.objectFit = fit;
	img.src = '/preview-' + id;
	tile.appendChild(img);
	window.document.body.appendChild(tile);
	const rect = vi.fn(() => new DOMRect(24, 90, 150, 150));
	img.getBoundingClientRect = rect;
	const item: PakkiLightboxContent = {
		id, type: 'image', url: '/original-' + id, width: 1200, height: 800, sourceElement: img,
	};
	return { tile, rect, item };
}

function open(contents: PakkiLightboxContent[]) {
	const onClosed = vi.fn();
	act(() => {
		root.render(createElement(PakkiMediaLightbox, { contents, syncHistory: false, onClosed }));
	});
	return onClosed;
}

function frameTile(tile: HTMLElement) {
	const stage = window.document.createElement('div');
	stage.dataset.pakkiStage = 'true';
	const header = window.document.createElement('header');
	header.dataset.pakkiTopbar = 'true';
	header.getBoundingClientRect = () => new DOMRect(0, 0, 660, 52);
	const dock = window.document.createElement('nav');
	dock.dataset.pakkiMobileDock = 'true';
	dock.getBoundingClientRect = () => new DOMRect(8, 406, 644, 56);
	stage.append(header, tile, dock);
	window.document.body.appendChild(stage);
	return stage;
}

function tapImage(pointerType: string, clientX: number, clientY: number) {
	const image = window.document.querySelector('.' + styles.slideMain + ' img');
	if (!image) throw new Error('Missing lightbox image');
	for (const type of ['pointerdown', 'pointerup', 'click']) {
		act(() => {
			image.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType, clientX, clientY }));
		});
	}
}

function key(key: string) {
	act(() => { window.document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
}

describe('Pakki lightbox image motion', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => true);
		viewport = new DOMRect(0, 0, 660, 470);
		root = createRoot(window.document.body.appendChild(window.document.createElement('div')));
		const measure = HTMLElement.prototype.getBoundingClientRect;
		vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
			return this.classList.contains(styles.slideMain) ? viewport : measure.call(this);
		});
		vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
			const animation = new window.Animation();
			motions.push({ target: this, frames: frames as PropertyIndexedKeyframes, animation });
			return animation;
		});
	});

	afterEach(() => {
		act(() => root.unmount());
		window.document.body.replaceChildren();
		motions.length = 0;
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it.each(['mouse', 'touch'])('zooms at the second %s tap and returns to fit without closing', pointer => {
		viewport = new DOMRect(20, 40, 660, 470);
		const closed = open([makeImage('a').item]);
		const image = window.document.querySelector<HTMLElement>('.' + styles.slideTransformer);
		tapImage(pointer, 152, 115);
		act(() => { vi.advanceTimersByTime(160); });
		tapImage(pointer, 150, 120);
		expect(image?.style.transform).toBe('translate(-130px, -80px) scale(2)');
		act(() => { vi.advanceTimersByTime(900); });
		tapImage(pointer, 150, 120);
		tapImage(pointer, 150, 120);
		act(() => { vi.advanceTimersByTime(900); });
		expect(image?.style.transform).toBe('translate(0px, 0px) scale(1)');
		expect(closed).not.toHaveBeenCalled();
	});

	it('closes on a single image tap and cancels pending taps when changing slides', () => {
		const closed = open([makeImage('a').item, makeImage('b').item]);
		tapImage('touch', 200, 100);
		key('ArrowRight');
		act(() => { vi.advanceTimersByTime(900); });
		expect(closed).not.toHaveBeenCalled();
		key('ArrowLeft');
		tapImage('touch', 200, 100);
		act(() => { vi.advanceTimersByTime(350); });
		act(() => { vi.advanceTimersByTime(500); });
		expect(closed).toHaveBeenCalledTimes(1);
	});

	it.each([
		['cover', 'translate(-24.75px, 75px) scale(0.375)'],
		['contain', 'translate(16.5px, 105px) scale(0.25)'],
	] as const)('matches a %s thumbnail before paint and returns to its clipped bounds', (fit, sourceTransform) => {
		const { tile, item } = makeImage('a', fit);
		const onClosed = open([item]);
		expect(motions[0].frames.transform).toEqual([sourceTransform, 'translate(0px, 0px) scale(1)']);
		expect(motions[1].frames.clipPath).toEqual(['inset(90px 486px 230px 24px round 14px)', 'inset(0px 0px 0px 0px round 0px)']);
		expect(tile.style.visibility).toBe('hidden');
		expect(window.document.querySelector('[role="dialog"] img')?.getAttribute('src')).toContain('/preview-a');
		key('Escape');
		expect(motions[2].frames.transform).toEqual(['translate(0px, 0px) scale(1)', sourceTransform]);
		expect(motions[3].frames.clipPath).toEqual(['inset(0px 0px 0px 0px round 0px)', 'inset(90px 486px 230px 24px round 14px)']);
		expect(tile.style.visibility).toBe('hidden');
		expect(onClosed).not.toHaveBeenCalled();
		act(() => { motions[2].animation.dispatchEvent(new Event('finish')); });
		expect(tile.style.visibility).toBe('visible');
		act(() => { vi.advanceTimersByTime(500); });
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it.each([
		['dock', 300, 'inset(300px 486px 20px 24px round 14px)'],
		['header', 20, 'inset(20px 486px 300px 24px round 14px)'],
	] as const)('returns through the %s in a single continuous movement', (_, top, clip) => {
		const { item, tile, rect } = makeImage('a');
		const stage = frameTile(tile);
		rect.mockReturnValue(new DOMRect(24, top, 150, 150));
		const onClosed = open([item]);
		key('Escape');
		expect(motions[3].frames.clipPath).toEqual([expect.any(String), clip]);
		expect(motions[2].frames.transform).toContain(`translate(-24.75px, ${top - 15}px) scale(0.375)`);
		const layer = motions[5].target;
		expect(layer.parentElement).toBe(stage);
		expect(Number(layer.style.zIndex)).toBeLessThan(30);
		expect(layer.style.pointerEvents).toBe('none');
		expect(layer.inert).toBe(true);
		expect(motions[4].frames).toEqual(motions[2].frames);
		expect(motions[5].frames).toEqual(motions[3].frames);
		const calls = vi.mocked(HTMLElement.prototype.animate).mock.calls;
		expect(calls[4][1]).toEqual(calls[2][1]);
		expect(calls[5][1]).toEqual(calls[3][1]);
		expect(tile.style.visibility).toBe('hidden');
		expect(onClosed).not.toHaveBeenCalled();
		const started = motions.length;
		act(() => { motions[2].animation.dispatchEvent(new Event('finish')); });
		expect(motions).toHaveLength(started);
		expect(tile.style.visibility).toBe('visible');
		expect(layer.isConnected).toBe(false);
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it('keeps the compose button in its own layer without animating it separately', () => {
		const { item, tile, rect } = makeImage('a');
		const stage = frameTile(tile);
		const fab = window.document.createElement('button');
		fab.dataset.pakkiMobileFab = 'true';
		fab.getBoundingClientRect = () => new DOMRect(560, 342, 52, 52);
		stage.appendChild(fab);
		rect.mockReturnValue(new DOMRect(460, 245, 150, 150));
		open([item]);
		key('Escape');
		expect(motions.some(m => m.target === fab)).toBe(false);
		expect(motions[5].target.parentElement).toBe(stage);
	});

	it('removes the returning image and restores the original if unmounted midway', () => {
		const { item, tile, rect } = makeImage('a');
		const stage = frameTile(tile);
		rect.mockReturnValue(new DOMRect(24, 310, 150, 150));
		open([item]);
		key('Escape');
		expect(motions[5].target.isConnected).toBe(true);
		act(() => { root.render(null); });
		expect(motions[5].target.isConnected).toBe(false);
		expect(stage.querySelectorAll('img')).toHaveLength(1);
		expect(tile.style.visibility).toBe('visible');
	});

	it('measures only the selected image and closes onto its current thumbnail after navigating and zooming', () => {
		const first = makeImage('a');
		const second = makeImage('b');
		open([first.item, second.item]);
		expect(second.rect).not.toHaveBeenCalled();
		key('ArrowRight');
		expect(motions).toHaveLength(2);
		expect(first.tile.style.visibility).toBe('visible');
		expect(second.tile.style.visibility).toBe('hidden');
		second.rect.mockReturnValue(new DOMRect(315, 120, 150, 150));
		const slide = window.document.querySelector<HTMLElement>('.' + styles.lightboxItem + ':not([inert]) .' + styles.slideMain);
		if (!slide) throw new Error('Missing active image');
		act(() => { slide.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, clientX: 120, clientY: 80 })); });
		key('Escape');
		expect(motions[2].frames.transform).toEqual([expect.stringContaining('scale(1.1)'), 'translate(266.25px, 105px) scale(0.375)']);
		expect(motions[3].frames.clipPath).toContain('inset(120px 195px 200px 315px round 14px)');
		act(() => { vi.advanceTimersByTime(500); });
		expect(second.tile.style.visibility).toBe('visible');
	});

	it('continues a mobile swipe from the dragged position and uses the mobile image insets', () => {
		vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
		viewport = new DOMRect(0, 0, 390, 844);
		const { item, rect } = makeImage('a');
		rect.mockReturnValue(new DOMRect(0, 70, 195, 130));
		open([item]);
		expect(motions[0].frames.transform).toContain('translate(0px, -83.5px) scale(0.5)');
		const slide = motions[1].target;
		const point = (type: string, clientY: number) => {
			act(() => { slide.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', bubbles: true, clientX: 100, clientY })); });
		};
		point('pointerdown', 100);
		point('pointermove', 260);
		point('pointerup', 260);
		expect(motions[2].frames.transform).toContain('translate(0px, 160px) scale(1)');
	});

	it('reverses from the visible frame when interrupted before the image settles', () => {
		const { item } = makeImage('a');
		open([item]);
		const midway = 'matrix(0.6, 0, 0, 0.6, -12, 31)';
		const clip = 'inset(38px 220px 104px 12px round 7px)';
		motions[0].target.style.transform = midway;
		motions[1].target.style.clipPath = clip;
		key('Escape');
		expect(motions[2].frames.transform).toEqual([midway, 'translate(-24.75px, 75px) scale(0.375)']);
		expect(motions[3].frames.clipPath).toContain(clip);
	});

	it('does not expose a sensitive image on either side of the transition', () => {
		const { item } = makeImage('a');
		open([{ ...item, isSensitive: true }]);
		expect(window.document.querySelector('[role="dialog"] img')).toBeNull();
		expect(motions[0].frames.opacity).toEqual(['0', '1']);
		act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
		expect(motions[1].frames.opacity).toEqual(['1', '0']);
	});

	it('fades away when the thumbnail is removed before navigating back', () => {
		const { tile, item } = makeImage('a');
		open([item]);
		tile.remove();
		act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
		expect(motions[2].frames.opacity).toEqual(['1', '0']);
		expect(motions[2].frames.transform).toBeUndefined();
	});

	it.each(['app', 'system'])('skips geometry and animations when motion is disabled by the %s', (preference) => {
		if (preference === 'app') {
			setPakkiMotionEnabledGetter(() => false);
		} else {
			const media = window.matchMedia('(prefers-reduced-motion: reduce)');
			vi.spyOn(media, 'matches', 'get').mockReturnValue(true);
			vi.spyOn(window, 'matchMedia').mockReturnValue(media);
		}
		const { rect, tile, item } = makeImage('a');
		const onClosed = open([item]);
		key('Escape');
		act(() => { vi.advanceTimersByTime(0); });
		expect(motions).toHaveLength(0);
		expect(rect).not.toHaveBeenCalled();
		expect(tile.style.visibility).toBe('visible');
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it('prunes activated lightbox slides to a 3-slide window around currentIndex', () => {
		setPakkiMotionEnabledGetter(() => false);
		const contents = Array.from({ length: 10 }, (_, i) => ({
			id: `slide-${i}`,
			type: 'image' as const,
			url: `/slide-${i}.png`,
			width: 800,
			height: 600,
		}));
		open(contents);
		for (let i = 0; i < 9; i++) {
			key('ArrowRight');
		}
		const mountedSlides = window.document.querySelectorAll('.' + styles.slideMain + ' img');
		expect(mountedSlides.length).toBeLessThanOrEqual(3);
	});

	it('re-binds PakkiMediaControls to a remounted video element after sliding outside and back into the 3-slide window', () => {
		setPakkiMotionEnabledGetter(() => false);
		const contents: PakkiLightboxContent[] = [
			{ id: 'vid-0', type: 'video', url: '/clip-0.mp4', width: 1280, height: 720 },
			{ id: 'img-1', type: 'image', url: '/slide-1.png', width: 800, height: 600 },
			{ id: 'img-2', type: 'image', url: '/slide-2.png', width: 800, height: 600 },
			{ id: 'img-3', type: 'image', url: '/slide-3.png', width: 800, height: 600 },
		];
		open(contents);

		const initialVideo = window.document.querySelector('video');
		expect(initialVideo).not.toBeNull();

		key('ArrowRight');
		key('ArrowRight');
		key('ArrowRight');
		expect(window.document.querySelector('video')).toBeNull();

		key('ArrowLeft');
		key('ArrowLeft');
		key('ArrowLeft');
		const remountedVideo = window.document.querySelector('video');
		expect(remountedVideo).not.toBeNull();
		expect(remountedVideo).not.toBe(initialVideo);

		const playSpy = vi.fn(() => Promise.resolve());
		Object.defineProperty(remountedVideo!, 'readyState', { configurable: true, value: 4 });
		Object.defineProperty(remountedVideo!, 'paused', { configurable: true, value: true });
		remountedVideo!.play = playSpy;

		act(() => {
			remountedVideo!.dispatchEvent(new Event('canplay'));
		});

		const playBtn = window.document.querySelector<HTMLButtonElement>(
			`.${styles.lightboxItem}:not([inert]) .${styles.controlsLeft} button`,
		);
		expect(playBtn).not.toBeNull();
		expect(playBtn!.disabled).toBe(false);
		act(() => {
			playBtn!.click();
		});
		expect(playSpy).toHaveBeenCalledTimes(1);
	});
});
