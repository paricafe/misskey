/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, readonly, computed } from 'vue';
import type { Ref } from 'vue';
import { createVisibilityAwareInterval } from './interval.js';

const time = ref(Date.now());

export const TIME_UPDATE_INTERVAL = 10000;

export const lowresTime = readonly(time);

let cachedBucketMs = -1;
let cachedBucketRef: Ref<number> | null = null;

export function useLowresTime(): Ref<number> {
	const now = Date.now();
	if (time.value >= now) return lowresTime;
	if (now === cachedBucketMs && cachedBucketRef != null) {
		return cachedBucketRef;
	}
	cachedBucketMs = now;
	cachedBucketRef = computed(() => (time.value >= now ? time.value : now));
	return cachedBucketRef;
}

createVisibilityAwareInterval(() => {
	const now = Date.now();
	time.value = now;
	if (now >= cachedBucketMs) {
		cachedBucketRef = null;
		cachedBucketMs = -1;
	}
}, TIME_UPDATE_INTERVAL);
