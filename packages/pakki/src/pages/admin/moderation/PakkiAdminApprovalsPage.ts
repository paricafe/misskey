/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../../core/api-client.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { AdminPaginatedContent } from './moderation-helpers.js';
import styles from './pakki-admin-moderation.module.scss';

function PakkiAdminApprovalUserCard({
	user,
	onDeleted,
}: {
	user: Misskey.entities.UserDetailed;
	onDeleted: (id: string) => void;
}) {
	const [reason, setReason] = useState<string | null>(null);
	const [email, setEmail] = useState<string | null>(null);
	const [processing, setProcessing] = useState(false);
	const loadedRef = useRef(false);

	const handleOpened = useCallback(() => {
		if (loadedRef.current) return;
		loadedRef.current = true;
		void pakkiApi<Misskey.entities.AdminShowUserResponse>('admin/show-user', {
			userId: user.id,
		})
			.then((info) => {
				setReason(info.signupReason ?? null);
				setEmail(info.email ?? null);
			})
			.catch(() => {
				loadedRef.current = false;
			});
	}, [user.id]);

	const handleApprove = useCallback(async () => {
		if (processing) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			title: pakkiI18n.ts.registerApproveConfirm,
			text: pakkiI18n.ts.registerApproveConfirmDescription,
		});
		if (canceled) return;
		setProcessing(true);
		try {
			await pakkiApiWithDialog('admin/approve-user', { userId: user.id });
			onDeleted(user.id);
		} finally {
			setProcessing(false);
		}
	}, [onDeleted, processing, user.id]);

	const handleDecline = useCallback(async () => {
		if (processing) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.deleteAccountConfirm,
		});
		if (canceled) return;
		setProcessing(true);
		try {
			await pakkiApiWithDialog('admin/decline-user', { userId: user.id });
			onDeleted(user.id);
		} finally {
			setProcessing(false);
		}
	}, [onDeleted, processing, user.id]);

	return h(PakkiFolder, {
		defaultOpen: false,
		icon: h('i', { className: 'ti ti-user-check', 'aria-hidden': true }),
		label: `${pakkiI18n.ts.user}: ${user.username}`,
		onOpened: handleOpened,
	},
	h('div', { className: '_gaps_s', 'data-pakki-admin-approval-card': user.id },
		h('div', { className: styles.detailGrid },
			h('div', null,
				h('div', { className: styles.detailLabel }, pakkiI18n.ts.createdAt),
				h('div', null, h(PakkiTime, { time: user.createdAt, mode: 'absolute' })),
			),
			email && h('div', null,
				h('div', { className: styles.detailLabel }, pakkiI18n.ts.emailAddress),
				h('div', null, email),
			),
			h('div', null,
				h('div', { className: styles.detailLabel }, pakkiI18n.ts.registerReason),
				h('div', null, reason),
			),
		),
		h('div', { className: styles.buttonRow },
			h(PakkiButton, {
				inline: true,
				primary: true,
				disabled: processing,
				onClick: () => {
					void handleApprove();
				},
			}, pakkiI18n.ts.approveAccount),
			h(PakkiButton, {
				inline: true,
				danger: true,
				disabled: processing,
				onClick: () => {
					void handleDecline();
				},
			}, pakkiI18n.ts.denyAccount),
		),
	),
	);
}

export function PakkiAdminApprovalsPage() {
	const paginator = usePakkiPaginator<Misskey.entities.UserDetailed>({
		endpoint: 'admin/show-users',
		initialLimit: 10,
		subsequentLimit: 10,
		offsetMode: true,
		params: () => ({
			sort: '+createdAt',
			state: 'approved',
			origin: 'local',
		}),
	});

	const handleDeleted = useCallback((id: string) => {
		paginator.removeItem(id);
	}, [paginator]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.signupPendingApprovals,
		icon: 'ti ti-user-check',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-approvals-page': 'true',
	},
	h('div', { className: cx('_gaps_m', styles.pageRoot) },
		h(AdminPaginatedContent<Misskey.entities.UserDetailed>, {
			paginator,
			emptyText: pakkiI18n.ts.noUsers,
			renderItems: (items) => h('div', { className: '_gaps_s' },
				items.map((item) => h(PakkiAdminApprovalUserCard, {
					key: item.id,
					user: item,
					onDeleted: handleDeleted,
				})),
			),
		}),
	),
	),
	);
}
