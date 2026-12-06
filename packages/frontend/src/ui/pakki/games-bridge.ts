/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Matter from 'matter-js';
import type * as Misskey from 'misskey-js';
import { DropAndFusionGame } from 'misskey-bubble-game';
import type { Mono } from 'misskey-bubble-game';
import { apiUrl } from '@@/js/config.js';
import type {
	PakkiBubbleGameController,
	PakkiBubbleGameMode,
	PakkiBubbleGameMonoMeta,
	PakkiBubbleGameState,
	PakkiBubbleGameStockItem,
	PakkiGamesHostBridge,
	PakkiReversiEngineState,
	PakkiReversiMapPreset,
} from '@pakki/core/types.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { claimAchievement } from '@/utility/achievements.js';
import { genId } from '@/utility/id.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as sound from '@/utility/sound.js';
import { getBubbleGameMonoDefinitions, getBubbleGameScoreUnit } from './bubble-game-monos.js';

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = (err) => reject(err);
		img.src = src;
	});
}

function createBubbleGameController(opts: {
	gameMode: PakkiBubbleGameMode;
	mute: boolean;
	onFusionEffect?: (fx: { domX: number; domY: number; value: string }) => void;
}): PakkiBubbleGameController {
	const listeners = new Set<() => void>();
	const monoDefs = getBubbleGameMonoDefinitions(opts.gameMode);
	const monoDefById = new Map(monoDefs.map((d) => [d.id, d]));

	let muted = opts.mute;
	let disposed = false;
	let seed = Date.now().toString();
	let canvasEl: HTMLCanvasElement | null = null;
	let containerEl: HTMLElement | null = null;
	let containerRect: DOMRect | null = null;
	let viewScale = 1;
	let renderer: Matter.Render | null = null;
	let tickRaf: number | null = null;
	let scaleTimer: number | null = null;
	const introTimers: number[] = [];
	let bgmNodes: ReturnType<typeof sound.createSourceNode> | null = null;
	let logs: ReturnType<DropAndFusionGame['getLogs']> | null = null;
	const monoTextures: Record<string, Blob> = {};
	const monoTextureUrls: Record<string, string> = {};

	const getMonoMeta = (mono: Mono): PakkiBubbleGameMonoMeta => {
		const def = monoDefById.get(mono.id);
		const imgUrl = def
			? (monoTextureUrls[def.img] ?? def.img)
			: '';
		return {
			id: mono.id,
			level: mono.level,
			sizeX: mono.sizeX,
			sizeY: mono.sizeY,
			imgUrl,
		};
	};

	const toStockItem = (item: { id: string; mono: Mono } | null): PakkiBubbleGameStockItem | null => {
		if (!item) return null;
		return {
			id: item.id,
			mono: getMonoMeta(item.mono),
		};
	};

	const getMonoRenderOptions = (mono: Mono) => {
		const def = monoDefById.get(mono.id)!;
		return {
			sprite: {
				texture: def.img,
				xScale: (mono.sizeX / def.imgSizeX) * def.spriteScale,
				yScale: (mono.sizeY / def.imgSizeY) * def.spriteScale,
			},
		};
	};

	const initialPrefs = prefer.s['game.dropAndFusion'];
	let game = new DropAndFusionGame({
		seed,
		gameMode: opts.gameMode,
		getMonoRenderOptions,
	});

	let state: PakkiBubbleGameState = {
		loaded: false,
		readyGo: 'ready',
		score: 0,
		combo: 0,
		comboPrev: 0,
		maxCombo: 0,
		currentPick: null,
		stock: [],
		holdingStock: null,
		dropReady: true,
		isGameOver: false,
		replaying: false,
		replayPlaybackRate: 1,
		currentFrame: 0,
		endedAtFrame: 0,
		highScore: null,
		yenTotal: null,
		bgmVolume: initialPrefs.bgmVolume,
		sfxVolume: initialPrefs.sfxVolume,
		recipe: [],
		gameWidth: game.GAME_WIDTH,
		gameHeight: game.GAME_HEIGHT,
		playAreaMargin: game.PLAYAREA_MARGIN,
	};

	const updateRecipe = () => {
		const sorted = [...game.monoDefinitions].sort((a, b) => a.level - b.level);
		return sorted.map((m) => getMonoMeta(m));
	};
	state.recipe = updateRecipe();

	const notify = () => {
		state = { ...state };
		for (const fn of listeners) {
			fn();
		}
	};

	const playSfxSafe = (url: string, playOpts?: { volume?: number; pan?: number; playbackRate?: number }) => {
		if (muted) return;
		void sound.playUrl(url, playOpts).catch(() => {});
	};

	const clearTimersAndEngine = () => {
		for (const tid of introTimers) {
			window.clearTimeout(tid);
		}
		introTimers.length = 0;
		game.dispose();
		if (renderer) {
			Matter.Render.stop(renderer);
			renderer = null;
		}
		if (tickRaf != null) {
			window.cancelAnimationFrame(tickRaf);
			tickRaf = null;
		}
	};

	const attachGameEvents = () => {
		game.addListener('changeScore', (value) => {
			state = { ...state, score: value };
			notify();
		});

		game.addListener('changeCombo', (value) => {
			const comboPrev = value === 0 ? state.combo : value;
			const maxCombo = Math.max(state.maxCombo, value);
			state = { ...state, combo: value, comboPrev, maxCombo };
			notify();
		});

		game.addListener('changeStock', (value) => {
			state = {
				...state,
				currentPick: toStockItem(value[0] ?? null),
				stock: value.slice(1).map((x) => ({ id: x.id, mono: getMonoMeta(x.mono) })),
			};
			notify();
		});

		game.addListener('changeHolding', (value) => {
			state = { ...state, holdingStock: toStockItem(value) };
			notify();
			playSfxSafe('/client-assets/drop-and-fusion/hold.mp3', {
				volume: 0.5 * state.sfxVolume,
				playbackRate: state.replayPlaybackRate,
			});
		});

		game.addListener('dropped', (x) => {
			const panV = x - game.PLAYAREA_MARGIN;
			const panW = game.GAME_WIDTH - game.PLAYAREA_MARGIN * 2;
			const pan = ((panV / panW) - 0.5) * 2;
			playSfxSafe(
				opts.gameMode === 'yen'
					? '/client-assets/drop-and-fusion/drop_yen.mp3'
					: '/client-assets/drop-and-fusion/drop.mp3',
				{
					volume: state.sfxVolume,
					pan,
					playbackRate: state.replayPlaybackRate,
				},
			);

			if (state.replaying) return;
			state = { ...state, dropReady: false };
			notify();
			const tid = window.setTimeout(() => {
				if (!state.isGameOver && !disposed) {
					state = { ...state, dropReady: true };
					notify();
				}
			}, game.frameToMs(game.DROP_COOLTIME));
			introTimers.push(tid);
		});

		game.addListener('fusioned', (x, y, nextMono, scoreDelta) => {
			if (canvasEl && opts.onFusionEffect) {
				const rect = canvasEl.getBoundingClientRect();
				const domX = rect.left + (x * viewScale);
				const domY = rect.top + (y * viewScale);
				const scoreUnit = getBubbleGameScoreUnit(opts.gameMode);
				opts.onFusionEffect({
					domX,
					domY,
					value: `${scoreDelta}${scoreUnit === 'pt' ? '' : scoreUnit}`,
				});
			}

			if (nextMono) {
				const def = monoDefById.get(nextMono.id);
				if (def) {
					const panV = x - game.PLAYAREA_MARGIN;
					const panW = game.GAME_WIDTH - game.PLAYAREA_MARGIN * 2;
					const pan = ((panV / panW) - 0.5) * 2;
					const pitch = def.sfxPitch;
					playSfxSafe(
						opts.gameMode === 'yen'
							? '/client-assets/drop-and-fusion/fusion_yen.mp3'
							: '/client-assets/drop-and-fusion/fusion.mp3',
						{
							volume: opts.gameMode === 'yen' ? 0.25 * state.sfxVolume : state.sfxVolume,
							pan,
							playbackRate: (opts.gameMode === 'yen' ? pitch / 4 : pitch) * state.replayPlaybackRate,
						},
					);
				}
			}
		});

		const minEnergy = 2.5;
		const maxEnergy = 9;
		const pitchMax = 4;
		const pitchMin = 0.5;
		game.addListener('collision', (energy, bodyA, bodyB) => {
			if (muted || energy <= minEnergy) return;
			const volume = (Math.min(maxEnergy, energy - minEnergy) / maxEnergy) / 4;
			const panV =
				bodyA.label === '_wall_' ? bodyB.position.x - game.PLAYAREA_MARGIN
				: bodyB.label === '_wall_' ? bodyA.position.x - game.PLAYAREA_MARGIN
				: ((bodyA.position.x + bodyB.position.x) / 2) - game.PLAYAREA_MARGIN;
			const panW = game.GAME_WIDTH - game.PLAYAREA_MARGIN * 2;
			const pan = ((panV / panW) - 0.5) * 2;
			const pitch = pitchMin + ((pitchMax - pitchMin) * (1 - (Math.min(10, energy) / 10)));
			playSfxSafe(
				opts.gameMode === 'yen'
					? '/client-assets/drop-and-fusion/collision_yen.mp3'
					: '/client-assets/drop-and-fusion/collision.mp3',
				{
					volume: volume * state.sfxVolume,
					pan,
					playbackRate: (opts.gameMode === 'yen' ? Math.max(1, pitch) : pitch) * state.replayPlaybackRate,
				},
			);
		});

		game.addListener('monoAdded', (mono) => {
			if (state.replaying) return;
			if (mono.level === 10) {
				void claimAchievement('bubbleGameExplodingHead');
				if (game.getActiveMonos().filter((x) => x.level === 10).length >= 2) {
					void claimAchievement('bubbleGameDoubleExplodingHead');
				}
			}
		});

		game.addListener('gameOver', () => {
			playSfxSafe(
				opts.gameMode === 'yen'
					? '/client-assets/drop-and-fusion/gameover_yen.mp3'
					: '/client-assets/drop-and-fusion/gameover.mp3',
				{
					volume: opts.gameMode === 'yen' ? 0.5 * state.sfxVolume : state.sfxVolume,
				},
			);

			if (state.replaying) {
				clearTimersAndEngine();
				state = { ...state, replaying: false };
				notify();
				return;
			}

			logs = game.getLogs();
			const endedAtFrame = game.frame;
			const finalScore = state.score;
			let nextYenTotal = state.yenTotal;
			let nextHighScore = state.highScore;

			if (opts.gameMode === 'yen') {
				nextYenTotal = (state.yenTotal ?? 0) + finalScore;
				void misskeyApi('i/registry/set', {
					scope: ['dropAndFusionGame'],
					key: 'yenTotal',
					value: nextYenTotal,
				}).catch(() => {});
			}

			if (finalScore > (state.highScore ?? 0)) {
				nextHighScore = finalScore;
				void misskeyApi('i/registry/set', {
					scope: ['dropAndFusionGame'],
					key: 'highScore:' + opts.gameMode,
					value: nextHighScore,
				}).catch(() => {});
			}

			state = {
				...state,
				endedAtFrame,
				currentPick: null,
				dropReady: false,
				isGameOver: true,
				yenTotal: nextYenTotal,
				highScore: nextHighScore,
			};
			notify();

			void misskeyApi('bubble-game/register', {
				seed,
				score: finalScore,
				gameMode: opts.gameMode,
				gameVersion: game.GAME_VERSION,
				logs: DropAndFusionGame.serializeLogs(logs),
			}).catch(() => {});
		});
	};

	const createRenderer = () => {
		if (!canvasEl) return null;
		return Matter.Render.create({
			engine: game.engine,
			canvas: canvasEl,
			options: {
				width: game.GAME_WIDTH,
				height: game.GAME_HEIGHT,
				background: 'transparent',
				wireframeBackground: 'transparent',
				wireframes: false,
				showSleeping: false,
				pixelRatio: Math.max(2, window.devicePixelRatio || 1),
			},
		});
	};

	const loadMonoTextures = async () => {
		if (!renderer) return;
		await Promise.all(monoDefs.map(async (def) => {
			if (!renderer || renderer.textures[def.img]) return;
			try {
				let src = monoTextureUrls[def.img];
				if (!src && monoTextures[def.img]) {
					src = URL.createObjectURL(monoTextures[def.img]);
					monoTextureUrls[def.img] = src;
				} else if (!src) {
					const res = await window.fetch(def.img);
					if (res.ok) {
						const blob = await res.blob();
						monoTextures[def.img] = blob;
						src = URL.createObjectURL(blob);
						monoTextureUrls[def.img] = src;
					} else {
						src = def.img;
					}
				}
				const image = new Image();
				image.src = src;
				renderer.textures[def.img] = image;
			} catch {
				// Ignore failed texture preload in restricted test environments.
			}
		}));
	};

	const tick = () => {
		if (disposed) return;
		const hasNext = game.tick();
		if (hasNext) {
			tickRaf = window.requestAnimationFrame(tick);
		} else {
			tickRaf = null;
		}
	};

	const tickReplay = () => {
		if (disposed || !state.replaying) return;
		let hasNext = false;
		for (let i = 0; i < state.replayPlaybackRate; i++) {
			const log = logs?.find((x) => x.frame === game.frame);
			if (log) {
				if (log.operation === 'drop') game.drop(log.x);
				else if (log.operation === 'hold') game.hold();
				else if (log.operation === 'surrender') game.surrender();
			}
			hasNext = game.tick();
			state = { ...state, currentFrame: game.frame };
			notify();
			if (!hasNext) break;
		}
		if (hasNext) {
			tickRaf = window.requestAnimationFrame(tickReplay);
		} else {
			tickRaf = null;
		}
	};

	const syncBounds = () => {
		if (canvasEl) {
			const w = canvasEl.getBoundingClientRect().width;
			if (w > 0) viewScale = w / game.GAME_WIDTH;
		}
		containerRect = containerEl?.getBoundingClientRect() ?? null;
	};

	const startEngine = async () => {
		renderer = createRenderer();
		await loadMonoTextures();
		if (disposed) return;
		if (renderer) {
			Matter.Render.lookAt(renderer, {
				min: { x: 0, y: 0 },
				max: { x: game.GAME_WIDTH, y: game.GAME_HEIGHT },
			});
			Matter.Render.run(renderer);
		}
		game.start();
		tickRaf = window.requestAnimationFrame(tick);
		syncBounds();

		state = {
			...state,
			loaded: true,
			readyGo: 'ready',
			recipe: updateRecipe(),
		};
		notify();

		const tid1 = window.setTimeout(() => {
			if (disposed) return;
			state = { ...state, readyGo: 'go' };
			notify();
			const tid2 = window.setTimeout(() => {
				if (disposed) return;
				state = { ...state, readyGo: null };
				notify();
			}, 1000);
			introTimers.push(tid2);
		}, 1500);
		introTimers.push(tid1);
	};

	attachGameEvents();

	return {
		mount: async (canvas, container) => {
			canvasEl = canvas;
			containerEl = container;
			syncBounds();
			scaleTimer = window.setInterval(syncBounds, 1000);

			try {
				const hs = await misskeyApi('i/registry/get', {
					scope: ['dropAndFusionGame'],
					key: 'highScore:' + opts.gameMode,
				});
				if (!disposed) {
					state = { ...state, highScore: typeof hs === 'number' ? hs : null };
					notify();
				}
			} catch {
				// Ignore unauthenticated / missing registry key.
			}

			if (opts.gameMode === 'yen') {
				try {
					const yt = await misskeyApi('i/registry/get', {
						scope: ['dropAndFusionGame'],
						key: 'yenTotal',
					});
					if (!disposed) {
						state = { ...state, yenTotal: typeof yt === 'number' ? yt : null };
						notify();
					}
				} catch {
					// Ignore unauthenticated / missing registry key.
				}
			}

			try {
				const bgmBuffer = await sound.loadAudio('/client-assets/drop-and-fusion/bgm_1.mp3');
				if (!disposed && bgmBuffer) {
					bgmNodes = sound.createSourceNode(bgmBuffer, {
						volume: muted ? 0 : state.bgmVolume,
					});
					bgmNodes.soundSource.loop = true;
					bgmNodes.soundSource.start();
				}
			} catch {
				// Ignore audio errors when autoplay or audio decode is unavailable.
			}

			if (!disposed) {
				await startEngine();
			}
		},
		dispose: () => {
			disposed = true;
			clearTimersAndEngine();
			if (scaleTimer != null) {
				window.clearInterval(scaleTimer);
				scaleTimer = null;
			}
			try {
				bgmNodes?.soundSource.stop();
			} catch {
				// Ignore already stopped audio node.
			}
			bgmNodes = null;
			for (const url of Object.values(monoTextureUrls)) {
				URL.revokeObjectURL(url);
			}
			listeners.clear();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getState: () => state,
		setDropperNormalizedX: () => {
			syncBounds();
		},
		dropAtClientX: (clientX) => {
			if (state.replaying) return;
			syncBounds();
			if (!containerRect || viewScale <= 0) return;
			const x = (clientX - containerRect.left) / viewScale;
			game.drop(x);
		},
		hold: () => {
			game.hold();
		},
		surrender: () => {
			game.surrender();
		},
		restart: () => {
			clearTimersAndEngine();
			seed = Date.now().toString();
			logs = null;
			game = new DropAndFusionGame({
				seed,
				gameMode: opts.gameMode,
				getMonoRenderOptions,
			});
			state = {
				...state,
				loaded: false,
				readyGo: null,
				score: 0,
				combo: 0,
				comboPrev: 0,
				maxCombo: 0,
				currentPick: null,
				stock: [],
				holdingStock: null,
				dropReady: true,
				isGameOver: false,
				replaying: false,
				replayPlaybackRate: 1,
				currentFrame: 0,
				endedAtFrame: 0,
				recipe: updateRecipe(),
			};
			notify();
			attachGameEvents();
			void startEngine();
		},
		startReplay: () => {
			if (!logs) return;
			clearTimersAndEngine();
			game = new DropAndFusionGame({
				seed,
				gameMode: opts.gameMode,
				getMonoRenderOptions,
			});
			state = { ...state, replaying: true, currentFrame: 0 };
			notify();
			attachGameEvents();
			renderer = createRenderer();
			void loadMonoTextures().then(() => {
				if (disposed) return;
				if (renderer) {
					Matter.Render.lookAt(renderer, {
						min: { x: 0, y: 0 },
						max: { x: game.GAME_WIDTH, y: game.GAME_HEIGHT },
					});
					Matter.Render.run(renderer);
				}
				game.start();
				tickRaf = window.requestAnimationFrame(tickReplay);
			});
		},
		endReplay: () => {
			clearTimersAndEngine();
			state = { ...state, replaying: false };
			notify();
		},
		setReplayPlaybackRate: (rate) => {
			game.replayPlaybackRate = rate;
			state = { ...state, replayPlaybackRate: rate };
			notify();
		},
		setBgmVolume: (v, persist = false) => {
			if (bgmNodes) {
				bgmNodes.gainNode.gain.value = muted ? 0 : v;
			}
			state = { ...state, bgmVolume: v };
			notify();
			if (persist) {
				prefer.commit('game.dropAndFusion', {
					...prefer.s['game.dropAndFusion'],
					bgmVolume: v,
				});
			}
		},
		setSfxVolume: (v, persist = false) => {
			state = { ...state, sfxVolume: v };
			notify();
			if (persist) {
				prefer.commit('game.dropAndFusion', {
					...prefer.s['game.dropAndFusion'],
					sfxVolume: v,
				});
			}
		},
		setMute: (nextMuted) => {
			muted = nextMuted;
			if (bgmNodes) {
				bgmNodes.gainNode.gain.value = muted ? 0 : state.bgmVolume;
			}
		},
		exportReplayJson: () => {
			if (!logs) return '';
			return JSON.stringify({
				v: game.GAME_VERSION,
				m: opts.gameMode,
				s: seed,
				d: new Date().toISOString(),
				l: DropAndFusionGame.serializeLogs(logs),
			});
		},
		captureShareFile: async () => {
			if (!canvasEl || $i == null) return null;
			const dcanvas = window.document.createElement('canvas');
			dcanvas.width = game.GAME_WIDTH;
			dcanvas.height = game.GAME_HEIGHT;
			const ctx = dcanvas.getContext('2d');
			if (!ctx) return null;
			try {
				const [frame, logo] = await Promise.all([
					loadHtmlImage('/client-assets/drop-and-fusion/frame-light.svg'),
					loadHtmlImage('/client-assets/drop-and-fusion/logo.png'),
				]);
				ctx.fillStyle = '#fff';
				ctx.fillRect(0, 0, game.GAME_WIDTH, game.GAME_HEIGHT);
				ctx.drawImage(frame, 0, 0, game.GAME_WIDTH, game.GAME_HEIGHT);
				ctx.drawImage(canvasEl, 0, 0, game.GAME_WIDTH, game.GAME_HEIGHT);
				ctx.fillStyle = '#000';
				ctx.font = '16px bold sans-serif';
				ctx.textBaseline = 'top';
				ctx.fillText(`SCORE: ${state.score.toLocaleString()}${getBubbleGameScoreUnit(opts.gameMode)}`, 10, 10);
				ctx.globalAlpha = 0.7;
				ctx.drawImage(logo, game.GAME_WIDTH * 0.55, 6, game.GAME_WIDTH * 0.45, game.GAME_WIDTH * 0.45 * (logo.height / logo.width));
				ctx.globalAlpha = 1;

				const blob = await new Promise<Blob | null>((resolve) => dcanvas.toBlob(resolve, 'image/png'));
				if (!blob) return null;
				const formData = new FormData();
				formData.append('file', blob);
				formData.append('name', `bubble-game-${Date.now()}.png`);
				formData.append('isSensitive', 'false');
				formData.append('i', $i.token);
				if (prefer.s.uploadFolder) {
					formData.append('folderId', prefer.s.uploadFolder);
				}
				const response = await window.fetch(apiUrl + '/drive/files/create', {
					method: 'POST',
					body: formData,
				});
				if (!response.ok) return null;
				return await response.json() as Misskey.entities.DriveFile;
			} catch {
				return null;
			} finally {
				dcanvas.remove();
			}
		},
	};
}

export function createGamesHostBridge(): PakkiGamesHostBridge {
	return {
		playAudioUrl: async (url, opts) => {
			await sound.playUrl(url, opts).catch(() => {});
		},
		createBubbleGameController,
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
				board: game.board.slice(),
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
				posToXy: (pos) => game.posToXy(pos),
				canPut: (color, pos) => game.canPut(color, pos),
				putStone: (pos) => {
					game.putStone(pos);
				},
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
		generateId: () => genId(),
	};
}
