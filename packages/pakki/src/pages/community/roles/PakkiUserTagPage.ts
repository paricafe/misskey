/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';
import type * as Misskey from 'misskey-js';
import { h } from '../../../shell/h.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiUserList } from '../../shared/PakkiUserCard.js';
import { decodePathSegment, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';

export type PakkiUserTagPageProps = {
	tag: string;
};

export function PakkiUserTagPage({ tag }: PakkiUserTagPageProps) {
	const decodedTag = useMemo(() => decodePathSegment(tag), [tag]);

	const metadata = useMemo(() => ({
		title: decodedTag,
		icon: 'ti ti-user-search',
	}), [decodedTag]);
	usePakkiPageMetadata(metadata, [decodedTag]);

	const paginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'hashtags/users',
		initialLimit: 30,
		subsequentLimit: 30,
		offsetMode: true,
		reloadKey: decodedTag,
		params: () => ({
			tag: decodedTag,
			origin: 'combined',
			sort: '+follower',
		}),
	});

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '1200px' },
		'data-pakki-user-tag-page': decodedTag,
	},
	h('div', { className: '_gaps_s' },
		h(PakkiUserList<Misskey.entities.UserDetailed>, { paginator }),
	),
	),
	);
}
