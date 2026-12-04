/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import * as Reversi from 'misskey-reversi';
import { chooseBotMove, getMapPresets } from './reversi-helpers.js';
import s from './tools.module.scss';
import type * as Misskey from 'misskey-js';
import { connectStreamChannel, pakkiApi, sendStreamChannelMessage } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, SectionCard, Select, Spinner, Switch } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

type ReversiLogItem = Reversi.Serializer.SerializedLog | { color?: boolean; player?: boolean; pos: number };

type ReversiGameRecord = {
	id: string;
	createdAt: string;
	user1: Misskey.entities.UserLite;
	user2: Misskey.entities.UserLite;
	user1Id: string;
	user2Id: string;
	user1Ready: boolean;
	user2Ready: boolean;
	black: number | null;
	isStarted: boolean;
	isEnded: boolean;
	winnerId: string | null;
	surrenderedUserId: string | null;
	isLlotheo: boolean;
	canPutEverywhere: boolean;
	loopedBoard: boolean;
	map: string[];
	logs: ReversiLogItem[];
};

function restoreReversiEngine(g: ReversiGameRecord): Reversi.Game {
	const engine = new Reversi.Game(g.map, {
		isLlotheo: g.isLlotheo,
		canPutEverywhere: g.canPutEverywhere,
		loopedBoard: g.loopedBoard,
	});
	for (const entry of g.logs ?? []) {
		if (Array.isArray(entry)) {
			if (entry[2] === 0 && typeof entry[3] === 'number') {
				engine.putStone(entry[3]);
			}
		} else if (entry && typeof entry.pos === 'number') {
			engine.putStone(entry.pos);
		}
	}
	return engine;
}

