/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { url as instanceUrl } from '@@/js/config.js';
import { connectPakkiChannel, pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n, renderPakkiTsxWithSlots } from '../../core/runtime.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { pakkiAlert, pakkiConfirm, pakkiPopupMenu } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiRadios } from '../../ui/PakkiRadios.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-games.module.scss';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type {
	PakkiReversiEngineHandle,
	PakkiReversiEngineState,
	PakkiReversiMapPreset,
} from '../../core/types.js';
import type { PakkiChannelConnection } from '../../core/api-client.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiReversiGamePageProps = {
	gameId: string;
};

type ReversiLogItem = Record<string, unknown> & {
	id?: string | null;
	time?: number;
	operation?: string;
	player?: boolean;
	pos?: number;
};

const TIME_LIMIT_OPTIONS = [5, 10, 30, 60, 90, 120, 180, 3600];

function PakkiReversiSettingsView({
	game,
	connection,
	shareWhenStart,
	onShareWhenStartChange,
	onGamePatch,
}: {
	game: Misskey.entities.ReversiGameDetailed;
	connection: PakkiChannelConnection;
	shareWhenStart: boolean;
	onShareWhenStartChange: (next: boolean) => void;
	onGamePatch: (patch: Partial<Misskey.entities.ReversiGameDetailed>) => void;
}) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const myId = snapshot?.user?.id ?? null;

	const [presets, setPresets] = useState<Record<string, PakkiReversiMapPreset>>({});
	const [opponentHasSettingsChanged, setOpponentHasSettingsChanged] = useState(false);

	useEffect(() => {
		const loader = bridge?.actions.games?.getReversiPresets;
		if (!loader) return;
		let cancelled = false;
		void loader()
			.then((res) => {
				if (!cancelled) {
					setPresets(res.maps);
				}
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [bridge]);

	const isReady = Boolean(
		(myId && game.user1Id === myId && game.user1Ready)
		|| (myId && game.user2Id === myId && game.user2Ready),
	);
	const isOpReady = Boolean(
		(myId && game.user1Id !== myId && game.user1Ready)
		|| (myId && game.user2Id !== myId && game.user2Ready),
	);

	const isReadyRef = useRef(isReady);
	isReadyRef.current = isReady;

	useEffect(() => {
		const onChangeReadyStates = (payload: unknown) => {
			const states = payload as { user1: boolean; user2: boolean } | null;
			if (!states) return;
			onGamePatch({
				user1Ready: states.user1,
				user2Ready: states.user2,
			});
		};
		const onUpdateSettings = (payload: unknown) => {
			const data = payload as {
				userId?: string;
				key?: keyof Misskey.entities.ReversiGameDetailed;
				value?: unknown;
			} | null;
			if (!data?.key || (myId && data.userId === myId)) return;
			onGamePatch({ [data.key]: data.value } as Partial<Misskey.entities.ReversiGameDetailed>);
			if (isReadyRef.current) {
				setOpponentHasSettingsChanged(true);
				connection.send('ready', false);
			}
		};

		connection.on('changeReadyStates', onChangeReadyStates);
		connection.on('updateSettings', onUpdateSettings);
		return () => {
			connection.off('changeReadyStates', onChangeReadyStates);
			connection.off('updateSettings', onUpdateSettings);
		};
	}, [connection, myId, onGamePatch]);

	const sendSetting = <K extends keyof Misskey.entities.ReversiGameDetailed>(
		key: K,
		value: Misskey.entities.ReversiGameDetailed[K],
	) => {
		onGamePatch({ [key]: value } as Partial<Misskey.entities.ReversiGameDetailed>);
		connection.send('updateSettings', { key, value });
	};

	const handleChooseMap = (ev: ReactMouseEvent<HTMLElement>) => {
		const items: PakkiMenuItemInput[] = Object.values(presets).map((preset) => ({
			text: preset.name,
			action: () => sendSetting('map', preset.data),
		}));
		if (items.length > 0) {
			void pakkiPopupMenu(items, ev.currentTarget);
		}
	};

	const handleMapCellClick = (rowIdx: number, colIdx: number, pixel: string) => {
		if (game.noIrregularRules) return;
		const nextPixel = pixel === ' ' ? '-' : pixel === '-' ? 'b' : pixel === 'b' ? 'w' : ' ';
		const nextMap = game.map.map((line, y) => {
			if (y !== rowIdx) return line;
			const chars = line.split('');
			chars[colIdx] = nextPixel;
			return chars.join('');
		});
		sendSetting('map', nextMap);
	};

	const handleCancel = async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		connection.send('cancel', {});
		bridge?.actions.navigate('/reversi');
	};

	const mapName = useMemo(() => {
		const key = game.map.join('');
		const found = Object.values(presets).find((p) => p.data.join('') === key);
		return found ? found.name : '-Custom-';
	}, [game.map, presets]);

	const blackLabel1 = renderPakkiTsxWithSlots(
		pakkiI18n.tsx._reversi.blackIs({ name: '__NAME__' }),
		{ __NAME__: game.user1.name ?? game.user1.username },
	);
	const blackLabel2 = renderPakkiTsxWithSlots(
		pakkiI18n.tsx._reversi.blackIs({ name: '__NAME__' }),
		{ __NAME__: game.user2.name ?? game.user2.username },
	);

	const waitingStatus = (isReady && isOpReady)
		? pakkiI18n.ts._reversi.thisGameIsStartedSoon
		: isReady && !isOpReady
			? pakkiI18n.ts._reversi.waitingForOther
			: !isReady && isOpReady
				? pakkiI18n.ts._reversi.waitingForMe
				: pakkiI18n.ts._reversi.waitingBoth;

	const cols = game.map[0]?.length ?? 8;

	return h('div', { className: styles.stack, 'data-pakki-page': 'reversi-settings' },
		h('div', { className: styles.panel },
			h('h2', { style: { margin: 0, fontSize: '1.15rem' } }, pakkiI18n.ts._reversi.gameSettings),
			opponentHasSettingsChanged && h('div', { style: { color: 'var(--MI_THEME-warn)' } },
				pakkiI18n.ts._reversi.opponentHasSettingsChanged,
			),
			!game.noIrregularRules && h('div', { className: styles.smallStack },
				h('div', { className: styles.buttonsRow },
					h(PakkiButton, { onClick: handleChooseMap }, pakkiI18n.ts._reversi.chooseBoard, ` (${mapName})`),
				),
				h('div', {
					className: styles.mapEditorGrid,
					style: { gridTemplateColumns: `repeat(${cols}, 1fr)` },
				},
				game.map.flatMap((row, y) => row.split('').map((pixel, x) => h('button', {
					key: `${y}-${x}`,
					type: 'button',
					className: cx(styles.mapEditorCell, pixel === ' ' && styles.mapEditorCellNone),
					'aria-label': pakkiI18n.tsx._pakki.reversiCell({ x, y }),
					onClick: () => handleMapCellClick(y, x, pixel),
				},
				pixel === 'b'
					? h('span', { className: cx(styles.stonePreview, styles.stoneBlack) })
					: pixel === 'w'
						? h('span', { className: cx(styles.stonePreview, styles.stoneWhite) })
						: null,
				))),
				),
			),
			h(PakkiRadios, {
				label: pakkiI18n.ts._reversi.blackOrWhite,
				value: game.bw,
				onChange: (next) => {
					if (next === 'random' || next === '1' || next === '2') {
						sendSetting('bw', next);
					}
				},
				options: [
					{ value: 'random', label: pakkiI18n.ts.random },
					{ value: '1', label: game.user1.name ?? game.user1.username },
					{ value: '2', label: game.user2.name ?? game.user2.username },
				],
				renderOption: (opt) => (opt.value === '1' ? blackLabel1 : opt.value === '2' ? blackLabel2 : pakkiI18n.ts.random),
			}),
			h(PakkiRadios, {
				label: pakkiI18n.ts._reversi.timeLimitForEachTurn,
				value: game.timeLimitForEachTurn,
				onChange: (next) => {
					if (typeof next === 'number') {
						sendSetting('timeLimitForEachTurn', next);
					}
				},
				options: TIME_LIMIT_OPTIONS.map((sec) => ({
					value: sec,
					label: `${sec}${pakkiI18n.ts._time.second}`,
				})),
			}),
			!game.noIrregularRules && h(PakkiFolder, { defaultOpen: false, label: pakkiI18n.ts._reversi.rules },
				h('div', { className: styles.smallStack },
					h(PakkiSwitch, {
						checked: game.isLlotheo,
						onChange: (next) => sendSetting('isLlotheo', next),
					}, pakkiI18n.ts._reversi.isLlotheo),
					h(PakkiSwitch, {
						checked: game.canPutEverywhere,
						onChange: (next) => sendSetting('canPutEverywhere', next),
					}, pakkiI18n.ts._reversi.canPutEverywhere),
					h(PakkiSwitch, {
						checked: game.loopedBoard,
						onChange: (next) => sendSetting('loopedBoard', next),
					}, pakkiI18n.ts._reversi.loopedMap),
				),
			),
			h(PakkiSwitch, {
				checked: shareWhenStart,
				onChange: onShareWhenStartChange,
			}, pakkiI18n.ts._reversi.shareToTlTheGameWhenStart),
			h('div', { style: { fontWeight: 600 } }, waitingStatus),
			h('div', { className: styles.buttonsCenter },
				h(PakkiButton, {
					onClick: () => { void handleCancel(); },
				}, pakkiI18n.ts.cancel),
				!isReady
					? h(PakkiButton, {
						primary: true,
						rounded: true,
						onClick: () => {
							connection.send('ready', true);
							setOpponentHasSettingsChanged(false);
						},
					}, pakkiI18n.ts._reversi.ready)
					: h(PakkiButton, {
						rounded: true,
						onClick: () => connection.send('ready', false),
					}, pakkiI18n.ts._reversi.cancelReady),
			),
		),
	);
}

function PakkiReversiBoardView({
	initialGame,
	connection,
}: {
	initialGame: Misskey.entities.ReversiGameDetailed;
	connection: PakkiChannelConnection | null;
}) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const myId = snapshot?.user?.id ?? null;

	const [game, setGame] = useState(initialGame);
	const [engineState, setEngineState] = useState<PakkiReversiEngineState | null>(null);
	const [logPos, setLogPos] = useState(initialGame.logs.length);
	const [autoplaying, setAutoplaying] = useState(false);
	const [showBoardLabels, setShowBoardLabels] = useState(false);
	const [useAvatarAsStone, setUseAvatarAsStone] = useState(false);
	const [myTurnRemain, setMyTurnRemain] = useState(initialGame.timeLimitForEachTurn);
	const [opTurnRemain, setOpTurnRemain] = useState(initialGame.timeLimitForEachTurn);

	const engineRef = useRef<PakkiReversiEngineHandle | null>(null);
	const appliedOpsRef = useRef<string[]>([]);
	const replayTimersRef = useRef<number[]>([]);
	const gameRef = useRef(game);
	gameRef.current = game;

	const syncEngineState = useCallback(() => {
		if (!engineRef.current) return;
		setEngineState(engineRef.current.getState());
	}, []);

	const initEngine = useCallback(async (g: Misskey.entities.ReversiGameDetailed) => {
		const createEngine = bridge?.actions.games?.createReversiEngine;
		if (!createEngine) return;
		const engine = await createEngine({
			map: g.map,
			isLlotheo: g.isLlotheo,
			canPutEverywhere: g.canPutEverywhere,
			loopedBoard: g.loopedBoard,
			logs: g.logs,
		});
		engineRef.current = engine;
		setEngineState(engine.getState());
	}, [bridge]);

	useEffect(() => {
		setGame(initialGame);
		setLogPos(initialGame.logs.length);
		setMyTurnRemain(initialGame.timeLimitForEachTurn);
		setOpTurnRemain(initialGame.timeLimitForEachTurn);
		void initEngine(initialGame);
	}, [initEngine, initialGame]);

	useEffect(() => {
		if (!engineRef.current || !game.isEnded) return;
		const sliced = game.logs.slice(0, logPos);
		engineRef.current.restoreFromLogs(sliced);
		syncEngineState();
	}, [game.isEnded, game.logs, logPos, syncEngineState]);

	useEffect(() => {
		if (!connection) return;

		const onLog = async (payload: unknown) => {
			const log = payload as ReversiLogItem | null;
			const engine = engineRef.current;
			if (!log || !engine) return;
			const existingLogs = engine.deserializeLogs(gameRef.current.logs) as ReversiLogItem[];
			const serialized = engine.serializeLogs([...existingLogs, log]) as number[][];
			setGame((prev) => ({ ...prev, logs: serialized }));
			setLogPos((prev) => prev + 1);

			if (log.id == null || !appliedOpsRef.current.includes(log.id)) {
				if (log.operation === 'put' && typeof log.pos === 'number') {
					void bridge?.actions.games?.playAudioUrl('/client-assets/reversi/put.mp3', {
						volume: 1,
						playbackRate: 1,
					});
					const curTurn = engine.getState().turn;
					if (log.player !== curTurn) {
						const refetched = await pakkiApi<Misskey.entities.ReversiGameDetailed>('reversi/show-game', {
							gameId: gameRef.current.id,
						});
						setGame(refetched);
						setLogPos(refetched.logs.length);
						await initEngine(refetched);
						return;
					}
					engine.putStone(log.pos);
					syncEngineState();
					setMyTurnRemain(gameRef.current.timeLimitForEachTurn);
					setOpTurnRemain(gameRef.current.timeLimitForEachTurn);
				}
			}
		};

		const onEnded = (payload: unknown) => {
			const data = payload as { game?: Misskey.entities.ReversiGameDetailed } | null;
			if (!data?.game) return;
			setGame(data.game);
			if (myId && data.game.winnerId === myId) {
				bridge?.actions.triggerConfetti?.({ duration: 3000 });
				void bridge?.actions.games?.playAudioUrl('/client-assets/reversi/win.mp3', { volume: 1, playbackRate: 1 });
			} else {
				void bridge?.actions.games?.playAudioUrl('/client-assets/reversi/lose.mp3', { volume: 1, playbackRate: 1 });
			}
		};

		const handleLog = (p: unknown) => {
			void onLog(p);
		};
		connection.on('log', handleLog);
		connection.on('ended', onEnded);
		return () => {
			connection.off('log', handleLog);
			connection.off('ended', onEnded);
		};
	}, [bridge, connection, initEngine, myId, syncEngineState]);

	const blackUser = game.black === 1 ? game.user1 : game.user2;
	const whiteUser = game.black === 1 ? game.user2 : game.user1;
	const iAmPlayer = Boolean(myId && (game.user1Id === myId || game.user2Id === myId));
	const myColor = myId ? (game.user1Id === myId && game.black === 1) || (game.user2Id === myId && game.black === 2) : false;
	const turn = engineState?.turn ?? null;
	const turnUser = turn === true ? blackUser : turn === false ? whiteUser : null;
	const isMyTurn = Boolean(iAmPlayer && turnUser && myId && turnUser.id === myId);

	const myTurnRemainRef = useRef(myTurnRemain);
	const opTurnRemainRef = useRef(opTurnRemain);
	myTurnRemainRef.current = myTurnRemain;
	opTurnRemainRef.current = opTurnRemain;

	useEffect(() => {
		if (game.isEnded) return;
		const timer = window.setInterval(() => {
			const nextMy = Math.max(0, myTurnRemainRef.current - 3);
			const nextOp = Math.max(0, opTurnRemainRef.current - 3);
			setMyTurnRemain(nextMy);
			setOpTurnRemain(nextOp);
			if (iAmPlayer && connection) {
				if ((isMyTurn && nextMy === 0) || (!isMyTurn && nextOp === 0)) {
					connection.send('claimTimeIsUp', {});
				}
			}
		}, 3000);
		return () => {
			window.clearInterval(timer);
		};
	}, [connection, game.isEnded, iAmPlayer, isMyTurn]);

	useEffect(() => () => {
		for (const id of replayTimersRef.current) {
			window.clearTimeout(id);
		}
		replayTimersRef.current = [];
	}, []);

	const handlePutStone = (pos: number) => {
		const engine = engineRef.current;
		if (!engine || !connection || game.isEnded || !iAmPlayer || !isMyTurn) return;
		if (!engine.canPut(myColor, pos)) return;

		engine.putStone(pos);
		syncEngineState();
		void bridge?.actions.games?.playAudioUrl('/client-assets/reversi/put.mp3', { volume: 1, playbackRate: 1 });

		const id = bridge?.actions.games?.generateId() ?? `op-${Date.now().toString(36)}`;
		appliedOpsRef.current.push(id);
		connection.send('putStone', { pos, id });
		setMyTurnRemain(game.timeLimitForEachTurn);
		setOpTurnRemain(game.timeLimitForEachTurn);
	};

	const handleSurrender = async () => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		await pakkiApi('reversi/surrender', { gameId: game.id });
	};

	const handleAutoplay = () => {
		const engine = engineRef.current;
		if (!engine || game.logs.length === 0) return;
		for (const tid of replayTimersRef.current) window.clearTimeout(tid);
		replayTimersRef.current = [];
		setAutoplaying(true);
		setLogPos(0);
		const rawLogs = engine.deserializeLogs(game.logs) as Array<{ time?: number }>;

		const firstTimer = window.setTimeout(() => {
			setLogPos(1);
			let i = 1;
			let prevTime = rawLogs[0]?.time ?? 0;
			const tick = () => {
				if (i >= rawLogs.length) {
					setAutoplaying(false);
					return;
				}
				const nextTime = rawLogs[i]?.time ?? prevTime + 300;
				const delay = Math.max(50, nextTime - prevTime);
				const tid = window.setTimeout(() => {
					i += 1;
					prevTime = nextTime;
					setLogPos(i);
					if (i < rawLogs.length) {
						tick();
					} else {
						setAutoplaying(false);
					}
				}, delay);
				replayTimersRef.current.push(tid);
			};
			tick();
		}, 400);
		replayTimersRef.current.push(firstTimer);
	};

	const handleShare = () => {
		void bridge?.actions.openCompose({
			initialText: `#MisskeyReversi\n${instanceUrl}/reversi/g/${game.id}`,
			instant: true,
		});
	};

	if (!engineState) {
		return h(PakkiLoading);
	}

	const cols = engineState.mapWidth || (game.map[0]?.length ?? 8);
	const rows = engineState.mapHeight || game.map.length;

	return h('div', { className: styles.stack, 'data-pakki-page': 'reversi-board' },
		h('div', { className: styles.panel },
			h('div', { className: styles.boardHeader },
				h('span', null, `(${pakkiI18n.ts._reversi.black})`),
				h(PakkiAvatar, { user: blackUser, className: styles.boardAvatar }),
				h('span', null, 'vs'),
				h(PakkiAvatar, { user: whiteUser, className: styles.boardAvatar }),
				h('span', null, `(${pakkiI18n.ts._reversi.white})`),
			),
			h('div', { className: styles.boardTurnBanner },
				!iAmPlayer && !game.isEnded && turnUser && renderPakkiTsxWithSlots(
					pakkiI18n.tsx._reversi.turnOf({ name: '__NAME__' }),
					{ __NAME__: turnUser.name ?? turnUser.username },
				),
				logPos !== game.logs.length && turnUser && renderPakkiTsxWithSlots(
					pakkiI18n.tsx._reversi.pastTurnOf({ name: '__NAME__' }),
					{ __NAME__: turnUser.name ?? turnUser.username },
				),
				iAmPlayer && !game.isEnded && !isMyTurn && h('span', null,
					pakkiI18n.ts._reversi.opponentTurn, ' ',
					`(${renderPakkiTsxWithSlots(pakkiI18n.tsx.remainingN({ n: opTurnRemain }), {})})`,
				),
				iAmPlayer && !game.isEnded && isMyTurn && h('b', null,
					pakkiI18n.ts._reversi.myTurn, ' ',
					`(${renderPakkiTsxWithSlots(pakkiI18n.tsx.remainingN({ n: myTurnRemain }), {})})`,
				),
				game.isEnded && logPos === game.logs.length && (
					game.winner
						? h('span', null,
							renderPakkiTsxWithSlots(
								pakkiI18n.tsx._reversi.won({ name: '__NAME__' }),
								{ __NAME__: game.winner.name ?? game.winner.username },
							),
							game.surrenderedUserId != null && ` (${pakkiI18n.ts._reversi.surrendered})`,
							game.timeoutUserId != null && ` (${pakkiI18n.ts._reversi.timeout})`,
						)
						: h('span', null, pakkiI18n.ts._reversi.drawn)
				),
			),
			h('div', { className: styles.boardInner },
				showBoardLabels && h('div', { className: styles.labelsX },
					Array.from({ length: cols }, (_, i) => h('span', {
						key: i,
						className: styles.labelsXLabel,
					}, String.fromCharCode(65 + i))),
				),
				h('div', { className: styles.boardBodyRow },
					showBoardLabels && h('div', { className: styles.labelsY },
						Array.from({ length: rows }, (_, i) => h('div', {
							key: i,
							className: styles.labelsYLabel,
						}, i + 1)),
					),
					h('div', {
						className: styles.boardCells,
						style: { gridTemplateColumns: `repeat(${cols}, 1fr)` },
					},
					engineState.board.map((stone, pos) => {
						const can = turnUser != null && Boolean(engineRef.current?.canPut(turnUser.id === blackUser.id, pos));
						const isEmpty = stone == null;
						const isNone = engineState.map[pos] === 'null';
						const isPrev = engineState.prevPos === pos;
						const canClick = !game.isEnded && isMyTurn && can;

						return h('button', {
							key: pos,
							type: 'button',
							disabled: isNone,
							'aria-label': pakkiI18n.tsx._pakki.reversiSquare({ pos }),
							className: cx(
								styles.boardCell,
								isEmpty && styles.boardCellEmpty,
								isNone && styles.boardCellNone,
								can && styles.boardCellCan,
								canClick && styles.boardCellMyTurnCan,
								isPrev && styles.boardCellPrev,
							),
							onClick: () => handlePutStone(pos),
						},
						stone === true && h('img', {
							src: useAvatarAsStone ? (blackUser.avatarUrl || '/client-assets/reversi/stone_b.png') : '/client-assets/reversi/stone_b.png',
							alt: pakkiI18n.ts._reversi.black,
							className: styles.boardCellStone,
						}),
						stone === false && h('img', {
							src: useAvatarAsStone ? (whiteUser.avatarUrl || '/client-assets/reversi/stone_w.png') : '/client-assets/reversi/stone_w.png',
							alt: pakkiI18n.ts._reversi.white,
							className: styles.boardCellStone,
						}),
						);
					}),
					),
					showBoardLabels && h('div', { className: styles.labelsY },
						Array.from({ length: rows }, (_, i) => h('div', {
							key: i,
							className: styles.labelsYLabel,
						}, i + 1)),
					),
				),
			),
			game.isEnded && h('div', { className: styles.smallStack },
				h('div', { style: { textAlign: 'center' } },
					renderPakkiTsxWithSlots(
						pakkiI18n.tsx._reversi.turnCount({ count: logPos }),
						{},
					),
					` (${logPos} / ${game.logs.length})`,
				),
				!autoplaying && h('div', { className: styles.buttonsCenter },
					h(PakkiButton, { small: true, disabled: logPos === 0, onClick: () => setLogPos(0) }, '|<'),
					h(PakkiButton, { small: true, disabled: logPos === 0, onClick: () => setLogPos((p) => Math.max(0, p - 1)) }, '<'),
					h(PakkiButton, { small: true, onClick: handleAutoplay }, h('i', { className: 'ti ti-player-play', 'aria-hidden': true })),
					h(PakkiButton, { small: true, disabled: logPos === game.logs.length, onClick: () => setLogPos((p) => Math.min(game.logs.length, p + 1)) }, '>'),
					h(PakkiButton, { small: true, disabled: logPos === game.logs.length, onClick: () => setLogPos(game.logs.length) }, '>|'),
				),
			),
			h('div', { className: styles.buttonsCenter },
				h('span', null, `${pakkiI18n.ts._reversi.black}: `, h(PakkiUserName, { user: blackUser }), ` (${engineState.blackCount})`),
				h('span', null, `${pakkiI18n.ts._reversi.white}: `, h(PakkiUserName, { user: whiteUser }), ` (${engineState.whiteCount})`),
			),
			h('div', { className: styles.buttonsCenter },
				!game.isEnded && iAmPlayer && h(PakkiButton, {
					danger: true,
					onClick: () => { void handleSurrender(); },
				}, pakkiI18n.ts._reversi.surrender),
				h(PakkiButton, { onClick: handleShare }, pakkiI18n.ts.share),
			),
			h(PakkiFolder, { defaultOpen: false, label: pakkiI18n.ts.options },
				h('div', { className: styles.smallStack },
					h(PakkiSwitch, {
						checked: showBoardLabels,
						onChange: setShowBoardLabels,
					}, pakkiI18n.ts._reversi.showBoardLabels),
					h(PakkiSwitch, {
						checked: useAvatarAsStone,
						onChange: setUseAvatarAsStone,
					}, pakkiI18n.ts._reversi.useAvatarAsStone),
				),
			),
		),
	);
}

