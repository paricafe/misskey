/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare const _VERSION_: string;
declare const _LANGS_: [string, string][];
declare const _DEV_: boolean;
declare const _PAKKI_EMERGENCY_LOCALE_: string;

declare module 'virtual:pakki-fallback-locale' {
	import type { Locale } from 'i18n';
	const locale: Locale;
	export default locale;
}

declare module '@pakki-icons' {}

declare module '*.json5' {
	const value: Record<string, unknown>;
	export default value;
}

declare module '*.module.scss' {
	const classes: Record<string, string>;
	export default classes;
}

declare module '*.scss' {
	const css: string;
	export default css;
}

declare module '*.css' {
	const css: string;
	export default css;
}

declare module '@@/themes/*.json5' {
	import type { Theme } from '@@/js/theme.js';
	const theme: Theme;
	export default theme;
}

declare module 'react-dom' {
	export function createPortal(
		children: import('react').ReactNode,
		container: Element | DocumentFragment,
		key?: null | string,
	): import('react').ReactPortal;
	export function flushSync<R>(fn: () => R): R;
}

declare module 'react-dom/client' {
	export type Root = {
		render(children: import('react').ReactNode): void;
		unmount(): void;
	};
	export function createRoot(container: Element | DocumentFragment): Root;
}

declare module 'misskey-bubble-game' {
	import type * as Matter from 'matter-js';

	export type Mono = {
		id: string;
		level: number;
		sizeX: number;
		sizeY: number;
		shape: 'circle' | 'rectangle' | 'custom';
		vertices?: Matter.Vector[][];
		verticesSize?: number;
		score: number;
		dropCandidate: boolean;
	};

	export type BubbleGameLog =
		| { frame: number; operation: 'drop'; x: number }
		| { frame: number; operation: 'hold' }
		| { frame: number; operation: 'surrender' };

	export class DropAndFusionGame {
		public readonly GAME_VERSION: number;
		public readonly GAME_WIDTH: number;
		public readonly GAME_HEIGHT: number;
		public readonly DROP_COOLTIME: number;
		public readonly PLAYAREA_MARGIN: number;
		public frame: number;
		public engine: Matter.Engine;
		public replayPlaybackRate: number;
		public readonly monoDefinitions: readonly Mono[];

		constructor(opts: {
			seed: string;
			gameMode: 'normal' | 'yen' | 'square' | 'sweets' | 'space';
			getMonoRenderOptions: (mono: Mono) => unknown;
		});

		public static serializeLogs(logs: BubbleGameLog[]): unknown[];
		public static deserializeLogs(logs: number[][]): BubbleGameLog[];

		public addListener(event: 'changeScore', cb: (newScore: number) => void): void;
		public addListener(event: 'changeCombo', cb: (newCombo: number) => void): void;
		public addListener(event: 'changeStock', cb: (newStock: { id: string; mono: Mono }[]) => void): void;
		public addListener(event: 'changeHolding', cb: (newHolding: { id: string; mono: Mono } | null) => void): void;
		public addListener(event: 'dropped', cb: (x: number) => void): void;
		public addListener(event: 'fusioned', cb: (x: number, y: number, nextMono: Mono | null, scoreDelta: number) => void): void;
		public addListener(event: 'collision', cb: (energy: number, bodyA: Matter.Body, bodyB: Matter.Body) => void): void;
		public addListener(event: 'monoAdded', cb: (mono: Mono) => void): void;
		public addListener(event: 'gameOver', cb: () => void): void;

		public msToFrame(ms: number): number;
		public frameToMs(frame: number): number;
		public start(): void;
		public tick(): boolean;
		public dispose(): void;
		public drop(x: number): void;
		public hold(): void;
		public surrender(): void;
		public getActiveMonos(): Mono[];
		public getLogs(): BubbleGameLog[];
	}
}

declare module 'misskey-reversi' {
	export type ReversiLog = {
		time: number;
		player: boolean;
		operation: 'put';
		pos: number;
	};

	export type ReversiSerializedLog = number[];

	export const MAP_MAX_WIDTH: number;
	export const MAP_MAX_HEIGHT: number;
	export function isValidMap(map: unknown): map is string[];
	export const maps: Record<string, { name?: string; data: string[] }>;

	export class Game {
		public board: (boolean | null | undefined)[];
		public map: ('null' | 'empty')[];
		public mapWidth: number;
		public mapHeight: number;
		public turn: boolean | null;
		public isEnded: boolean;
		public winner: boolean | null;
		public blackCount: number;
		public whiteCount: number;
		public prevPos?: number;

		constructor(
			map: string[],
			opts: {
				isLlotheo: boolean;
				canPutEverywhere: boolean;
				loopedBoard: boolean;
			},
		);

		public getPuttablePlaces(color: boolean): number[];
		public posToXy(pos: number): number[];
		public xyToPos(x: number, y: number): number;
		public undo(): void;
		public mapDataGet(pos: number): 'null' | 'empty';
		public canPutSomewhere(color: boolean): boolean;
		public canPut(color: boolean, pos: number): boolean;
		public effects(color: boolean, initPos: number): number[];
		public putStone(pos: number): void;
		public calcCrc32(): number;
	}

	export const Serializer: {
		serializeLogs: (logs: ReversiLog[]) => ReversiSerializedLog[];
		deserializeLogs: (logs: ReversiSerializedLog[]) => ReversiLog[];
		restoreGame: (env: {
			map: string[];
			isLlotheo: boolean;
			canPutEverywhere: boolean;
			loopedBoard: boolean;
			logs: ReversiSerializedLog[];
		}) => Game;
	};
}
