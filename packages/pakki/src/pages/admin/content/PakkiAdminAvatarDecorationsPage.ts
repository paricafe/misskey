/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiAvatar } from '../../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiCondensedLine } from '../../../ui/PakkiCondensedLine.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { groupDecorationsByCategory } from '../../settings/account/PakkiSettingsAvatarDecorationPage.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../../shared/route-url.js';
import { PakkiFoldableSection } from '../shared/PakkiFoldableSection.js';
import { showPakkiAvatarDecorationEditDialog } from './PakkiAvatarDecorationEditDialog.js';
import styles from './pakki-admin-content.module.scss';
import type { AvatarDecorationItem } from './PakkiAvatarDecorationEditDialog.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type { PakkiAvatarUser } from '../../../ui/PakkiAvatar.js';
import type * as Misskey from 'misskey-js';

export function PakkiAdminAvatarDecorationsPage() {
	const account = usePakkiAccountDetails();
	const snapshot = useOptionalPakkiSnapshot();

	const [decorations, setDecorations] = useState<AvatarDecorationItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);

	const previewUser: PakkiAvatarUser = account ?? snapshot?.user ?? {
		username: 'preview',
		avatarUrl: null,
	};

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.avatarDecorations,
		icon: 'ti ti-sparkles',
	}), []);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const load = useCallback(async () => {
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.AdminAvatarDecorationsListResponse>(
				'admin/avatar-decorations/list',
				{},
			);
			setDecorations(Array.isArray(res) ? res : []);
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const groupedDecorations = useMemo(
		() => groupDecorationsByCategory(decorations),
		[decorations],
	);

	const categories = useMemo(
		() => groupedDecorations.map(([cat]) => cat).filter((c) => c !== ''),
		[groupedDecorations],
	);

	const handleAdd = useCallback(async () => {
		const res = await showPakkiAvatarDecorationEditDialog({ categories });
		if (res.created) {
			setDecorations((prev) => [res.created!, ...prev]);
		}
	}, [categories]);

	const handleEdit = useCallback(async (item: AvatarDecorationItem) => {
		const res = await showPakkiAvatarDecorationEditDialog({
			avatarDecoration: item,
			categories,
		});
		if (res.updated) {
			setDecorations((prev) => prev.map((entry) => (
				entry.id === item.id ? { ...entry, ...res.updated! } : entry
			)));
		} else if (res.deleted) {
			setDecorations((prev) => prev.filter((entry) => entry.id !== item.id));
		}
	}, [categories]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		icon: 'ti ti-plus',
		text: pakkiI18n.ts.add,
		handler: () => {
			void handleAdd();
		},
	}], [handleAdd]);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: [],
		actions: headerActions,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '900px' },
		'data-pakki-admin-avatar-decorations': 'true',
	},
	loading
		? h(PakkiLoading)
		: error
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void load();
					},
				}, pakkiI18n.ts.retry),
			)
			: h('div', { className: '_gaps' },
				groupedDecorations.map(([category, items]) => h(PakkiFoldableSection, {
					key: category || '__other__',
					defaultOpen: true,
					title: category || pakkiI18n.ts.other,
				},
				h('div', { className: styles.decoAdminGrid },
					items.map((item) => h('button', {
						key: item.id,
						type: 'button',
						className: cx('_panel _button', styles.decoAdminCard),
						'data-pakki-admin-deco-id': item.id,
						onClick: () => {
							void handleEdit(item);
						},
					},
					h('div', { className: styles.decoAdminName },
						h(PakkiCondensedLine, { minScale: 0.5 }, item.name),
					),
					h(PakkiAvatar, {
						className: styles.decoAdminAvatar,
						user: previewUser,
						decorations: [{ url: item.url }],
						forceShowDecoration: true,
					}),
					)),
				),
				)),
			),
	),
	);
}
