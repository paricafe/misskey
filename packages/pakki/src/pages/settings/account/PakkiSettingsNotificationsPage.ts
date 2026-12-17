/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails, usePakkiSettingsBridge } from '../../../core/settings-context.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiFormSection } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiPaginationControl } from '../../shared/PakkiPaginationControl.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiUserCardMini } from '../../shared/PakkiUserCard.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import styles from './pakki-settings-account.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type { PakkiPushNotificationStatus } from '../../../core/settings-context.js';

export type PakkiSettingsNotificationsPageProps = {
	onNavigate?: (path: string) => void;
};

const NOTIFICATION_CONFIG_TYPES = [
	'all',
	'following',
	'follower',
	'mutualFollow',
	'followingOrFollower',
	'list',
	'never',
] as const;

type NotificationConfigType = (typeof NOTIFICATION_CONFIG_TYPES)[number];

type NotificationConfigValue =
	| { type: Exclude<NotificationConfigType, 'list'> }
	| { type: 'list'; userListId: string };

const NON_CONFIGURABLE_TYPES = new Set<string>([
	'note',
	'roleAssigned',
	'followRequestAccepted',
	'test',
	'exportCompleted',
]);

const ONLY_ON_OR_OFF_TYPES = new Set<string>([
	'app',
	'achievementEarned',
	'login',
	'createToken',
	'scheduledNotePosted',
	'scheduledNotePostFailed',
]);

const CONFIGURABLE_NOTIFICATION_TYPES = Misskey.notificationTypes.filter(
	(t) => !NON_CONFIGURABLE_TYPES.has(t),
);

type FollowingListItem = {
	id: string;
	createdAt: string;
	followeeId: string;
	followee?: Misskey.entities.UserDetailed;
};

function NotificationTypeConfigEditor({
	value,
	userLists,
	onlyOnOff,
	onSave,
}: {
	value: NotificationConfigValue;
	userLists: readonly Misskey.entities.UserList[];
	onlyOnOff: boolean;
	onSave: (next: NotificationConfigValue) => Promise<void>;
}) {
	const [type, setType] = useState<NotificationConfigType>(value.type);
	const [userListId, setUserListId] = useState<string | null>(
		value.type === 'list' ? value.userListId : null,
	);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setType(value.type);
		setUserListId(value.type === 'list' ? value.userListId : null);
	}, [value]);

	const typeLabelMap: Record<NotificationConfigType, string> = useMemo(() => ({
		all: pakkiI18n.ts.all,
		following: pakkiI18n.ts.following,
		follower: pakkiI18n.ts.followers,
		mutualFollow: pakkiI18n.ts.mutualFollow,
		followingOrFollower: pakkiI18n.ts.followingOrFollower,
		list: pakkiI18n.ts.userList,
		never: pakkiI18n.ts.none,
	}), []);

	const typeItems = useMemo<readonly PakkiSelectItem<NotificationConfigType>[]>(() => {
		const allowed = onlyOnOff ? (['all', 'never'] as const) : NOTIFICATION_CONFIG_TYPES;
		return allowed.map((t) => ({
			label: typeLabelMap[t],
			value: t,
		}));
	}, [onlyOnOff, typeLabelMap]);

	const listItems = useMemo<readonly PakkiSelectItem<string>[]>(
		() => userLists.map((list) => ({ label: list.name, value: list.id })),
		[userLists],
	);

	const handleSave = useCallback(async () => {
		if (type === 'list' && !userListId) return;
		setSaving(true);
		try {
			const next: NotificationConfigValue = type === 'list'
				? { type: 'list', userListId: userListId! }
				: { type };
			await onSave(next);
		} finally {
			setSaving(false);
		}
	}, [onSave, type, userListId]);

	return h('div', { className: styles.sectionGap },
		h(PakkiSelect<NotificationConfigType>, {
			value: type,
			items: typeItems,
			onChange: setType,
		}),
		type === 'list' && h(PakkiSelect<string>, {
			value: userListId,
			items: listItems,
			label: pakkiI18n.ts.userList,
			onChange: setUserListId,
		}),
		h('div', { className: styles.buttonRow },
			h(PakkiButton, {
				inline: true,
				primary: true,
				wait: saving,
				disabled: type === 'list' && userListId == null,
				onClick: () => {
					void handleSave();
				},
			}, h('i', { className: 'ti ti-check', 'aria-hidden': true }), ' ', pakkiI18n.ts.save),
		),
	);
}

