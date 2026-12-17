/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { pakkiAlert, pakkiApiWithDialog } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiUserCard } from '../shared/PakkiUserCard.js';
import { acct, usePakkiPageMetadata } from '../shared/route-url.js';
import { resolveQueryParamFromRoute, safeRouteSegment } from './tools-helpers.js';
import styles from './pakki-tools.module.scss';
import type { PakkiApShowResponse } from './tools-helpers.js';
import type { PakkiNavigationMode } from '../../core/types.js';

export type PakkiAuthorizeFollowPageProps = {
	acct?: string;
	uri?: string;
	query?: URLSearchParams | null;
	onNavigate?: (path: string, options?: { mode?: PakkiNavigationMode }) => void;
};

type ResolvedTarget =
	| { kind: 'user'; user: Misskey.entities.UserDetailed }
	| { kind: 'note'; note: Misskey.entities.Note };

export function PakkiAuthorizeFollowPage({
	acct: propAcct,
	uri: propUri,
	query: propQuery,
	onNavigate,
}: PakkiAuthorizeFollowPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const targetParam = useMemo(() => {
		const explicit = propAcct ?? propUri;
		if (explicit != null) return explicit.trim();
		const fromRoute = resolveQueryParamFromRoute(['acct', 'uri'], propQuery, snapshot?.fullPath);
		return fromRoute ? fromRoute.trim() : '';
	}, [propAcct, propQuery, propUri, snapshot?.fullPath]);

	const isSignedOut = snapshot != null && snapshot.user == null;
	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.lookup,
		icon: 'ti ti-world-search',
	}), []);
	usePakkiPageMetadata(metadata);

	const [loading, setLoading] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [resolved, setResolved] = useState<ResolvedTarget | null>(null);
	const [errorText, setErrorText] = useState<string | null>(null);
	const closeTimerRef = useRef<number | null>(null);

	useEffect(() => () => {
		if (closeTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(closeTimerRef.current);
			closeTimerRef.current = null;
		}
	}, []);

	const navigateTo = useCallback((path: string, mode?: PakkiNavigationMode) => {
		if (onNavigate) {
			onNavigate(path, mode ? { mode } : undefined);
		} else if (bridge) {
			bridge.actions.navigate(path, mode ? { mode } : undefined);
		} else if (typeof window !== 'undefined') {
			window.location.href = path;
		}
	}, [bridge, onNavigate]);

	const handleClose = useCallback(() => {
		if (typeof window === 'undefined') return;
		window.close();
		if (closeTimerRef.current != null) {
			window.clearTimeout(closeTimerRef.current);
		}
		closeTimerRef.current = window.setTimeout(() => {
			closeTimerRef.current = null;
			navigateTo('/');
		}, 100);
	}, [navigateTo]);

	const handleGoHome = useCallback(() => {
		navigateTo('/');
	}, [navigateTo]);

	const handleSignIn = useCallback(async () => {
		if (bridge?.actions.openPleaseLogin) {
			await bridge.actions.openPleaseLogin({
				path: snapshot?.fullPath ?? (targetParam ? `/authorize-follow?acct=${encodeURIComponent(targetParam)}` : '/authorize-follow'),
				openOnRemote: targetParam ? { type: 'lookup', url: targetParam } : undefined,
			});
		} else if (bridge?.actions.openSignin) {
			await bridge.actions.openSignin();
		}
	}, [bridge, snapshot?.fullPath, targetParam]);

	useEffect(() => {
		if (isSignedOut || !targetParam) {
			setLoading(false);
			setResolved(null);
			setErrorText(null);
			return undefined;
		}
		let cancelled = false;
		setLoading(true);
		setResolved(null);
		setErrorText(null);

		const run = async () => {
			try {
				if (targetParam.startsWith('https://')) {
					const res = await pakkiApiWithDialog<PakkiApShowResponse>('ap/show', { uri: targetParam });
					if (cancelled) return;
					if (res?.type === 'User') {
						setResolved({ kind: 'user', user: res.object as Misskey.entities.UserDetailed });
					} else if (res?.type === 'Note') {
						setResolved({ kind: 'note', note: res.object });
					} else {
						setErrorText(pakkiI18n.ts._pakki.notAUser);
						void pakkiAlert({ type: 'error', text: pakkiI18n.ts._pakki.notAUser });
					}
				} else {
					const cleanAcct = targetParam.startsWith('acct:') ? targetParam.slice(5) : targetParam;
					const parsed = Misskey.acct.parse(cleanAcct);
					const user = await pakkiApiWithDialog<Misskey.entities.UserDetailed>('users/show', parsed);
					if (cancelled) return;
					setResolved({ kind: 'user', user });
				}
			} catch (err) {
				if (cancelled) return;
				setErrorText(err instanceof Error ? err.message : pakkiI18n.ts.somethingHappened);
			} finally {
				if (!cancelled) {
					setLoading(false);
				}
			}
		};

		void run();
		return () => {
			cancelled = true;
		};
	}, [isSignedOut, targetParam]);

	const handleConfirmFollow = useCallback(async () => {
		if (resolved?.kind !== 'user' || confirming) return;
		const targetUser = resolved.user;
		setConfirming(true);
		try {
			const res = await pakkiApiWithDialog<Misskey.entities.UserDetailed | undefined>('following/create', {
				userId: targetUser.id,
				withReplies: snapshot?.defaultFollowWithReplies ?? true,
			});
			setResolved({
				kind: 'user',
				user: res && typeof res === 'object' && 'id' in res
					? res
					: {
						...targetUser,
						isFollowing: targetUser.isLocked ? targetUser.isFollowing : true,
						hasPendingFollowRequestFromYou: targetUser.isLocked ? true : false,
					},
			});
		} catch {
		} finally {
			setConfirming(false);
		}
	}, [confirming, resolved, snapshot?.defaultFollowWithReplies]);

	const renderFooterButtons = () => h('div', { className: styles.centerActions },
		h(PakkiButton, {
			rounded: true,
			onClick: handleClose,
		}, pakkiI18n.ts.close),
		h(PakkiButton, {
			rounded: true,
			onClick: handleGoHome,
		}, pakkiI18n.ts.goToMisskey),
	);

	let body;
	if (isSignedOut) {
		body = h('div', { className: styles.cardPanel, 'data-pakki-authorize-guard': 'signed-out' },
			h(PakkiInfo, { warn: true }, pakkiI18n.ts.signinRequired),
			targetParam && h('div', { className: styles.targetCaption }, targetParam),
			h('div', { className: styles.centerActions },
				h(PakkiButton, {
					primary: true,
					gradate: true,
					rounded: true,
					dataTestId: 'authorize-follow-signin',
					onClick: () => {
						void handleSignIn();
					},
				}, pakkiI18n.ts.login),
				h(PakkiButton, { rounded: true, onClick: handleClose }, pakkiI18n.ts.close),
				h(PakkiButton, { rounded: true, onClick: handleGoHome }, pakkiI18n.ts.goToMisskey),
			),
		);
	} else if (!targetParam) {
		body = h('div', { className: styles.stackMd },
			h(PakkiResult, { type: 'empty' }),
			renderFooterButtons(),
		);
	} else if (loading) {
		body = h('div', { className: styles.loadingCenter },
			h(PakkiLoading),
		);
	} else if (resolved?.kind === 'user') {
		const targetUser = resolved.user;
		const userPath = `/@${safeRouteSegment(acct(targetUser))}`;
		const alreadyConnected = Boolean(targetUser.isFollowing || targetUser.hasPendingFollowRequestFromYou);

		body = h('div', { className: styles.stackMd, 'data-pakki-authorize-target': 'user' },
			h(PakkiUserCard, {
				user: targetUser,
				onNavigate: (path) => navigateTo(path),
				onUpdateUser: (nextUser) => setResolved({ kind: 'user', user: nextUser }),
			}),
			h('div', { className: styles.centerActions },
				!alreadyConnected
					? h(PakkiButton, {
						primary: true,
						gradate: true,
						rounded: true,
						wait: confirming,
						dataTestId: 'authorize-follow-confirm',
						onClick: () => {
							void handleConfirmFollow();
						},
					},
					h('i', { className: 'ti ti-user-plus', 'aria-hidden': true }),
					' ',
					targetUser.isLocked ? pakkiI18n.ts.followRequest : pakkiI18n.ts.follow,
					)
					: h(PakkiInfo, null,
						targetUser.hasPendingFollowRequestFromYou
							? pakkiI18n.ts.followRequestPending
							: pakkiI18n.ts.youFollowing,
					),
				h(PakkiButton, {
					rounded: true,
					dataTestId: 'authorize-follow-open-profile',
					onClick: () => navigateTo(userPath, 'replace'),
				}, h('i', { className: 'ti ti-user', 'aria-hidden': true }), ' ', `@${acct(targetUser)}`),
			),
			renderFooterButtons(),
		);
	} else if (resolved?.kind === 'note') {
		const notePath = `/notes/${safeRouteSegment(resolved.note.id)}`;
		body = h('div', { className: styles.stackMd, 'data-pakki-authorize-target': 'note' },
			h('div', { className: styles.noteWrap },
				h(PakkiNote, { note: resolved.note }),
			),
			h('div', { className: styles.centerActions },
				h(PakkiButton, {
					primary: true,
					gradate: true,
					rounded: true,
					dataTestId: 'authorize-follow-open-note',
					onClick: () => navigateTo(notePath, 'replace'),
				}, pakkiI18n.ts.note),
			),
			renderFooterButtons(),
		);
	} else {
		body = h('div', { className: styles.stackMd },
			h(PakkiResult, { type: 'error', text: errorText ?? pakkiI18n.ts.somethingHappened }),
			renderFooterButtons(),
		);
	}

	return h(PakkiPageWithHeader, {
		metadata,
		actions: [],
		tabs: [],
	},
	h('div', {
		className: cx('_spacer', styles.pageSpacer),
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-page': 'authorize-follow',
	}, body),
	);
}
