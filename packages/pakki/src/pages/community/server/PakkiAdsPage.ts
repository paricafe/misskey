/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiAdPreviewCard } from '../../shared/PakkiAdPreview.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';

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
			ads.map((ad) => h(PakkiAdPreviewCard, { key: ad.id, ad })),
		)
		: h(PakkiResult, { type: 'empty' }),
	),
	);
}
