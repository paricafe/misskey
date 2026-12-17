/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiEmojisV2LocalTab } from './PakkiEmojisV2LocalTab.js';
import { PakkiEmojisV2RegisterTab } from './PakkiEmojisV2RegisterTab.js';
import { PakkiEmojisV2RemoteTab } from './PakkiEmojisV2RemoteTab.js';
import styles from './pakki-admin-content.module.scss';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';

export type PakkiEmojisV2Tab = 'local' | 'remote' | 'register';

export type PakkiAdminEmojisV2PageProps = {
	initialTab?: PakkiEmojisV2Tab;
};

export function PakkiAdminEmojisV2Page({
	initialTab = 'local',
}: PakkiAdminEmojisV2PageProps) {
	const [tab, setTab] = useState<PakkiEmojisV2Tab>(initialTab);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.customEmojis,
		icon: 'ti ti-icons',
		needWideArea: true,
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const tabs = useMemo<readonly PakkiTab<PakkiEmojisV2Tab>[]>(() => [
		{ key: 'local', title: pakkiI18n.ts.local },
		{ key: 'remote', title: pakkiI18n.ts.remote },
		{ key: 'register', title: pakkiI18n.ts._customEmojisManager._local.tabTitleRegister },
	], []);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs,
		tab,
		actions: [],
		swipable: false,
		onTabChange: (next) => {
			if (next === 'remote' || next === 'register') {
				setTab(next);
			} else {
				setTab('local');
			}
		},
	},
	h('div', {
		className: styles.spacerBox,
		'data-pakki-admin-emojis': 'v2',
	},
	tab === 'local'
		? h(PakkiEmojisV2LocalTab)
		: tab === 'remote'
			? h(PakkiEmojisV2RemoteTab)
			: h(PakkiEmojisV2RegisterTab),
	),
	);
}
