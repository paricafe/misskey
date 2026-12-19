/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, useEffect } from 'react';
import type { ActiveEventTabConfig } from '@@/js/events/event-tab.js';
import { h } from '../../shell/h.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { lazyNamedExport } from '../shared/lazy-route.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import type { ReactNode } from 'react';

const LazyPakkiRecapCover = lazyNamedExport(
	() => import('../recap/PakkiRecapCover.js'),
	'PakkiRecapCover',
);

export type PakkiTimelineEventPaneProps = {
	eventTab: ActiveEventTabConfig;
	active: boolean;
	onReady?: () => void;
};

export function PakkiTimelineEventPane({ eventTab, active, onReady }: PakkiTimelineEventPaneProps): ReactNode {
	const isRecap = eventTab.id.startsWith('recap-');

	useEffect(() => {
		if (!isRecap) onReady?.();
	}, [isRecap, onReady]);

	if (isRecap) {
		return h(Suspense, {
			fallback: h('div', {
				className: '_spacer',
				'data-pakki-event-loading': 'true',
				style: {
					['--MI_SPACER-w' as string]: '640px',
					minHeight: '60dvh',
					display: 'flex',
					alignItems: 'center',
					justifyContent: 'center',
				},
			}, h(PakkiLoading)),
		},
		h(LazyPakkiRecapCover, { eventTab, active, onReady }),
		);
	}

	return h('div', { className: '_spacer', style: { ['--MI_SPACER-w' as string]: '640px' } },
		h(PakkiResult, { type: 'empty', text: eventTab.title }),
	);
}
