/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { url as instanceUrl } from '@@/js/config.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../core/runtime.js';
import { PakkiAcct } from '../../mfm/PakkiAcct.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiCode, PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import {
	pakkiAlert,
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiPopupMenu,
} from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiAsUi } from '../shared/PakkiAsUi.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-play.module.scss';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type { PakkiAiScriptPlaySession, PakkiAsUiRoot } from '../../core/types.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiPlayViewPageProps = {
	flashId: string;
};

export function PakkiPlayViewPage({ flashId }: PakkiPlayViewPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [flash, setFlash] = useState<Misskey.entities.Flash | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [started, setStarted] = useState(false);
	const [uiRoot, setUiRoot] = useState<PakkiAsUiRoot | null>(null);
	const [uiVersion, setUiVersion] = useState(0);

	const sessionRef = useRef<PakkiAiScriptPlaySession | null>(null);
	const unsubRef = useRef<(() => void) | null>(null);

	const stopActiveSession = useCallback(() => {
		unsubRef.current?.();
		unsubRef.current = null;
		sessionRef.current?.abort();
		sessionRef.current = null;
	}, []);

	const fetchFlash = useCallback(async () => {
		stopActiveSession();
		setStarted(false);
		setUiRoot(null);
		setFlash(null);
		setError(null);
		try {
			const res = await pakkiApi<Misskey.entities.Flash>('flash/show', { flashId });
			setFlash(res);
		} catch (err) {
			setError(err);
		}
	}, [flashId, stopActiveSession]);

	useEffect(() => {
		void fetchFlash();
		return () => {
			stopActiveSession();
		};
	}, [fetchFlash, stopActiveSession]);

	const metadata = useMemo(() => ({
		title: flash ? flash.title : 'Play',
		avatar: flash?.user,
	}), [flash]);
	usePakkiPageMetadata(metadata);

	const flashUrl = `${instanceUrl}/play/${flash?.id ?? flashId}`;
	const isOwner = Boolean(snapshot?.user && flash && snapshot.user.id === flash.userId);

	const startPlay = useCallback(async () => {
		if (!flash) return;
		stopActiveSession();
		setStarted(true);
		setUiRoot(null);
		setUiVersion(0);
		const createSession = bridge?.actions.createAiScriptPlaySession;
		if (!createSession) return;
		const session = createSession({
			onError: (title, text) => {
				void pakkiAlert({ type: 'error', title, text });
			},
		});
		sessionRef.current = session;
		unsubRef.current = session.subscribe(() => {
			const snap = session.getSnapshot();
			setUiRoot(snap.root);
			setUiVersion(snap.version);
		});
		await session.start(flash.script, {
			flashId: flash.id,
			flashUrl,
		});
	}, [bridge, flash, flashUrl, stopActiveSession]);

	const handleLike = async () => {
		if (!flash) return;
		await pakkiApiWithDialog('flash/like', { flashId: flash.id });
		setFlash((prev) => prev ? { ...prev, isLiked: true, likedCount: prev.likedCount + 1 } : prev);
	};

	const handleUnlike = async () => {
		if (!flash) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unlikeConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('flash/unlike', { flashId: flash.id });
		setFlash((prev) => prev ? { ...prev, isLiked: false, likedCount: Math.max(0, prev.likedCount - 1) } : prev);
	};

	const handleShowMenu = (ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!flash || !snapshot?.user) return;
		const items: PakkiMenuItemInput[] = [];
		if (isOwner) {
			items.push({
				icon: 'ti ti-pencil',
				text: pakkiI18n.ts._play.editThisPage,
				action: () => {
					bridge?.actions.navigate(`/play/${flash.id}/edit`);
				},
			});
		} else {
			items.push({
				icon: 'ti ti-exclamation-circle',
				text: pakkiI18n.ts.reportAbuse,
				action: () => {
					void bridge?.actions.openAbuseReport?.(flash.user, `Play: ${flashUrl}\n-----\n`);
				},
			});
			if (snapshot.user.isModerator || snapshot.user.isAdmin) {
				items.push({ type: 'divider' }, {
					icon: 'ti ti-trash',
					text: pakkiI18n.ts.delete,
					danger: true,
					action: async () => {
						const { canceled } = await pakkiConfirm({
							type: 'warning',
							text: pakkiI18n.ts.deleteConfirm,
						});
						if (canceled) return;
						await pakkiApiWithDialog('flash/delete', { flashId: flash.id });
						bridge?.actions.navigate('/play');
					},
				});
			}
		}
		if (items.length > 0) {
			void pakkiPopupMenu(items, ev.currentTarget);
		}
	};

	const canWebShare = typeof window !== 'undefined' && typeof window.navigator?.share === 'function';

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.viewSpacer, 'data-pakki-page': 'play-view' },
			error != null && !flash
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, { onClick: () => { void fetchFlash(); } }, pakkiI18n.ts.reload),
				)
				: !flash
					? h(PakkiLoading)
					: h('div', { className: styles.playStack },
						h('div', { className: cx('_panel', styles.stagePanel) },
							!started
								? h('div', { className: styles.readyBox },
									h('h1', { className: styles.readyTitle }, flash.title),
									flash.summary && h('div', { className: styles.readySummary },
										h(PakkiMfm, { text: flash.summary }),
									),
									h(PakkiButton, {
										primary: true,
										large: true,
										rounded: true,
										onClick: () => { void startPlay(); },
									}, h('i', { className: 'ti ti-player-play', 'aria-hidden': true }), ' ', pakkiI18n.ts.start),
								)
								: h('div', null,
									h('div', { className: styles.stageHeader },
										h('h1', { className: styles.stageTitle }, flash.title),
										h(PakkiButton, {
											small: true,
											title: pakkiI18n.ts.reload,
											ariaLabel: pakkiI18n.ts.reload,
											onClick: () => { void startPlay(); },
										}, h('i', { className: 'ti ti-refresh', 'aria-hidden': true }), ' ', pakkiI18n.ts.reload),
									),
									uiRoot
										? h('div', { 'data-as-ui-version': uiVersion },
											h(PakkiAsUi, { component: uiRoot }),
										)
										: h(PakkiLoading),
								),
							h('div', { className: styles.actionsBar },
								flash.isLiked
									? h(PakkiButton, {
										primary: true,
										asLike: true,
										title: pakkiI18n.ts.unlike,
										onClick: () => { void handleUnlike(); },
									},
									h('i', { className: 'ti ti-heart-off', 'aria-hidden': true }),
									flash.likedCount > 0 && h('span', null, ' ', flash.likedCount),
									)
									: h(PakkiButton, {
										asLike: true,
										title: pakkiI18n.ts.like,
										onClick: () => { void handleLike(); },
									},
									h('i', { className: 'ti ti-heart', 'aria-hidden': true }),
									flash.likedCount > 0 && h('span', null, ' ', flash.likedCount),
									),
								h('div', { className: styles.otherActions },
									isOwner && h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts._play.editThisPage,
										'aria-label': pakkiI18n.ts._play.editThisPage,
										onClick: () => bridge?.actions.navigate(`/play/${flash.id}/edit`),
									}, h('i', { className: 'ti ti-pencil ti-fw', 'aria-hidden': true })),
									h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.shareWithNote,
										'aria-label': pakkiI18n.ts.shareWithNote,
										onClick: () => {
											void bridge?.actions.openCompose({
												initialText: `${flash.title}\n${flashUrl}`,
												instant: true,
											});
										},
									}, h('i', { className: 'ti ti-repeat ti-fw', 'aria-hidden': true })),
									h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.copyLink,
										'aria-label': pakkiI18n.ts.copyLink,
										onClick: () => copyPakkiClipboardText(flashUrl),
									}, h('i', { className: 'ti ti-link ti-fw', 'aria-hidden': true })),
									canWebShare && h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.share,
										'aria-label': pakkiI18n.ts.share,
										onClick: () => {
											void window.navigator.share({
												title: flash.title,
												text: flash.summary || undefined,
												url: flashUrl,
											});
										},
									}, h('i', { className: 'ti ti-share ti-fw', 'aria-hidden': true })),
									snapshot?.user && h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.options,
										'aria-label': pakkiI18n.ts.options,
										onClick: handleShowMenu,
									}, h('i', { className: 'ti ti-dots ti-fw', 'aria-hidden': true })),
								),
							),
						),
						h(PakkiFolder, {
							defaultOpen: false,
							icon: h('i', { className: 'ti ti-code' }),
							label: pakkiI18n.ts._play.viewSource,
						},
						h(PakkiCode, {
							code: flash.script,
							lang: 'aiscript',
							forceShow: true,
						}),
						),
						h('div', { className: styles.metaCard },
							h(PakkiAvatar, { user: flash.user, className: styles.metaAvatar, link: true, preview: true }),
							h('div', { className: styles.metaUser },
								h(PakkiUserName, { user: flash.user }),
								h(PakkiAcct, { user: flash.user }),
							),
							h('div', { className: styles.metaDates },
								h('span', null, pakkiI18n.ts.createdAt, ': ', h(PakkiTime, { time: flash.createdAt, mode: 'detail' })),
								h('span', null, pakkiI18n.ts.updatedAt, ': ', h(PakkiTime, { time: flash.updatedAt, mode: 'detail' })),
								h('span', null, pakkiI18n.ts.numberOfLikes, ': ', flash.likedCount),
							),
						),
					),
		),
	);
}
