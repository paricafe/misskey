/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { connectPakkiChannel, pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../../core/runtime.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { pakkiPopupMenu } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import styles from './pakki-games.module.scss';
import type { PakkiPaginatorHandle } from '../shared/use-pakki-paginator.js';
import type { PakkiChannelConnection } from '../../core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

function renderGamesList(
	paginator: PakkiPaginatorHandle<Misskey.entities.ReversiGameLite>,
	onOpenGame: (gameId: string, ev: ReactMouseEvent<HTMLAnchorElement>) => void,
) {
	if (paginator.fetching && paginator.items.length === 0) {
		return h(PakkiLoading);
	}
	if (paginator.error && paginator.items.length === 0) {
		return h(PakkiResult, { type: 'error' },
			h(PakkiButton, { onClick: () => { void paginator.reload(); } }, pakkiI18n.ts.reload),
		);
	}
	if (!paginator.fetching && paginator.items.length === 0) {
		return h(PakkiResult, { type: 'empty' });
	}
	return h('div', { className: styles.gamePreviews },
		paginator.items.map((g) => h('a', {
			key: g.id,
			href: `/reversi/g/${g.id}`,
			className: cx(
				styles.gamePreview,
				!g.isStarted && !g.isEnded && styles.gamePreviewWaiting,
				g.isStarted && !g.isEnded && styles.gamePreviewActive,
			),
			onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => onOpenGame(g.id, ev),
		},
		h('div', { className: styles.gamePreviewPlayers },
			g.winnerId === g.user1Id && h('i', { className: 'ti ti-trophy', 'aria-hidden': true }),
			h(PakkiAvatar, { user: g.user1, className: styles.gamePreviewAvatar }),
			h('span', null, 'vs'),
			h(PakkiAvatar, { user: g.user2, className: styles.gamePreviewAvatar }),
			g.winnerId === g.user2Id && h('i', { className: 'ti ti-trophy', 'aria-hidden': true }),
		),
		h('div', { className: styles.gamePreviewFooter },
			g.isStarted && !g.isEnded
				? h('span', { className: styles.statusActive }, pakkiI18n.ts._reversi.playing)
				: !g.isEnded
					? h('span', { className: styles.statusWaiting }, '...')
					: h('span', null, pakkiI18n.ts._reversi.ended),
			h('span', { style: { marginLeft: 'auto', opacity: 0.72 } },
				h(PakkiTime, { time: g.createdAt }),
			),
		),
		)),
	);
}

export function PakkiReversiIndexPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const isSignedIn = Boolean(snapshot?.user);

	const [invitations, setInvitations] = useState<Misskey.entities.UserLite[]>([]);
	const [matchingUser, setMatchingUser] = useState<Misskey.entities.UserLite | null>(null);
	const [matchingAny, setMatchingAny] = useState(false);
	const [noIrregularRules, setNoIrregularRules] = useState(false);

	const matchingUserRef = useRef<Misskey.entities.UserLite | null>(null);
	const matchingAnyRef = useRef(false);
	const noIrregularRef = useRef(false);
	matchingUserRef.current = matchingUser;
	matchingAnyRef.current = matchingAny;
	noIrregularRef.current = noIrregularRules;

	const myGamesPaginator = usePakkiPaginator<Misskey.entities.ReversiGameLite>({
		endpoint: 'reversi/games',
		initialLimit: 10,
		enabled: isSignedIn,
		params: { my: true },
	});

	const allGamesPaginator = usePakkiPaginator<Misskey.entities.ReversiGameLite>({
		endpoint: 'reversi/games',
		initialLimit: 10,
		params: {},
	});

	const enterGame = useCallback((game: Misskey.entities.ReversiGameDetailed) => {
		setMatchingUser(null);
		setMatchingAny(false);
		matchingUserRef.current = null;
		matchingAnyRef.current = false;
		void bridge?.actions.games?.playAudioUrl('/client-assets/reversi/matched.mp3', {
			volume: 1,
			playbackRate: 1,
		});
		bridge?.actions.navigate(`/reversi/g/${game.id}`);
	}, [bridge]);

	const matchHeartbeat = useCallback(async () => {
		if (!isSignedIn) return;
		if (matchingUserRef.current) {
			const res = await pakkiApi<Misskey.entities.ReversiGameDetailed | null>('reversi/match', {
				userId: matchingUserRef.current.id,
			});
			if (res != null) {
				enterGame(res);
			}
		} else if (matchingAnyRef.current) {
			const res = await pakkiApi<Misskey.entities.ReversiGameDetailed | null>('reversi/match', {
				userId: null,
				noIrregularRules: noIrregularRef.current,
			});
			if (res != null) {
				enterGame(res);
			}
		}
	}, [enterGame, isSignedIn]);

	const cancelMatching = useCallback(() => {
		if (matchingUserRef.current) {
			const targetId = matchingUserRef.current.id;
			matchingUserRef.current = null;
			setMatchingUser(null);
			void pakkiApi('reversi/cancel-match', { userId: targetId });
		} else if (matchingAnyRef.current) {
			matchingAnyRef.current = false;
			setMatchingAny(false);
			void pakkiApi('reversi/cancel-match', { userId: null });
		}
	}, []);

	useEffect(() => {
		if (!isSignedIn) return;

		let cancelled = false;
		void pakkiApi<Misskey.entities.UserLite[]>('reversi/invitations')
			.then((res) => {
				if (!cancelled && Array.isArray(res)) {
					setInvitations(res);
				}
			})
			.catch(() => {});

		const connection: PakkiChannelConnection = connectPakkiChannel('reversi');
		connection.on('matched', (payload) => {
			const data = payload as { game?: Misskey.entities.ReversiGameDetailed } | null;
			if (data?.game && (matchingUserRef.current != null || matchingAnyRef.current)) {
				enterGame(data.game);
			}
		});
		connection.on('invited', (payload) => {
			const data = payload as { user?: Misskey.entities.UserLite } | null;
			const user = data?.user;
			if (!user) return;
			setInvitations((prev) => (prev.some((x) => x.id === user.id) ? prev : [user, ...prev]));
		});

		const timer = window.setInterval(() => {
			void matchHeartbeat();
		}, 5000);

		const onBeforeUnload = () => {
			cancelMatching();
		};
		window.addEventListener('beforeunload', onBeforeUnload);

		return () => {
			cancelled = true;
			window.clearInterval(timer);
			window.removeEventListener('beforeunload', onBeforeUnload);
			cancelMatching();
			connection.dispose();
		};
	}, [cancelMatching, enterGame, isSignedIn, matchHeartbeat]);

	const handleInviteUser = async () => {
		if (!bridge) return;
		if (!isSignedIn) {
			await bridge.actions.openPleaseLogin?.({ path: '/reversi' });
			return;
		}
		const picked = bridge.actions.pickUserWithOptions
			? await bridge.actions.pickUserWithOptions({ includeSelf: false, localOnly: true })
			: await bridge.actions.pickUser();
		if (!picked) return;
		const user: Misskey.entities.UserLite = {
			id: picked.id,
			username: picked.username,
			host: picked.host,
			name: picked.name,
			avatarUrl: picked.avatarUrl,
			avatarBlurhash: null,
			avatarDecorations: [],
			emojis: {},
			onlineStatus: 'online',
			badgeRoles: [],
		};
		matchingUserRef.current = user;
		setMatchingUser(user);
		await matchHeartbeat();
	};

	const handleFreeMatch = (ev: ReactMouseEvent<HTMLElement>) => {
		if (!isSignedIn) {
			void bridge?.actions.openPleaseLogin?.({ path: '/reversi' });
			return;
		}
		void pakkiPopupMenu([{
			text: pakkiI18n.ts._reversi.allowIrregularRules,
			action: () => {
				noIrregularRef.current = false;
				matchingAnyRef.current = true;
				setNoIrregularRules(false);
				setMatchingAny(true);
				void matchHeartbeat();
			},
		}, {
			text: pakkiI18n.ts._reversi.disallowIrregularRules,
			action: () => {
				noIrregularRef.current = true;
				matchingAnyRef.current = true;
				setNoIrregularRules(true);
				setMatchingAny(true);
				void matchHeartbeat();
			},
		}], ev.currentTarget);
	};

	const handleAcceptInvitation = async (user: Misskey.entities.UserLite) => {
		const game = await pakkiApi<Misskey.entities.ReversiGameDetailed | null>('reversi/match', {
			userId: user.id,
		});
		if (game != null) {
			enterGame(game);
		}
	};

	const handleOpenGame = (gameId: string, ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (!bridge || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge.actions.navigate(`/reversi/g/${gameId}`);
	};

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._reversi.reversi,
		icon: 'ti ti-device-gamepad',
	}), []);
	usePakkiPageMetadata(metadata);

	const isMatching = matchingUser != null || matchingAny;

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.spacer, 'data-pakki-page': 'reversi-index' },
			isMatching
				? h('div', { className: cx(styles.panel, styles.waitingScreen) },
					h('div', { className: styles.waitingTitle },
						matchingUser
							? renderPakkiTsxWithSlots(
								pakkiI18n.tsx.waitingFor({ x: '__USER__' }),
								{ __USER__: h('b', null, h(PakkiUserName, { user: matchingUser })) },
							)
							: pakkiI18n.ts._reversi.lookingForPlayer,
						'...',
					),
					h('div', { className: styles.buttonsCenter },
						h(PakkiButton, {
							inline: true,
							rounded: true,
							onClick: cancelMatching,
						}, pakkiI18n.ts.cancel),
					),
				)
				: h('div', { className: styles.stack },
					isSignedIn && h('div', { className: styles.panel },
						h('div', { className: styles.buttonsCenter },
							h(PakkiButton, {
								primary: true,
								onClick: handleFreeMatch,
							}, h('i', { className: 'ti ti-search', 'aria-hidden': true }), ' ', pakkiI18n.ts._reversi.freeMatch),
							h(PakkiButton, {
								onClick: () => { void handleInviteUser(); },
							}, h('i', { className: 'ti ti-mail-forward', 'aria-hidden': true }), ' ', pakkiI18n.ts.invite),
						),
						h('div', { style: { fontSize: '0.84rem', opacity: 0.72, textAlign: 'center' } }, pakkiI18n.ts.soundWillBePlayed),
					),
					isSignedIn && invitations.length > 0 && h(PakkiFolder, {
						defaultOpen: true,
						label: pakkiI18n.ts.invitations,
					},
					h('div', { className: styles.smallStack },
						invitations.map((user) => h('button', {
							key: user.id,
							type: 'button',
							className: styles.invitationRow,
							onClick: () => { void handleAcceptInvitation(user); },
						},
						h(PakkiAvatar, { user, className: styles.invitationAvatar }),
						h(PakkiUserName, { user }),
						)),
					),
					),
					isSignedIn && h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts._reversi.myGames },
						renderGamesList(myGamesPaginator, handleOpenGame),
					),
					h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts._reversi.allGames },
						renderGamesList(allGamesPaginator, handleOpenGame),
					),
				),
		),
	);
}
