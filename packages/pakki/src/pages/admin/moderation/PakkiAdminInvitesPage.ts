/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import { url as localUrl } from '@@/js/config.js';
import { pakkiApi } from '../../../core/api-client.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../../note/PakkiUserName.js';
import { pakkiAlert, pakkiApiWithDialog, pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiSelect } from '../../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../../ui/PakkiSwitch.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { toEpochMsFromLocalInput } from '../shared/admin-format.js';
import { AdminPaginatedContent, useAdminNavigate } from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';
import type { PakkiSelectItem } from '../../../ui/PakkiSelect.js';
import type * as Misskey from 'misskey-js';

type InviteFilterType = 'all' | 'unused' | 'used' | 'expired';
type InviteSortType = '+createdAt' | '-createdAt' | '+usedAt' | '-usedAt';

function PakkiAdminInviteCard({
	invite,
	onDeleted,
	onNavigate,
}: {
	invite: Misskey.entities.InviteCode;
	onDeleted: (id: string) => void;
	onNavigate: (path: string) => void;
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
		h(PakkiButton, {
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
	h('div', { className: styles.detailGrid, 'data-pakki-admin-invite-card': invite.id },
		h('div', null,
			h('div', { className: styles.detailLabel }, pakkiI18n.ts.invitationCode),
			h('div', { className: '_selectableAtomic' }, invite.code),
		),
		h('div', null,
			h('div', { className: styles.detailLabel }, pakkiI18n.ts.inviteCodeCreator),
			invite.createdBy
				? h('div', { className: styles.inlineUserRow },
					h(PakkiAvatar, {
						user: invite.createdBy,
						link: true,
						preview: true,
						className: styles.inlineUserAvatar,
						onNavigate,
					}),
					h(PakkiUserName, { user: invite.createdBy, nowrap: false }),
					h('div', null, `(${invite.createdBy.id})`),
				)
				: h('div', null, 'system'),
		),
		invite.used && h('div', null,
			h('div', { className: styles.detailLabel }, pakkiI18n.ts.registeredUserUsingInviteCode),
			invite.usedBy
				? h('div', { className: styles.inlineUserRow },
					h(PakkiAvatar, {
						user: invite.usedBy,
						link: true,
						preview: true,
						className: styles.inlineUserAvatar,
						onNavigate,
					}),
					h(PakkiUserName, { user: invite.usedBy, nowrap: false }),
					h('div', null, `(${invite.usedBy.id})`),
				)
				: h('div', null, `${pakkiI18n.ts.unknown} (${pakkiI18n.ts.waitingForMailAuth})`),
		),
		invite.expiresAt && !invite.used && h('div', null,
			h('div', { className: styles.detailLabel }, pakkiI18n.ts.expirationDate),
			h('div', null, h(PakkiTime, { time: invite.expiresAt, mode: 'absolute' })),
		),
		invite.usedAt && h('div', null,
			h('div', { className: styles.detailLabel }, pakkiI18n.ts.inviteCodeUsedAt),
			h('div', null, h(PakkiTime, { time: invite.usedAt, mode: 'absolute' })),
		),
		h('div', null,
			h('div', { className: styles.detailLabel }, pakkiI18n.ts.createdAt),
			h('div', null, h(PakkiTime, { time: invite.createdAt, mode: 'absolute' })),
		),
	),
	);
}

export type PakkiAdminInvitesPageProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiAdminInvitesPage({ onNavigate }: PakkiAdminInvitesPageProps) {
	const navigate = useAdminNavigate(onNavigate);

	const [type, setType] = useState<InviteFilterType>('all');
	const [sort, setSort] = useState<InviteSortType>('+createdAt');
	const [noExpirationDate, setNoExpirationDate] = useState(true);
	const [expiresAt, setExpiresAt] = useState('');
	const [createCount, setCreateCount] = useState(1);

	const paginator = usePakkiPaginator<Misskey.entities.InviteCode>({
		endpoint: 'admin/invite/list',
		initialLimit: 10,
		subsequentLimit: 10,
		offsetMode: true,
		reloadKey: `${type}:${sort}`,
		params: () => ({ type, sort }),
	});

	const handleCreate = useCallback(async () => {
		const epochMs = !noExpirationDate && expiresAt ? toEpochMsFromLocalInput(expiresAt) : null;
		const resolvedExpiresAt = epochMs != null ? new Date(epochMs).toISOString() : null;
		const count = Number.isFinite(createCount) && createCount >= 1 ? Math.trunc(createCount) : 1;

		const tickets = await pakkiApi<Misskey.entities.InviteCode[]>('admin/invite/create', {
			expiresAt: resolvedExpiresAt,
			count,
		});
		const list = Array.isArray(tickets) ? tickets : [];
		void pakkiAlert({
			type: 'success',
			title: pakkiI18n.ts.inviteCodeCreated,
			text: list.map((x) => x.code).join('\n'),
		});
		for (const ticket of list) {
			paginator.prepend(ticket);
		}
	}, [createCount, expiresAt, noExpirationDate, paginator]);

	const handleDeleted = useCallback((id: string) => {
		paginator.removeItem(id);
	}, [paginator]);

	const typeItems = useMemo<readonly PakkiSelectItem<InviteFilterType>[]>(() => [
		{ label: pakkiI18n.ts.all, value: 'all' },
		{ label: pakkiI18n.ts.unused, value: 'unused' },
		{ label: pakkiI18n.ts.used, value: 'used' },
		{ label: pakkiI18n.ts.expired, value: 'expired' },
	], []);

	const sortItems = useMemo<readonly PakkiSelectItem<InviteSortType>[]>(() => [
		{ label: `${pakkiI18n.ts.createdAt} (${pakkiI18n.ts.ascendingOrder})`, value: '+createdAt' },
		{ label: `${pakkiI18n.ts.createdAt} (${pakkiI18n.ts.descendingOrder})`, value: '-createdAt' },
		{ label: `${pakkiI18n.ts.usedAt} (${pakkiI18n.ts.ascendingOrder})`, value: '+usedAt' },
		{ label: `${pakkiI18n.ts.usedAt} (${pakkiI18n.ts.descendingOrder})`, value: '-usedAt' },
	], []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.invite,
		icon: 'ti ti-user-plus',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-admin-invites-page': 'true',
	},
	h('div', { className: cx('_gaps_m', styles.pageRoot) },
		h(PakkiFolder, {
			defaultOpen: false,
			icon: h('i', { className: 'ti ti-plus', 'aria-hidden': true }),
			label: pakkiI18n.ts.createInviteCode,
		},
		h('div', { className: '_gaps_m' },
			h(PakkiSwitch, {
				checked: noExpirationDate,
				label: pakkiI18n.ts.noExpirationDate,
				onChange: setNoExpirationDate,
			}),
			!noExpirationDate && h(PakkiInput, {
				type: 'datetime-local',
				label: pakkiI18n.ts.expirationDate,
				value: expiresAt,
				onChange: (v) => setExpiresAt(String(v ?? '')),
			}),
			h(PakkiInput, {
				type: 'number',
				min: 1,
				label: pakkiI18n.ts.createCount,
				value: createCount,
				onChange: (v) => setCreateCount(Number(v) || 1),
			}),
			h(PakkiButton, {
				primary: true,
				rounded: true,
				onClick: () => {
					void handleCreate();
				},
			}, pakkiI18n.ts.create),
		),
		),
		h('div', { className: styles.filterBar },
			h(PakkiSelect<InviteFilterType>, {
				className: styles.filterField,
				label: pakkiI18n.ts.state,
				items: typeItems,
				value: type,
				onChange: setType,
			}),
			h(PakkiSelect<InviteSortType>, {
				className: styles.filterField,
				label: pakkiI18n.ts.sort,
				items: sortItems,
				value: sort,
				onChange: setSort,
			}),
		),
		h(AdminPaginatedContent<Misskey.entities.InviteCode>, {
			paginator,
			emptyText: pakkiI18n.ts.nothing,
			renderItems: (items) => h('div', { className: '_gaps_s' },
				items.map((item) => h(PakkiAdminInviteCard, {
					key: item.id,
					invite: item,
					onDeleted: handleDeleted,
					onNavigate: navigate,
				})),
			),
		}),
	),
	),
	);
}