function NotifyUsersPanel({ onNavigate }: { onNavigate?: (path: string) => void }) {
	const paginator = usePakkiPaginator<FollowingListItem>({
		endpoint: 'following/list',
		initialLimit: 10,
		params: { notification: true },
	});

	const handleToggleNotify = useCallback(async (item: FollowingListItem) => {
		const user = item.followee;
		if (!user) return;
		const nextNotify = user.notify === 'normal' ? 'none' : 'normal';
		await pakkiApiWithDialog('following/update', {
			userId: user.id,
			notify: nextNotify,
		});
		paginator.updateItem(item.id, (prev) => ({
			...prev,
			followee: prev.followee ? { ...prev.followee, notify: nextNotify } : prev.followee,
		}));
	}, [paginator]);

	return h('div', { className: styles.sectionGap },
		h(PakkiPaginationControl, { paginator }),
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
					? h(PakkiResult, { type: 'empty', emptyIcon: 'people', text: pakkiI18n.ts.noUsers })
					: h('div', { className: styles.sectionGapSm },
						paginator.items.map((item) => {
							const user = item.followee;
							if (!user) return null;
							const isNormal = user.notify === 'normal';
							return h('div', { key: item.id, className: styles.userItemMain },
								h(PakkiUserCardMini, {
									className: styles.userItemCard,
									user,
									link: true,
									onNavigate,
								}),
								h(PakkiButton, {
									small: true,
									rounded: true,
									onClick: () => {
										void handleToggleNotify(item);
									},
								}, isNormal ? pakkiI18n.ts.unnotifyNotes : pakkiI18n.ts.notifyNotes),
							);
						}),
						paginator.canFetchOlder && h('div', { className: styles.buttonRowCenter },
							h(PakkiButton, {
								rounded: true,
								wait: paginator.moreFetching,
								onClick: () => {
									void paginator.fetchOlder();
								},
							}, pakkiI18n.ts.loadMore),
						),
					),
	);
}

