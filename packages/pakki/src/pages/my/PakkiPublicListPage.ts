/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { ingestPakkiUsers } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import { pakkiApiWithDialog, pakkiInputText } from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiStreamingNotesTimeline } from '../shared/PakkiStreamingNotesTimeline.js';
import { PakkiUserCardMini } from '../shared/PakkiUserCard.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-my.module.scss';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiPublicListPageProps = {
	listId: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiPublicListPage({
	listId,
	className,
	style,
}: PakkiPublicListPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const [list, setList] = useState<Misskey.entities.UsersListsShowResponse | null>(null);
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setList(null);
		setUsers([]);
		setError(false);
		setLoading(true);

		void pakkiApi<Misskey.entities.UsersListsShowResponse>('users/lists/show', {
			listId,
			forPublic: true,
		}).then(async (res) => {
			if (cancelled) return;
			setList(res);
			if (res.userIds && res.userIds.length > 0) {
				try {
					const uniqueIds = [...new Set(res.userIds)];
					const chunks: string[][] = [];
					for (let offset = 0; offset < uniqueIds.length; offset += 100) {
						chunks.push(uniqueIds.slice(offset, offset + 100));
					}
					const pages = await Promise.all(
						chunks.map((chunk) => pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: chunk })),
					);
					const fetchedUsers = pages.flatMap((page) => (Array.isArray(page) ? page : []));
					if (!cancelled) {
						ingestPakkiUsers(fetchedUsers);
						setUsers(fetchedUsers);
					}
				} catch {
				}
			}
			if (!cancelled) {
				setLoading(false);
			}
		}).catch(() => {
			if (!cancelled) {
				setError(true);
				setLoading(false);
			}
		});

		return () => {
			cancelled = true;
		};
	}, [listId]);

	const metadata = useMemo(() => ({
		title: list ? list.name : pakkiI18n.ts.lists,
		icon: 'ti ti-list',
	}), [list]);
	usePakkiPageMetadata(metadata, [list?.id, list?.name]);

	const ensureSignedIn = useCallback(async (): Promise<boolean> => {
		if (snapshot == null || snapshot.user != null) return true;
		if (bridge?.actions.openPleaseLogin) {
			return await bridge.actions.openPleaseLogin({ path: `/list/${listId}` });
		}
		await bridge?.actions.openSignin();
		return false;
	}, [bridge, listId, snapshot]);

	const handleToggleLike = useCallback(async () => {
		if (!list) return;
		if (!(await ensureSignedIn())) return;
		if (list.isLiked) {
			await pakkiApiWithDialog('users/lists/unfavorite', { listId: list.id });
			setList((prev) => (prev
				? {
					...prev,
					isLiked: false,
					likedCount: Math.max(0, (prev.likedCount ?? 0) - 1),
				}
				: prev));
		} else {
			await pakkiApiWithDialog('users/lists/favorite', { listId: list.id });
			setList((prev) => (prev
				? {
					...prev,
					isLiked: true,
					likedCount: (prev.likedCount ?? 0) + 1,
				}
				: prev));
		}
	}, [ensureSignedIn, list]);

	const handleImport = useCallback(async () => {
		if (!list) return;
		if (!(await ensureSignedIn())) return;
		const { canceled, result: name } = await pakkiInputText({
			title: pakkiI18n.ts.enterListName,
		});
		if (canceled || name == null || name.trim() === '') return;
		await pakkiApiWithDialog('users/lists/create-from-public', {
			name,
			listId: list.id,
		});
		bridge?.actions.invalidateCache?.('userLists');
	}, [bridge, ensureSignedIn, list]);

	const isSignedIn = Boolean(snapshot?.user);

	return h(PakkiPageWithHeader, {
		metadata,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: error ? '1200px' : '700px' },
		'data-pakki-my-page': 'public-list',
	},
	loading
		? h(PakkiLoading)
		: error || !list
			? h(PakkiResult, { type: 'error' })
			: h('div', { className: styles.sectionStack },
				h('div', { className: styles.publicListCard },
					h('h2', { className: styles.sectionHeading }, pakkiI18n.ts.members),
					users.length === 0
						? h('div', { className: styles.mutedText }, pakkiI18n.ts.noUsers)
						: h('div', { className: styles.tightStack },
							users.map((user) => h(PakkiUserCardMini, {
								key: user.id,
								user,
								link: true,
							})),
						),
					h('div', { className: styles.actionsRow },
						h(PakkiButton, {
							inline: true,
							asLike: true,
							primary: Boolean(list.isLiked),
							title: list.isLiked ? pakkiI18n.ts.unlike : pakkiI18n.ts.like,
							ariaLabel: list.isLiked ? pakkiI18n.ts.unlike : pakkiI18n.ts.like,
							onClick: () => {
								void handleToggleLike();
							},
						},
						h('span', { className: styles.likeBtnContent },
							h('i', { className: list.isLiked ? 'ti ti-heart-off' : 'ti ti-heart', 'aria-hidden': true }),
							list.likedCount != null && (!list.isLiked || list.likedCount > 0) && h('span', null,
								formatPakkiNumber(list.likedCount),
							),
						),
						),
						h(PakkiButton, {
							inline: true,
							onClick: () => {
								void handleImport();
							},
						}, h('i', { className: 'ti ti-download', 'aria-hidden': true }), ' ', pakkiI18n.ts.import),
					),
				),
				isSignedIn && h(PakkiStreamingNotesTimeline, {
					src: 'list',
					listId: list.id,
				}),
			),
	),
	);
}
