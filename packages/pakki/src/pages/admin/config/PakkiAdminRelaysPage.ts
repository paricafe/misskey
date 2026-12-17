/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { pakkiAlert, pakkiInputText } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiSearchMarker } from '../../settings/shell/PakkiSearchMarker.js';
import { extractAdminApiErrorMessage, renderAdminLoadFallback } from './admin-config-helpers.js';
import styles from './pakki-admin-config.module.scss';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';

export function PakkiAdminRelaysPage() {
	const [relays, setRelays] = useState<Misskey.entities.AdminRelaysListResponse>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<Error | null>(null);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.relays,
		icon: 'ti ti-planet',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const refresh = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const relayList = await pakkiApi<Misskey.entities.AdminRelaysListResponse>('admin/relays/list', {});
			setRelays(Array.isArray(relayList) ? relayList : []);
		} catch (err) {
			setError(err instanceof Error ? err : new Error(extractAdminApiErrorMessage(err)));
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	const addRelay = useCallback(async () => {
		const { canceled, result: inbox } = await pakkiInputText({
			title: pakkiI18n.ts.addRelay,
			type: 'url',
			placeholder: pakkiI18n.ts.inboxUrl,
		});
		if (canceled || inbox == null) return;
		try {
			await pakkiApi('admin/relays/add', { inbox });
			await refresh();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: extractAdminApiErrorMessage(err),
			});
		}
	}, [refresh]);

	const removeRelay = useCallback(async (inbox: string) => {
		try {
			await pakkiApi('admin/relays/remove', { inbox });
			await refresh();
		} catch (err) {
			await pakkiAlert({
				type: 'error',
				text: extractAdminApiErrorMessage(err),
			});
		}
	}, [refresh]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		icon: 'ti ti-plus',
		text: pakkiI18n.ts.addRelay,
		handler: () => {
			void addRelay();
		},
	}], [addRelay]);

	const fallback = renderAdminLoadFallback({
		loading,
		error,
		onRetry: () => {
			void refresh();
		},
	});

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		tabs: [],
	},
	h('div', {
		className: `_spacer ${styles.pageSpacerWide}`,
		'data-pakki-admin-page': 'relays',
	},
	h(PakkiSearchMarker, {
		path: '/admin/relays',
		label: pakkiI18n.ts.relays,
		keywords: ['relays'],
		icon: 'ti ti-planet',
	},
	fallback ?? h('div', { className: '_gaps' },
		relays.map((relay) => {
			const iconNode = relay.status === 'accepted'
				? h('i', { className: cx('ti ti-check', styles.relayStatusIcon), style: { color: 'var(--MI_THEME-success)' }, 'aria-hidden': true })
				: relay.status === 'rejected'
					? h('i', { className: cx('ti ti-ban', styles.relayStatusIcon), style: { color: 'var(--MI_THEME-error)' }, 'aria-hidden': true })
					: h('i', { className: cx('ti ti-clock', styles.relayStatusIcon), 'aria-hidden': true });

			return h('div', {
				key: relay.inbox,
				className: cx('_panel', styles.relayCard),
				'data-pakki-relay-inbox': relay.inbox,
			},
			h('div', { className: styles.relayInbox }, relay.inbox),
			h('div', { className: styles.relayStatusRow },
				iconNode,
				h('span', null, pakkiI18n.ts._relayStatus[relay.status]),
			),
			h(PakkiButton, {
				inline: true,
				danger: true,
				onClick: () => {
					void removeRelay(relay.inbox);
				},
			}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.remove),
			);
		}),
	),
	),
	),
	);
}
