/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Reversi from 'misskey-reversi';

export type ReversiMapPreset = {
	id: string;
	name: string;
	data: string[];
};

export function getMapPresets(): ReversiMapPreset[] {
	const rawMaps = Reversi.maps as unknown as Record<string, { name?: string; data?: string[] } | string[]>;
	return Object.entries(rawMaps).map(([id, val]) => {
		if (Array.isArray(val)) {
			return { id, name: id, data: val };
		}
		return {
			id,
			name: val.name || id,
			data: val.data ?? ['--------', '--------', '--------', '---bw---', '---wb---', '--------', '--------', '--------'],
		};
	});
}

export function chooseBotMove(
	game: Reversi.Game,
	botColor: boolean,
	isLlotheo: boolean,
): number | null {
	const legal = game.getPuttablePlaces(botColor);
	if (!legal || legal.length === 0) return null;

	const w = game.mapWidth;
	const h = game.mapHeight;
	let bestPos = legal[0];
	let bestScore = -Infinity;

	for (const pos of legal) {
		const x = pos % w;
		const y = Math.floor(pos / w);
		const isCorner = (x === 0 || x === w - 1) && (y === 0 || y === h - 1);
		const isEdge = x === 0 || x === w - 1 || y === 0 || y === h - 1;
		const isNextToCorner =
			(x <= 1 && y <= 1 && !isCorner) ||
			(x >= w - 2 && y <= 1 && !isCorner) ||
			(x <= 1 && y >= h - 2 && !isCorner) ||
			(x >= w - 2 && y >= h - 2 && !isCorner);

		let positional = isCorner ? 120 : isEdge ? 18 : isNextToCorner ? -28 : 2;
		if (isLlotheo) positional = -positional;
		const score = positional + Math.random() * 4;
		if (score > bestScore) {
			bestScore = score;
			bestPos = pos;
		}
	}
	return bestPos;
}
