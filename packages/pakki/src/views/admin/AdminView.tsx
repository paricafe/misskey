/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { AnnouncementsAdsTab, EmojisDecorationsTab } from './AdminContentTabs.js';
import { ModerationTab, OverviewTab, SettingsTab } from './AdminModerationTabs.js';
import { FederationTab, SystemTab } from './AdminSystemTabs.js';
import { RolesTab, UsersTab } from './AdminUsersRolesTabs.js';
import s from './admin.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import { Button, SectionCard, SystemIcon, Tabs } from '@/ui/index.js';
import { useSession } from '@/core/session.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';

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
	const [activeTab, setActiveTab] = useState<AdminSection>(() => normalizeSection(section));

	useEffect(() => {
		setActiveTab(normalizeSection(section));
	}, [section]);

	useEffect(() => {
		updateDocumentTitle('Control Panel');
	}, []);

	if (!account || (!account.isModerator && !account.isAdmin)) {
		return (
			<PageWithHeader title="Control Panel">
				<div className={s.page}>
					<SectionCard title="Moderator Access Required" icon="shield">
						<div className={s.stack}>
							<SystemIcon kind="error" size={44} />
							<div className={s.muted}>You must be signed in as a moderator or administrator to access this area.</div>
							<div>
								<Button variant="primary" pill icon="home" onClick={() => navigateTo('/')}>
									Return Home
								</Button>
							</div>
						</div>
					</SectionCard>
				</div>
			</PageWithHeader>
		);
	}

	const items = [
		{ key: 'overview' as AdminSection, label: 'Overview', icon: 'chart-line' },
		{ key: 'settings' as AdminSection, label: 'Settings', icon: 'settings' },
		{ key: 'moderation' as AdminSection, label: 'Moderation', icon: 'flag' },
		{ key: 'users' as AdminSection, label: 'Users', icon: 'users' },
		{ key: 'roles' as AdminSection, label: 'Roles', icon: 'shield' },
		{ key: 'federation' as AdminSection, label: 'Federation', icon: 'world' },
		{ key: 'emojis' as AdminSection, label: 'Emojis & Deco', icon: 'mood-smile' },
		{ key: 'announcements' as AdminSection, label: 'Notices & Ads', icon: 'bell' },
		{ key: 'system' as AdminSection, label: 'System', icon: 'server' },
	];

	return (
		<PageWithHeader title="Control Panel" subtitle={account.isAdmin ? 'Administrator' : 'Moderator'}>
			<div className={s.page}>
				<Tabs<AdminSection>
					value={activeTab}
					onChange={setActiveTab}
					items={items}
					ariaLabel="Admin sections"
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
