/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi, pakkiApiGet } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { PakkiLink, PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { usePakkiMfmContext } from '../../../mfm/mfm-context.js';
import { formatPakkiBytes } from '../../../note/note-context.js';
import { formatPakkiNumber } from '../../../note/pakki-note-actions.js';
import { openExternalLinkMenu } from '../../../overlays/PakkiExternalLink.js';
import { pakkiAlert } from '../../../overlays/PakkiOverlayHost.js';
import { sanitizeSameOriginPath } from '../../../runtime/safe-url.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiObjectView } from '../../../ui/PakkiDisplayPrimitives.js';
import { PakkiFormLink, PakkiFormSection, PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiLineChart } from '../../shared/PakkiCharts.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiUserList } from '../../shared/PakkiUserCard.js';
import { decodePathSegment, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { buildInstanceChartSeries } from '../about/chart-builders.js';
import styles from '../pakki-community.module.scss';
import type { PakkiInstanceChartSrc } from '../about/chart-builders.js';
import type { PakkiLineChartSeries } from '../../shared/PakkiCharts.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';

export type PakkiInstanceInfoTab = 'overview' | 'chart' | 'users' | 'raw';

export type PakkiInstanceInfoPageProps = {
	host: string;
	initialTab?: string;
};

type SuspensionState = Misskey.entities.FederationInstance['suspensionState'];

function normalizeInstanceInfoTab(raw: string | undefined, isModerator: boolean): PakkiInstanceInfoTab {
	if (raw === 'raw') return 'raw';
	if (isModerator && (raw === 'chart' || raw === 'users')) return raw;
	return 'overview';
}

export function PakkiInstanceInfoPage({
	host,
	initialTab,
}: PakkiInstanceInfoPageProps) {
	const decodedHost = useMemo(() => decodePathSegment(host), [host]);
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const mfmCtx = usePakkiMfmContext();

	const isAdmin = Boolean(account?.isAdmin || snapshot?.user?.isAdmin);
	const isModerator = isAdmin || Boolean(account?.isModerator || snapshot?.user?.isModerator);

	const [tab, setTab] = useState<PakkiInstanceInfoTab>(() => normalizeInstanceInfoTab(initialTab, isModerator));
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [instance, setInstance] = useState<Misskey.entities.FederationInstance | null>(null);
	const [adminMeta, setAdminMeta] = useState<Misskey.entities.AdminMetaResponse | null>(null);
	const [suspensionState, setSuspensionState] = useState<SuspensionState>('none');
	const [isBlocked, setIsBlocked] = useState(false);
	const [isSilenced, setIsSilenced] = useState(false);
	const [isMediaSilenced, setIsMediaSilenced] = useState(false);
	const [moderationNote, setModerationNote] = useState('');

	const [chartSrc, setChartSrc] = useState<PakkiInstanceChartSrc>('instance-requests');
	const [chartHourData, setChartHourData] = useState<{ series: PakkiLineChartSeries[]; isBytes: boolean }>({
		series: [],
		isBytes: false,
	});
	const [chartDayData, setChartDayData] = useState<{ series: PakkiLineChartSeries[]; isBytes: boolean }>({
		series: [],
		isBytes: false,
	});
	const [chartLoading, setChartLoading] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(false);
		setInstance(null);

		const load = async () => {
			if (isAdmin) {
				try {
					const metaRes = await pakkiApi<Misskey.entities.AdminMetaResponse>('admin/meta', {});
					if (!cancelled) setAdminMeta(metaRes);
				} catch {
				}
			}
			const inst = await pakkiApi<Misskey.entities.FederationInstance>('federation/show-instance', {
				host: decodedHost,
			});
			if (cancelled) return;
			setInstance(inst);
			setSuspensionState(inst.suspensionState ?? 'none');
			setIsBlocked(Boolean(inst.isBlocked));
			setIsSilenced(Boolean(inst.isSilenced));
			setIsMediaSilenced(Boolean(inst.isMediaSilenced));
			setModerationNote(inst.moderationNote ?? '');
			setLoading(false);
		};

		void load().catch(() => {
			if (!cancelled) {
				setError(true);
				setLoading(false);
			}
		});

		return () => {
			cancelled = true;
		};
	}, [decodedHost, isAdmin]);

	useEffect(() => {
		if (!isModerator && (tab === 'chart' || tab === 'users')) {
			setTab('overview');
		}
	}, [isModerator, tab]);

	useEffect(() => {
		if (!isModerator || tab !== 'chart') return;
		let cancelled = false;
		setChartLoading(true);
		void Promise.all([
			pakkiApiGet<Misskey.entities.ChartsInstanceResponse>('charts/instance', { host: decodedHost, limit: 90, span: 'hour' }),
			pakkiApiGet<Misskey.entities.ChartsInstanceResponse>('charts/instance', { host: decodedHost, limit: 90, span: 'day' }),
		])
			.then(([hourRaw, dayRaw]) => {
				if (cancelled) return;
				setChartHourData(buildInstanceChartSeries(hourRaw, chartSrc, 'hour'));
				setChartDayData(buildInstanceChartSeries(dayRaw, chartSrc, 'day'));
				setChartLoading(false);
			})
			.catch(() => {
				if (!cancelled) {
					setChartHourData({ series: [], isBytes: false });
					setChartDayData({ series: [], isBytes: false });
					setChartLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [chartSrc, decodedHost, isModerator, tab]);

	const usersPaginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'admin/show-users',
		initialLimit: 10,
		subsequentLimit: 10,
		offsetMode: true,
		enabled: isModerator && tab === 'users',
		reloadKey: decodedHost,
		params: () => ({
			sort: '+updatedAt',
			state: 'all',
			hostname: decodedHost,
		}),
	});

	const metadata = useMemo(() => ({
		title: decodedHost,
		icon: 'ti ti-server',
	}), [decodedHost]);
	usePakkiPageMetadata(metadata, [decodedHost]);

	const instanceHref = `https://${decodedHost}`;
	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		text: instanceHref,
		icon: 'ti ti-external-link',
		handler: (ev) => {
			if (openExternalLinkMenu(instanceHref, ev.currentTarget)) return;
			if (sanitizeSameOriginPath(instanceHref)) window.open(instanceHref, '_blank', 'noopener,noreferrer');
		},
	}], [instanceHref]);

	const headerTabs = useMemo<readonly PakkiTab<PakkiInstanceInfoTab>[]>(() => [
		{ key: 'overview', title: pakkiI18n.ts.overview, icon: 'ti ti-info-circle' },
		...(isModerator ? [
			{ key: 'chart' as const, title: pakkiI18n.ts.charts, icon: 'ti ti-chart-line' },
			{ key: 'users' as const, title: pakkiI18n.ts.users, icon: 'ti ti-users' },
		] : []),
		{ key: 'raw', title: pakkiI18n.ts._pakki.rawData, icon: 'ti ti-code' },
	], [isModerator]);

	const chartSrcItems = useMemo<readonly PakkiSelectItem<PakkiInstanceChartSrc>[]>(() => [
		{ label: pakkiI18n.ts._instanceCharts.requests, value: 'instance-requests' },
		{ label: pakkiI18n.ts._instanceCharts.users, value: 'instance-users' },
		{ label: pakkiI18n.ts._instanceCharts.usersTotal, value: 'instance-users-total' },
		{ label: pakkiI18n.ts._instanceCharts.notes, value: 'instance-notes' },
		{ label: pakkiI18n.ts._instanceCharts.notesTotal, value: 'instance-notes-total' },
		{ label: pakkiI18n.ts._instanceCharts.ff, value: 'instance-ff' },
		{ label: pakkiI18n.ts._instanceCharts.ffTotal, value: 'instance-ff-total' },
		{ label: pakkiI18n.ts._instanceCharts.cacheSize, value: 'instance-drive-usage' },
		{ label: pakkiI18n.ts._instanceCharts.cacheSizeTotal, value: 'instance-drive-usage-total' },
		{ label: pakkiI18n.ts._instanceCharts.files, value: 'instance-drive-files' },
		{ label: pakkiI18n.ts._instanceCharts.filesTotal, value: 'instance-drive-files-total' },
	], []);

	const faviconUrl = useMemo(() => {
		if (!instance) return null;
		const raw = instance.faviconUrl ?? instance.iconUrl;
		if (!raw) return null;
		return mfmCtx?.getProxiedImageUrl ? mfmCtx.getProxiedImageUrl(raw, 'preview') : raw;
	}, [instance, mfmCtx]);

	const updateHostList = useCallback(async (
		field: 'blockedHosts' | 'silencedHosts' | 'mediaSilencedHosts',
		nextEnabled: boolean,
		setLocal: (val: boolean) => void,
	) => {
		if (!isAdmin || !adminMeta || !instance) return;
		const targetHost = instance.host;
		const prevList = adminMeta[field] ?? [];
		const nextList = nextEnabled
			? (prevList.includes(targetHost) ? prevList : [...prevList, targetHost])
			: prevList.filter((item) => item !== targetHost);
		setLocal(nextEnabled);
		setAdminMeta((prev) => (prev ? { ...prev, [field]: nextList } : prev));
		await pakkiApi('admin/update-meta', { [field]: nextList });
	}, [adminMeta, instance, isAdmin]);

	const handleStopDelivery = useCallback(async () => {
		if (!isModerator || !instance) return;
		setSuspensionState('manuallySuspended');
		await pakkiApi('admin/federation/update-instance', {
			host: instance.host,
			isSuspended: true,
		});
	}, [instance, isModerator]);

	const handleResumeDelivery = useCallback(async () => {
		if (!isModerator || !instance) return;
		setSuspensionState('none');
		await pakkiApi('admin/federation/update-instance', {
			host: instance.host,
			isSuspended: false,
		});
	}, [instance, isModerator]);

	const handleRefreshMetadata = useCallback(() => {
		if (!isModerator || !instance) return;
		void pakkiApi('admin/federation/refresh-remote-instance-metadata', {
			host: instance.host,
		}).catch(() => {});
		void pakkiAlert({ text: pakkiI18n.ts._pakki.refreshRequested });
	}, [instance, isModerator]);

	const handleSaveModerationNote = useCallback(async (nextNote: string) => {
		if (!isModerator || !instance) return;
		setModerationNote(nextNote);
		await pakkiApi('admin/federation/update-instance', {
			host: instance.host,
			moderationNote: nextNote,
		});
	}, [instance, isModerator]);

	const formatHourVal = useCallback((v: number) => (
		chartHourData.isBytes ? formatPakkiBytes(v * 1000, 1) : formatPakkiNumber(v)
	), [chartHourData.isBytes]);

	const formatDayVal = useCallback((v: number) => (
		chartDayData.isBytes ? formatPakkiBytes(v * 1000, 1) : formatPakkiNumber(v)
	), [chartDayData.isBytes]);

	const renderBody = () => {
		if (loading) {
			return h(PakkiLoading);
		}
		if (error || !instance) {
			return h(PakkiResult, { type: 'error' });
		}
		if (tab === 'raw') {
			return h(PakkiObjectView, { value: instance });
		}
		if (tab === 'chart' && isModerator) {
			return h('div', { className: '_gaps_m' },
				h(PakkiSelect<PakkiInstanceChartSrc>, {
					value: chartSrc,
					items: chartSrcItems,
					onChange: setChartSrc,
				}),
				h('div', null,
					h('div', { className: styles.chartSectionLabel }, pakkiI18n.tsx.recentNHours({ n: 90 })),
					h('div', { className: cx('_panel', styles.chartPanel) },
						h(PakkiLineChart, {
							series: chartHourData.series,
							loading: chartLoading,
							formatValue: formatHourVal,
						}),
					),
				),
				h('div', null,
					h('div', { className: styles.chartSectionLabel }, pakkiI18n.tsx.recentNDays({ n: 90 })),
					h('div', { className: cx('_panel', styles.chartPanel) },
						h(PakkiLineChart, {
							series: chartDayData.series,
							loading: chartLoading,
							formatValue: formatDayVal,
						}),
					),
				),
			);
		}
		if (tab === 'users' && isModerator) {
			return h(PakkiUserList<Misskey.entities.UserDetailed>, {
				paginator: usersPaginator,
				mini: true,
			});
		}

		return h('div', { className: '_gaps_m' },
			h('div', { className: styles.instanceHeaderRow },
				faviconUrl && h('img', { src: faviconUrl, alt: '', className: styles.instanceFavicon }),
				h('span', { className: styles.instanceTitleName }, instance.name || `(${pakkiI18n.ts.unknown})`),
			),
			h('div', { className: '_gaps_s' },
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts.host,
					copy: decodedHost,
					oneline: true,
					value: h('span', { className: '_monospace' },
						h(PakkiLink, { url: instanceHref }, decodedHost),
					),
				}),
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts.software,
					oneline: true,
					value: h('span', { className: '_monospace' },
						`${instance.softwareName || `(${pakkiI18n.ts.unknown})`} / ${instance.softwareVersion || `(${pakkiI18n.ts.unknown})`}`,
					),
				}),
				h(PakkiKeyValue, {
					keyLabel: pakkiI18n.ts.administrator,
					oneline: true,
					value: `${instance.maintainerName || `(${pakkiI18n.ts.unknown})`} (${instance.maintainerEmail || `(${pakkiI18n.ts.unknown})`})`,
				}),
			),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.description,
				value: instance.description ?? `(${pakkiI18n.ts.none})`,
			}),
			isModerator && h(PakkiFormSection, { label: pakkiI18n.ts.moderation },
				h('div', { className: '_gaps_s' },
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts._delivery.status,
						value: pakkiI18n.ts._delivery._type[suspensionState],
					}),
					suspensionState === 'none'
						? h(PakkiButton, {
							danger: true,
							onClick: () => {
								void handleStopDelivery();
							},
						}, pakkiI18n.ts._delivery.stop)
						: h(PakkiButton, {
							disabled: suspensionState === 'softwareSuspended',
							onClick: () => {
								void handleResumeDelivery();
							},
						}, pakkiI18n.ts._delivery.resume),
					h(PakkiSwitch, {
						checked: isBlocked,
						disabled: !isAdmin || !adminMeta,
						label: pakkiI18n.ts.blockThisInstance,
						onChange: (next) => {
							void updateHostList('blockedHosts', next, setIsBlocked);
						},
					}),
					h(PakkiSwitch, {
						checked: isSilenced,
						disabled: !isAdmin || !adminMeta,
						label: pakkiI18n.ts.silenceThisInstance,
						onChange: (next) => {
							void updateHostList('silencedHosts', next, setIsSilenced);
						},
					}),
					h(PakkiSwitch, {
						checked: isMediaSilenced,
						disabled: !isAdmin || !adminMeta,
						label: pakkiI18n.ts.mediaSilenceThisInstance,
						onChange: (next) => {
							void updateHostList('mediaSilencedHosts', next, setIsMediaSilenced);
						},
					}),
					h(PakkiButton, {
						onClick: handleRefreshMetadata,
					}, h('i', { className: 'ti ti-refresh', 'aria-hidden': true }), ' ', pakkiI18n.ts._pakki.refreshMetadata),
					h(PakkiTextarea, {
						value: moderationNote,
						manualSave: true,
						label: pakkiI18n.ts.moderationNote,
						caption: pakkiI18n.ts.moderationNoteDescription,
						onChange: (next) => {
							void handleSaveModerationNote(next);
						},
					}),
				),
			),
			h(PakkiFormSection, null,
				h('div', { className: '_gaps_s' },
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.registeredAt,
						oneline: true,
						value: h(PakkiTime, { mode: 'detail', time: instance.firstRetrievedAt }),
					}),
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.updatedAt,
						oneline: true,
						value: h(PakkiTime, { mode: 'detail', time: instance.infoUpdatedAt }),
					}),
					h(PakkiKeyValue, {
						keyLabel: pakkiI18n.ts.latestRequestReceivedAt,
						oneline: true,
						value: instance.latestRequestReceivedAt
							? h(PakkiTime, { time: instance.latestRequestReceivedAt })
							: 'N/A',
					}),
				),
			),
			h(PakkiFormSection, null,
				h('div', { className: '_gaps_s' },
					h(PakkiKeyValue, {
						keyLabel: `${pakkiI18n.ts.following} (Pub)`,
						oneline: true,
						value: h('span', { className: styles.tabularStats }, formatPakkiNumber(instance.followingCount)),
					}),
					h(PakkiKeyValue, {
						keyLabel: `${pakkiI18n.ts.followers} (Sub)`,
						oneline: true,
						value: h('span', { className: styles.tabularStats }, formatPakkiNumber(instance.followersCount)),
					}),
				),
			),
			h(PakkiFormSection, { label: pakkiI18n.ts._pakki.wellKnownResources },
				h('div', { className: '_gaps_s' },
					h(PakkiFormLink, { to: `https://${decodedHost}/.well-known/host-meta`, external: true }, 'host-meta'),
					h(PakkiFormLink, { to: `https://${decodedHost}/.well-known/host-meta.json`, external: true }, 'host-meta.json'),
					h(PakkiFormLink, { to: `https://${decodedHost}/.well-known/nodeinfo`, external: true }, 'nodeinfo'),
					h(PakkiFormLink, { to: `https://${decodedHost}/robots.txt`, external: true }, 'robots.txt'),
					h(PakkiFormLink, { to: `https://${decodedHost}/manifest.json`, external: true }, 'manifest.json'),
				),
			),
		);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: headerActions,
		swipable: true,
		onTabChange: (next) => setTab(next as PakkiInstanceInfoTab),
	},
	h('div', {
		className: '_spacer',
		style: {
			['--MI_SPACER-w' as string]: '600px',
			['--MI_SPACER-min' as string]: '16px',
			['--MI_SPACER-max' as string]: '32px',
		},
		'data-pakki-instance-info-page': decodedHost,
	}, renderBody()),
	);
}
