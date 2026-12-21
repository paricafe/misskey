/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiPopupMenu } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { decodePathSegment, usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import styles from './pakki-discovery.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';

export type PakkiTagPageProps = {
	tag: string;
};

export function PakkiTagPage({ tag }: PakkiTagPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const decodedTag = useMemo(() => decodePathSegment(tag), [tag]);

	const metadata = useMemo(() => ({
		title: decodedTag,
		icon: 'ti ti-hash',
	}), [decodedTag]);
	usePakkiPageMetadata(metadata, [decodedTag]);

	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/search-by-tag',
		initialLimit: 10,
		reloadKey: decodedTag,
		params: () => ({
			tag: decodedTag,
			excludeDirectMessages: true,
		}),
	});

	const handlePost = useCallback(async () => {
		if (bridge?.actions.openPostWithHashtag) {
			await bridge.actions.openPostWithHashtag(decodedTag);
		} else if (bridge?.actions.openCompose) {
			await bridge.actions.openCompose({ initialText: `#${decodedTag} ` });
		}
		await paginator.reload();
	}, [bridge, decodedTag, paginator]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		icon: 'ti ti-dots',
		text: pakkiI18n.ts.more,
		handler: (ev) => {
			void pakkiPopupMenu([{
				text: pakkiI18n.ts.embed,
				icon: 'ti ti-code',
				action: () => {
					void bridge?.actions.openEmbedCode?.('tags', decodedTag);
				},
			}], ev.currentTarget);
		},
	}], [bridge, decodedTag]);

	const footer = snapshot?.user
		? h('div', { className: styles.tagFooter },
			h('div', {
				className: '_spacer',
				style: {
					['--MI_SPACER-w' as string]: '800px',
					['--MI_SPACER-min' as string]: '16px',
					['--MI_SPACER-max' as string]: '16px',
				},
			},
			h(PakkiButton, {
				rounded: true,
				primary: true,
				className: styles.tagPostButton,
				onClick: () => void handlePost(),
			}, h('i', { className: 'ti ti-pencil' }), pakkiI18n.ts.postToHashtag),
			),
		)
		: undefined;

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		tabs: [],
		footer,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-tag-page': decodedTag,
	},
	h(PakkiNotesTimeline, {
		paginator,
		pullToRefresh: true,
		withControl: true,
	}),
	),
	);
}
