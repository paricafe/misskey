/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../core/runtime.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { PakkiNoteProvider, usePakkiNoteContext } from '../../note/note-context.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiPopupMenu,
	pakkiToast,
} from '../../overlays/PakkiOverlayHost.js';
import { h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { openPakkiClipFormDialog } from './my-helpers.js';
import styles from './pakki-my.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type { PakkiNoteContextValue } from '../../note/note-context.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

export type PakkiClipPageProps = {
	clipId: string;
	className?: string;
	style?: CSSProperties;
};

export function PakkiClipPage({
	clipId,
	className,
	style,
}: PakkiClipPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const parentNoteCtx = usePakkiNoteContext();

	const [clip, setClip] = useState<Misskey.entities.Clip | null>(() => {
		if (!snapshot?.user) {
			return bridge?.actions.getServerContextClip?.(clipId) ?? null;
		}
		return null;
	});
	const [favorited, setFavorited] = useState<boolean>(() => Boolean(clip?.isFavorited));
	const [loading, setLoading] = useState<boolean>(() => clip == null);
	const [error, setError] = useState(false);

	useEffect(() => {
		if (!snapshot?.user) {
			const hydrated = bridge?.actions.getServerContextClip?.(clipId) ?? null;
			if (hydrated && hydrated.id === clipId) {
				setClip(hydrated);
				setFavorited(Boolean(hydrated.isFavorited));
				setLoading(false);
				setError(false);
				return undefined;
			}
		}

		let cancelled = false;
		setLoading(true);
		setError(false);
		void pakkiApi<Misskey.entities.Clip>('clips/show', { clipId })
			.then((res) => {
				if (cancelled) return;
				setClip(res);
				setFavorited(Boolean(res.isFavorited));
				setLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setClip(null);
				setError(true);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [bridge, clipId, snapshot?.user]);

	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'clips/notes',
		initialLimit: 10,
		subsequentLimit: 20,
		reloadKey: clipId,
		params: () => ({ clipId }),
	});

	const metadata = useMemo(() => ({
		title: clip ? clip.name : pakkiI18n.ts.clip,
		icon: 'ti ti-paperclip',
	}), [clip]);
	usePakkiPageMetadata(metadata, [clip?.id, clip?.name]);

	const isOwned = Boolean(snapshot?.user?.id && clip && snapshot.user.id === clip.userId);

	const ensureSignedIn = useCallback(async (): Promise<boolean> => {
		if (snapshot == null || snapshot.user != null) return true;
		if (bridge?.actions.openPleaseLogin) {
			return await bridge.actions.openPleaseLogin({ path: `/clips/${clipId}` });
		}
		await bridge?.actions.openSignin();
		return false;
	}, [bridge, clipId, snapshot]);

	const handleFavorite = useCallback(async () => {
		if (!clip) return;
		if (!(await ensureSignedIn())) return;
		await pakkiApiWithDialog('clips/favorite', { clipId: clip.id });
		setFavorited(true);
		setClip((prev) => (prev
			? { ...prev, isFavorited: true, favoritedCount: prev.favoritedCount + 1 }
			: prev));
		bridge?.actions.invalidateCache?.('favoritedClips');
	}, [bridge, clip, ensureSignedIn]);

	const handleUnfavorite = useCallback(async () => {
		if (!clip) return;
		if (!(await ensureSignedIn())) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unfavoriteConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('clips/unfavorite', { clipId: clip.id });
		setFavorited(false);
		setClip((prev) => (prev
			? { ...prev, isFavorited: false, favoritedCount: Math.max(0, prev.favoritedCount - 1) }
			: prev));
		bridge?.actions.invalidateCache?.('favoritedClips');
	}, [bridge, clip, ensureSignedIn]);

	const handleEdit = useCallback(async () => {
		if (!clip) return;
		const { canceled, result } = await openPakkiClipFormDialog({
			title: clip.name,
			initial: {
				name: clip.name,
				description: clip.description ?? '',
				isPublic: clip.isPublic,
			},
		});
		if (canceled) return;
		const nextDescription = result.description.trim() === '' ? null : result.description;
		const updated = await pakkiApiWithDialog<Misskey.entities.Clip>('clips/update', {
			clipId: clip.id,
			name: result.name,
			description: nextDescription,
			isPublic: result.isPublic,
		});
		setClip(updated ?? {
			...clip,
			name: result.name,
			description: nextDescription,
			isPublic: result.isPublic,
		});
		bridge?.actions.invalidateCache?.('clips');
	}, [bridge, clip]);

	const handleShareMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!clip) return;
		const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
		const shareUrl = `${origin}/clips/${clip.id}`;
		const menuItems: PakkiMenuItemInput[] = [
			{
				type: 'button',
				icon: 'ti ti-link',
				text: pakkiI18n.ts.copyUrl,
				action: () => {
					copyPakkiClipboardText(shareUrl);
					pakkiToast(pakkiI18n.ts.copiedToClipboard);
				},
			},
			{
				type: 'button',
				icon: 'ti ti-code',
				text: pakkiI18n.ts.embed,
				action: () => {
					void bridge?.actions.openEmbedCode?.('clips', clip.id);
				},
			},
		];
		if (typeof window !== 'undefined' && typeof window.navigator?.share === 'function') {
			menuItems.push({
				type: 'button',
				icon: 'ti ti-share',
				text: pakkiI18n.ts.share,
				action: () => {
					void window.navigator.share({
						title: clip.name,
						text: clip.description ?? '',
						url: shareUrl,
					}).catch(() => {});
				},
			});
		}
		void pakkiPopupMenu(menuItems, ev.currentTarget);
	}, [bridge, clip]);

	const handleDelete = useCallback(async () => {
		if (!clip) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.deleteAreYouSure({ x: clip.name }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('clips/delete', { clipId: clip.id });
		bridge?.actions.invalidateCache?.('clips');
		bridge?.actions.navigate('/my/clips');
	}, [bridge, clip]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => {
		if (!clip || !isOwned) return [];
		return [
			{
				icon: 'ti ti-pencil',
				text: pakkiI18n.ts.edit,
				handler: () => {
					void handleEdit();
				},
			},
			...(clip.isPublic
				? [{
					icon: 'ti ti-share',
					text: pakkiI18n.ts.share,
					handler: handleShareMenu,
				}]
				: []),
			{
				icon: 'ti ti-trash',
				text: pakkiI18n.ts.delete,
				danger: true,
				handler: () => {
					void handleDelete();
				},
			},
		];
	}, [clip, handleDelete, handleEdit, handleShareMenu, isOwned]);

	const clipNoteContext = useMemo<PakkiNoteContextValue>(() => ({
		...(parentNoteCtx ?? {}),
		currentClip: clip,
	}), [clip, parentNoteCtx]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-my-page': 'clip-detail',
	},
	loading
		? h(PakkiLoading)
		: error || !clip
			? h(PakkiResult, { type: 'error' })
			: h('div', { className: styles.sectionStack },
				h('div', { className: styles.clipDetailCard },
					h('div', { className: styles.clipDetailBody },
						clip.description != null && clip.description !== ''
							? h(PakkiMfm, { text: clip.description, isNote: false })
							: h('div', { className: styles.mutedText }, `(${pakkiI18n.ts.noDescription})`),
						h('div', { className: styles.actionsRow },
							h(PakkiButton, {
								asLike: true,
								rounded: true,
								primary: favorited,
								title: favorited ? pakkiI18n.ts.unfavorite : pakkiI18n.ts.favorite,
								ariaLabel: favorited ? pakkiI18n.ts.unfavorite : pakkiI18n.ts.favorite,
								onClick: () => {
									void (favorited ? handleUnfavorite() : handleFavorite());
								},
							},
							h('span', { className: styles.likeBtnContent },
								h('i', { className: 'ti ti-heart', 'aria-hidden': true }),
								clip.favoritedCount > 0 && h('span', null, formatPakkiNumber(clip.favoritedCount)),
							),
							),
						),
					),
					clip.user != null && h('div', { className: styles.clipDetailUserRow },
						h(PakkiAvatar, {
							user: clip.user,
							className: styles.clipUserAvatar,
							indicator: true,
							link: true,
							preview: true,
						}),
						h(PakkiUserName, { user: clip.user, nowrap: false }),
					),
				),
				h(PakkiNoteProvider, { value: clipNoteContext },
					h(PakkiNotesTimeline, {
						paginator,
						canSearch: true,
					}),
				),
			),
	),
	);
}
