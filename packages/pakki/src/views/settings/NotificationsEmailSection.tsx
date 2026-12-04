/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { commitPref, usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getInstance, patchAccount, useSession } from '@/core/session.js';
import { Button, Input, SectionCard, Select, Switch, requestAuthChallenge } from '@/ui/index.js';
import { InfoBanner, StatusBadge, normalizeApiError } from '@/views/settings/helpers.js';
import styles from '@/views/settings/settings.module.scss';

type NotifyScopeType = 'all' | 'following' | 'follower' | 'mutualFollow' | 'followingOrFollower' | 'never' | 'list';

type ConfigurableNotifyKey =
	| 'follow'
	| 'mention'
	| 'reply'
	| 'renote'
	| 'quote'
	| 'reaction'
	| 'pollEnded'
	| 'scheduledNotePosted'
	| 'scheduledNotePostFailed'
	| 'receiveFollowRequest'
	| 'chatRoomInvitationReceived'
	| 'achievementEarned'
	| 'app'
	| 'login'
	| 'createToken';

const NOTIFY_KEYS: { key: ConfigurableNotifyKey; label: string; binaryOnly?: boolean }[] = [
	{ key: 'follow', label: 'New followers' },
	{ key: 'mention', label: 'Mentions' },
	{ key: 'reply', label: 'Replies' },
	{ key: 'renote', label: 'Renotes' },
	{ key: 'quote', label: 'Quotes' },
	{ key: 'reaction', label: 'Reactions' },
	{ key: 'pollEnded', label: 'Poll results' },
	{ key: 'receiveFollowRequest', label: 'Follow requests' },
	{ key: 'chatRoomInvitationReceived', label: 'Chat room invitations' },
	{ key: 'scheduledNotePosted', label: 'Scheduled note posted', binaryOnly: true },
	{ key: 'scheduledNotePostFailed', label: 'Scheduled note failed', binaryOnly: true },
	{ key: 'achievementEarned', label: 'Achievements earned', binaryOnly: true },
	{ key: 'app', label: 'App notifications', binaryOnly: true },
	{ key: 'login', label: 'Sign-in alerts', binaryOnly: true },
	{ key: 'createToken', label: 'Token creation alerts', binaryOnly: true },
];

const EMAIL_NOTIFY_OPTIONS = [
	{ key: 'mention', label: 'Mentions' },
	{ key: 'reply', label: 'Replies' },
	{ key: 'quote', label: 'Quotes' },
	{ key: 'follow', label: 'New followers' },
	{ key: 'receiveFollowRequest', label: 'Follow requests' },
];

export const NotificationsSection = memo(() => {
	const { account: me } = useSession();
	const groupedNotifications = usePref('useGroupedNotifications');
	const [lists, setLists] = useState<Misskey.entities.UserList[]>([]);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!me) return;
		let alive = true;
		void pakkiApi<Misskey.entities.UserList[]>('users/lists/list')
			.then((res) => { if (alive && Array.isArray(res)) setLists(res); })
			.catch(() => {});
		return () => { alive = false; };
	}, [me?.id]);

	const fullOptions = useMemo(() => {
		const base: { value: string; label: string }[] = [
			{ value: 'all', label: tr(i18n.ts.all, 'Everyone') },
			{ value: 'following', label: tr(i18n.ts.following, 'Following') },
			{ value: 'follower', label: tr(i18n.ts.followers, 'Followers') },
			{ value: 'mutualFollow', label: tr(i18n.ts.mutualFollow, 'Mutual followers') },
			{ value: 'followingOrFollower', label: tr(i18n.ts.followingOrFollower, 'Following or Followers') },
			{ value: 'never', label: tr(i18n.ts.none, 'Off') },
		];
		for (const list of lists) {
			base.push({ value: `list:${list.id}`, label: `List: ${list.name}` });
		}
		return base;
	}, [lists]);

	const binaryOptions = useMemo(() => [
		{ value: 'all', label: tr(i18n.ts.enable, 'Enabled') },
		{ value: 'never', label: tr(i18n.ts.none, 'Off') },
	], []);

	if (!me) return null;

	const currentValFor = (key: ConfigurableNotifyKey): string => {
		const cfg = me.notificationRecieveConfig?.[key];
		if (!cfg) return 'all';
		if (cfg.type === 'list') return `list:${cfg.userListId}`;
		return cfg.type;
	};

	const updateReceiveRule = async (key: ConfigurableNotifyKey, encoded: string) => {
		const nextRule = encoded.startsWith('list:')
			? { type: 'list' as const, userListId: encoded.slice('list:'.length) }
			: { type: encoded as Exclude<NotifyScopeType, 'list'> };
		setBusy(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', {
				notificationRecieveConfig: {
					...me.notificationRecieveConfig,
					[key]: nextRule,
				},
			});
			patchAccount(updated);
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const runAction = async (endpoint: string, message: string) => {
		setBusy(true);
		try {
			await pakkiApi(endpoint, {});
			showToast(message, 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className={styles.stack}>
			<SectionCard title={tr(i18n.ts.notifications, 'Notification Preferences')} icon="bell">
				<div className={styles.stack}>
					<Switch
						label={tr(i18n.ts.useGroupedNotifications, 'Group repeated notifications')}
						checked={groupedNotifications}
						onChange={(next) => commitPref('useGroupedNotifications', next)}
					/>
					<div className={styles.row}>
						<Button size="sm" icon="checks" disabled={busy} onClick={() => void runAction('notifications/mark-all-as-read', 'Marked all as read')}>
							{tr(i18n.ts.markAsReadAllNotifications, 'Mark all read')}
						</Button>
						<Button size="sm" icon="bell" disabled={busy} onClick={() => void runAction('notifications/test-notification', 'Test notification sent')}>
							{tr(i18n.ts._notification.sendTestNotification, 'Send test')}
						</Button>
						<Button size="sm" variant="danger" icon="trash" disabled={busy} onClick={() => void runAction('notifications/flush', 'Notifications flushed')}>
							{tr(i18n.ts._notification.flushNotification, 'Flush all')}
						</Button>
						<Button size="sm" variant="tonal" icon="volume" onClick={() => navigateTo('/settings/sounds')}>
							{tr(i18n.ts.sounds, 'Sound settings')}
						</Button>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.notificationRecieveConfig, 'Receive Rules by Type')} icon="adjustments">
				<div className={styles.splitGrid}>
					{NOTIFY_KEYS.map((item) => (
						<Select
							key={item.key}
							label={item.label}
							value={currentValFor(item.key)}
							disabled={busy}
							options={item.binaryOnly ? binaryOptions : fullOptions}
							onChange={(next) => void updateReceiveRule(item.key, next)}
						/>
					))}
				</div>
			</SectionCard>
		</div>
	);
});