export function ReversiView({ gameId }: { gameId?: string }): ReactElement {
	const { account } = useSession();
	const presets = useMemo(() => getMapPresets(), []);

	const [games, setGames] = useState<ReversiGameRecord[]>([]);
	const [invitations, setInvitations] = useState<Misskey.entities.UserLite[]>([]);
	const [lobbyLoading, setLobbyLoading] = useState(!gameId);
	const [matching, setMatching] = useState(false);

	const [botActive, setBotActive] = useState(false);
	const [selectedMapId, setSelectedMapId] = useState(() => presets[0]?.id ?? '8x8');
	const [llotheo, setLlotheo] = useState(false);
	const [canPutEverywhere, setCanPutEverywhere] = useState(false);
	const [loopedBoard, setLoopedBoard] = useState(false);

	const [onlineGame, setOnlineGame] = useState<ReversiGameRecord | null>(null);
	const engineRef = useRef<Reversi.Game | null>(null);
	const appliedOpIdsRef = useRef<Set<string>>(new Set());
	const [, setBoardTick] = useState(0);

	async function loadLobby(): Promise<void> {
		setLobbyLoading(true);
		try {
			const [gList, iList] = await Promise.all([
				pakkiApi<ReversiGameRecord[]>('reversi/games', { limit: 20 }, null).catch(() => []),
				account ? pakkiApi<Misskey.entities.UserLite[]>('reversi/invitations', {}).catch(() => []) : Promise.resolve([]),
			]);
			setGames(gList);
			setInvitations(iList);
		} finally {
			setLobbyLoading(false);
		}
	}

	function initBotMatch(): void {
		const preset = presets.find((p) => p.id === selectedMapId) ?? presets[0];
		const engine = new Reversi.Game(preset.data, {
			isLlotheo: llotheo,
			canPutEverywhere,
			loopedBoard,
		});
		engineRef.current = engine;
		setBotActive(true);
		setBoardTick((t) => t + 1);
	}

	useEffect(() => {
		updateDocumentTitle(gameId ? 'Reversi Match' : 'Reversi Lobby');
		appliedOpIdsRef.current.clear();
		if (!gameId) {
			void loadLobby();
			return;
		}
		setBotActive(false);
		let cancelled = false;
		const syncGame = (rebuildEngine: boolean) => pakkiApi<ReversiGameRecord>('reversi/show-game', { gameId }, null)
			.then((g) => {
				if (cancelled) return;
				setOnlineGame(g);
				if (rebuildEngine) {
					engineRef.current = restoreReversiEngine(g);
					setBoardTick((t) => t + 1);
				}
			});

		void syncGame(true).catch((err) => {
			if (!cancelled) showToast(err instanceof Error ? err.message : 'Game not found.', 'error');
		});

		const disconnect = connectStreamChannel('reversiGame', { gameId }, (type, body) => {
			if (type === 'log' && body && typeof body.pos === 'number') {
				if (typeof body.id === 'string' && appliedOpIdsRef.current.has(body.id)) {
					return;
				}
				const engine = engineRef.current;
				const moveColor = typeof body.player === 'boolean'
					? body.player
					: typeof body.color === 'boolean'
						? body.color
						: null;
				if (!engine || (moveColor !== null && moveColor !== engine.turn) || (engine.turn !== null && !engine.canPut(engine.turn, body.pos))) {
					void syncGame(true).catch(() => {});
					return;
				}
				engine.putStone(body.pos);
				setBoardTick((t) => t + 1);
			} else if (type === 'started' || type === 'ended') {
				const streamedGame = body && typeof body.game === 'object' && body.game ? (body.game as ReversiGameRecord) : null;
				if (streamedGame) {
					setOnlineGame(streamedGame);
					if (type === 'started') {
						engineRef.current = restoreReversiEngine(streamedGame);
						setBoardTick((t) => t + 1);
					}
				} else {
					void syncGame(type === 'started').catch(() => {});
				}
			} else if (type === 'changeReadyStates' || type === 'updateReadyStates') {
				if (body && typeof body.user1 === 'boolean' && typeof body.user2 === 'boolean') {
					setOnlineGame((prev) => (prev ? { ...prev, user1Ready: body.user1, user2Ready: body.user2 } : prev));
				} else {
					void syncGame(false).catch(() => {});
				}
			} else if (type === 'updateSettings') {
				void syncGame(true).catch(() => {});
			} else if (type === 'canceled' && body?.userId !== account?.id) {
				showToast('Match was canceled.', 'info');
				navigateTo('/reversi');
			}
		});
		return () => {
			cancelled = true;
			disconnect();
		};
	}, [gameId, account?.id]);

	useEffect(() => {
		if (!botActive || !engineRef.current) return;
		const engine = engineRef.current;
		if (engine.turn !== false) return;
		const timer = window.setTimeout(() => {
			const move = chooseBotMove(engine, false, llotheo);
			if (move !== null) {
				engine.putStone(move);
				setBoardTick((t) => t + 1);
			}
		}, 320);
		return () => window.clearTimeout(timer);
	});

	async function startRandomMatch(): Promise<void> {
		if (!account) {
			navigateTo('/signin');
			return;
		}
		setMatching(true);
		try {
			const g = await pakkiApi<ReversiGameRecord | null>('reversi/match', { noIrregularRules: true });
			if (g?.id) {
				navigateTo(`/reversi/g/${g.id}`);
			} else {
				showToast('Waiting for another player to match...', 'info');
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Matchmaking failed.', 'error');
		} finally {
			setMatching(false);
		}
	}

	async function acceptInvitation(userId: string): Promise<void> {
		if (!account) {
			navigateTo('/signin');
			return;
		}
		setMatching(true);
		try {
			const g = await pakkiApi<ReversiGameRecord | null>('reversi/match', { userId });
			if (g?.id) {
				navigateTo(`/reversi/g/${g.id}`);
			} else {
				await loadLobby();
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Failed to accept invitation.', 'error');
		} finally {
			setMatching(false);
		}
	}

	function handleCellClick(pos: number): void {
		const engine = engineRef.current;
		if (!engine) return;
		if (botActive) {
			if (engine.turn !== true || !engine.canPut(true, pos)) return;
			engine.putStone(pos);
			setBoardTick((t) => t + 1);
			return;
		}
		if (!onlineGame || !account || !onlineGame.isStarted || onlineGame.isEnded) return;
		const myIsBlack = (onlineGame.black === 1 && onlineGame.user1Id === account.id) || (onlineGame.black === 2 && onlineGame.user2Id === account.id);
		if (engine.turn !== myIsBlack || !engine.canPut(myIsBlack, pos)) return;
		const opId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const sent = sendStreamChannelMessage('reversiGame', { gameId: onlineGame.id }, 'putStone', { pos, id: opId });
		if (!sent) {
			showToast('Move failed: stream is not connected.', 'error');
			void pakkiApi<ReversiGameRecord>('reversi/show-game', { gameId: onlineGame.id }, null)
				.then((g) => {
					setOnlineGame(g);
					engineRef.current = restoreReversiEngine(g);
					setBoardTick((t) => t + 1);
				})
				.catch(() => {});
			return;
		}
		appliedOpIdsRef.current.add(opId);
		engine.putStone(pos);
		setBoardTick((t) => t + 1);
	}

	function toggleOnlineReady(): void {
		if (!onlineGame || !account) return;
		const isUser1 = onlineGame.user1Id === account.id;
		const isUser2 = onlineGame.user2Id === account.id;
		if (!isUser1 && !isUser2) return;
		const currentReady = isUser1 ? onlineGame.user1Ready : onlineGame.user2Ready;
		const nextReady = !currentReady;
		const sent = sendStreamChannelMessage('reversiGame', { gameId: onlineGame.id }, 'ready', nextReady);
		if (!sent) {
			showToast('Failed to update ready state: stream is not connected.', 'error');
			return;
		}
		setOnlineGame((prev) => {
			if (!prev) return prev;
			return isUser1 ? { ...prev, user1Ready: nextReady } : { ...prev, user2Ready: nextReady };
		});
	}

	async function surrenderMatch(): Promise<void> {
		if (!onlineGame) return;
		const ok = await confirmDialog('Surrender this Reversi match?');
		if (!ok) return;
		await pakkiApi('reversi/surrender', { gameId: onlineGame.id });
		const fresh = await pakkiApi<ReversiGameRecord>('reversi/show-game', { gameId: onlineGame.id }, null);
		setOnlineGame(fresh);
	}

	if (!gameId && !botActive) {
		return (
			<PageWithHeader title="Reversi" subtitle="Tactical board game lobby">
				<div className={s.page}>
					<div className={s.split}>
						<SectionCard title="Play Local vs Bot" icon="cpu">
							<div className={s.stack}>
								<Select<string>
									label="Board Map"
									value={selectedMapId}
									onChange={setSelectedMapId}
									options={presets.map((p) => ({ value: p.id, label: p.name }))}
								/>
								<Switch checked={llotheo} onChange={setLlotheo} label="Llotheo (Fewer stones wins)" />
								<Switch checked={canPutEverywhere} onChange={setCanPutEverywhere} label="Allow placing anywhere" />
								<Switch checked={loopedBoard} onChange={setLoopedBoard} label="Looped edges" />
								<Button variant="primary" pill icon="player-play" onClick={initBotMatch}>
									Start Bot Match
								</Button>
							</div>
						</SectionCard>

						<SectionCard title="Online Matchmaking" icon="world">
							<div className={s.stack}>
								<p className={s.muted}>Match with an online player on this server.</p>
								<div className={s.row}>
									<Button variant="tonal" pill loading={matching} icon="search" onClick={() => { void startRandomMatch(); }}>
										Find Online Match
									</Button>
									<Button variant="default" pill icon="refresh" onClick={() => { void loadLobby(); }}>
										Refresh
									</Button>
								</div>
								{invitations.length > 0 ? (
									<div className={s.stack}>
										<strong>Pending Invitations</strong>
										{invitations.map((inv) => (
											<div key={inv.id} className={s.row} style={{ justifyContent: 'space-between' }}>
												<div className={s.row}>
													<Avatar user={inv} className={s.miniAvatar} />
													<span>@{inv.username}</span>
												</div>
												<Button size="sm" variant="primary" pill disabled={matching} onClick={() => { void acceptInvitation(inv.id); }}>
													Accept
												</Button>
											</div>
										))}
									</div>
								) : null}
							</div>
						</SectionCard>
					</div>

					<SectionCard title="Recent Server Matches" icon="list">
						{lobbyLoading ? (
							<Spinner />
						) : games.length === 0 ? (
							<div className={s.muted}>No active games right now. Start one against the Bot!</div>
						) : (
							<div className={s.stack}>
								{games.map((g) => (
									<div key={g.id} className={s.row} style={{ justifyContent: 'space-between' }}>
										<div className={s.row}>
											<Avatar user={g.user1} className={s.miniAvatar} />
											<span>@{g.user1.username}</span>
											<span className={s.muted}>vs</span>
											<Avatar user={g.user2} className={s.miniAvatar} />
											<span>@{g.user2.username}</span>
											<span className={s.badge}>{g.isEnded ? 'Finished' : g.isStarted ? 'In Progress' : 'Waiting'}</span>
										</div>
										<Button size="sm" variant="tonal" pill onClick={() => navigateTo(`/reversi/g/${g.id}`)}>
											Open
										</Button>
									</div>
								))}
							</div>
						)}
					</SectionCard>
				</div>
			</PageWithHeader>
		);
	}

	const engine = engineRef.current;
	const puttable = engine && engine.turn !== null ? new Set(engine.getPuttablePlaces(engine.turn)) : new Set<number>();

	return (
		<PageWithHeader title={botActive ? 'Reversi vs Bot' : 'Reversi Match'}>
			<div className={s.page}>
				<div className={s.row}>
					<Button variant="default" pill icon="arrow-left" onClick={() => { setBotActive(false); navigateTo('/reversi'); }}>
						Back to Lobby
					</Button>
					{botActive ? (
						<>
							<Button variant="tonal" pill icon="arrow-back-up" onClick={() => { engine?.undo(); engine?.undo(); setBoardTick((t) => t + 1); }}>
								Undo Turn
							</Button>
							<Button variant="ghost" pill icon="refresh" onClick={initBotMatch}>
								Restart
							</Button>
						</>
					) : onlineGame && !onlineGame.isStarted && account && (onlineGame.user1Id === account.id || onlineGame.user2Id === account.id) ? (
						<Button variant="primary" pill icon="check" onClick={toggleOnlineReady}>
							Toggle Ready
						</Button>
					) : onlineGame && !onlineGame.isEnded && account && (onlineGame.user1Id === account.id || onlineGame.user2Id === account.id) ? (
						<Button variant="danger" pill icon="flag" onClick={() => { void surrenderMatch(); }}>
							Surrender
						</Button>
					) : null}
				</div>

				{engine ? (
					<div className={s.stack}>
						<div className={s.row} style={{ justifyContent: 'center' }}>
							<span className={s.badge}>Black: {engine.blackCount}</span>
							<span className={s.badge}>White: {engine.whiteCount}</span>
							<span className={s.badge}>
								{engine.turn === null
									? (engine.blackCount === engine.whiteCount ? 'Draw' : engine.blackCount > engine.whiteCount ? 'Black Wins' : 'White Wins')
									: (engine.turn ? 'Black Turn' : 'White Turn')}
							</span>
						</div>

						<div
							className={s.reversiBoard}
							style={{ gridTemplateColumns: `repeat(${engine.mapWidth}, minmax(0, 1fr))` }}
						>
							{engine.board.map((cell, idx) => {
								const isPlayableSpot = engine.map[idx] === 'empty';
								const isLegal = isPlayableSpot && puttable.has(idx);
								const isLast = engine.prevPos === idx;
								if (!isPlayableSpot) {
									return <div key={idx} className={`${s.reversiCell} ${s.reversiCellEmpty}`} />;
								}
								return (
									<button
										key={idx}
										type="button"
										className={`${s.reversiCell} ${isLast ? s.reversiCellLast : ''}`}
										onClick={() => { handleCellClick(idx); }}
									>
										{cell === true ? (
											<span className={`${s.reversiDisc} ${s.discBlack}`} />
										) : cell === false ? (
											<span className={`${s.reversiDisc} ${s.discWhite}`} />
										) : isLegal ? (
											<span className={s.reversiHint} />
										) : null}
									</button>
								);
							})}
						</div>
					</div>
				) : (
					<Spinner />
				)}
			</div>
		</PageWithHeader>
	);
}
