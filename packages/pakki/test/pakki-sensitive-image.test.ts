/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPakkiDecodedImages } from '../src/core/decoded-image-cache.js';
import { setPakkiMotionEnabledGetter } from '../src/core/pakki-motion.js';
import { setPakkiI18n } from '../src/core/runtime.js';
import { PakkiMediaList, PakkiNoteProvider } from '../src/note/index.js';
import { PakkiMediaLightbox } from '../src/overlays/PakkiMediaLightbox.js';
import { createMockDriveFile } from './drive-file-fixture.js';
import { createTestPakkiI18n } from './test-i18n.js';
import type { Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = createMockDriveFile({ url: '/photo', thumbnailUrl: '/thumb', isSensitive: true });
let root: Root;
let host: HTMLDivElement;
const fades: { cover: HTMLElement; animation: Animation }[] = [];

function renderImage(dataSaverMedia = false, enableHighQualityImagePlaceholders = true) {
	const onOpenLightbox = vi.fn();
	act(() => root.render(createElement(PakkiNoteProvider, { value: {
		dataSaverMedia, enableHighQualityImagePlaceholders, onOpenLightbox,
	} }, createElement(PakkiMediaList, { mediaList: [file] }))));
	return onOpenLightbox;
}

function load(image: HTMLImageElement) {
	act(() => { image.dispatchEvent(new window.Event('load')); });
}

function failAndRetry() {
	act(() => { host.querySelector('img')!.dispatchEvent(new window.Event('error')); });
	expect(fades).toHaveLength(0);
	const retry = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('Retry'));
	act(() => retry!.click());
	return host.querySelector('img')!;
}

