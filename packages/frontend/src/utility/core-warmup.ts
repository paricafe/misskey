/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { ChunkWarmupPriority } from '@@/js/chunk-warmup.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { navbarItemDef } from '@/navbar.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import {
	loadDriveFileSelectDialog,
	loadEmojiPicker,
	loadLaunchPad,
	loadPostForm,
	loadUploaderDialog,
} from '@/utility/interactive-components.js';
import {
	enqueueFrontendTaskWarmup,
	enqueueResolvedRouteWarmup,
} from '@/utility/route-warmup.js';
import { initClassicEmojiWarmup } from '@/utility/emoji-warmup.js';

function enqueueFrontendRoute(fullPath: string, priority: ChunkWarmupPriority): void {
	enqueueResolvedRouteWarmup(fullPath, mainRouter.resolve(fullPath), priority);
}

export function startFrontendCoreWarmup(options: { uiStyle?: string | null } = {}): void {
	const currentAccount = $i;
	const signedIn = currentAccount != null;
	const isDeck = options.uiStyle === 'deck';

	if (signedIn) {
		enqueueFrontendTaskWarmup('dialog:post-form', loadPostForm, 0);
		enqueueFrontendTaskWarmup('dialog:emoji-picker', () => loadEmojiPicker().then((res) => {
			initClassicEmojiWarmup();
			return res;
		}), 0);
		enqueueFrontendTaskWarmup('dialog:launchpad', loadLaunchPad, 0);
		enqueueFrontendTaskWarmup('dialog:drive-file-select', loadDriveFileSelectDialog, 0);
		enqueueFrontendTaskWarmup('dialog:uploader', loadUploaderDialog, 0);
	}

	enqueueFrontendRoute('/notes/_warmup_', 1);
	enqueueFrontendRoute('/@_warmup_', 1);
	if (signedIn) {
		enqueueFrontendRoute('/my/notifications', 1);
	}
	if (!isDeck) {
		enqueueFrontendRoute('/explore', 1);
		enqueueFrontendRoute('/search', 1);
	}
	if (currentAccount != null && (currentAccount.policies.chatAvailability !== 'unavailable' || instance.federation !== 'none')) {
		enqueueFrontendRoute('/chat', 1);
		enqueueFrontendRoute('/chat/user/_warmup_', 1);
	}

	if (!isDeck) {
		for (const itemKey of prefer.s.menu) {
			if (itemKey === '-') continue;
			const def = navbarItemDef[itemKey];
			if (!def?.to) continue;
			if (def.show != null && def.show.value === false) continue;
			enqueueFrontendRoute(def.to, 2);
		}
	}
	if (signedIn) {
		enqueueFrontendRoute('/settings', 2);
	}
}
