/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { parsePakkiRouteContext, stripQueryAndHash, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { PakkiAboutChartsTab } from './PakkiAboutChartsTab.js';
import { PakkiAboutEmojisTab } from './PakkiAboutEmojisTab.js';
import { PakkiAboutFederationTab } from './PakkiAboutFederationTab.js';
import { PakkiAboutOverviewTab } from './PakkiAboutOverviewTab.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';

export type PakkiAboutTab = 'overview' | 'emojis' | 'federation' | 'charts';

export type PakkiAboutPageProps = {
	initialTab?: string;
	tab?: PakkiAboutTab;
	onTabChange?: (tab: PakkiAboutTab) => void;
};

function normalizeAboutTab(raw: string | null | undefined, allowFederation: boolean): PakkiAboutTab {
	if (raw === 'emojis' || raw === 'charts') return raw;
	if (raw === 'federation' && allowFederation) return 'federation';
	return 'overview';
}

export function PakkiAboutPage({
	initialTab,
	tab: controlledTab,
	onTabChange,
}: PakkiAboutPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const { meta } = usePakkiInstanceMeta();

	const allowFederation = (snapshot?.federation ?? meta?.federation ?? 'all') !== 'none';

	const urlTab = useMemo(() => {
		if (!snapshot?.fullPath || stripQueryAndHash(snapshot.fullPath) !== '/about') {
			return undefined;
		}
		const ctx = parsePakkiRouteContext(snapshot.fullPath);
		return ctx.query.get('tab') ?? (ctx.hash || undefined);
	}, [snapshot?.fullPath]);

	const requestedTab = initialTab ?? urlTab;
	const [internalTab, setInternalTab] = useState<PakkiAboutTab>(() => (
		normalizeAboutTab(controlledTab ?? requestedTab, allowFederation)
	));

	useEffect(() => {
		if (controlledTab !== undefined || requestedTab == null) return;
		setInternalTab(normalizeAboutTab(requestedTab, allowFederation));
	}, [allowFederation, controlledTab, requestedTab]);

	const activeTab = normalizeAboutTab(controlledTab ?? internalTab, allowFederation);
	const claimedChartsRef = useRef(false);

	useEffect(() => {
		if (activeTab === 'charts' && !claimedChartsRef.current) {
			claimedChartsRef.current = true;
			bridge?.actions.claimAchievement?.('viewInstanceChart');
		}
	}, [activeTab, bridge]);

	const handleTabChange = useCallback((nextKey: string) => {
		const nextTab = normalizeAboutTab(nextKey, allowFederation);
		if (controlledTab === undefined) {
			setInternalTab(nextTab);
		}
		onTabChange?.(nextTab);
	}, [allowFederation, controlledTab, onTabChange]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.instanceInfo,
		icon: 'ti ti-info-circle',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<PakkiAboutTab>[]>(() => [
		{ key: 'overview', title: pakkiI18n.ts.overview },
		{ key: 'emojis', title: pakkiI18n.ts.customEmojis, icon: 'ti ti-icons' },
		...(allowFederation ? [{
			key: 'federation' as const,
			title: pakkiI18n.ts.federation,
			icon: 'ti ti-whirl',
		}] : []),
		{ key: 'charts', title: pakkiI18n.ts.charts, icon: 'ti ti-chart-line' },
	], [allowFederation]);

	const spacerWidth = activeTab === 'overview' ? '600px' : '1000px';

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab: activeTab,
		actions: [],
		swipable: true,
		onTabChange: handleTabChange,
	},
	h('div', {
		className: '_spacer',
		style: {
			['--MI_SPACER-w' as string]: spacerWidth,
			['--MI_SPACER-min' as string]: '20px',
		},
		'data-pakki-about-page': activeTab,
	},
	activeTab === 'overview' && h(PakkiAboutOverviewTab),
	activeTab === 'emojis' && h(PakkiAboutEmojisTab),
	activeTab === 'federation' && allowFederation && h(PakkiAboutFederationTab),
	activeTab === 'charts' && h(PakkiAboutChartsTab),
	),
	);
}
