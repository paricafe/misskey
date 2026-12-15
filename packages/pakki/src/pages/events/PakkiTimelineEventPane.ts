/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect } from 'react';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import { h } from '../../shell/h.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import type { ReactNode } from 'react';

export type PakkiTimelineEventPaneProps = {
	eventTab: ActiveEventTabConfig;
	active: boolean;
	onReady?: () => void;
};

export function PakkiTimelineEventPane({ eventTab, onReady }: PakkiTimelineEventPaneProps): ReactNode {
	useEffect(() => {
		onReady?.();
	}, [onReady]);

	return h('div', { className: '_spacer', style: { ['--MI_SPACER-w' as string]: '640px' } },
		h(PakkiResult, { type: 'empty', text: eventTab.title }),
	);
}