describe('Pakki sensitive image reveal', () => {
	beforeEach(() => {
		setPakkiI18n(createTestPakkiI18n());
		setPakkiMotionEnabledGetter(() => true);
		host = window.document.body.appendChild(window.document.createElement('div'));
		root = createRoot(host);
		vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(() => new Promise(() => {}));
		vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames) {
			const animation = new window.Animation();
			const opacity = (frames as PropertyIndexedKeyframes).opacity;
			if (Array.isArray(opacity) && opacity[0] === 1) fades.push({ cover: this, animation });
			return animation;
		});
	});

	afterEach(() => {
		act(() => root.unmount());
		host.remove();
		fades.length = 0;
		clearPakkiDecodedImages();
		setPakkiMotionEnabledGetter(null);
		vi.restoreAllMocks();
	});

	it('defers loading hidden sensitive media until clicked, fades on load, masks on hide and zooms on second click', async () => {
		const open = renderImage();
		expect(host.querySelector('img[src]')).toBeNull();
		const canvas = host.querySelector('canvas')!;
		expect(fades).toHaveLength(0);
		await act(async () => canvas.click());
		expect(open).not.toHaveBeenCalled();
		const img = host.querySelector('img')!;
		expect(img.getAttribute('src')).toBe('/thumb');
		expect(img.getAttribute('loading')).not.toBe('lazy');
		expect(fades).toHaveLength(0);
		load(img);
		expect(fades[0].cover.contains(canvas)).toBe(true);
		const cancel = vi.spyOn(fades[0].animation, 'cancel');
		act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Hide"]')!.click());
		expect(cancel).toHaveBeenCalledOnce();
		expect(host.querySelector('img[src]')).toBeNull();
		expect(host.textContent).toContain('Click to show');
		await act(async () => canvas.click());
		const img2 = host.querySelector('img')!;
		load(img2);
		act(() => { fades[1].animation.dispatchEvent(new window.Event('finish')); });
		expect(canvas.isConnected).toBe(false);
		expect(img2.style.display).not.toBe('none');
		act(() => img2.click());
		expect(open).toHaveBeenCalledOnce();
	});

	it.each([true, false])('does not request media until tapped in data saver and holds the cover until load (HQ=%s)', async (hq) => {
		renderImage(true, hq);
		expect(host.querySelector('img[src]')).toBeNull();
		expect(Boolean(host.querySelector('canvas'))).toBe(hq);
		const cover = host.querySelector<HTMLElement>('div[aria-hidden="true"]')!;
		await act(async () => cover.click());
		expect(fades).toHaveLength(0);
		expect(cover.isConnected).toBe(true);
		const img = host.querySelector('img')!;
		expect(img.getAttribute('src')).toBe('/thumb');
		expect(img.style.display).toBe('none');
		load(img);
		expect(fades[0].cover).toBe(cover);
		act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Hide"]')!.click());
		expect(host.querySelector('img[src]')).toBeNull();

		// Re-expanding in data saver must still hold the cover until the newly mounted img loads.
		const cover2 = host.querySelector<HTMLElement>('div[aria-hidden="true"]')!;
		await act(async () => cover2.click());
		expect(fades).toHaveLength(1);
		expect(cover2.isConnected).toBe(true);
		const img2 = host.querySelector('img')!;
		expect(img2.style.display).toBe('none');
		load(img2);
		expect(fades).toHaveLength(2);
		expect(fades[1].cover).toBe(cover2);
	});

	it.each(['app', 'system'])('reveals immediately without animation when disabled by %s', async (source) => {
		if (source === 'app') {
			setPakkiMotionEnabledGetter(() => false);
		} else {
			const media = window.matchMedia('(prefers-reduced-motion: reduce)');
			vi.spyOn(media, 'matches', 'get').mockReturnValue(true);
			vi.spyOn(window, 'matchMedia').mockReturnValue(media);
		}
		renderImage();
		await act(async () => host.querySelector('canvas')!.click());
		const img = host.querySelector('img')!;
		load(img);
		expect(img.style.display).not.toBe('none');
		expect(fades).toHaveLength(0);
	});

	it('keeps the cover and retries the same thumbnail without opening the original on failure', async () => {
		const open = renderImage(true, false);
		const cover = host.querySelector<HTMLElement>('div[aria-hidden="true"]')!;
		await act(async () => cover.click());
		const img = failAndRetry();
		expect(open).not.toHaveBeenCalled();
		expect(img.getAttribute('src')).toBe('/thumb');
		load(img);
		expect(fades[0].cover).toBe(cover);
	});

	it('uses the local blurhash until a sensitive slide is revealed, including offscreen slides', async () => {
		act(() => root.render(createElement(PakkiMediaLightbox, {
			contents: [
				{ id: 'public', type: 'image', url: '/public' },
				{ id: file.id, type: 'image', isSensitive: true, url: file.url, thumbnailUrl: file.thumbnailUrl, blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' },
			],
			syncHistory: false, portal: false,
		})));
		const privateMedia = () => host.querySelector('img[src="/thumb"], img[src="/photo"]');
		expect(privateMedia()).toBeNull();
		act(() => { window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
		const cover = host.querySelector<HTMLElement>('[data-gallery-click-action="hidden"]')!;
		expect(cover.querySelector('canvas')).not.toBeNull();
		expect(privateMedia()).toBeNull();
		await act(async () => cover.click());
		load(host.querySelector<HTMLImageElement>('img[src="/thumb"]')!);
		expect(fades[0].cover).toBe(cover);
	});

	it('retains the lightbox cover after cancellation and fades it once the confirmed original has loaded', async () => {
		const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		act(() => root.render(createElement(PakkiMediaLightbox, {
			contents: [{ id: file.id, type: 'image', isSensitive: true, url: file.url }],
			syncHistory: false, portal: false, onConfirmSensitiveReveal: confirm,
		})));
		const cover = host.querySelector<HTMLElement>('[data-gallery-click-action="hidden"]')!;
		await act(async () => cover.click());
		expect(host.querySelector('img')).toBeNull();
		await act(async () => cover.click());
		expect(cover.isConnected).toBe(true);
		expect(fades).toHaveLength(0);
		const img = failAndRetry();
		expect(img.getAttribute('src')).toBe('/photo');
		load(img);
		expect(fades[0].cover).toBe(cover);
		act(() => { fades[0].animation.dispatchEvent(new window.Event('finish')); });
		expect(cover.isConnected).toBe(false);
	});
});
