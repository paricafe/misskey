/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef } from 'react';
import '@@/js/games/pari-dash/pari-dash.css';
import type {
	PariDashHandle,
	PariDashHitEvent,
	PariDashPeerState,
	PariDashPickupEvent,
	PariDashRamEvent,
	PariDashRankingResponse,
	PariDashStartResponse,
	PariDashSubmitResponse,
	PariDashWelcomePayload,
} from '@@/js/games/pari-dash/types.js';
import { connectPakkiChannel, pakkiApi, pakkiApiGet } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';

export function PakkiPariDashPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const hostRef = useRef<HTMLDivElement | null>(null);
	const bridgeRef = useRef(bridge);
	bridgeRef.current = bridge;

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._pariDash.title,
		icon: 'ti ti-sparkles',
	}), []);
	usePakkiPageMetadata(metadata);

	const user = snapshot?.user ?? null;
	const userId = user?.id ?? null;
	const userName = user?.name || user?.username || '';
	const userUsername = user?.username ?? '';
	const userAvatarUrl = user?.avatarUrl ?? null;

	useEffect(() => {
		const host = hostRef.current;
		if (!host) return undefined;
		let disposed = false;
		let handle: PariDashHandle | null = null;

		void import('@@/js/games/pari-dash/pari-dash-stage.js').then(({ mountPariDashStage }) => {
			if (disposed || !hostRef.current) return;
			handle = mountPariDashStage(hostRef.current, {
				user: userId ? {
					id: userId,
					name: userName,
					username: userUsername,
					avatarUrl: userAvatarUrl,
				} : null,
				gameUrl: `${window.location.origin}/pari-dash`,
				onStartRun: async () => {
					return await pakkiApi<PariDashStartResponse>('pari-games/start', { gameId: 'pari-dash' });
				},
				onSubmitScore: async (payload) => {
					return await pakkiApi<PariDashSubmitResponse>('pari-games/submit', {
						gameId: 'pari-dash',
						...payload,
					});
				},
				onFetchRanking: async (scope) => {
					return await pakkiApiGet<PariDashRankingResponse>('pari-games/ranking', {
						gameId: 'pari-dash',
						scope,
						limit: 20,
					});
				},
				connectChannel: () => {
					const conn = connectPakkiChannel('pariDash');
					return {
						onWelcome: (cb) => conn.on('welcome', (p) => cb(p as PariDashWelcomePayload)),
						onState: (cb) => conn.on('state', (p) => cb(p as PariDashPeerState)),
						onHit: (cb) => conn.on('hit', (p) => cb(p as PariDashHitEvent)),
						onPickup: (cb) => conn.on('pickup', (p) => cb(p as PariDashPickupEvent)),
						onRam: (cb) => conn.on('ram', (p) => cb(p as PariDashRamEvent)),
						onPong: (cb) => conn.on('pong', (p) => cb(p as { ts: number; serverNow: number })),
						onLeave: (cb) => conn.on('leave', (p) => cb(p as { playerId: string })),
						sendState: (payload) => conn.send('state', payload),
						sendHit: (payload) => conn.send('hit', payload),
						sendPickup: (payload) => conn.send('pickup', payload),
						sendRam: (payload) => conn.send('ram', payload),
						sendPing: (payload) => conn.send('ping', payload),
						sendLeave: () => conn.send('leave', {}),
						dispose: () => conn.dispose(),
					};
				},
				onShare: userId ? ({ text }) => {
					const activeBridge = bridgeRef.current;
					if (!activeBridge) throw new Error('Pakki bridge unavailable');
					void activeBridge.actions.openCompose({
						initialText: text,
						instant: true,
					});
				} : undefined,
				onExit: () => {
					bridgeRef.current?.actions.navigate('/games');
				},
			});
		});

		return () => {
			disposed = true;
			if (handle) {
				handle.destroy();
				handle = null;
			}
		};
	}, [userAvatarUrl, userId, userName, userUsername]);

	return h(PakkiPageWithHeader, { metadata },
		h('div', {
			ref: hostRef,
			'data-pakki-page': 'pari-dash',
			style: {
				width: '100%',
				height: 'calc(100dvh - var(--pakki-header-height, 56px))',
				minHeight: '520px',
				overflow: 'hidden',
			},
		}),
	);
}
