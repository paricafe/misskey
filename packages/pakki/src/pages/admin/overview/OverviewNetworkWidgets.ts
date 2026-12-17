/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { pakkiApi, pakkiApiGet } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { formatPakkiNumber } from '../../../note/pakki-note-actions.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiBarChart, PakkiDoughnutChart, PakkiLineChart } from '../../shared/PakkiCharts.js';
import { PakkiInstanceCardMini } from '../../shared/PakkiInstanceCardMini.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../../shared/PakkiUserCard.js';
import { PakkiNumberDiff } from '../shared/PakkiNumberDiff.js';
import {
	PakkiHoverTooltipLink,
	buildDailyPoints,
	handleAdminNavigationClick,
} from './overview-shared.js';
import styles from './pakki-admin-overview.module.scss';
import type { PakkiDoughnutSlice, PakkiLineChartSeries } from '../../shared/PakkiCharts.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

const POLL_INTERVAL_MS = 60_000;

export function OverviewModerators() {
	const bridge = useOptionalPakkiBridge();
	const [moderators, setModerators] = useState<Misskey.entities.UserDetailed[]>([]);
	const [fetching, setFetching] = useState(true);
	const [error, setError] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);
		setError(false);

		void pakkiApi<Misskey.entities.UserDetailed[]>('admin/show-users', {
			sort: '+lastActiveDate',
			state: 'adminOrModerator',
			limit: 30,
		}).then((res) => {
			if (cancelled) return;
			setModerators(Array.isArray(res) ? res : []);
			setFetching(false);
		}).catch(() => {
			if (!cancelled) {
				setError(true);
				setFetching(false);
			}
		});

		return () => {
			cancelled = true;
		};
	}, []);

	if (fetching) {
		return h(PakkiLoading);
	}
	if (error) {
		return h(PakkiResult, { type: 'error' });
	}

	return h('div', { className: cx('_panel', styles.moderatorsGrid), 'data-pakki-overview-moderators': 'true' },
		moderators.map((user) => {
			const to = `/admin/user/${user.id}`;
			return h('a', {
				key: user.id,
				href: to,
				className: styles.moderatorLink,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
					handleAdminNavigationClick(ev, to, bridge?.actions.navigate);
				},
			}, h(PakkiAvatar, {
				user,
				indicator: true,
				className: styles.moderatorAvatar,
			}));
		}),
	);
}

