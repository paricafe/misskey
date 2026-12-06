/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApiGet } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiMfmContext } from '../../../mfm/mfm-context.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFormSplit } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import { PakkiMiniChart } from '../../shared/PakkiCharts.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import styles from '../pakki-community.module.scss';

type FederationState =
	| 'all'
	| 'federating'
	| 'subscribing'
	| 'publishing'
	| 'suspended'
	| 'silenced'
	| 'blocked'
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

function getInstanceStatusText(instance: Misskey.entities.FederationInstance): string {
	if (instance.isSuspended) return 'Suspended';
	if (instance.isBlocked) return 'Blocked';
	if (instance.isSilenced) return 'Silenced';
	if (instance.isNotResponding) return 'Error';
	return 'Alive';
}

function getStateFlags(state: FederationState): Record<string, boolean> {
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

function InstanceCardMini({ instance }: { instance: Misskey.entities.FederationInstance }) {
	const mfmCtx = usePakkiMfmContext();
	const [chartValues, setChartValues] = useState<number[] | null>(null);

	useEffect(() => {
		let cancelled = false;
		void pakkiApiGet<Misskey.entities.ChartsInstanceResponse>('charts/instance', {
			host: instance.host,
			limit: 17,
			span: 'day',
		}).then((res) => {
			if (cancelled) return;
			const received = Array.isArray(res?.requests?.received) ? res.requests.received.slice(1) : [];
			setChartValues(received);
		}).catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [instance.host]);

	const iconSrc = useMemo(() => {
		if (instance.iconUrl) {
			return mfmCtx?.getProxiedImageUrl ? mfmCtx.getProxiedImageUrl(instance.iconUrl, 'preview') : instance.iconUrl;
		}
		if (instance.faviconUrl) {
			return mfmCtx?.getProxiedImageUrl ? mfmCtx.getProxiedImageUrl(instance.faviconUrl, 'preview') : instance.faviconUrl;
		}
		return '/client-assets/dummy.png';
	}, [instance.faviconUrl, instance.iconUrl, mfmCtx]);

	return h('div', {
		className: cx(
			styles.instanceCard,
			instance.isNotResponding && styles.instanceCardYellow,
			instance.isBlocked && styles.instanceCardRed,
			instance.isSuspended && styles.instanceCardGray,
			instance.isSilenced && styles.instanceCardBlue,
		),
		'data-pakki-instance-card': instance.host,
	},
	h('img', {
		src: iconSrc,
		alt: '',
		loading: 'lazy',
		className: styles.instanceCardIcon,
	}),
	h('div', { className: styles.instanceCardBody },
		h('span', { className: styles.instanceCardHost }, instance.name ?? instance.host),
		h('span', { className: cx('_monospace', styles.instanceCardSub) },
			h('b', null, instance.host),
			` / ${instance.softwareName || '?'} ${instance.softwareVersion ?? ''}`,
		),
	),
	chartValues && h(PakkiMiniChart, {
		src: chartValues,
		className: styles.instanceCardChart,
	}),
	);
}

export function PakkiAboutFederationTab() {
	const bridge = useOptionalPakkiBridge();
	const [hostQuery, setHostQuery] = useState('');
	const [state, setState] = useState<FederationState>('federating');
	const [sort, setSort] = useState<FederationSort>('+pubSub');

	const stateItems = useMemo<readonly PakkiSelectItem<FederationState>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'all' },
		{ label: pakkiI18n.ts.federating, value: 'federating' },
		{ label: pakkiI18n.ts.subscribing, value: 'subscribing' },
		{ label: pakkiI18n.ts.publishing, value: 'publishing' },
		{ label: pakkiI18n.ts.suspended, value: 'suspended' },
		{ label: pakkiI18n.ts.silence, value: 'silenced' },
		{ label: pakkiI18n.ts.blocked, value: 'blocked' },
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
		reloadKey: `${hostQuery}:${state}:${sort}`,
		params: () => ({
			sort,
			host: hostQuery !== '' ? hostQuery : null,
			...getStateFlags(state),
		}),
	});

	return h('div', { className: '_gaps', 'data-pakki-about-tab': 'federation' },
		h('div', null,
			h(PakkiInput, {
				value: hostQuery,
				debounce: true,
				label: pakkiI18n.ts.host,
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				onChange: (val) => setHostQuery(String(val)),
			}),
			h(PakkiFormSplit, { style: { marginTop: 'var(--MI-margin, 16px)' } },
				h(PakkiSelect<FederationState>, {
					value: state,
					items: stateItems,
					label: pakkiI18n.ts.state,
					onChange: setState,
				}),
				h(PakkiSelect<FederationSort>, {
					value: sort,
					items: sortItems,
					label: pakkiI18n.ts.sort,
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
						h('div', { className: styles.federationItems },
							paginator.items.map((inst) => {
								const href = `/instance-info/${encodeURIComponent(inst.host)}`;
								return h('a', {
									key: inst.id,
									href,
									title: `Status: ${getInstanceStatusText(inst)}`,
									className: styles.federationLink,
									onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
										if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0 && bridge) {
											ev.preventDefault();
											bridge.actions.navigate(href);
										}
									},
								}, h(InstanceCardMini, { instance: inst }));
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
	);
}
