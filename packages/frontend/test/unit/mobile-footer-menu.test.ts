/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, render } from '@testing-library/vue';
import { h, KeepAlive, nextTick } from 'vue';
import { afterEach, expect, test, vi } from 'vitest';
import PageWithHeader from '@/components/global/PageWithHeader.vue';
import { mainRouter } from '@/router.js';
import MobileFooterMenu from '@/ui/_common_/mobile-footer-menu.vue';

vi.mock('@/navbar.js', () => ({ navbarItemDef: {} }));
vi.mock('@/os.js', () => ({}));
vi.mock('@/i.js', () => ({ $i: { id: 'me', policies: {} }, iAmModerator: false }));

afterEach(cleanup);

test('Home switches from notifications and only scrolls the visible timeline on a second tap', async () => {
	const scrollToTop = vi.fn();
	mainRouter.replace('/my/notifications');
	const { container } = render({
		render: () => [
			h(MobileFooterMenu),
			h(KeepAlive, null, () => {
				const path = mainRouter.currentRoute.value.path;
				return h(PageWithHeader, {
					key: path,
					independentScroll: path !== '/my/notifications',
					onScrollToTop: () => scrollToTop(path),
				});
			}),
		],
	}, { global: { stubs: { MkPageHeader: true, MkStickyContainer: true } } });
	const home = container.querySelector('.ti-home')!.closest('button')!;

	home.click();
	await nextTick();
	expect(mainRouter.getCurrentFullPath()).toBe('/');
	expect(scrollToTop).not.toHaveBeenCalled();

	home.click();
	expect(scrollToTop).toHaveBeenCalledExactlyOnceWith('/');

	mainRouter.replaceByPath('/timeline?src=local#latest');
	await nextTick();
	scrollToTop.mockClear();
	home.click();
	expect(mainRouter.getCurrentFullPath()).toBe('/timeline?src=local#latest');
	expect(scrollToTop).toHaveBeenCalledExactlyOnceWith('/timeline');
});
