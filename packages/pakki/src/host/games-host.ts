/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type {
	PakkiGamesHostBridge,
	PakkiReversiEngineState,
	PakkiReversiMapPreset,
} from '@/runtime/types.js';
import * as sound from '@/runtime/sound.js';

function genOpId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createGamesHostBridge(): PakkiGamesHostBridge {
	return {
		playAudioUrl: async (url, opts) => {
			await sound.playUrl(url, opts).catch(() => {});
		},
		loadBubbleGameFactory: async () => (await import('./bubble-game-controller.js')).createBubbleGameController,
		getReversiPresets: async () => {
			const Reversi = await import('misskey-reversi');
			return {
				maps: Reversi.maps as unknown as Record<string, PakkiReversiMapPreset>,
				maxWidth: Reversi.MAP_MAX_WIDTH,
				maxHeight: Reversi.MAP_MAX_HEIGHT,
			};
		},
		isValidReversiMap: async (map) => {
			const Reversi = await import('misskey-reversi');
			return Reversi.isValidMap(map);
		},
		createReversiEngine: async (opts) => {
			const Reversi = await import('misskey-reversi');
			let game = Reversi.Serializer.restoreGame({
				map: opts.map,
				isLlotheo: opts.isLlotheo,
				canPutEverywhere: opts.canPutEverywhere,
				loopedBoard: opts.loopedBoard,
				logs: opts.logs as Parameters<typeof Reversi.Serializer.restoreGame>[0]['logs'],
			});
			const toEngineState = (): PakkiReversiEngineState => ({
				board: game.board.map((cell) => cell ?? null),
				map: game.map.slice() as ('empty' | 'null')[],
				mapWidth: game.mapWidth,
				mapHeight: game.mapHeight,
				turn: game.turn,
				isEnded: game.isEnded,
				winner: game.winner,
				blackCount: game.blackCount,
				whiteCount: game.whiteCount,
				prevPos: game.prevPos ?? null,
			});
			return {
				getState: toEngineState,
				posToXy: (pos) => {
					const [x = 0, y = 0] = game.posToXy(pos);
					return [x, y];
				},
				canPut: (color, pos) => game.canPut(color, pos),
				putStone: (pos) => game.putStone(pos),
				calcCrc32: () => game.calcCrc32(),
				serializeLogs: (logs) => Reversi.Serializer.serializeLogs(logs as Parameters<typeof Reversi.Serializer.serializeLogs>[0]),
				deserializeLogs: (logs) => Reversi.Serializer.deserializeLogs(logs as Parameters<typeof Reversi.Serializer.deserializeLogs>[0]),
				restoreFromLogs: (logs) => {
					game = Reversi.Serializer.restoreGame({
						map: opts.map,
						isLlotheo: opts.isLlotheo,
						canPutEverywhere: opts.canPutEverywhere,
						loopedBoard: opts.loopedBoard,
						logs: logs as Parameters<typeof Reversi.Serializer.restoreGame>[0]['logs'],
					});
				},
			};
		},
		generateId: genOpId,
	};
}
