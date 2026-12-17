/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pakkiApiGet } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { formatPakkiNumber } from '../../core/locale-format.js';
import { copyPakkiClipboardText, pakkiI18n, renderPakkiTsxWithSlots } from '../../core/runtime.js';
import { pakkiConfirm } from '../../overlays/PakkiOverlayHost.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiRange } from '../../ui/PakkiRange.js';
import { PakkiSelect } from '../../ui/PakkiSelect.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { pakkiPlayPlusOneEffect } from '../shared/PakkiPlusOneEffect.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-games.module.scss';
import type {
	PakkiBubbleGameController,
	PakkiBubbleGameMode,
	PakkiBubbleGameState,
} from '../../core/types.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent } from 'react';

function getScoreUnit(mode: PakkiBubbleGameMode): string {
	if (mode === 'yen') return '円';
	if (mode === 'sweets') return 'kcal';
	return 'pt';
}

function PakkiBubbleGameStage({
	gameMode,
	mute,
	onBackToTitle,
}: {
	gameMode: PakkiBubbleGameMode;
	mute: boolean;
	onBackToTitle: () => void;
}) {
	const bridge = useOptionalPakkiBridge();
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const stageRef = useRef<HTMLDivElement | null>(null);
	const controllerRef = useRef<PakkiBubbleGameController | null>(null);
	const [state, setState] = useState<PakkiBubbleGameState | null>(null);
	const [showConfig, setShowConfig] = useState(false);
	const [loadFailed, setLoadFailed] = useState(false);
	const loadFactory = bridge?.actions.games?.loadBubbleGameFactory;

	useEffect(() => {
		const canvas = canvasRef.current;
		const stage = stageRef.current;
		if (!loadFactory || !canvas || !stage || loadFailed) return;

		let disposed = false;
		let unsubscribe: (() => void) | undefined;
		const start = async () => {
			const create = await loadFactory();
			if (disposed) return;
			const controller = create({
				gameMode,
				mute,
				onFusionEffect: ({ domX, domY, value }) => pakkiPlayPlusOneEffect(domX, domY, value),
			});
			controllerRef.current = controller;
			setState(controller.getState());
			unsubscribe = controller.subscribe(() => setState(controller.getState()));
			await controller.mount(canvas, stage);
		};
		void start().catch((error) => {
			if (disposed) return;
			console.error('[pakki] Failed to start bubble game', error);
			setState(null);
			setLoadFailed(true);
		});

		return () => {
			disposed = true;
			unsubscribe?.();
			controllerRef.current?.dispose();
			controllerRef.current = null;
		};
	}, [gameMode, mute, loadFactory, loadFailed]);

	if (loadFailed || !loadFactory) {
		return h(PakkiResult, { type: 'error' },
			h('div', { className: styles.buttonsCenter },
				loadFactory && h(PakkiButton, { primary: true, rounded: true, onClick: () => setLoadFailed(false) }, pakkiI18n.ts.retry),
				h(PakkiButton, { rounded: true, onClick: onBackToTitle }, pakkiI18n.ts.backToTitle),
			),
		);
	}

	const handlePointerMove = (ev: ReactMouseEvent<HTMLDivElement>) => {
		const stage = stageRef.current;
		const controller = controllerRef.current;
		if (!stage || !controller) return;
		const rect = stage.getBoundingClientRect();
		if (rect.width <= 0) return;
		const normX = (ev.clientX - rect.left) / rect.width;
		controller.setDropperNormalizedX(normX);
	};

	const handleTouchMove = (ev: ReactTouchEvent<HTMLDivElement>) => {
		const touch = ev.touches[0];
		const stage = stageRef.current;
		const controller = controllerRef.current;
		if (!touch || !stage || !controller) return;
		const rect = stage.getBoundingClientRect();
		if (rect.width <= 0) return;
		controller.setDropperNormalizedX((touch.clientX - rect.left) / rect.width);
	};

	const handleSurrender = async () => {
		const controller = controllerRef.current;
		if (!controller) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.areYouSure,
		});
		if (canceled) return;
		controller.surrender();
	};

	const handleShare = async () => {
		const controller = controllerRef.current;
		if (!controller || !state) return;
		const file = await controller.captureShareFile();
		await bridge?.actions.openCompose({
			initialText: `#BubbleGame (${gameMode})\nSCORE: ${formatPakkiNumber(state.score)}${getScoreUnit(gameMode)}`,
			...(file ? { initialFiles: [file] } : {}),
			instant: true,
		});
	};

	const handleCopyReplay = () => {
		const controller = controllerRef.current;
		if (!controller) return;
		copyPakkiClipboardText(controller.exportReplayJson());
	};

	const unit = getScoreUnit(gameMode);
	const progressPct = state && state.endedAtFrame > 0
		? Math.min(100, (state.currentFrame / state.endedAtFrame) * 100)
		: 0;

	return h('div', { className: styles.stack, 'data-pakki-page': 'bubble-game-stage' },
		h('div', { className: styles.panel },
			h('div', { className: styles.bubbleTopHud },
				h('div', { className: styles.stockGroup },
					state?.currentPick && h('span', { className: styles.stockChip },
						h('span', null, `${pakkiI18n.ts._pakki.bubbleGameNext}:`),
						state.currentPick.mono.imgUrl && h('img', {
							src: state.currentPick.mono.imgUrl,
							alt: '',
							className: styles.stockThumb,
						}),
					),
					state?.holdingStock && h('span', { className: styles.stockChip },
						h('span', null, pakkiI18n.ts._bubbleGame.hold, ':'),
						state.holdingStock.mono.imgUrl && h('img', {
							src: state.holdingStock.mono.imgUrl,
							alt: '',
							className: styles.stockThumb,
						}),
					),
				),
				h('div', { className: styles.buttonsRow },
					h(PakkiButton, {
						small: true,
						disabled: !state?.dropReady || state?.isGameOver || state?.replaying,
						onClick: () => controllerRef.current?.hold(),
					}, pakkiI18n.ts._bubbleGame.hold),
					h(PakkiButton, {
						small: true,
						iconOnly: true,
						ariaLabel: pakkiI18n.ts.settings,
						onClick: () => setShowConfig((prev) => !prev),
					}, h('i', { className: 'ti ti-settings', 'aria-hidden': true })),
					state && !state.isGameOver && !state.replaying && h(PakkiButton, {
						small: true,
						danger: true,
						onClick: () => { void handleSurrender(); },
					}, pakkiI18n.ts.surrender),
				),
			),
			h('div', {
				ref: stageRef,
				className: styles.canvasStage,
				onMouseMove: handlePointerMove,
				onTouchMove: handleTouchMove,
				onClick: (ev: ReactMouseEvent<HTMLDivElement>) => controllerRef.current?.dropAtClientX(ev.clientX),
			},
			h('canvas', {
				ref: canvasRef,
				width: state?.gameWidth ?? 480,
				height: state?.gameHeight ?? 640,
				className: styles.canvasEl,
			}),
			!state?.loaded && h(PakkiLoading, { style: { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' } }),
			state?.replaying && h('div', { className: styles.replayBadge },
				h('i', { className: 'ti ti-player-play', 'aria-hidden': true }), ' ', pakkiI18n.ts.replaying,
			),
			state?.isGameOver && !state.replaying && h('div', { className: styles.gameOverOverlay },
				h('img', {
					src: '/client-assets/drop-and-fusion/gameover.png',
					alt: pakkiI18n.ts._pakki.gameOver,
					className: styles.gameOverImg,
				}),
				h('div', null, `${pakkiI18n.ts._bubbleGame._score.score}: ${formatPakkiNumber(state.score)}${unit}`),
				h('div', null, `${pakkiI18n.ts._bubbleGame._score.maxChain}: ${formatPakkiNumber(state.maxCombo)}`),
				gameMode === 'yen' && h('div', null,
					pakkiI18n.ts._bubbleGame._score.scoreYen, ': ',
					renderPakkiTsxWithSlots(
						pakkiI18n.tsx._bubbleGame._score.yen({ yen: '__YEN__' }),
						{ __YEN__: h('b', null, formatPakkiNumber(state.yenTotal ?? state.score)) },
					),
				),
				gameMode === 'sweets' && h('div', null,
					renderPakkiTsxWithSlots(
						pakkiI18n.tsx._bubbleGame._score.scoreSweets({ onigiriQtyWithUnit: '__QTY__' }),
						{
							__QTY__: renderPakkiTsxWithSlots(
								pakkiI18n.tsx._bubbleGame._score.estimatedQty({ qty: '__N__' }),
								{ __N__: h('b', null, Math.round((state.score / 130) * 10) / 10) },
							),
						},
					),
				),
				h('div', { className: styles.buttonsCenter },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						onClick: () => controllerRef.current?.restart(),
					}, pakkiI18n.ts.gameRetry),
				),
			),
			),
			state?.replaying && h('div', { className: styles.smallStack },
				h('div', { className: styles.replayProgressTrack },
					h('div', { className: styles.replayProgressBar, style: { width: `${progressPct}%` } }),
				),
				h('div', { className: styles.buttonsCenter },
					h(PakkiButton, {
						onClick: () => controllerRef.current?.endReplay(),
					}, h('i', { className: 'ti ti-player-stop', 'aria-hidden': true }), ' ', pakkiI18n.ts.endReplay),
					h(PakkiButton, {
						primary: state.replayPlaybackRate === 4,
						onClick: () => controllerRef.current?.setReplayPlaybackRate(state.replayPlaybackRate === 4 ? 1 : 4),
					}, 'x4'),
					h(PakkiButton, {
						primary: state.replayPlaybackRate === 16,
						onClick: () => controllerRef.current?.setReplayPlaybackRate(state.replayPlaybackRate === 16 ? 1 : 16),
					}, 'x16'),
				),
			),
			state?.isGameOver && h('div', { className: styles.buttonsCenter },
				h(PakkiButton, { primary: true, rounded: true, onClick: onBackToTitle }, pakkiI18n.ts.backToTitle),
				h(PakkiButton, { primary: true, rounded: true, onClick: () => controllerRef.current?.startReplay() }, pakkiI18n.ts.showReplay),
				h(PakkiButton, { primary: true, rounded: true, onClick: () => { void handleShare(); } }, pakkiI18n.ts.share),
				h(PakkiButton, { rounded: true, onClick: handleCopyReplay }, pakkiI18n.ts.copyReplayData),
			),
			state && h('div', { className: styles.buttonsRow },
				h('span', null, `${pakkiI18n.ts._bubbleGame._score.score}: `, h('b', null, `${formatPakkiNumber(state.score)}${unit}`)),
				h('span', null, `${pakkiI18n.ts._bubbleGame._score.highScore}: `, h('b', null, state.highScore != null ? `${formatPakkiNumber(state.highScore)}${unit}` : '-')),
			),
			state && state.recipe.length > 0 && h('div', { className: styles.recipeStrip },
				state.recipe.map((mono, idx) => h('img', {
					key: `${mono.id}-${idx}`,
					src: mono.imgUrl,
					alt: mono.id,
					className: styles.recipeImg,
				})),
			),
			showConfig && state && h('div', { className: styles.smallStack },
				h(PakkiRange, {
					value: state.bgmVolume,
					min: 0,
					max: 1,
					step: 0.01,
					continuousUpdate: true,
					label: pakkiI18n.ts.volume,
					textConverter: (v) => `${Math.floor(v * 100)}%`,
					onChange: (v) => controllerRef.current?.setBgmVolume(v, false),
					onDragEnd: (v) => controllerRef.current?.setBgmVolume(v, true),
				}),
				h(PakkiRange, {
					value: state.sfxVolume,
					min: 0,
					max: 1,
					step: 0.01,
					continuousUpdate: true,
					label: pakkiI18n.ts.sfx,
					textConverter: (v) => `${Math.floor(v * 100)}%`,
					onChange: (v) => controllerRef.current?.setSfxVolume(v, false),
					onDragEnd: (v) => controllerRef.current?.setSfxVolume(v, true),
				}),
			),
		),
	);
}

