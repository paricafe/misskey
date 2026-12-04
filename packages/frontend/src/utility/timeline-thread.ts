/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setPakkiThreadConversationLookup } from '@pakki/timeline/thread-lookup.js';
import { getCachedThreadConversation } from '@/utility/thread-conversation-cache.js';

setPakkiThreadConversationLookup(getCachedThreadConversation);

export {
	SAME_PAGE_MAX_INDEX_DISTANCE,
	SAME_PAGE_MAX_TIME_GAP_MS,
	buildTimelineThreadEntries,
} from '@pakki/timeline/timeline-thread.js';
export type {
	PakkiThreadNode,
	PakkiTimelineEntry,
} from '@pakki/timeline/timeline-thread.js';
