/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { PakkiPostForm } from '../../composer/PakkiPostForm.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiAlert } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { parseShareQueryParams } from './auth-helpers.js';
import { PakkiSigninForm } from './PakkiSigninForm.js';
import styles from './pakki-auth.module.scss';

export type PakkiSharePageProps = {
	query?: URLSearchParams;
	fullPath?: string;
};

type ShareState = 'fetching' | 'writing' | 'posted';

export function PakkiSharePage({ query, fullPath }: PakkiSharePageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	usePakkiPageMetadata({
		title: pakkiI18n.ts.share,
		icon: 'ti ti-share',
	});

	const search = useMemo(
		() => query ?? (typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams()),
		[query],
	);
	const parsed = useMemo(() => parseShareQueryParams(search), [search]);

	const needsAsyncHydration = (
		parsed.visibleUserIds.length > 0
		|| parsed.visibleAccts.length > 0
		|| Boolean(parsed.replyId)
		|| Boolean(parsed.replyUri)
		|| Boolean(parsed.renoteId)
		|| Boolean(parsed.renoteUri)
		|| parsed.fileIds.length > 0
	);

	const [shareState, setShareState] = useState<ShareState>(() => (needsAsyncHydration ? 'fetching' : 'writing'));
	const [replyNote, setReplyNote] = useState<Misskey.entities.Note | null>(null);
	const [renoteNote, setRenoteNote] = useState<Misskey.entities.Note | null>(null);
	const [files, setFiles] = useState<Misskey.entities.DriveFile[]>([]);
	const [visibleUsers, setVisibleUsers] = useState<Misskey.entities.UserDetailed[]>([]);

	const isSignedIn = Boolean(snapshot?.user);
	const loginPromptedRef = useRef(false);

	useEffect(() => {
		if (isSignedIn) {
			loginPromptedRef.current = false;
			return;
		}
		if (!loginPromptedRef.current) {
			loginPromptedRef.current = true;
			void bridge?.actions.openPleaseLogin?.({
				path: fullPath ?? snapshot?.fullPath ?? '/share',
			});
		}
	}, [bridge, fullPath, isSignedIn, snapshot?.fullPath]);

	useEffect(() => {
		if (!isSignedIn) return undefined;
		if (!needsAsyncHydration) {
			setShareState('writing');
			return undefined;
		}

		let cancelled = false;
		setShareState('fetching');

		void (async () => {
			try {
				if (parsed.visibility === 'specified') {
					const userQueries = [
						...parsed.visibleUserIds.map((userId) => ({ userId })),
						...parsed.visibleAccts,
					];
					const fetchedUsers = await Promise.all(
						userQueries.map((q) => pakkiApi<Misskey.entities.UserDetailed>('users/show', q as Record<string, unknown>).catch(() => null)),
					);
					if (!cancelled) {
						setVisibleUsers(fetchedUsers.filter((u): u is Misskey.entities.UserDetailed => u != null));
					}
				}

				if (parsed.replyId) {
					const note = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId: parsed.replyId });
					if (!cancelled) setReplyNote(note);
				} else if (parsed.replyUri) {
					const obj = await pakkiApi<{ type?: string; object?: Misskey.entities.Note }>('ap/show', { uri: parsed.replyUri });
					if (!cancelled && obj?.type === 'Note' && obj.object) {
						setReplyNote(obj.object);
					}
				}

				if (parsed.renoteId) {
					const note = await pakkiApi<Misskey.entities.Note>('notes/show', { noteId: parsed.renoteId });
					if (!cancelled) setRenoteNote(note);
				} else if (parsed.renoteUri) {
					const obj = await pakkiApi<{ type?: string; object?: Misskey.entities.Note }>('ap/show', { uri: parsed.renoteUri });
					if (!cancelled && obj?.type === 'Note' && obj.object) {
						setRenoteNote(obj.object);
					}
				}

				if (parsed.fileIds.length > 0) {
					const fetchedFiles = await Promise.all(
						parsed.fileIds.map((fileId) => pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId }).catch(() => null)),
					);
					if (!cancelled) {
						setFiles(fetchedFiles.filter((f): f is Misskey.entities.DriveFile => f != null));
					}
				}
			} catch (err) {
				if (!cancelled) {
					const e = err as { message?: string; name?: string } | null;
					void pakkiAlert({
						type: 'error',
						title: e?.message ?? pakkiI18n.ts.somethingHappened,
						text: e?.name,
					});
				}
			} finally {
				if (!cancelled) setShareState('writing');
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [isSignedIn, needsAsyncHydration, parsed]);

	const handlePosted = useCallback(() => {
		setShareState('posted');
		if (typeof window !== 'undefined' && window.parent && typeof window.parent.postMessage === 'function') {
			window.parent.postMessage({
				type: 'misskey:shareForm:shareCompleted',
				payload: undefined,
			}, '*');
		}
	}, []);

	const handleClose = useCallback(() => {
		window.close();
		window.setTimeout(() => {
			window.location.href = '/';
		}, 100);
	}, []);

	const handleGoToMisskey = useCallback(() => {
		window.location.href = '/';
	}, []);

	if (!isSignedIn) {
		return h('div', {
			className: styles.pageShell,
			'data-pakki-auth-page': 'share-signin-gate',
		},
		h('div', { className: cx(styles.authCard, styles.shareCard) },
			h('div', { className: styles.cardBanner },
				h('i', { className: 'ti ti-share', 'aria-hidden': true }),
				h('span', { className: styles.cardBannerTitle }, pakkiI18n.ts.share),
			),
			h('div', { className: styles.cardBody },
				h(PakkiInfo, null, pakkiI18n.ts.signinRequired),
				h(PakkiSigninForm, {
					autoSet: true,
				}),
			),
		),
		);
	}

	return h('div', {
		className: styles.pageShell,
		'data-pakki-auth-page': 'share',
	},
	shareState === 'fetching' && h('div', { className: cx(styles.authCard, styles.shareCard) },
		h('div', { className: styles.cardBody }, h(PakkiLoading)),
	),
	shareState === 'writing' && h('div', { className: styles.sharePostWrap, 'data-testid': 'share-post-form' },
		h(PakkiPostForm, {
			fixed: true,
			instant: true,
			initialText: parsed.initialText,
			initialVisibility: parsed.visibility,
			initialFiles: files.length > 0 ? files : undefined,
			initialLocalOnly: parsed.localOnly,
			reply: replyNote,
			renote: renoteNote,
			initialVisibleUsers: visibleUsers.length > 0 ? visibleUsers : undefined,
			onPosted: handlePosted,
		}),
	),
	shareState === 'posted' && h('div', { className: cx(styles.authCard, styles.shareCard), 'data-testid': 'share-posted' },
		h('div', { className: styles.cardBanner },
			h('i', { className: 'ti ti-check', 'aria-hidden': true }),
			h('span', { className: styles.cardBannerTitle }, pakkiI18n.ts.share),
		),
		h('div', { className: styles.cardBody },
			h('div', { className: styles.centerRow },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					dataTestId: 'share-close',
					onClick: handleClose,
				}, pakkiI18n.ts.close),
				h(PakkiButton, {
					rounded: true,
					dataTestId: 'share-go-home',
					onClick: handleGoToMisskey,
				}, pakkiI18n.ts.goToMisskey),
			),
		),
	),
	);
}
