/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { pakkiI18n } from '../../../core/runtime.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSplit } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { getPakkiInstanceStatusText, PakkiInstanceCardMini } from '../../shared/PakkiInstanceCardMini.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { PakkiHoverTooltipLink } from './overview-shared.js';
import styles from './pakki-admin-overview.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';

type FederationState =
	| 'all'
	| 'federating'
	| 'subscribing'
	| 'publishing'
	| 'suspended'
	| 'blocked'
	| 'silenced'
	| 'notResponding';

type FederationSort =
	| '+pubSub'
	| '-pubSub'
	| '+notes'
	| '-notes'
	| '+users'
	| '-users'
	| '+following'
	| '-following'
	| '+followers'
	| '-followers'
	| '+firstRetrievedAt'
	| '-firstRetrievedAt';

function getStateParams(state: FederationState): Record<string, boolean> {
	switch (state) {
		case 'federating':
			return { federating: true, suspended: false, blocked: false };
		case 'subscribing':
			return { subscribing: true, suspended: false, blocked: false };
		case 'publishing':
			return { publishing: true, suspended: false, blocked: false };
		case 'suspended':
			return { suspended: true };
		case 'blocked':
			return { blocked: true };
		case 'silenced':
			return { silenced: true };
		case 'notResponding':
			return { notResponding: true };
		default:
			return {};
	}
}

export function PakkiAdminFederationPage() {
	const [host, setHost] = useState('');
	const [state, setState] = useState<FederationState>('federating');
	const [sort, setSort] = useState<FederationSort>('+pubSub');

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.federation,
		icon: 'ti ti-whirl',
	}), []);

	usePakkiPageMetadata(metadata);

	const stateItems = useMemo<readonly PakkiSelectItem<FederationState>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'all' },
		{ label: pakkiI18n.ts.federating, value: 'federating' },
		{ label: pakkiI18n.ts.subscribing, value: 'subscribing' },
		{ label: pakkiI18n.ts.publishing, value: 'publishing' },
		{ label: pakkiI18n.ts.suspended, value: 'suspended' },
		{ label: pakkiI18n.ts.blocked, value: 'blocked' },
		{ label: pakkiI18n.ts.silence, value: 'silenced' },
		{ label: pakkiI18n.ts.notResponding, value: 'notResponding' },
	], []);

	const sortItems = useMemo<readonly PakkiSelectItem<FederationSort>[]>(() => [
		{ label: `${pakkiI18n.ts.pubSub} (${pakkiI18n.ts.descendingOrder})`, value: '+pubSub' },
		{ label: `${pakkiI18n.ts.pubSub} (${pakkiI18n.ts.ascendingOrder})`, value: '-pubSub' },
		{ label: `${pakkiI18n.ts.notes} (${pakkiI18n.ts.descendingOrder})`, value: '+notes' },
		{ label: `${pakkiI18n.ts.notes} (${pakkiI18n.ts.ascendingOrder})`, value: '-notes' },
		{ label: `${pakkiI18n.ts.users} (${pakkiI18n.ts.descendingOrder})`, value: '+users' },
		{ label: `${pakkiI18n.ts.users} (${pakkiI18n.ts.ascendingOrder})`, value: '-users' },
		{ label: `${pakkiI18n.ts.following} (${pakkiI18n.ts.descendingOrder})`, value: '+following' },
		{ label: `${pakkiI18n.ts.following} (${pakkiI18n.ts.ascendingOrder})`, value: '-following' },
		{ label: `${pakkiI18n.ts.followers} (${pakkiI18n.ts.descendingOrder})`, value: '+followers' },
		{ label: `${pakkiI18n.ts.followers} (${pakkiI18n.ts.ascendingOrder})`, value: '-followers' },
		{ label: `${pakkiI18n.ts.registeredAt} (${pakkiI18n.ts.descendingOrder})`, value: '+firstRetrievedAt' },
		{ label: `${pakkiI18n.ts.registeredAt} (${pakkiI18n.ts.ascendingOrder})`, value: '-firstRetrievedAt' },
	], []);

	const paginator = usePakkiPaginator<Misskey.entities.FederationInstance>({
		endpoint: 'federation/instances',
		initialLimit: 10,
		subsequentLimit: 10,
		offsetMode: true,
		reloadKey: `${host}:${state}:${sort}`,
		params: () => ({
			sort,
			host: host !== '' ? host : null,
			...getStateParams(state),
		}),
	});

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-federation': 'true',
	},
	h('div', { className: '_gaps' },
		h('div', null,
			h(PakkiInput, {
				value: host,
				debounce: true,
				label: pakkiI18n.ts.host,
				ariaLabel: pakkiI18n.ts.host,
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				onChange: (next) => setHost(String(next)),
			}),
			h(PakkiFormSplit, { style: { marginTop: 'var(--MI-margin, 16px)' } },
				h(PakkiSelect<FederationState>, {
					value: state,
					items: stateItems,
					label: pakkiI18n.ts.state,
					ariaLabel: pakkiI18n.ts.state,
					onChange: setState,
				}),
				h(PakkiSelect<FederationSort>, {
					value: sort,
					items: sortItems,
					label: pakkiI18n.ts.sort,
					ariaLabel: pakkiI18n.ts.sort,
					onChange: setSort,
				}),
			),
		),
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
					: h('div', { className: '_gaps' },
						h('div', { className: styles.federationInstancesGrid },
							paginator.items.map((inst) => {
								const statusText = pakkiI18n.tsx._pakki.statusWithValue({ status: getPakkiInstanceStatusText(inst, true) });
								return h(PakkiHoverTooltipLink, {
									key: inst.id,
									href: `/instance-info/${encodeURIComponent(inst.host)}`,
									tooltipText: statusText,
								}, h(PakkiInstanceCardMini, { instance: inst }));
							}),
						),
						paginator.canFetchOlder && h('div', { style: { display: 'flex', justifyContent: 'center' } },
							paginator.moreFetching
								? h(PakkiLoading)
								: h(PakkiButton, {
									primary: true,
									rounded: true,
									onClick: () => {
										void paginator.fetchOlder();
									},
								}, pakkiI18n.ts.loadMore),
						),
					),
	),
	),
	);
}