export function PakkiReversiGamePage({ gameId }: PakkiReversiGamePageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const myId = snapshot?.user?.id ?? null;

	const [game, setGame] = useState<Misskey.entities.ReversiGameDetailed | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [connection, setConnection] = useState<PakkiChannelConnection | null>(null);
	const [shareWhenStart, setShareWhenStart] = useState(false);
	const [retrySeq, setRetrySeq] = useState(0);

	const shareWhenStartRef = useRef(shareWhenStart);
	shareWhenStartRef.current = shareWhenStart;
	const startedRef = useRef(false);

	const startGame = useCallback((nextGame: Misskey.entities.ReversiGameDetailed) => {
		if (startedRef.current) return;
		startedRef.current = true;
		setGame((prev) => (prev?.isStarted ? prev : nextGame));
		if (shareWhenStartRef.current) {
			void pakkiApi('notes/create', {
				text: `${pakkiI18n.ts._reversi.iStartedAGame}\n${instanceUrl}/reversi/g/${gameId}`,
				visibility: 'home',
			});
		}
	}, [gameId]);

	const fetchGame = useCallback(async () => {
		setError(null);
		try {
			const res = await pakkiApi<Misskey.entities.ReversiGameDetailed>('reversi/show-game', { gameId });
			setGame(res);
			return res;
		} catch (err) {
			setError(err);
			return null;
		}
	}, [gameId]);

	useEffect(() => {
		void retrySeq;
		startedRef.current = false;
		let cancelled = false;
		let activeConn: PakkiChannelConnection | null = null;

		void fetchGame().then((loaded) => {
			if (cancelled || !loaded) return;
			startedRef.current = Boolean(loaded.isStarted);
			if (loaded.isEnded) return;
			const conn = connectPakkiChannel('reversiGame', { gameId: loaded.id });
			activeConn = conn;
			conn.on('started', (payload) => {
				const data = payload as { game?: Misskey.entities.ReversiGameDetailed } | null;
				if (data?.game) {
					startGame(data.game);
				}
			});
			conn.on('canceled', (payload) => {
				const data = payload as { userId?: string } | null;
				conn.dispose();
				if (data?.userId && data.userId !== myId) {
					void pakkiAlert({
						type: 'warning',
						text: pakkiI18n.ts._reversi.gameCanceled,
					});
					bridge?.actions.navigate('/reversi');
				}
			});
			setConnection(conn);
		});

		return () => {
			cancelled = true;
			activeConn?.dispose();
			setConnection(null);
		};
	}, [bridge, fetchGame, gameId, myId, retrySeq, startGame]);

	const handleGamePatch = useCallback((patch: Partial<Misskey.entities.ReversiGameDetailed>) => {
		setGame((prev) => (prev ? { ...prev, ...patch } : prev));
	}, []);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts._reversi.reversi,
		icon: 'ti ti-device-gamepad',
	}), []);
	usePakkiPageMetadata(metadata);

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.narrowSpacer, 'data-pakki-page': 'reversi-game' },
			error != null && !game
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, { onClick: () => { setRetrySeq((n) => n + 1); } }, pakkiI18n.ts.reload),
				)
				: !game || (!game.isEnded && connection == null)
					? h(PakkiLoading)
					: !game.isStarted && connection
						? h(PakkiReversiSettingsView, {
							game,
							connection,
							shareWhenStart,
							onShareWhenStartChange: setShareWhenStart,
							onGamePatch: handleGamePatch,
						})
						: h(PakkiReversiBoardView, {
							initialGame: game,
							connection,
						}),
		),
	);
}