export function PakkiSettingsNotificationsPage({ onNavigate }: PakkiSettingsNotificationsPageProps) {
	const bridge = usePakkiSettingsBridge();
	const account = usePakkiAccountDetails();

	const [userLists, setUserLists] = useState<Misskey.entities.UserList[]>([]);
	const [pushStatus, setPushStatus] = useState<PakkiPushNotificationStatus | null>(null);
	const [pushLoading, setPushLoading] = useState(true);
	const [pushBusy, setPushBusy] = useState(false);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.notifications,
		icon: 'ti ti-bell',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<Misskey.entities.UserList[]>('users/lists/list')
			.then((lists) => {
				if (!cancelled && Array.isArray(lists)) {
					setUserLists(lists);
				}
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, []);

	const refreshPushStatus = useCallback(async () => {
		try {
			const status = await bridge.pushNotification.getStatus();
			setPushStatus(status);
		} catch {
			setPushStatus({
				supported: false,
				permission: 'unsupported',
				registered: false,
				sendReadMessage: false,
				endpoint: null,
			});
		} finally {
			setPushLoading(false);
		}
	}, [bridge.pushNotification]);

	useEffect(() => {
		let cancelled = false;
		setPushLoading(true);
		void bridge.pushNotification.getStatus()
			.then((status) => {
				if (cancelled) return;
				setPushStatus(status);
				setPushLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setPushStatus({
					supported: false,
					permission: 'unsupported',
					registered: false,
					sendReadMessage: false,
					endpoint: null,
				});
				setPushLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [bridge.pushNotification]);

	const handleUpdateReceiveConfig = useCallback(async (
		type: (typeof CONFIGURABLE_NOTIFICATION_TYPES)[number],
		nextValue: NotificationConfigValue,
	) => {
		if (!account) return;
		const nextConfig = {
			...account.notificationRecieveConfig,
			[type]: nextValue,
		};
		const res = await pakkiApiWithDialog<Misskey.entities.MeDetailed>('i/update', {
			notificationRecieveConfig: nextConfig,
		});
		bridge.account.updateLocally({
			notificationRecieveConfig: res?.notificationRecieveConfig ?? nextConfig,
		});
	}, [account, bridge]);

	const handleMarkAllRead = useCallback(async () => {
		await pakkiApiWithDialog('notifications/mark-all-as-read', {});
	}, []);

	const handleFlushNotifications = useCallback(async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.resetAreYouSure,
		});
		if (canceled) return;
		await pakkiApiWithDialog('notifications/flush', {});
	}, []);

	const handlePushSubscribe = useCallback(async () => {
		if (pushBusy) return;
		setPushBusy(true);
		try {
			await bridge.pushNotification.subscribe();
			await refreshPushStatus();
		} finally {
			setPushBusy(false);
		}
	}, [bridge.pushNotification, pushBusy, refreshPushStatus]);

	const handlePushUnsubscribe = useCallback(async () => {
		if (pushBusy) return;
		setPushBusy(true);
		try {
			await bridge.pushNotification.unsubscribe();
			await refreshPushStatus();
		} finally {
			setPushBusy(false);
		}
	}, [bridge.pushNotification, pushBusy, refreshPushStatus]);

	const handleChangeSendReadMessage = useCallback(async (next: boolean) => {
		if (pushBusy || !pushStatus?.registered) return;
		setPushBusy(true);
		try {
			const updated = await bridge.pushNotification.updateSendReadMessage(next);
			setPushStatus((prev) => (prev ? { ...prev, sendReadMessage: updated } : prev));
			await refreshPushStatus();
		} finally {
			setPushBusy(false);
		}
	}, [bridge.pushNotification, pushBusy, pushStatus?.registered, refreshPushStatus]);

	if (!account) {
		return h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.signinRequired });
	}

	const getSuffixText = (config: NotificationConfigValue | undefined): string => {
		switch (config?.type) {
			case 'never':
				return pakkiI18n.ts.none;
			case 'following':
				return pakkiI18n.ts.following;
			case 'follower':
				return pakkiI18n.ts.followers;
			case 'mutualFollow':
				return pakkiI18n.ts.mutualFollow;
			case 'followingOrFollower':
				return pakkiI18n.ts.followingOrFollower;
			case 'list':
				return pakkiI18n.ts.userList;
			default:
				return pakkiI18n.ts.all;
		}
	};

	const renderPushSectionBody = () => {
		if (pushLoading || !pushStatus) {
			return h(PakkiLoading);
		}
		if (!pushStatus.supported || pushStatus.permission === 'unsupported') {
			return h('div', { className: styles.sectionGapSm, 'data-pakki-push-state': 'unsupported' },
				h(PakkiButton, {
					disabled: true,
					dataTestId: 'push-unsupported-btn',
				}, pakkiI18n.ts.pushNotificationNotSupported),
			);
		}
		if (pushStatus.permission === 'denied') {
			return h('div', { className: styles.sectionGapSm, 'data-pakki-push-state': 'denied' },
				h(PakkiInfo, { warn: true },
					h('div', null, pakkiI18n.ts.browserPushNotificationDisabled),
					h('div', null, pakkiI18n.tsx.browserPushNotificationDisabledDescription({ serverName: bridge.instanceInfo.name })),
				),
			);
		}
		if (pushStatus.registered) {
			return h('div', { className: styles.sectionGapSm, 'data-pakki-push-state': 'registered' },
				h(PakkiButton, {
					wait: pushBusy,
					dataTestId: 'push-unsubscribe-btn',
					onClick: () => {
						void handlePushUnsubscribe();
					},
				}, pakkiI18n.ts.unsubscribePushNotification),
				pushStatus.endpoint && h('div', { className: cxLikePushNote() }, pushStatus.endpoint),
			);
		}
		return h('div', { className: styles.sectionGapSm, 'data-pakki-push-state': 'unregistered' },
			h(PakkiButton, {
				primary: true,
				wait: pushBusy,
				dataTestId: 'push-subscribe-btn',
				onClick: () => {
					void handlePushSubscribe();
				},
			}, pakkiI18n.ts.subscribePushNotification),
		);
	};

	return h('div', { className: styles.pageRoot, 'data-pakki-settings-page': 'notifications' },
		h(PakkiFormSection, {
			first: true,
			label: pakkiI18n.ts.notificationRecieveConfig,
		},
		h('div', { className: styles.sectionGapSm },
			CONFIGURABLE_NOTIFICATION_TYPES.map((type) => {
				const current = (account.notificationRecieveConfig?.[type] ?? { type: 'all' }) as NotificationConfigValue;
				const labelMap = pakkiI18n.ts._notification._types as Record<string, string>;
				return h(PakkiFolder, {
					key: type,
					label: labelMap[type] ?? type,
					suffix: getSuffixText(current),
				},
				h(NotificationTypeConfigEditor, {
					value: current,
					userLists,
					onlyOnOff: ONLY_ON_OR_OFF_TYPES.has(type),
					onSave: (next) => handleUpdateReceiveConfig(type, next),
				}),
				);
			}),
		),
		),
		h(PakkiFormSection, null,
			h(PakkiFolder, {
				label: pakkiI18n.ts.notifyUsers,
			},
			h(NotifyUsersPanel, { onNavigate }),
			),
		),
		h(PakkiFormSection, null,
			h('div', { className: styles.buttonRow },
				h(PakkiButton, {
					dataTestId: 'notifications-read-all',
					onClick: () => {
						void handleMarkAllRead();
					},
				}, pakkiI18n.ts.markAsReadAllNotifications),
				h(PakkiButton, {
					dataTestId: 'notifications-send-test',
					onClick: () => bridge.triggerTestNotification(),
				}, pakkiI18n.ts._notification.sendTestNotification),
				h(PakkiButton, {
					danger: true,
					dataTestId: 'notifications-flush',
					onClick: () => {
						void handleFlushNotifications();
					},
				}, pakkiI18n.ts._notification.flushNotification),
			),
		),
		h(PakkiFormSection, {
			label: pakkiI18n.ts.pushNotification,
		},
		h('div', { className: styles.sectionGap },
			renderPushSectionBody(),
			h(PakkiSwitch, {
				checked: Boolean(pushStatus?.sendReadMessage),
				disabled: !pushStatus?.supported || !pushStatus.registered || pushBusy,
				label: pakkiI18n.ts.sendPushNotificationReadMessage,
				caption: pakkiI18n.ts.sendPushNotificationReadMessageCaption,
				onChange: (next) => {
					void handleChangeSendReadMessage(next);
				},
			}),
		),
		),
	);
}

function cxLikePushNote(): string {
	return `${styles.pushStatusNote} _monospace`;
}
