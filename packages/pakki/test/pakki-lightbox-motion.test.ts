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
		['dock', 300, -44, 'inset(256px 486px 64px 24px round 14px)'],
		['header', 20, 32, 'inset(52px 486px 268px 24px round 14px)'],
	] as const)('meets the %s before sliding under it, without duplicating the tile', (_, top, offset, clip) => {
		const { item, tile, rect } = makeImage('a');
		const stage = frameTile(tile);
		rect.mockReturnValue(new DOMRect(24, top, 150, 150));
		const onClosed = open([item]);
		key('Escape');
		expect(motions[3].frames.clipPath).toEqual([expect.any(String), clip]);
		expect(motions[2].frames.transform).toContain(`translate(-24.75px, ${top + offset - 15}px) scale(0.375)`);
		act(() => { motions[2].animation.dispatchEvent(new Event('finish')); });
		const copy = motions[4].target;
		expect(copy.parentElement).toBe(stage);
		expect(Number(copy.style.zIndex)).toBeLessThan(30);
		expect(copy.style.pointerEvents).toBe('none');
		expect(copy.style.top).toBe(`${top}px`);
		expect(motions[4].frames.transform).toEqual([`translateY(${offset}px)`, 'translateY(0px)']);
		expect(tile.style.visibility).toBe('hidden');
		expect(onClosed).not.toHaveBeenCalled();
		act(() => { motions[4].animation.dispatchEvent(new Event('finish')); });
		expect(tile.style.visibility).toBe('visible');
		expect(copy.isConnected).toBe(false);
		expect(onClosed).toHaveBeenCalledOnce();
	});

	it('fades the compose button back above the image after the handoff', () => {
		const { item, tile, rect } = makeImage('a');
		const stage = frameTile(tile);
		const fab = window.document.createElement('button');
		fab.dataset.pakkiMobileFab = 'true';
		fab.getBoundingClientRect = () => new DOMRect(560, 342, 52, 52);
		stage.appendChild(fab);
		rect.mockReturnValue(new DOMRect(460, 300, 150, 150));
		open([item]);
		key('Escape');
		expect(motions[4].target).toBe(fab);
		expect(motions[4].frames.opacity).toEqual([0, 1]);
		const calls = vi.mocked(HTMLElement.prototype.animate).mock.calls;
		expect(calls[4][1]).toMatchObject({ delay: 220, duration: 160, fill: 'backwards' });
	});

	it('removes the returning image and restores the original if unmounted midway', () => {
		const { item, tile, rect } = makeImage('a');
		const stage = frameTile(tile);
		rect.mockReturnValue(new DOMRect(24, 310, 150, 150));
		open([item]);
		key('Escape');
		act(() => { motions[2].animation.dispatchEvent(new Event('finish')); });
		act(() => { root.render(null); });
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
});
