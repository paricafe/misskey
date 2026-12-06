/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiKeyValue } from '../../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../../ui/PakkiTextarea.js';
import { PakkiUserCardMini } from '../../shared/PakkiUserCard.js';
import { useAdminNavigate } from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';

export type PakkiAdminUserSummaryCardProps = {
	userId: string;
	initialUser?: Misskey.entities.UserLite;
	onNavigate?: (path: string) => void;
};

export function PakkiAdminUserSummaryCard({
	userId,
	initialUser,
	onNavigate,
}: PakkiAdminUserSummaryCardProps) {
	const navigate = useAdminNavigate(onNavigate);
	const [loading, setLoading] = useState(true);
	const [user, setUser] = useState<Misskey.entities.UserDetailed | null>(null);
	const [info, setInfo] = useState<Misskey.entities.AdminShowUserResponse | null>(null);
	const [suspended, setSuspended] = useState(false);
	const [moderationNote, setModerationNote] = useState('');

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const [uRes, iRes] = await Promise.all([
				pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId }),
				pakkiApi<Misskey.entities.AdminShowUserResponse>('admin/show-user', { userId }),
			]);
			setUser(uRes);
			setInfo(iRes);
			setSuspended(Boolean(iRes.isSuspended));
			setModerationNote(iRes.moderationNote ?? '');
		} finally {
			setLoading(false);
		}
	}, [userId]);

	useEffect(() => {
		void load().catch(() => {});
	}, [load]);

	const handleToggleSuspend = useCallback(async (next: boolean) => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: next ? pakkiI18n.ts.suspendConfirm : pakkiI18n.ts.unsuspendConfirm,
		});
		if (canceled) return;
		setSuspended(next);
		await pakkiApi(next ? 'admin/suspend-user' : 'admin/unsuspend-user', { userId });
		await load();
	}, [load, userId]);

	const handleSaveNote = useCallback(async (next: string) => {
		setModerationNote(next);
		await pakkiApi('admin/update-user-note', { userId, text: next });
		await load();
	}, [load, userId]);

	const displayUser = user ?? initialUser;

	return h('div', { className: styles.compactUserCard, 'data-pakki-admin-user-summary': userId },
		h('div', { className: styles.compactUserHeader },
			displayUser && h(PakkiUserCardMini, {
				user: displayUser,
				link: true,
				href: `/admin/user/${userId}`,
				onNavigate: navigate,
			}),
			h(PakkiButton, {
				type: 'routerLink',
				to: `/admin/user/${userId}`,
				small: true,
				rounded: true,
				onNavigate: navigate,
			}, pakkiI18n.ts.userInfo),
		),
		loading
			? h(PakkiLoading)
			: info && [
				h('div', { key: 'badges', className: styles.userStateRow },
					!info.approved && h('span', { className: cx(styles.stateBadge, styles.stateWarn) }, pakkiI18n.ts.notApproved),
					info.approved && !user?.host && h('span', { className: cx(styles.stateBadge, styles.stateSuccess) }, pakkiI18n.ts.approved),
					suspended && h('span', { className: cx(styles.stateBadge, styles.stateError) }, pakkiI18n.ts._moderationLogTypes.suspend),
					info.isSilenced && h('span', { className: cx(styles.stateBadge, styles.stateWarn) }, pakkiI18n.ts.silence),
					info.isModerator && h('span', { className: cx(styles.stateBadge, styles.stateSuccess) }, pakkiI18n.ts.moderator),
				),
				h(PakkiKeyValue, {
					key: 'id',
					keyLabel: 'ID',
					copy: userId,
					oneline: true,
					value: h('span', { className: '_monospace' }, userId),
				}),
				info.lastActiveDate && h(PakkiKeyValue, {
					key: 'active',
					keyLabel: pakkiI18n.ts.lastActiveDate,
					oneline: true,
					value: h('span', { className: '_monospace' }, h(PakkiTime, { time: info.lastActiveDate, mode: 'detail' })),
				}),
				info.email && h(PakkiKeyValue, {
					key: 'email',
					keyLabel: pakkiI18n.ts.email,
					oneline: true,
					value: h('span', { className: '_monospace' }, info.email),
				}),
				h(PakkiTextarea, {
					key: 'note',
					value: moderationNote,
					manualSave: true,
					label: pakkiI18n.ts.moderationNote,
					onChange: (next) => {
						void handleSaveNote(next);
					},
				}),
				h(PakkiSwitch, {
					key: 'suspend',
					checked: suspended,
					label: pakkiI18n.ts.suspend,
					onChange: (next) => {
						void handleToggleSuspend(next);
					},
				}),
			],
	);
}
