/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { commitPref, usePref } from '@/core/preferences.js';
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
	| 'app'
	| 'login'
	| 'createToken';

function getNotifyKeys(): { key: ConfigurableNotifyKey; label: string; binaryOnly?: boolean }[] {
	return [
		{ key: 'follow', label: i18n.ts._notification._types.follow },
		{ key: 'mention', label: i18n.ts._notification._types.mention },
		{ key: 'reply', label: i18n.ts._notification._types.reply },
		{ key: 'renote', label: i18n.ts._notification._types.renote },
		{ key: 'quote', label: i18n.ts._notification._types.quote },
		{ key: 'reaction', label: i18n.ts._notification._types.reaction },
		{ key: 'pollEnded', label: i18n.ts._notification._types.pollEnded },
		{ key: 'receiveFollowRequest', label: i18n.ts._notification._types.receiveFollowRequest },
		{ key: 'chatRoomInvitationReceived', label: i18n.ts._notification._types.chatRoomInvitationReceived },
		{ key: 'scheduledNotePosted', label: i18n.ts._notification._types.scheduledNotePosted, binaryOnly: true },
		{ key: 'scheduledNotePostFailed', label: i18n.ts._notification._types.scheduledNotePostFailed, binaryOnly: true },
		{ key: 'app', label: i18n.ts._notification._types.app, binaryOnly: true },
		{ key: 'login', label: i18n.ts._notification._types.login, binaryOnly: true },
		{ key: 'createToken', label: i18n.ts._notification._types.createToken, binaryOnly: true },
	];
}

function getEmailNotifyOptions(): { key: string; label: string }[] {
	return [
		{ key: 'mention', label: i18n.ts._notification._types.mention },
		{ key: 'reply', label: i18n.ts._notification._types.reply },
		{ key: 'quote', label: i18n.ts._notification._types.quote },
		{ key: 'follow', label: i18n.ts._notification._types.follow },
		{ key: 'receiveFollowRequest', label: i18n.ts._notification._types.receiveFollowRequest },
	];
}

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
			{ value: 'all', label: i18n.ts.all },
			{ value: 'following', label: i18n.ts.following },
			{ value: 'follower', label: i18n.ts.followers },
			{ value: 'mutualFollow', label: i18n.ts.mutualFollow },
			{ value: 'followingOrFollower', label: i18n.ts.followingOrFollower },
			{ value: 'never', label: i18n.ts.none },
		];
		for (const list of lists) {
			base.push({ value: `list:${list.id}`, label: pk(`列表：${list.name}`, `List: ${list.name}`, `リスト: ${list.name}`) });
		}
		return base;
	}, [lists]);

	const binaryOptions = useMemo(() => [
		{ value: 'all', label: i18n.ts.enable },
		{ value: 'never', label: i18n.ts.none },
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
			showToast(i18n.ts.saved, 'success');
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
			<SectionCard title={i18n.ts.notifications} icon="bell">
				<div className={styles.stack}>
					<Switch
						label={i18n.ts.useGroupedNotifications}
						checked={groupedNotifications}
						onChange={(next) => commitPref('useGroupedNotifications', next)}
					/>
					<div className={styles.row}>
						<Button size="sm" icon="checks" disabled={busy} onClick={() => void runAction('notifications/mark-all-as-read', pk('已全部标为已读', 'Marked all as read', 'すべて既読にしました'))}>
							{i18n.ts.markAsReadAllNotifications}
						</Button>
						<Button size="sm" icon="bell" disabled={busy} onClick={() => void runAction('notifications/test-notification', pk('已发送测试通知', 'Test notification sent', 'テスト通知を送信しました'))}>
							{i18n.ts._notification.sendTestNotification}
						</Button>
						<Button size="sm" variant="danger" icon="trash" disabled={busy} onClick={() => void runAction('notifications/flush', pk('已清空通知历史', 'Notifications flushed', '通知履歴をリセットしました'))}>
							{i18n.ts._notification.flushNotification}
						</Button>
					</div>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.notificationRecieveConfig} icon="adjustments">
				<div className={styles.splitGrid}>
					{getNotifyKeys().map((item) => (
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
			title: i18n.ts.email,
			message: pk('请确认密码及两步验证码（如已开启）以更新邮箱地址。', 'Confirm your password and 2FA code (if enabled) to update your email address.', 'メールアドレスを更新するため、パスワードと二要素認証コード（有効な場合）を入力してください。'),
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
			showToast(i18n.ts.verificationEmailSent, 'success');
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
			showToast(i18n.ts.saved, 'success');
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
			showToast(i18n.ts.saved, 'success');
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
					{i18n.ts.emailNotSupported}
				</InfoBanner>
			)}

			<SectionCard
				title={i18n.ts.emailAddress}
				icon="mail"
				actions={(
					<StatusBadge tone={me.email && me.emailVerified ? 'success' : me.email ? 'warn' : 'neutral'}>
						{me.email
							? (me.emailVerified ? i18n.ts.emailVerified : pk('待验证', 'Pending Verification', '確認待ち'))
							: i18n.ts.notSet}
					</StatusBadge>
				)}
			>
				<div className={styles.stack}>
					<Input
						label={i18n.ts.emailAddress}
						type="email"
						icon="mail"
						disabled={!emailEnabled || busy}
						value={email}
						onChange={setEmail}
					/>
					<div className={styles.row}>
						<Button variant="primary" icon="check" disabled={!emailEnabled} loading={busy} onClick={() => void submitEmail(email)}>
							{i18n.ts.save}
						</Button>
						{me.email && !me.emailVerified && (
							<Button icon="mail" disabled={!emailEnabled} loading={busy} onClick={() => void submitEmail(me.email ?? '')}>
								{pk('重发验证邮件', 'Resend Verification', '確認メールを再送')}
							</Button>
						)}
					</div>
				</div>
			</SectionCard>

			<SectionCard title={i18n.ts.emailNotification} icon="bell">
				<div className={styles.stackSm}>
					<Switch
						label={i18n.ts.receiveAnnouncementFromInstance}
						checked={Boolean(me.receiveAnnouncementEmail)}
						disabled={!emailEnabled || busy}
						onChange={(next) => void updateAnnouncementEmail(next)}
					/>
					{getEmailNotifyOptions().map((item) => (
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
