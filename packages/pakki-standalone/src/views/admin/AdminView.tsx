/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { AnnouncementsAdsTab, EmojisDecorationsTab } from './AdminContentTabs.js';
import { ModerationTab, OverviewTab, SettingsTab } from './AdminModerationTabs.js';
import { FederationTab, SystemTab } from './AdminSystemTabs.js';
import { RolesTab, UsersTab } from './AdminUsersRolesTabs.js';
import s from './admin.module.scss';
import { getI18nVersion, i18n, subscribeI18n } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Button, SectionCard, SystemIcon, Tabs } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

export type AdminSection =
	| 'overview'
	| 'settings'
	| 'moderation'
	| 'users'
	| 'roles'
	| 'federation'
	| 'emojis'
	| 'announcements'
	| 'system';

function normalizeSection(raw?: string): AdminSection {
	if (!raw) return 'overview';
	if (raw === 'abuses' || raw === 'modlog') return 'moderation';
	if (raw === 'relays') return 'federation';
	if (raw === 'ads') return 'announcements';
	if (raw === 'avatar-decorations') return 'emojis';
	if (raw === 'queue' || raw === 'database' || raw === 'files' || raw === 'invites' || raw === 'system-webhook') {
		return 'system';
	}
	const valid: AdminSection[] = ['overview', 'settings', 'moderation', 'users', 'roles', 'federation', 'emojis', 'announcements', 'system'];
	return valid.includes(raw as AdminSection) ? (raw as AdminSection) : 'overview';
}

export function AdminView({ section }: { section?: string }): ReactElement {
	const { account } = useSession();
	const i18nVersion = useSyncExternalStore(subscribeI18n, getI18nVersion, getI18nVersion);
	const [activeTab, setActiveTab] = useState<AdminSection>(() => normalizeSection(section));

	useEffect(() => {
		setActiveTab(normalizeSection(section));
	}, [section]);

	useEffect(() => {
		updateDocumentTitle(i18n.ts.controlPanel);
	}, [i18nVersion]);

	if (!account || (!account.isModerator && !account.isAdmin)) {
		return (
			<PageWithHeader title={i18n.ts.controlPanel}>
				<div className={s.page}>
					<SectionCard title={pk('需要管理权限', 'Moderator Access Required', 'モデレーター権限が必要です')} icon="shield">
						<div className={s.stack}>
							<SystemIcon kind="error" size={44} />
							<div className={s.muted}>
								{pk('请使用管理员或监察员账号登录以访问此页面。', 'You must be signed in as a moderator or administrator to access this area.', 'このページにアクセスするには、モデレーターまたは管理者アカウントでログインする必要があります。')}
							</div>
							<div>
								<Button variant="primary" pill icon="home" onClick={() => navigateTo('/')}>
									{i18n.ts._signup.backToHome}
								</Button>
							</div>
						</div>
					</SectionCard>
				</div>
			</PageWithHeader>
		);
	}

	const items = [
		{ key: 'overview' as AdminSection, label: i18n.ts.overview, icon: 'chart-line' },
		{ key: 'settings' as AdminSection, label: i18n.ts.settings, icon: 'settings' },
		{ key: 'moderation' as AdminSection, label: i18n.ts.moderation, icon: 'flag' },
		{ key: 'users' as AdminSection, label: i18n.ts.users, icon: 'users' },
		{ key: 'roles' as AdminSection, label: i18n.ts.roles, icon: 'shield' },
		{ key: 'federation' as AdminSection, label: i18n.ts.federation, icon: 'world' },
		{ key: 'emojis' as AdminSection, label: pk('表情与挂件', 'Emojis & Deco', '絵文字・デコ'), icon: 'mood-smile' },
		{ key: 'announcements' as AdminSection, label: pk('公告与广告', 'Notices & Ads', 'お知らせ・広告'), icon: 'bell' },
		{ key: 'system' as AdminSection, label: i18n.ts.system, icon: 'server' },
	];

	return (
		<PageWithHeader title={i18n.ts.controlPanel} subtitle={account.isAdmin ? i18n.ts.administrator : i18n.ts.moderator}>
			<div className={s.page}>
				<Tabs<AdminSection>
					value={activeTab}
					onChange={setActiveTab}
					items={items}
					ariaLabel={pk('管理分区', 'Admin sections', '管理セクション')}
				/>

				{activeTab === 'overview' ? <OverviewTab /> : null}
				{activeTab === 'settings' ? <SettingsTab /> : null}
				{activeTab === 'moderation' ? <ModerationTab /> : null}
				{activeTab === 'users' ? <UsersTab /> : null}
				{activeTab === 'roles' ? <RolesTab /> : null}
				{activeTab === 'federation' ? <FederationTab /> : null}
				{activeTab === 'emojis' ? <EmojisDecorationsTab /> : null}
				{activeTab === 'announcements' ? <AnnouncementsAdsTab /> : null}
				{activeTab === 'system' ? <SystemTab /> : null}
			</div>
		</PageWithHeader>
	);
}
