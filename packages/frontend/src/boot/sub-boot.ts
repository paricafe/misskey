/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp, defineAsyncComponent } from 'vue';
import { common } from './common.js';
import { emojiPicker } from '@/utility/emoji-picker.js';
import UiMinimum from '@/ui/minimum.vue';
import { isPakkiModeActive } from '@/ui/ui-modes.js';
import { $i } from '@/i.js';
import { preloadInteractiveComponents } from '@/utility/interactive-components.js';

export async function subBoot() {
	const { isClientUpdated } = await common(async () => {
		if ($i && window.location.pathname.startsWith('/share')) {
			await preloadInteractiveComponents().catch(() => {});
		}
		if (isPakkiModeActive() && !window.location.pathname.startsWith('/install-extensions')) {
			const pakkiComponent = await import('@/ui/pakki.vue').then((mod) => mod.default);
			return createApp(pakkiComponent);
		}
		return createApp(UiMinimum);
	});

	emojiPicker.init();
}
