/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { InjectionKey, Ref, ComputedRef, ShallowRef } from 'vue';
import type { PageMetadata } from '@/page.js';
import type { Router } from '@/router.js';
import type { NoteViewStateCache } from '@/composables/use-note-view-cache.js';
import type { EmojiPickerScrollController } from '@@/js/emoji-picker-viewport.js';

export const DI = {
	routerCurrentDepth: Symbol() as InjectionKey<number>,
	router: Symbol() as InjectionKey<Router>,
	mock: Symbol() as InjectionKey<boolean>,
	noteViewStateCache: Symbol() as InjectionKey<NoteViewStateCache>,
	notePollResults: Symbol() as InjectionKey<Map<string, Ref<boolean>>>,
	noteMediaHidden: Symbol() as InjectionKey<Map<string, boolean>>,
	pageMetadata: Symbol() as InjectionKey<Ref<PageMetadata | null>>,
	viewId: Symbol() as InjectionKey<string>,
	currentStickyTop: Symbol() as InjectionKey<Ref<number>>,
	currentStickyBottom: Symbol() as InjectionKey<Ref<number>>,
	mfmEmojiReactCallback: Symbol() as InjectionKey<(emoji: string) => void>,
	inModal: Symbol() as InjectionKey<boolean>,
	inAppSearchMarkerId: Symbol() as InjectionKey<Ref<string | null>>,
	inChannel: Symbol() as InjectionKey<ComputedRef<string | null> | null>,
	mkLightboxItemMediaEl: Symbol() as InjectionKey<Ref<HTMLVideoElement | HTMLAudioElement | null>>,
	timelinePanelVisible: Symbol() as InjectionKey<ComputedRef<boolean>>,
	timelineSwipeHint: Symbol() as InjectionKey<ShallowRef<{ fromKey: string; toKey: string; progress: number } | null>>,
	emojiPickerScrollController: Symbol() as InjectionKey<EmojiPickerScrollController>,
	emojiPickerRetryEpoch: Symbol() as InjectionKey<Ref<number>>,
	pageScrollRestoring: Symbol() as InjectionKey<Ref<boolean>>,
};
