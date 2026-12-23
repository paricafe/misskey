/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createApp, h, nextTick, ref } from 'vue';
import MkSwiper from '@/components/MkSwiper.vue';
import MkMediaList from '@/components/MkMediaList.vue';
import { focusOrScroll } from '@/utility/focus.js';
import { isHorizontalSwipeSwiping } from '@/utility/touch.js';
import { prefer } from '@/preferences.js';
import type * as Misskey from 'misskey-js';

const mountedHosts: HTMLElement[] = [];

afterEach(() => {
	while (mountedHosts.length > 0) {
		mountedHosts.pop()?.remove();
	}
	isHorizontalSwipeSwiping.value = false;
	vi.restoreAllMocks();
});

function makeDriveFile(overrides: Partial<Misskey.entities.DriveFile>): Misskey.entities.DriveFile {
	return {
		id: 'file-1',
		createdAt: '2026-01-01T00:00:00.000Z',
		name: 'sample',
		type: 'image/png',
		md5: '00000000000000000000000000000000',
		size: 1024,
		isSensitive: false,
		blurhash: null,
		properties: {
			width: 1600,
			height: 900,
		},
		url: 'https://example.com/sample.png',
		thumbnailUrl: 'https://example.com/sample-thumb.png',
		comment: null,
		folderId: null,
		folder: null,
		userId: null,
		user: null,
		...overrides,
	};
}

describe('PR-6 intrinsic sizing and targeted interaction fixes', () => {
	test('MkSwiper resets pull offset and global horizontal swipe lock on touchcancel and unmount', async () => {
		const r = prefer.r as Record<string, ReturnType<typeof ref> | undefined>;
		const prevSwipeRef = r.enableHorizontalSwipe;
		const prevAnimRef = r.animation;
		r.enableHorizontalSwipe = ref(true);
		r.animation = ref(false);
		const host = window.document.createElement('div');
		window.document.body.appendChild(host);
		mountedHosts.push(host);

		const currentTab = ref('a');
		const tabs = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }];
		const app = createApp({
			render: () => h(MkSwiper, {
				tab: currentTab.value,
				'onUpdate:tab': (v?: string) => {
					if (v) currentTab.value = v;
				},
				tabs,
			}, {
				default: () => h('div', 'content'),
			}),
		});
		app.mount(host);

		const root = host.firstElementChild as HTMLElement;
		const dispatchTouch = (type: string, x: number, y: number) => {
			const ev = new window.Event(type) as TouchEvent;
			Object.defineProperty(ev, 'touches', { value: [{ screenX: x, screenY: y }] });
			root.dispatchEvent(ev);
		};

		dispatchTouch('touchstart', 200, 100);
		dispatchTouch('touchmove', 140, 102);
		await nextTick();

		expect(isHorizontalSwipeSwiping.value).toBe(true);

		root.dispatchEvent(new window.Event('touchcancel'));
		await nextTick();
		expect(isHorizontalSwipeSwiping.value).toBe(false);

		dispatchTouch('touchstart', 200, 100);
		dispatchTouch('touchmove', 140, 102);
		await nextTick();
		expect(isHorizontalSwipeSwiping.value).toBe(true);

		app.unmount();
		expect(isHorizontalSwipeSwiping.value).toBe(false);
		if (prevSwipeRef) r.enableHorizontalSwipe = prevSwipeRef;
		else delete r.enableHorizontalSwipe;
		if (prevAnimRef) r.animation = prevAnimRef;
		else delete r.animation;
	});

	test('focusOrScroll scrolls relative to nested Deck column bounds instead of window.innerHeight', () => {
		vi.stubGlobal('innerHeight', 1000);
		const columnScroller = window.document.createElement('div');
		columnScroller.style.overflowY = 'auto';
		Object.defineProperty(columnScroller, 'clientTop', { value: 0 });
		Object.defineProperty(columnScroller, 'clientHeight', { value: 400 });
		columnScroller.scrollTop = 150;

		const targetBtn = window.document.createElement('button');
		columnScroller.appendChild(targetBtn);
		window.document.body.appendChild(columnScroller);
		mountedHosts.push(columnScroller);

		vi.spyOn(columnScroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 60, 360, 400));
		vi.spyOn(targetBtn, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 520, 320, 48));
		const scrollToSpy = vi.spyOn(columnScroller, 'scrollTo').mockImplementation(() => {});

		focusOrScroll(targetBtn, true);

		expect(scrollToSpy).toHaveBeenCalledWith({ top: 258, behavior: 'instant' });
	});

	test('MkMediaList assigns Frame-0 aspect-ratio for single image and single video while leaving audio untouched', () => {
		const prevAppearance = prefer.s.mediaListWithOneImageAppearance;
		prefer.s.mediaListWithOneImageAppearance = 'expand';

		const mountWithFile = (file: Misskey.entities.DriveFile) => {
			const host = window.document.createElement('div');
			window.document.body.appendChild(host);
			mountedHosts.push(host);
			const app = createApp({
				render: () => h(MkMediaList, { mediaList: [file] }),
			});
			app.mount(host);
			const gallery = host.querySelector<HTMLElement>('[style*="aspect-ratio"]');
			return { app, host, gallery };
		};

		const videoMount = mountWithFile(makeDriveFile({
			id: 'vid-1',
			type: 'video/mp4',
			properties: { width: 1280, height: 720 },
		}));
		expect(videoMount.gallery?.style.aspectRatio).toBe('1280 / 720');
		videoMount.app.unmount();

		const unknownImgMount = mountWithFile(makeDriveFile({
			id: 'remote-img',
			type: 'image/webp',
			properties: {},
		}));
		expect(unknownImgMount.gallery?.style.aspectRatio).toBe('16 / 9');
		unknownImgMount.app.unmount();

		const audioMount = mountWithFile(makeDriveFile({
			id: 'aud-1',
			type: 'audio/mpeg',
			properties: {},
		}));
		expect(audioMount.gallery).toBeNull();
		audioMount.app.unmount();

		prefer.s.mediaListWithOneImageAppearance = prevAppearance;
	});
});
