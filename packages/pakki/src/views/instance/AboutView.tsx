/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { reverseSeries, SvgChart, type ChartSpan } from './SvgChart.js';
import s from './instance.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { PAKKI_VERSION, useSession } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { Button, Input, SectionCard, Select, Spinner, Tabs } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

export type AboutTab = 'overview' | 'misskey' | 'contact' | 'federation' | 'charts';

type InstanceStats = {
	notesCount: number;
	originalNotesCount: number;
	usersCount: number;
	originalUsersCount: number;
	instances: number;
};

type FederatedInstanceItem = {
	id: string;
	host: string;
	softwareName: string | null;
	softwareVersion: string | null;
	usersCount: number;
	notesCount: number;
	followingCount: number;
	followersCount: number;
	isSuspended: boolean;
	isNotResponding: boolean;
	name: string | null;
};

type ChartsBundle = {
	activeUsers?: { readWrite?: number[]; read?: number[]; write?: number[] };
	notes?: { local?: { inc?: number[]; dec?: number[] }; remote?: { inc?: number[] } };
	users?: { local?: { total?: number[]; inc?: number[] }; remote?: { inc?: number[] } };
	federation?: { deliveredInstances?: number[]; inboxInstances?: number[]; stalled?: number[] };
	drive?: { local?: { incCount?: number[] }; remote?: { incCount?: number[] } };
};

function lt(key: string, fallback: string): string {
	return tr((i18n.ts as Record<string, unknown>)[key], fallback);
}

