/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiApiWithDialog } from '../../overlays/PakkiOverlayHost.js';
import { PakkiTip } from '../../overlays/PakkiTip.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import { PakkiPaginationControl, PakkiResult, usePakkiPageMetadata, usePakkiPaginator } from '../shared/index.js';
import {
	PakkiClipPreview,
	PakkiMyLoadMoreSentinel,
	openPakkiClipFormDialog,
	usePakkiTipDismissal,
} from './my-helpers.js';
import styles from './pakki-my.module.scss';

export type PakkiMyClipsTab = 'my' | 'favorites';

export type PakkiMyClipsPageProps = {
	initialTab?: PakkiMyClipsTab;
	className?: string;
	style?: CSSProperties;
};

export function PakkiMyClipsPage({
	initialTab = 'my',
	className,
	style,
}: PakkiMyClipsPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const { dismissed, handleClose, handleHideAll } = usePakkiTipDismissal('clips');
	const [tab, setTab] = useState<PakkiMyClipsTab>(initialTab);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.clip,
		icon: 'ti ti-paperclip',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<PakkiMyClipsTab>[]>(() => [
		{ key: 'my', title: pakkiI18n.ts.myClips, icon: 'ti ti-paperclip' },
		{ key: 'favorites', title: pakkiI18n.ts.favorites, icon: 'ti ti-heart' },
	], []);

	const myPaginator = usePakkiPaginator<Misskey.entities.Clip>({
		endpoint: 'clips/list',
		initialLimit: 10,
		subsequentLimit: 20,
		enabled: tab === 'my',
		params: {},
	});

	const favoritesPaginator = usePakkiPaginator<Misskey.entities.Clip>({
		endpoint: 'clips/my-favorites',
		noPaging: true,
		enabled: tab === 'favorites',
		params: {},
	});

	const handleCreate = useCallback(async () => {
		const { canceled, result } = await openPakkiClipFormDialog({
			title: pakkiI18n.ts.createNewClip,
		});
		if (canceled) return;
		await pakkiApiWithDialog('clips/create', {
			name: result.name,
			description: result.description.trim() === '' ? null : result.description,
			isPublic: result.isPublic,
		});
		bridge?.actions.invalidateCache?.('clips');
		await myPaginator.reload();
	}, [bridge, myPaginator]);

	const renderPaginatorList = (paginator: typeof myPaginator) => h('div', { className: styles.sectionStack },
		h(PakkiPaginationControl, { paginator }),
		paginator.fetching
			? h(PakkiLoading)
			: paginator.error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void paginator.init();
						},
					}, pakkiI18n.ts.retry),
				)
				: paginator.items.length === 0
					? h(PakkiResult, { type: 'empty' })
					: h('div', { className: styles.assetList },
						paginator.items.map((clip) => h(PakkiClipPreview, {
							key: clip.id,
							clip,
							noUserInfo: true,
						})),
						h(PakkiMyLoadMoreSentinel, {
							canFetchMore: paginator.canFetchOlder,
							fetching: paginator.fetching,
							moreFetching: paginator.moreFetching,
							onLoadMore: () => {
								void paginator.fetchOlder();
							},
						}),
					),
	);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		onTabChange: (next) => setTab(next === 'favorites' ? 'favorites' : 'my'),
		swipable: true,
		enableHorizontalSwipe: snapshot?.enableHorizontalSwipe ?? true,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-my-page': 'clips',
		'data-pakki-my-clips-tab': tab,
	},
	h('div', { className: styles.sectionStack },
		h(PakkiTip, {
			k: 'clips',
			dismissed,
			onClose: handleClose,
			onHideAll: handleHideAll,
		}, pakkiI18n.ts._clip.tip),
		tab === 'my'
			? h('div', { className: styles.sectionStack },
				h('div', { className: styles.centeredActionRow },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						onClick: () => {
							void handleCreate();
						},
					}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
				),
				renderPaginatorList(myPaginator),
			)
			: renderPaginatorList(favoritesPaginator),
	),
	),
	);
}
