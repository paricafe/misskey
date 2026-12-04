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
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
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
		updateDocumentTitle(gameId ? pk('黑白棋对局', 'Reversi Match', 'リバーシ対局') : i18n.ts._reversi.reversi);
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
			if (!cancelled) showToast(err instanceof Error ? err.message : pk('未找到该对局。', 'Game not found.', '対局が見つかりません。'), 'error');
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
				showToast(i18n.ts._reversi.gameCanceled, 'info');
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
				showToast(i18n.ts._reversi.lookingForPlayer, 'info');
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('匹配失败。', 'Matchmaking failed.', 'マッチングに失敗しました。'), 'error');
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
			showToast(err instanceof Error ? err.message : pk('接受邀请失败。', 'Failed to accept invitation.', '招待の承諾に失敗しました。'), 'error');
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
			showToast(pk('落子失败：流连接未建立。', 'Move failed: stream is not connected.', '着手に失敗しました：ストリームに接続されていません。'), 'error');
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
			showToast(pk('更新准备状态失败：流连接未建立。', 'Failed to update ready state: stream is not connected.', '準備状態の更新に失敗しました：ストリームに接続されていません。'), 'error');
			return;
		}
		setOnlineGame((prev) => {
			if (!prev) return prev;
			return isUser1 ? { ...prev, user1Ready: nextReady } : { ...prev, user2Ready: nextReady };
		});
	}

	async function surrenderMatch(): Promise<void> {
		if (!onlineGame) return;
		const ok = await confirmDialog(pk('确定在这局黑白棋中认输吗？', 'Surrender this Reversi match?', 'このリバーシ対局を投了しますか？'));
		if (!ok) return;
		await pakkiApi('reversi/surrender', { gameId: onlineGame.id });
		const fresh = await pakkiApi<ReversiGameRecord>('reversi/show-game', { gameId: onlineGame.id }, null);
		setOnlineGame(fresh);
	}

	if (!gameId && !botActive) {
		return (
			<PageWithHeader title={i18n.ts._reversi.reversi} subtitle={pk('策略棋盘对局大厅', 'Tactical board game lobby', '戦略ボードゲームロビー')}>
				<div className={s.page}>
					<div className={s.split}>
						<SectionCard title={pk('本地人机对战', 'Play Local vs Bot', 'ローカル CPU 対戦')} icon="cpu">
							<div className={s.stack}>
								<Select<string>
									label={i18n.ts._reversi.chooseBoard}
									value={selectedMapId}
									onChange={setSelectedMapId}
									options={presets.map((p) => ({ value: p.id, label: p.name }))}
								/>
								<Switch checked={llotheo} onChange={setLlotheo} label={i18n.ts._reversi.isLlotheo} />
								<Switch checked={canPutEverywhere} onChange={setCanPutEverywhere} label={i18n.ts._reversi.canPutEverywhere} />
								<Switch checked={loopedBoard} onChange={setLoopedBoard} label={i18n.ts._reversi.loopedMap} />
								<Button variant="primary" pill icon="player-play" onClick={initBotMatch}>
									{pk('开始人机对局', 'Start Bot Match', 'CPU 対戦を開始')}
								</Button>
							</div>
						</SectionCard>

						<SectionCard title={pk('在线匹配', 'Online Matchmaking', 'オンラインマッチ')} icon="world">
							<div className={s.stack}>
								<p className={s.muted}>{pk('与本服务器上的在线玩家进行匹配对局。', 'Match with an online player on this server.', 'このサーバーのオンラインプレイヤーと対戦します。')}</p>
								<div className={s.row}>
									<Button variant="tonal" pill loading={matching} icon="search" onClick={() => { void startRandomMatch(); }}>
										{i18n.ts._reversi.freeMatch}
									</Button>
									<Button variant="default" pill icon="refresh" onClick={() => { void loadLobby(); }}>
										{i18n.ts.reload}
									</Button>
								</div>
								{invitations.length > 0 ? (
									<div className={s.stack}>
										<strong>{i18n.ts.invitations}</strong>
										{invitations.map((inv) => (
											<div key={inv.id} className={s.row} style={{ justifyContent: 'space-between' }}>
												<div className={s.row}>
													<Avatar user={inv} className={s.miniAvatar} />
													<span>@{inv.username}</span>
												</div>
												<Button size="sm" variant="primary" pill disabled={matching} onClick={() => { void acceptInvitation(inv.id); }}>
													{i18n.ts.accept}
												</Button>
											</div>
										))}
									</div>
								) : null}
							</div>
						</SectionCard>
					</div>

					<SectionCard title={pk('近期服务器对局', 'Recent Server Matches', '最近のサーバー対局')} icon="list">
						{lobbyLoading ? (
							<Spinner />
						) : games.length === 0 ? (
							<div className={s.muted}>{pk('当前没有进行中的对局。来一局人机对战吧！', 'No active games right now. Start one against the Bot!', '現在進行中の対局はありません。CPU 対戦を始めてみましょう！')}</div>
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
											<span className={s.badge}>
												{g.isEnded ? i18n.ts._reversi.ended : g.isStarted ? i18n.ts._reversi.playing : pk('等待中', 'Waiting', '待機中')}
											</span>
										</div>
										<Button size="sm" variant="tonal" pill onClick={() => navigateTo(`/reversi/g/${g.id}`)}>
											{pk('打开', 'Open', '開く')}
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
		<PageWithHeader title={botActive ? pk('黑白棋 · 人机对战', 'Reversi vs Bot', 'リバーシ vs CPU') : pk('黑白棋对局', 'Reversi Match', 'リバーシ対局')}>
			<div className={s.page}>
				<div className={s.row}>
					<Button variant="default" pill icon="arrow-left" onClick={() => { setBotActive(false); navigateTo('/reversi'); }}>
						{pk('返回大厅', 'Back to Lobby', 'ロビーに戻る')}
					</Button>
					{botActive ? (
						<>
							<Button variant="tonal" pill icon="arrow-back-up" onClick={() => { engine?.undo(); engine?.undo(); setBoardTick((t) => t + 1); }}>
								{pk('悔棋', 'Undo Turn', '待った')}
							</Button>
							<Button variant="ghost" pill icon="refresh" onClick={initBotMatch}>
								{pk('重新开始', 'Restart', 'やり直す')}
							</Button>
						</>
					) : onlineGame && !onlineGame.isStarted && account && (onlineGame.user1Id === account.id || onlineGame.user2Id === account.id) ? (
						<Button variant="primary" pill icon="check" onClick={toggleOnlineReady}>
							{pk('切换准备状态', 'Toggle Ready', '準備状態を切り替え')}
						</Button>
					) : onlineGame && !onlineGame.isEnded && account && (onlineGame.user1Id === account.id || onlineGame.user2Id === account.id) ? (
						<Button variant="danger" pill icon="flag" onClick={() => { void surrenderMatch(); }}>
							{i18n.ts._reversi.surrender}
						</Button>
					) : null}
				</div>

				{engine ? (
					<div className={s.stack}>
						<div className={s.row} style={{ justifyContent: 'center' }}>
							<span className={s.badge}>{i18n.ts._reversi.black}: {engine.blackCount}</span>
							<span className={s.badge}>{i18n.ts._reversi.white}: {engine.whiteCount}</span>
							<span className={s.badge}>
								{engine.turn === null
									? (engine.blackCount === engine.whiteCount
										? i18n.ts._reversi.drawn
										: engine.blackCount > engine.whiteCount
											? i18n.tsx._reversi.won({ name: i18n.ts._reversi.black })
											: i18n.tsx._reversi.won({ name: i18n.ts._reversi.white }))
									: (engine.turn ? pk('黑方回合', 'Black Turn', '黒のターン') : pk('白方回合', 'White Turn', '白のターン'))}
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