export function AboutView({ initialTab = 'overview' }: { initialTab?: AboutTab }): ReactElement {
	const { instance } = useSession();
	const [tab, setTab] = useState<AboutTab>(initialTab);
	const [stats, setStats] = useState<InstanceStats | null>(null);
	const [fedInstances, setFedInstances] = useState<FederatedInstanceItem[]>([]);
	const [fedLoading, setFedLoading] = useState(false);
	const [fedHost, setFedHost] = useState('');
	const [fedSort, setFedSort] = useState<string>('-latestRequestReceivedAt');
	const [fedState, setFedState] = useState<'all' | 'notSuspended' | 'suspended'>('notSuspended');
	const [fedOffset, setFedOffset] = useState(0);
	const [span, setSpan] = useState<ChartSpan>('day');
	const [charts, setCharts] = useState<ChartsBundle>({});
	const [chartsLoading, setChartsLoading] = useState(false);

	useEffect(() => {
		setTab(initialTab);
	}, [initialTab]);

	useEffect(() => {
		updateDocumentTitle(lt('about', 'About Server'));
	}, []);

	useEffect(() => {
		let cancelled = false;
		pakkiApi<InstanceStats>('stats', {}, null)
			.then((res) => {
				if (!cancelled) setStats(res);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (tab !== 'federation') return;
		let cancelled = false;
		setFedLoading(true);
		const params: Record<string, unknown> = {
			limit: 30,
			offset: fedOffset,
			sort: fedSort,
		};
		if (fedHost.trim()) params.host = fedHost.trim();
		if (fedState === 'notSuspended') params.suspended = false;
		if (fedState === 'suspended') params.suspended = true;
		pakkiApi<FederatedInstanceItem[]>('federation/instances', params, null)
			.then((rows) => {
				if (!cancelled) setFedInstances(rows);
			})
			.catch(() => {
				if (!cancelled) setFedInstances([]);
			})
			.finally(() => {
				if (!cancelled) setFedLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [tab, fedHost, fedSort, fedState, fedOffset]);

	useEffect(() => {
		if (tab !== 'charts') return;
		let cancelled = false;
		setChartsLoading(true);
		const limit = span === 'day' ? 30 : 24;
		void Promise.all([
			pakkiApi<ChartsBundle['activeUsers']>('charts/active-users', { span, limit }, null).catch(() => undefined),
			pakkiApi<ChartsBundle['notes']>('charts/notes', { span, limit }, null).catch(() => undefined),
			pakkiApi<ChartsBundle['users']>('charts/users', { span, limit }, null).catch(() => undefined),
			pakkiApi<ChartsBundle['federation']>('charts/federation', { span, limit }, null).catch(() => undefined),
			pakkiApi<ChartsBundle['drive']>('charts/drive', { span, limit }, null).catch(() => undefined),
		]).then(([activeUsers, notes, users, federation, drive]) => {
			if (!cancelled) {
				setCharts({ activeUsers, notes, users, federation, drive });
				setChartsLoading(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [tab, span]);

	const tabItems = useMemo(
		() => [
			{ key: 'overview' as AboutTab, label: lt('overview', 'Overview'), icon: 'info-circle' },
			{ key: 'misskey' as AboutTab, label: 'Misskey', icon: 'sparkles' },
			{ key: 'contact' as AboutTab, label: lt('contact', 'Contact'), icon: 'mail' },
			{ key: 'federation' as AboutTab, label: lt('federation', 'Federation'), icon: 'world' },
			{ key: 'charts' as AboutTab, label: lt('charts', 'Charts'), icon: 'chart-line' },
		],
		[],
	);

	const serverName = instance.name || window.location.host;

	return (
		<PageWithHeader title={lt('about', 'About')} subtitle={serverName}>
			<div className={s.page}>
				<Tabs<AboutTab> value={tab} onChange={setTab} items={tabItems} ariaLabel="About sections" />

				{tab === 'overview' ? (
					<div className={s.stack}>
						{instance.bannerUrl ? <img className={s.banner} src={instance.bannerUrl} alt={serverName} /> : null}
						<SectionCard title={serverName} icon="info-circle">
							<div className={s.headerRow}>
								{instance.iconUrl ? <img className={s.iconImg} src={instance.iconUrl} alt={serverName} /> : null}
								<div>
									<h2 className={s.title}>{serverName}</h2>
									<div className={s.muted}>{window.location.host} · Misskey {instance.version}</div>
								</div>
							</div>
							{instance.description ? <MfmRenderer text={instance.description} /> : null}
						</SectionCard>

						<div className={s.kpiGrid}>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{stats ? stats.originalUsersCount.toLocaleString() : '—'}</div>
								<div className={s.kpiLbl}>Local Users</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{stats ? stats.originalNotesCount.toLocaleString() : '—'}</div>
								<div className={s.kpiLbl}>Local Notes</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{stats ? stats.instances.toLocaleString() : '—'}</div>
								<div className={s.kpiLbl}>Known Instances</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{instance.disableRegistration ? 'Invite Only' : 'Open'}</div>
								<div className={s.kpiLbl}>Registration</div>
							</div>
						</div>

						{Array.isArray(instance.serverRules) && instance.serverRules.length > 0 ? (
							<SectionCard title={lt('serverRules', 'Server Rules')} icon="shield-check">
								<ol className={s.rulesList}>
									{instance.serverRules.map((rule, idx) => (
										<li key={`${idx}-${rule.slice(0, 12)}`}>{rule}</li>
									))}
								</ol>
							</SectionCard>
						) : null}

						<SectionCard title="Policies & Links" icon="link">
							<div className={s.toolbar}>
								{instance.tosUrl ? (
									<Button variant="default" pill icon="external-link" onClick={() => window.open(instance.tosUrl!, '_blank', 'noopener,noreferrer')}>
										Terms of Service
									</Button>
								) : null}
								{instance.privacyPolicyUrl ? (
									<Button variant="default" pill icon="external-link" onClick={() => window.open(instance.privacyPolicyUrl!, '_blank', 'noopener,noreferrer')}>
										Privacy Policy
									</Button>
								) : null}
								{instance.repositoryUrl ? (
									<Button variant="default" pill icon="code" onClick={() => window.open(instance.repositoryUrl!, '_blank', 'noopener,noreferrer')}>
										Source Repository
									</Button>
								) : null}
							</div>
						</SectionCard>
					</div>
				) : null}

				{tab === 'misskey' ? (
					<div className={s.stack}>
						<SectionCard title="About Misskey & Pakki" icon="sparkles">
							<p>
								Misskey is an open-source decentralized microblogging platform supporting ActivityPub federation, rich MFM formatting, custom emojis, and modular clients.
							</p>
							<div className={s.kpiGrid}>
								<div className={s.kpiCard}>
									<div className={s.kpiVal}>{instance.version}</div>
									<div className={s.kpiLbl}>Backend Version</div>
								</div>
								<div className={s.kpiCard}>
									<div className={s.kpiVal}>{PAKKI_VERSION}</div>
									<div className={s.kpiLbl}>Pakki Client</div>
								</div>
								<div className={s.kpiCard}>
									<div className={s.kpiVal}>AGPL-3.0</div>
									<div className={s.kpiLbl}>License</div>
								</div>
							</div>
							<div className={s.toolbar}>
								<Button variant="primary" pill icon="external-link" onClick={() => window.open('https://misskey-hub.net', '_blank', 'noopener,noreferrer')}>
									Misskey Hub
								</Button>
								<Button variant="tonal" pill icon="code" onClick={() => window.open('https://github.com/misskey-dev/misskey', '_blank', 'noopener,noreferrer')}>
									GitHub Repository
								</Button>
							</div>
						</SectionCard>
					</div>
				) : null}

				{tab === 'contact' ? (
					<SectionCard title={lt('contact', 'Server Contact')} icon="mail">
						<div className={s.stack}>
							<div>
								<strong>Administrator / Maintainer:</strong> {instance.maintainerName || 'Not specified'}
							</div>
							<div>
								<strong>Contact Email:</strong>{' '}
								{instance.maintainerEmail ? (
									<a href={`mailto:${instance.maintainerEmail}`}>{instance.maintainerEmail}</a>
								) : (
									<span className={s.muted}>Not configured</span>
								)}
							</div>
							{instance.inquiryUrl ? (
								<div>
									<Button variant="primary" pill icon="external-link" onClick={() => window.open(instance.inquiryUrl!, '_blank', 'noopener,noreferrer')}>
										Open Inquiry Form
									</Button>
								</div>
							) : null}
						</div>
					</SectionCard>
				) : null}

				{tab === 'federation' ? (
					<div className={s.stack}>
						<div className={s.toolbar}>
							<div className={s.grow}>
								<Input
									value={fedHost}
									onChange={(v) => { setFedOffset(0); setFedHost(v); }}
									placeholder="Filter by hostname..."
									icon="search"
									clearable
								/>
							</div>
							<Select<'all' | 'notSuspended' | 'suspended'>
								value={fedState}
								onChange={(v) => { setFedOffset(0); setFedState(v); }}
								options={[
									{ value: 'notSuspended', label: 'Active' },
									{ value: 'suspended', label: 'Suspended' },
									{ value: 'all', label: 'All' },
								]}
							/>
							<Select<string>
								value={fedSort}
								onChange={(v) => { setFedOffset(0); setFedSort(v); }}
								options={[
									{ value: '-latestRequestReceivedAt', label: 'Recent Activity' },
									{ value: '+users', label: 'Most Users' },
									{ value: '+notes', label: 'Most Notes' },
									{ value: '+followers', label: 'Most Followers' },
								]}
							/>
						</div>

						{fedLoading ? (
							<Spinner />
						) : (
							<div className={s.tableWrap}>
								<table className={s.table}>
									<thead>
										<tr>
											<th>Host</th>
											<th>Software</th>
											<th>Users</th>
											<th>Notes</th>
											<th>Status</th>
										</tr>
									</thead>
									<tbody>
										{fedInstances.map((inst) => (
											<tr
												key={inst.id}
												className={s.clickableRow}
												onClick={() => navigateTo(`/instance-info/${encodeURIComponent(inst.host)}`)}
											>
												<td><strong>{inst.host}</strong></td>
												<td>{inst.softwareName ? `${inst.softwareName} ${inst.softwareVersion ?? ''}` : '—'}</td>
												<td>{inst.usersCount.toLocaleString()}</td>
												<td>{inst.notesCount.toLocaleString()}</td>
												<td>
													{inst.isSuspended ? (
														<span className={`${s.badge} ${s.badgeDanger}`}>Suspended</span>
													) : inst.isNotResponding ? (
														<span className={`${s.badge} ${s.badgeWarn}`}>Unreachable</span>
													) : (
														<span className={s.badge}>Federating</span>
													)}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}

						<div className={s.toolbar}>
							<Button variant="default" pill disabled={fedOffset === 0} onClick={() => setFedOffset((o) => Math.max(0, o - 30))}>
								Previous
							</Button>
							<Button variant="default" pill disabled={fedInstances.length < 30} onClick={() => setFedOffset((o) => o + 30)}>
								Next
							</Button>
						</div>
					</div>
				) : null}

				{tab === 'charts' ? (
					<div className={s.stack}>
						<SvgChart
							title="Active Users"
							span={span}
							onChangeSpan={setSpan}
							loading={chartsLoading}
							series={[
								{ id: 'rw', label: 'Read & Write', color: '#86b300', values: reverseSeries(charts.activeUsers?.readWrite) },
								{ id: 'r', label: 'Read', color: '#3b82f6', values: reverseSeries(charts.activeUsers?.read) },
								{ id: 'w', label: 'Write', color: '#f59e0b', values: reverseSeries(charts.activeUsers?.write) },
							]}
						/>
						<SvgChart
							title="Notes Activity"
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'linc', label: 'Local Created', color: '#86b300', values: reverseSeries(charts.notes?.local?.inc) },
								{ id: 'rinc', label: 'Remote Received', color: '#6366f1', values: reverseSeries(charts.notes?.remote?.inc) },
								{ id: 'ldec', label: 'Local Deleted', color: '#ef4444', values: reverseSeries(charts.notes?.local?.dec) },
							]}
						/>
						<SvgChart
							title="Users Growth"
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'ltot', label: 'Local Total', color: '#86b300', values: reverseSeries(charts.users?.local?.total) },
								{ id: 'lnew', label: 'Local Joined', color: '#10b981', values: reverseSeries(charts.users?.local?.inc) },
								{ id: 'rnew', label: 'Remote Discovered', color: '#8b5cf6', values: reverseSeries(charts.users?.remote?.inc) },
							]}
						/>
						<SvgChart
							title="Federation Delivery"
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'del', label: 'Delivered', color: '#86b300', values: reverseSeries(charts.federation?.deliveredInstances) },
								{ id: 'inb', label: 'Inbox Received', color: '#06b6d4', values: reverseSeries(charts.federation?.inboxInstances) },
								{ id: 'stl', label: 'Stalled', color: '#ef4444', values: reverseSeries(charts.federation?.stalled) },
							]}
						/>
						<SvgChart
							title="Drive Files"
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'dl', label: 'Local Files Added', color: '#86b300', values: reverseSeries(charts.drive?.local?.incCount) },
								{ id: 'dr', label: 'Remote Files Cached', color: '#f59e0b', values: reverseSeries(charts.drive?.remote?.incCount) },
							]}
						/>
					</div>
				) : null}
			</div>
		</PageWithHeader>
	);
}
