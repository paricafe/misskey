/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { reverseSeries, SvgChart, type ChartSpan } from './SvgChart.js';
import s from './instance.module.scss';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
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
		updateDocumentTitle(i18n.ts.instanceInfo);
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
			{ key: 'overview' as AboutTab, label: i18n.ts.overview, icon: 'info-circle' },
			{ key: 'misskey' as AboutTab, label: 'Misskey', icon: 'sparkles' },
			{ key: 'contact' as AboutTab, label: i18n.ts.contact, icon: 'mail' },
			{ key: 'federation' as AboutTab, label: i18n.ts.federation, icon: 'world' },
			{ key: 'charts' as AboutTab, label: i18n.ts.charts, icon: 'chart-line' },
		],
		[],
	);

	const serverName = instance.name || window.location.host;

	return (
		<PageWithHeader title={i18n.ts.about} subtitle={serverName}>
			<div className={s.page}>
				<Tabs<AboutTab> value={tab} onChange={setTab} items={tabItems} ariaLabel={pk('关于页面分区', 'About sections', '情報セクション')} />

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
								<div className={s.kpiLbl}>{pk('本地用户', 'Local Users', 'ローカルユーザー')}</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{stats ? stats.originalNotesCount.toLocaleString() : '—'}</div>
								<div className={s.kpiLbl}>{pk('本地帖子', 'Local Notes', 'ローカルノート')}</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{stats ? stats.instances.toLocaleString() : '—'}</div>
								<div className={s.kpiLbl}>{pk('已知服务器', 'Known Instances', '認識しているサーバー')}</div>
							</div>
							<div className={s.kpiCard}>
								<div className={s.kpiVal}>{instance.disableRegistration ? pk('仅限邀请', 'Invite Only', '招待制') : pk('开放注册', 'Open', 'オープン')}</div>
								<div className={s.kpiLbl}>{pk('注册状态', 'Registration', '新規登録')}</div>
							</div>
						</div>

						{Array.isArray(instance.serverRules) && instance.serverRules.length > 0 ? (
							<SectionCard title={i18n.ts.serverRules} icon="shield-check">
								<ol className={s.rulesList}>
									{instance.serverRules.map((rule, idx) => (
										<li key={`${idx}-${rule.slice(0, 12)}`}>{rule}</li>
									))}
								</ol>
							</SectionCard>
						) : null}

						<SectionCard title={pk('政策与链接', 'Policies & Links', '規約とリンク')} icon="link">
							<div className={s.toolbar}>
								{instance.tosUrl ? (
									<Button variant="default" pill icon="external-link" onClick={() => window.open(instance.tosUrl!, '_blank', 'noopener,noreferrer')}>
										{i18n.ts.termsOfService}
									</Button>
								) : null}
								{instance.privacyPolicyUrl ? (
									<Button variant="default" pill icon="external-link" onClick={() => window.open(instance.privacyPolicyUrl!, '_blank', 'noopener,noreferrer')}>
										{i18n.ts.privacyPolicy}
									</Button>
								) : null}
								{instance.repositoryUrl ? (
									<Button variant="default" pill icon="code" onClick={() => window.open(instance.repositoryUrl!, '_blank', 'noopener,noreferrer')}>
										{i18n.ts.sourceCode}
									</Button>
								) : null}
							</div>
						</SectionCard>
					</div>
				) : null}

				{tab === 'misskey' ? (
					<div className={s.stack}>
						<SectionCard title={pk('关于 Misskey 与 Pakki', 'About Misskey & Pakki', 'Misskey と Pakki について')} icon="sparkles">
							<p>
								{pk(
									'Misskey 是一款开源的去中心化微博客平台，支持 ActivityPub 联邦互通、丰富的 MFM 格式、自定义表情和模块化客户端。',
									'Misskey is an open-source decentralized microblogging platform supporting ActivityPub federation, rich MFM formatting, custom emojis, and modular clients.',
									'Misskey は ActivityPub による連合、豊かな MFM 表現、カスタム絵文字、モジュラーなクライアントを備えたオープンソースの分散型マイクロブログプラットフォームです。',
								)}
							</p>
							<div className={s.kpiGrid}>
								<div className={s.kpiCard}>
									<div className={s.kpiVal}>{instance.version}</div>
									<div className={s.kpiLbl}>{pk('后端版本', 'Backend Version', 'バックエンドのバージョン')}</div>
								</div>
								<div className={s.kpiCard}>
									<div className={s.kpiVal}>{PAKKI_VERSION}</div>
									<div className={s.kpiLbl}>{pk('Pakki 客户端', 'Pakki Client', 'Pakki クライアント')}</div>
								</div>
								<div className={s.kpiCard}>
									<div className={s.kpiVal}>AGPL-3.0</div>
									<div className={s.kpiLbl}>{i18n.ts.license}</div>
								</div>
							</div>
							<div className={s.toolbar}>
								<Button variant="primary" pill icon="external-link" onClick={() => window.open('https://misskey-hub.net', '_blank', 'noopener,noreferrer')}>
									{pk('Misskey Hub', 'Misskey Hub', 'Misskey Hub')}
								</Button>
								<Button variant="tonal" pill icon="code" onClick={() => window.open('https://github.com/misskey-dev/misskey', '_blank', 'noopener,noreferrer')}>
									{pk('GitHub 仓库', 'GitHub Repository', 'GitHub リポジトリ')}
								</Button>
							</div>
						</SectionCard>
					</div>
				) : null}

				{tab === 'contact' ? (
					<SectionCard title={i18n.ts.contact} icon="mail">
						<div className={s.stack}>
							<div>
								<strong>{i18n.ts.administrator}:</strong> {instance.maintainerName || pk('未设置', 'Not specified', '未設定')}
							</div>
							<div>
								<strong>{i18n.ts.maintainerEmail}:</strong>{' '}
								{instance.maintainerEmail ? (
									<a href={`mailto:${instance.maintainerEmail}`}>{instance.maintainerEmail}</a>
								) : (
									<span className={s.muted}>{pk('未配置', 'Not configured', '未設定')}</span>
								)}
							</div>
							{instance.inquiryUrl ? (
								<div>
									<Button variant="primary" pill icon="external-link" onClick={() => window.open(instance.inquiryUrl!, '_blank', 'noopener,noreferrer')}>
										{pk('打开联系表单', 'Open Inquiry Form', 'お問い合わせフォームを開く')}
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
									placeholder={pk('按主机名筛选…', 'Filter by hostname...', 'ホスト名で絞り込み…')}
									icon="search"
									clearable
								/>
							</div>
							<Select<'all' | 'notSuspended' | 'suspended'>
								value={fedState}
								onChange={(v) => { setFedOffset(0); setFedState(v); }}
								options={[
									{ value: 'notSuspended', label: i18n.ts.active },
									{ value: 'suspended', label: i18n.ts.suspended },
									{ value: 'all', label: i18n.ts.all },
								]}
							/>
							<Select<string>
								value={fedSort}
								onChange={(v) => { setFedOffset(0); setFedSort(v); }}
								options={[
									{ value: '-latestRequestReceivedAt', label: pk('最近活跃', 'Recent Activity', '最近のアクティビティ') },
									{ value: '+users', label: pk('用户最多', 'Most Users', 'ユーザー数が多い順') },
									{ value: '+notes', label: pk('帖子最多', 'Most Notes', 'ノート数が多い順') },
									{ value: '+followers', label: pk('关注者最多', 'Most Followers', 'フォロワー数が多い順') },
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
											<th>{i18n.ts.host}</th>
											<th>{i18n.ts.software}</th>
											<th>{i18n.ts.users}</th>
											<th>{i18n.ts.notes}</th>
											<th>{i18n.ts.state}</th>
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
														<span className={`${s.badge} ${s.badgeDanger}`}>{i18n.ts.suspended}</span>
													) : inst.isNotResponding ? (
														<span className={`${s.badge} ${s.badgeWarn}`}>{i18n.ts.notResponding}</span>
													) : (
														<span className={s.badge}>{i18n.ts.federating}</span>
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
								{pk('上一页', 'Previous', '前へ')}
							</Button>
							<Button variant="default" pill disabled={fedInstances.length < 30} onClick={() => setFedOffset((o) => o + 30)}>
								{pk('下一页', 'Next', '次へ')}
							</Button>
						</div>
					</div>
				) : null}

				{tab === 'charts' ? (
					<div className={s.stack}>
						<SvgChart
							title={i18n.ts._charts.activeUsers}
							span={span}
							onChangeSpan={setSpan}
							loading={chartsLoading}
							series={[
								{ id: 'rw', label: pk('读写活跃', 'Read & Write', '読み書き'), color: '#86b300', values: reverseSeries(charts.activeUsers?.readWrite) },
								{ id: 'r', label: pk('仅阅读', 'Read', '閲覧のみ'), color: '#3b82f6', values: reverseSeries(charts.activeUsers?.read) },
								{ id: 'w', label: pk('仅发帖', 'Write', '投稿のみ'), color: '#f59e0b', values: reverseSeries(charts.activeUsers?.write) },
							]}
						/>
						<SvgChart
							title={pk('帖子动态', 'Notes Activity', 'ノートの推移')}
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'linc', label: pk('本地发布', 'Local Created', 'ローカル投稿'), color: '#86b300', values: reverseSeries(charts.notes?.local?.inc) },
								{ id: 'rinc', label: pk('远程接收', 'Remote Received', 'リモート受信'), color: '#6366f1', values: reverseSeries(charts.notes?.remote?.inc) },
								{ id: 'ldec', label: pk('本地删除', 'Local Deleted', 'ローカル削除'), color: '#ef4444', values: reverseSeries(charts.notes?.local?.dec) },
							]}
						/>
						<SvgChart
							title={pk('用户增长', 'Users Growth', 'ユーザー数の推移')}
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'ltot', label: pk('本地总计', 'Local Total', 'ローカル合計'), color: '#86b300', values: reverseSeries(charts.users?.local?.total) },
								{ id: 'lnew', label: pk('本地新增', 'Local Joined', 'ローカル新規'), color: '#10b981', values: reverseSeries(charts.users?.local?.inc) },
								{ id: 'rnew', label: pk('远程发现', 'Remote Discovered', 'リモート発見'), color: '#8b5cf6', values: reverseSeries(charts.users?.remote?.inc) },
							]}
						/>
						<SvgChart
							title={pk('联邦投递', 'Federation Delivery', '連合の配信状況')}
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'del', label: pk('已投递', 'Delivered', '配信済み'), color: '#86b300', values: reverseSeries(charts.federation?.deliveredInstances) },
								{ id: 'inb', label: pk('收件箱接收', 'Inbox Received', 'Inbox 受信'), color: '#06b6d4', values: reverseSeries(charts.federation?.inboxInstances) },
								{ id: 'stl', label: pk('停滞中', 'Stalled', '停滞中'), color: '#ef4444', values: reverseSeries(charts.federation?.stalled) },
							]}
						/>
						<SvgChart
							title={pk('网盘文件', 'Drive Files', 'ドライブファイル')}
							span={span}
							loading={chartsLoading}
							series={[
								{ id: 'dl', label: pk('本地新增文件', 'Local Files Added', 'ローカル追加ファイル'), color: '#86b300', values: reverseSeries(charts.drive?.local?.incCount) },
								{ id: 'dr', label: pk('远程缓存文件', 'Remote Files Cached', 'リモートキャッシュファイル'), color: '#f59e0b', values: reverseSeries(charts.drive?.remote?.incCount) },
							]}
						/>
					</div>
				) : null}
			</div>
		</PageWithHeader>
	);
}