export function OverviewFederation() {
	const bridge = useOptionalPakkiBridge();
	const [subSlices, setSubSlices] = useState<PakkiDoughnutSlice[] | null>(null);
	const [pubSlices, setPubSlices] = useState<PakkiDoughnutSlice[] | null>(null);
	const [pubActive, setPubActive] = useState<number | null>(null);
	const [pubActiveDiff, setPubActiveDiff] = useState<number | null>(null);
	const [subActive, setSubActive] = useState<number | null>(null);
	const [subActiveDiff, setSubActiveDiff] = useState<number | null>(null);
	const [fetching, setFetching] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);

		const fedChartReq = pakkiApiGet<Misskey.entities.ChartsFederationResponse>('charts/federation', {
			limit: 2,
			span: 'day',
		}).then((chart) => {
			if (cancelled || !chart) return;
			if (Array.isArray(chart.pubActive) && chart.pubActive.length > 0) {
				const cur = chart.pubActive[0] ?? 0;
				const prev = chart.pubActive[1];
				setPubActive(cur);
				if (prev != null) setPubActiveDiff(cur - prev);
			}
			if (Array.isArray(chart.subActive) && chart.subActive.length > 0) {
				const cur = chart.subActive[0] ?? 0;
				const prev = chart.subActive[1];
				setSubActive(cur);
				if (prev != null) setSubActiveDiff(cur - prev);
			}
		}).catch(() => {});

		const fedStatsReq = pakkiApiGet<Misskey.entities.FederationStatsResponse>('federation/stats', {
			limit: 10,
		}).then((res) => {
			if (cancelled || !res) return;
			const subs: PakkiDoughnutSlice[] = (res.topSubInstances ?? []).map((x) => ({
				id: x.host,
				label: x.host,
				value: x.followersCount,
				color: x.themeColor ?? '#888888',
			}));
			subs.push({
				id: '__other__',
				label: `(${pakkiI18n.ts.other})`,
				value: res.otherFollowersCount ?? 0,
				color: '#80808080',
			});

			const pubs: PakkiDoughnutSlice[] = (res.topPubInstances ?? []).map((x) => ({
				id: x.host,
				label: x.host,
				value: x.followingCount,
				color: x.themeColor ?? '#888888',
			}));
			pubs.push({
				id: '__other__',
				label: `(${pakkiI18n.ts.other})`,
				value: res.otherFollowingCount ?? 0,
				color: '#80808080',
			});

			setSubSlices(subs);
			setPubSlices(pubs);
		}).catch(() => {});

		void Promise.allSettled([fedChartReq, fedStatsReq]).then(() => {
			if (!cancelled) {
				setFetching(false);
			}
		});

		return () => {
			cancelled = true;
		};
	}, []);

	const handleSelectSlice = useCallback((slice: PakkiDoughnutSlice) => {
		if (slice.id === '__other__') return;
		bridge?.actions.navigate(`/instance-info/${encodeURIComponent(slice.id)}`, { mode: 'peer' });
	}, [bridge]);

	if (fetching) {
		return h(PakkiLoading);
	}

	return h('div', { 'data-pakki-overview-federation': 'true' },
		subSlices && pubSlices && h('div', { className: styles.piesGrid },
			h('div', { className: cx('_panel', styles.pieCard) },
				h('div', { className: styles.pieHeader },
					h('span', { className: styles.pieTitle }, pakkiI18n.ts._pakki.federationSub),
					h('span', { className: styles.pieSubTitle }, 'Top 10'),
				),
				h(PakkiDoughnutChart, {
					title: pakkiI18n.ts._pakki.federationSub,
					slices: subSlices,
					onSelectSlice: handleSelectSlice,
				}),
			),
			h('div', { className: cx('_panel', styles.pieCard) },
				h('div', { className: styles.pieHeader },
					h('span', { className: styles.pieTitle }, pakkiI18n.ts._pakki.federationPub),
					h('span', { className: styles.pieSubTitle }, 'Top 10'),
				),
				h(PakkiDoughnutChart, {
					title: pakkiI18n.ts._pakki.federationPub,
					slices: pubSlices,
					onSelectSlice: handleSelectSlice,
				}),
			),
		),
		h('div', { className: styles.statsGrid },
			h('div', { className: cx('_panel', styles.statCard, styles.statSub) },
				h('div', { className: styles.statIcon },
					h('i', { className: 'ti ti-world-download', 'aria-hidden': true }),
				),
				h('div', { className: styles.statBody },
					subActive != null && h('div', { className: styles.statValue },
						h('span', null, formatPakkiNumber(subActive)),
						subActiveDiff != null && h('span', { className: styles.statDiff },
							h(PakkiNumberDiff, { value: subActiveDiff, title: pakkiI18n.ts.dayOverDayChanges }),
						),
					),
					h('div', { className: styles.statLabel }, pakkiI18n.ts._pakki.federationSub),
				),
			),
			h('div', { className: cx('_panel', styles.statCard, styles.statPub) },
				h('div', { className: styles.statIcon },
					h('i', { className: 'ti ti-world-upload', 'aria-hidden': true }),
				),
				h('div', { className: styles.statBody },
					pubActive != null && h('div', { className: styles.statValue },
						h('span', null, formatPakkiNumber(pubActive)),
						pubActiveDiff != null && h('span', { className: styles.statDiff },
							h(PakkiNumberDiff, { value: pubActiveDiff, title: pakkiI18n.ts.dayOverDayChanges }),
						),
					),
					h('div', { className: styles.statLabel }, pakkiI18n.ts._pakki.federationPub),
				),
			),
		),
	);
}