export const EmailSection = memo(() => {
	const { account: me } = useSession();
	const instance = getInstance();
	const [email, setEmail] = useState(me?.email ?? '');
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (me) setEmail(me.email ?? '');
	}, [me?.id, me?.email]);

	if (!me) return null;

	const emailEnabled = Boolean(instance.enableEmail);
	const selectedTypes = new Set(me.emailNotificationTypes ?? []);

	const submitEmail = async (targetEmail: string) => {
		const auth = await requestAuthChallenge({
			title: tr(i18n.ts.email, 'Update Email'),
			message: 'Confirm your password and 2FA code (if enabled) to update your email address.',
		});
		if (auth.canceled) return;
		setBusy(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update-email', {
				email: targetEmail.trim() || null,
				password: auth.result.password,
				token: auth.result.token,
			});
			patchAccount(updated);
			showToast(tr(i18n.ts.verificationEmailSent, 'Email updated / verification sent'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const toggleEmailType = async (typeKey: string, enabled: boolean) => {
		const next = enabled
			? Array.from(new Set([...selectedTypes, typeKey]))
			: Array.from(selectedTypes).filter((k) => k !== typeKey);
		setBusy(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', {
				emailNotificationTypes: next,
			});
			patchAccount(updated);
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	const updateAnnouncementEmail = async (next: boolean) => {
		setBusy(true);
		try {
			const updated = await pakkiApi<Misskey.entities.MeDetailed>('i/update', {
				receiveAnnouncementEmail: next,
			});
			patchAccount(updated);
			showToast(tr(i18n.ts.saved, 'Saved'), 'success');
		} catch (err) {
			showToast(normalizeApiError(err), 'error');
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className={styles.stack}>
			{!emailEnabled && (
				<InfoBanner tone="warn">
					{tr(i18n.ts.emailNotSupported, 'Email delivery is disabled on this server.')}
				</InfoBanner>
			)}

			<SectionCard
				title={tr(i18n.ts.emailAddress, 'Email Address')}
				icon="mail"
				actions={(
					<StatusBadge tone={me.email && me.emailVerified ? 'success' : me.email ? 'warn' : 'neutral'}>
						{me.email
							? (me.emailVerified ? tr(i18n.ts.emailVerified, 'Verified') : 'Pending Verification')
							: 'Not Set'}
					</StatusBadge>
				)}
			>
				<div className={styles.stack}>
					<Input
						label={tr(i18n.ts.emailAddress, 'Email')}
						type="email"
						icon="mail"
						disabled={!emailEnabled || busy}
						value={email}
						onChange={setEmail}
					/>
					<div className={styles.row}>
						<Button variant="primary" icon="check" disabled={!emailEnabled} loading={busy} onClick={() => void submitEmail(email)}>
							{tr(i18n.ts.save, 'Update Email')}
						</Button>
						{me.email && !me.emailVerified && (
							<Button icon="mail" disabled={!emailEnabled} loading={busy} onClick={() => void submitEmail(me.email ?? '')}>
								Resend Verification
							</Button>
						)}
					</div>
				</div>
			</SectionCard>

			<SectionCard title={tr(i18n.ts.emailNotification, 'Email Notifications')} icon="bell">
				<div className={styles.stackSm}>
					<Switch
						label={tr(i18n.ts.receiveAnnouncementFromInstance, 'Receive announcement emails')}
						checked={Boolean(me.receiveAnnouncementEmail)}
						disabled={!emailEnabled || busy}
						onChange={(next) => void updateAnnouncementEmail(next)}
					/>
					{EMAIL_NOTIFY_OPTIONS.map((item) => (
						<Switch
							key={item.key}
							label={item.label}
							checked={selectedTypes.has(item.key)}
							disabled={!emailEnabled || busy}
							onChange={(next) => void toggleEmailType(item.key, next)}
						/>
					))}
				</div>
			</SectionCard>
		</div>
	);
});
