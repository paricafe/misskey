/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { url as localUrl } from '@@/js/config.js';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../../note/PakkiUserName.js';
import { pakkiAlert, pakkiApiWithDialog, pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiInstanceMeta } from '../../shared/use-pakki-instance-meta.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import styles from '../pakki-community.module.scss';
import type * as Misskey from 'misskey-js';

function InviteCodeCard({
	invite,
	moderator,
	onDeleted,
}: {
	invite: Misskey.entities.InviteCode;
	moderator: boolean;
	onDeleted: (id: string) => void;
}) {
	const isExpired = Boolean(invite.expiresAt && new Date(invite.expiresAt) < new Date());

	const handleCopyCode = useCallback(() => {
		copyPakkiClipboardText(invite.code);
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [invite.code]);

	const handleCopyLink = useCallback(() => {
		copyPakkiClipboardText(`${localUrl}/signup?code=${encodeURIComponent(invite.code)}`);
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [invite.code]);

	const handleDelete = useCallback(async () => {
		await pakkiApiWithDialog('invite/delete', { inviteId: invite.id });
		onDeleted(invite.id);
	}, [invite.id, onDeleted]);

	const suffix = invite.used
		? h('span', null, pakkiI18n.ts.used)
		: isExpired
			? h('span', { style: { color: 'var(--MI_THEME-error)' } }, pakkiI18n.ts.expired)
			: h('span', { style: { color: 'var(--MI_THEME-success)' } }, pakkiI18n.ts.unused);

	const footer = h('div', { className: '_buttons' },
		!invite.used && !isExpired && h(PakkiButton, {
			primary: true,
			rounded: true,
			onClick: handleCopyCode,
		}, h('i', { className: 'ti ti-copy', 'aria-hidden': true }), ' ', pakkiI18n.ts.copy),
		!invite.used && !isExpired && h(PakkiButton, {
			rounded: true,
			onClick: handleCopyLink,
		}, h('i', { className: 'ti ti-link', 'aria-hidden': true }), ' ', pakkiI18n.ts._signup.copyInviteLink),
		(!invite.used || moderator) && h(PakkiButton, {
			danger: true,
			rounded: true,
			onClick: () => {
				void handleDelete();
			},
		}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
	);

	return h(PakkiFolder, {
		label: invite.code,
		suffix,
		footer,
	},
	h('div', { className: styles.inviteDetailsGrid, 'data-pakki-invite-card': invite.id },
		h('div', null,
			h('div', { className: styles.inviteDetailLabel }, pakkiI18n.ts.invitationCode),
			h('div', { className: '_selectableAtomic' }, invite.code),
		),
		moderator && h('div', null,
			h('div', { className: styles.inviteDetailLabel }, pakkiI18n.ts.inviteCodeCreator),
			invite.createdBy
				? h('div', { className: styles.inviteUserRow },
					h(PakkiAvatar, { user: invite.createdBy, link: true, preview: true, className: styles.inviteUserAvatar }),
					h(PakkiUserName, { user: invite.createdBy, nowrap: false }),
					h('div', null, `(${invite.createdBy.id})`),
				)
				: h('div', null, pakkiI18n.ts.system),
		),
		invite.used && h('div', null,
			h('div', { className: styles.inviteDetailLabel }, pakkiI18n.ts.registeredUserUsingInviteCode),
			invite.usedBy
				? h('div', { className: styles.inviteUserRow },
					h(PakkiAvatar, { user: invite.usedBy, link: true, preview: true, className: styles.inviteUserAvatar }),
					h(PakkiUserName, { user: invite.usedBy, nowrap: false }),
					moderator && h('div', null, `(${invite.usedBy.id})`),
				)
				: h('div', null, `${pakkiI18n.ts.unknown} (${pakkiI18n.ts.waitingForMailAuth})`),
		),
		invite.expiresAt && !invite.used && h('div', null,
			h('div', { className: styles.inviteDetailLabel }, pakkiI18n.ts.expirationDate),
			h('div', null, h(PakkiTime, { time: invite.expiresAt, mode: 'absolute' })),
		),
		invite.usedAt && h('div', null,
			h('div', { className: styles.inviteDetailLabel }, pakkiI18n.ts.inviteCodeUsedAt),
			h('div', null, h(PakkiTime, { time: invite.usedAt, mode: 'absolute' })),
		),
		moderator && h('div', null,
			h('div', { className: styles.inviteDetailLabel }, pakkiI18n.ts.createdAt),
			h('div', null, h(PakkiTime, { time: invite.createdAt, mode: 'absolute' })),
		),
	),
	);
}

export function PakkiInvitePage() {
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const { meta, loading: metaLoading } = usePakkiInstanceMeta();
	const [currentInviteLimit, setCurrentInviteLimit] = useState<number | null>(null);

	const isAdmin = Boolean(account?.isAdmin || snapshot?.user?.isAdmin);
	const isModerator = isAdmin || Boolean(account?.isModerator || snapshot?.user?.isModerator);
	const canUseInvite = Boolean(meta?.disableRegistration && account && (account.isAdmin || account.policies.canInvite));

	const inviteLimit = account?.policies.inviteLimit ?? meta?.policies?.inviteLimit ?? 0;
	const inviteLimitCycle = account?.policies.inviteLimitCycle ?? meta?.policies?.inviteLimitCycle ?? 0;

	const resetCycle = useMemo<string | null>(() => {
		if (!inviteLimitCycle) return null;
		const minutes = inviteLimitCycle;
		if (minutes < 60) return `${minutes}${pakkiI18n.ts._time.minute}`;
		const hours = Math.floor(minutes / 60);
		if (hours < 24) return `${hours}${pakkiI18n.ts._time.hour}`;
		return `${Math.floor(hours / 24)}${pakkiI18n.ts._time.day}`;
	}, [inviteLimitCycle]);

	const paginator = usePakkiPaginator<Misskey.entities.InviteCode>({
		endpoint: 'invite/list',
		initialLimit: 10,
		subsequentLimit: 10,
		enabled: canUseInvite,
		params: {},
	});

	const refreshLimit = useCallback(async () => {
		if (!canUseInvite) return;
		try {
			const res = await pakkiApi<{ remaining: number | null }>('invite/limit', {});
			setCurrentInviteLimit(res.remaining);
		} catch {
		}
	}, [canUseInvite]);

	useEffect(() => {
		if (canUseInvite) {
			void refreshLimit();
		} else {
			setCurrentInviteLimit(null);
		}
	}, [canUseInvite, refreshLimit]);

	const handleCreate = useCallback(async () => {
		const ticket = await pakkiApi<Misskey.entities.InviteCode>('invite/create', {});
		void pakkiAlert({
			type: 'success',
			title: pakkiI18n.ts.inviteCodeCreated,
			text: ticket.code,
		});
		paginator.prepend(ticket);
		await refreshLimit();
	}, [paginator, refreshLimit]);

	const handleDeleted = useCallback((id: string) => {
		paginator.removeItem(id);
		void refreshLimit();
	}, [paginator, refreshLimit]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.invite,
		icon: 'ti ti-user-plus',
	}), []);
	usePakkiPageMetadata(metadata);

	const spacerWidth = !canUseInvite && !metaLoading ? '1200px' : '800px';

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: spacerWidth },
		'data-pakki-invite-page': 'true',
	},
	meta == null && metaLoading
		? h(PakkiLoading)
		: !canUseInvite
			? h(PakkiResult, { type: 'empty' })
			: h('div', { className: cx('_gaps_m', styles.inviteRoot) },
				resetCycle != null && inviteLimit > 0 && h('div', null,
					pakkiI18n.tsx.inviteLimitResetCycle({ time: resetCycle, limit: inviteLimit }),
				),
				h(PakkiButton, {
					inline: true,
					primary: true,
					rounded: true,
					disabled: currentInviteLimit !== null && currentInviteLimit <= 0,
					onClick: () => {
						void handleCreate();
					},
				}, h('i', { className: 'ti ti-user-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.createInviteCode),
				currentInviteLimit !== null && h('div', null,
					pakkiI18n.tsx.createLimitRemaining({ limit: currentInviteLimit }),
				),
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
						: h('div', { className: '_gaps_s' },
							paginator.items.map((item) => h(InviteCodeCard, {
								key: item.id,
								invite: item,
								moderator: isModerator,
								onDeleted: handleDeleted,
							})),
							paginator.canFetchOlder && h('div', { style: { display: 'flex', justifyContent: 'center' } },
								paginator.moreFetching
									? h(PakkiLoading)
									: h(PakkiButton, {
										primary: true,
										rounded: true,
										onClick: () => {
											void paginator.fetchOlder();
										},
									}, pakkiI18n.ts.loadMore),
							),
						),
			),
	),
	);
}