export function OverviewInstances() {
	const [instances, setInstances] = useState<Misskey.entities.FederationInstance[]>([]);
	const [fetching, setFetching] = useState(true);

	useEffect(() => {
		let cancelled = false;

		const load = () => {
			void pakkiApi<Misskey.entities.FederationInstance[]>('federation/instances', {
				sort: '+latestRequestReceivedAt',
				limit: 6,
			}).then((res) => {
				if (cancelled) return;
				setInstances(Array.isArray(res) ? res : []);
				setFetching(false);
			}).catch(() => {
				if (!cancelled) {
					setFetching(false);
				}
			});
		};

		load();
		const timer = window.setInterval(load, POLL_INTERVAL_MS);

		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, []);

	if (fetching) {
		return h(PakkiLoading);
	}

	return h('div', { className: styles.instancesGridCompact, 'data-pakki-overview-instances': 'true' },
		instances.map((instance) => h(PakkiHoverTooltipLink, {
			key: instance.id,
			href: `/instance-info/${encodeURIComponent(instance.host)}`,
			tooltipText: `${instance.name ?? ''}\n${instance.host}\n${instance.softwareName ?? ''} ${instance.softwareVersion ?? ''}`.trim(),
		}, h(PakkiInstanceCardMini, { instance }))),
	);
}

export function OverviewApRequests() {
	const [inSeries, setInSeries] = useState<PakkiLineChartSeries[]>([]);
	const [outSeries, setOutSeries] = useState<PakkiLineChartSeries[]>([]);
	const [fetching, setFetching] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setFetching(true);

		void pakkiApi<Misskey.entities.ChartsApRequestResponse>('charts/ap-request', {
			limit: 50,
			span: 'day',
		}).then((raw) => {
			if (cancelled || !raw) return;
			const now = new Date();
			const received = Array.isArray(raw.inboxReceived) ? raw.inboxReceived : [];
			const succ = Array.isArray(raw.deliverSucceeded) ? raw.deliverSucceeded : [];
			const fail = Array.isArray(raw.deliverFailed) ? raw.deliverFailed : [];

			setInSeries([{
				key: 'in',
				label: pakkiI18n.ts._pakki.adminInbound,
				color: '#0cc2d6',
				points: buildDailyPoints(received, now),
			}]);
			setOutSeries([
				{
					key: 'outSucc',
					label: pakkiI18n.ts._pakki.adminOutSuccess,
					color: '#87e000',
					area: true,
					points: buildDailyPoints(succ, now),
				},
				{
					key: 'outFail',
					label: pakkiI18n.ts._pakki.adminOutFail,
					color: '#ff4400',
					area: true,
					points: buildDailyPoints(fail.map((v) => -v), now),
				},
			]);
			setFetching(false);
		}).catch(() => {
			if (!cancelled) {
				setInSeries([]);
				setOutSeries([]);
				setFetching(false);
			}
		});

		return () => {
			cancelled = true;
		};
	}, []);

	if (fetching) {
		return h(PakkiLoading);
	}

	return h('div', { className: cx('_panel', styles.apRequestsPanel), 'data-pakki-overview-ap-requests': 'true' },
		h('div', { className: styles.apRequestsChart },
			h(PakkiBarChart, {
				series: inSeries,
				height: 150,
				hideLegend: true,
			}),
		),
		h('div', { className: styles.apRequestsChart },
			h(PakkiLineChart, {
				series: outSeries,
				height: 220,
				allowNegative: true,
				absTickLabels: true,
				hideLegend: true,
			}),
		),
	);
}

export function OverviewUsers() {
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [fetching, setFetching] = useState(true);

	useEffect(() => {
		let cancelled = false;

		const load = () => {
			void pakkiApi<Misskey.entities.UserDetailed[]>('admin/show-users', {
				limit: 5,
				sort: '+createdAt',
				origin: 'local',
			}).then((res) => {
				if (cancelled) return;
				setUsers(Array.isArray(res) ? res : []);
				setFetching(false);
			}).catch(() => {
				if (!cancelled) {
					setFetching(false);
				}
			});
		};

		load();
		const timer = window.setInterval(load, POLL_INTERVAL_MS);

		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, []);

	if (fetching) {
		return h(PakkiLoading);
	}

	return h('div', { className: styles.usersGrid, 'data-pakki-overview-users': 'true' },
		users.map((user) => h(PakkiUserCardMini, {
			key: user.id,
			user,
			link: true,
			href: `/admin/user/${user.id}`,
		})),
	);
}
