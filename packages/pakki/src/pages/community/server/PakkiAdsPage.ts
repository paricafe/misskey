/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { host as configHost, url as localUrl } from '@@/js/config.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiStoreValue } from '../../../core/settings-context.js';
import { pakkiSuccess } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import styles from '../pakki-community.module.scss';

type AdItem = Misskey.entities.MetaLite['ads'][number];
const EMPTY_MUTED_ADS: string[] = [];

function PakkiAdCard({ ad }: { ad: AdItem }) {
	const bridge = useOptionalPakkiBridge();
	const [mutedAds, setMutedAds] = usePakkiStoreValue<string[]>('mutedAds', EMPTY_MUTED_ADS);
	const [showMenu, setShowMenu] = useState(false);

	const isSelf = ad.url.startsWith(localUrl);
	const relativePath = isSelf ? ad.url.substring(localUrl.length) || '/' : ad.url;

	const handleToggleMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		ev.preventDefault();
		ev.stopPropagation();
		setShowMenu((prev) => !prev);
	}, []);

	const handleReduceFrequency = useCallback(async () => {
		if (!mutedAds.includes(ad.id)) {
			await setMutedAds([...mutedAds, ad.id]);
		}
		await pakkiSuccess();
		setShowMenu(false);
	}, [ad.id, mutedAds, setMutedAds]);

	if (showMenu) {
		return h('div', { className: styles.adMenu, 'data-pakki-ad-menu': ad.id },
			h('div', null, `Ads by ${configHost}`),
			ad.ratio !== 0 && h(PakkiButton, {
				className: styles.adMenuButton,
				onClick: () => {
					void handleReduceFrequency();
				},
			}, pakkiI18n.ts._ad.reduceFrequencyOfThisAd),
			h('button', {
				type: 'button',
				className: '_textButton',
				onClick: () => setShowMenu(false),
			}, pakkiI18n.ts._ad.back),
		);
	}

	return h('div', { className: styles.adBox, 'data-pakki-ad': ad.id },
		h('a', {
			href: isSelf ? relativePath : ad.url,
			rel: isSelf ? undefined : 'nofollow noopener',
			target: isSelf ? undefined : '_blank',
			className: styles.adLink,
			onClick: isSelf
				? (ev: ReactMouseEvent<HTMLAnchorElement>) => {
					if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0 && bridge) {
						ev.preventDefault();
						bridge.actions.navigate(relativePath);
					}
				}
				: undefined,
		},
		h('img', { src: ad.imageUrl, alt: '', className: styles.adImg }),
		h('button', {
			type: 'button',
			className: cx('_button', styles.adInfoBtn),
			'aria-label': pakkiI18n.ts.info,
			onClick: handleToggleMenu,
		}, h('i', { className: 'ti ti-info-circle', 'aria-hidden': true })),
		),
	);
}

export function PakkiAdsPage() {
	const snapshot = useOptionalPakkiSnapshot();
	const { meta } = usePakkiInstanceMeta();

	const isPakkiUi = snapshot
		? (snapshot.uiMode === 'pakki' || snapshot.uiMode === 'pakki-standalone')
		: true;

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.ads,
		icon: 'ti ti-ad',
	}), []);
	usePakkiPageMetadata(metadata);

	const ads = meta?.ads ?? [];

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '500px' },
		'data-pakki-ads-page': isPakkiUi ? 'pakki-empty' : 'active',
	},
	!isPakkiUi && ads.length > 0
		? h('div', { className: '_gaps' },
			ads.map((ad) => h(PakkiAdCard, { key: ad.id, ad })),
		)
		: h(PakkiResult, { type: 'empty' }),
	),
	);
}