export function PakkiBubbleGamePage() {
	const [gameMode, setGameMode] = useState<PakkiBubbleGameMode>('normal');
	const [mute, setMute] = useState(false);
	const [started, setStarted] = useState(false);
	const [ranking, setRanking] = useState<Misskey.entities.BubbleGameRankingResponse | null>(null);
	const [rankingError, setRankingError] = useState(false);

	const loadRanking = useCallback(async (mode: PakkiBubbleGameMode) => {
		setRanking(null);
		setRankingError(false);
		try {
			const res = await pakkiApiGet<Misskey.entities.BubbleGameRankingResponse>('bubble-game/ranking', {
				gameMode: mode,
			});
			setRanking(res);
		} catch {
			setRankingError(true);
		}
	}, []);

	useEffect(() => {
		if (!started) {
			void loadRanking(gameMode);
		}
	}, [gameMode, loadRanking, started]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.bubbleGame,
		icon: 'ti ti-circles',
	}), []);
	usePakkiPageMetadata(metadata);

	const unit = getScoreUnit(gameMode);

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.narrowSpacer, 'data-pakki-page': 'bubble-game' },
			started
				? h(PakkiBubbleGameStage, {
					gameMode,
					mute,
					onBackToTitle: () => setStarted(false),
				})
				: h('div', { className: styles.stack },
					h('div', { className: styles.panel },
						h(PakkiSelect, {
							value: gameMode,
							onChange: (next) => {
								if (
									next === 'normal'
									|| next === 'square'
									|| next === 'yen'
									|| next === 'sweets'
									|| next === 'space'
								) {
									setGameMode(next);
								}
							},
							items: [
								{ value: 'normal', label: pakkiI18n.ts._pakki.bubbleModeNormal },
								{ value: 'square', label: pakkiI18n.ts._pakki.bubbleModeSquare },
								{ value: 'yen', label: pakkiI18n.ts._pakki.bubbleModeYen },
								{ value: 'sweets', label: pakkiI18n.ts._pakki.bubbleModeSweets },
							],
						}),
						h(PakkiSwitch, {
							checked: mute,
							onChange: setMute,
						}, pakkiI18n.ts.mute),
						h(PakkiButton, {
							primary: true,
							large: true,
							rounded: true,
							onClick: () => setStarted(true),
						}, pakkiI18n.ts.start),
						h('div', { style: { fontSize: '0.84rem', opacity: 0.72 } }, pakkiI18n.ts.soundWillBePlayed),
					),
					h('div', { className: styles.panel },
						h('div', null,
							h('b', null, pakkiI18n.tsx.lastNDays({ n: 7 }), ' ', pakkiI18n.ts.ranking),
							` (${gameMode.toUpperCase()})`,
						),
						rankingError
							? h('div', null, pakkiI18n.ts.cannotLoad)
							: ranking == null
								? h('div', null, pakkiI18n.ts.loading)
								: h('div', { className: styles.smallStack },
									ranking.map((r) => h('div', { key: r.id, className: styles.rankingRecord },
										r.user && h(PakkiAvatar, {
											user: r.user,
											link: true,
											className: styles.rankingAvatar,
										}),
										r.user && h(PakkiUserName, { user: r.user }),
										h('b', { style: { marginLeft: 'auto' } }, `${formatPakkiNumber(r.score)} ${unit}`),
									)),
								),
					),
					h(PakkiFolder, { defaultOpen: true, label: pakkiI18n.ts._bubbleGame.howToPlay },
						h('ol', { style: { margin: 0, paddingLeft: '20px', lineHeight: 1.6 } },
							h('li', null, pakkiI18n.ts._bubbleGame._howToPlay.section1),
							h('li', null, pakkiI18n.ts._bubbleGame._howToPlay.section2),
							h('li', null, pakkiI18n.ts._bubbleGame._howToPlay.section3),
						),
					),
				),
		),
	);
}
