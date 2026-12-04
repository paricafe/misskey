/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { DropAndFusionGame } from 'misskey-bubble-game';
import { renderBubbleWorld } from './bubble-renderer.js';
import s from './tools.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiApiGet } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, SectionCard, Select, Spinner } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

type BubbleGameMode = ConstructorParameters<typeof DropAndFusionGame>[0]['gameMode'];

const CANVAS_W = 450;
const CANVAS_H = 600;

type RankingRow = {
	user: Misskey.entities.UserLite;
	score: number;
};

export function BubbleGameView(): ReactElement {
	const { account } = useSession();
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const gameRef = useRef<DropAndFusionGame | null>(null);
	const seedRef = useRef('');
	const pointerXRef = useRef(CANVAS_W / 2);
	const gameOverRef = useRef(false);

	const [gameMode, setGameMode] = useState<BubbleGameMode>('normal');
	const [score, setScore] = useState(0);
	const [combo, setCombo] = useState(0);
	const [isGameOver, setIsGameOver] = useState(false);
	const [ranking, setRanking] = useState<RankingRow[]>([]);
	const [loadingRank, setLoadingRank] = useState(true);
	const [submittedScore, setSubmittedScore] = useState(false);

	async function loadRanking(mode: BubbleGameMode): Promise<void> {
		setLoadingRank(true);
		try {
			const rows = await pakkiApiGet<RankingRow[]>('bubble-game/ranking', { gameMode: mode });
			setRanking(rows);
		} catch {
			setRanking([]);
		} finally {
			setLoadingRank(false);
		}
	}

	function startNewGame(mode: BubbleGameMode): void {
		gameRef.current?.dispose();
		const seed = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		seedRef.current = seed;
		gameOverRef.current = false;
		const game = new DropAndFusionGame({
			seed,
			gameMode: mode,
		});
		game.on('changeScore', (nextScore) => setScore(nextScore));
		game.on('changeCombo', (nextCombo) => setCombo(nextCombo));
		game.on('gameOver', () => {
			gameOverRef.current = true;
			setIsGameOver(true);
		});
		game.start();
		gameRef.current = game;
		setScore(0);
		setCombo(0);
		setIsGameOver(false);
		setSubmittedScore(false);
	}

	useEffect(() => {
		updateDocumentTitle(i18n.ts.bubbleGame);
		startNewGame(gameMode);
		void loadRanking(gameMode);
		return () => {
			gameRef.current?.dispose();
			gameRef.current = null;
		};
	}, [gameMode]);

	useEffect(() => {
		let rafId = 0;
		const loop = (): void => {
			const game = gameRef.current;
			const ctx = canvasRef.current?.getContext('2d');
			if (game && ctx) {
				game.tick();
				renderBubbleWorld(ctx, game, gameOverRef.current, pointerXRef.current, game.GAME_WIDTH, game.GAME_HEIGHT);
			}
			rafId = window.requestAnimationFrame(loop);
		};
		rafId = window.requestAnimationFrame(loop);
		return () => window.cancelAnimationFrame(rafId);
	}, []);

	function dropAtClientX(clientX: number): void {
		const canvas = canvasRef.current;
		const game = gameRef.current;
		if (!canvas || !game || gameOverRef.current) return;
		const rect = canvas.getBoundingClientRect();
		const margin = game.PLAYAREA_MARGIN;
		const x = Math.max(margin, Math.min(game.GAME_WIDTH - margin, ((clientX - rect.left) / rect.width) * game.GAME_WIDTH));
		pointerXRef.current = x;
		game.drop(x);
	}

	async function registerScore(): Promise<void> {
		const game = gameRef.current;
		if (!account || !game || submittedScore) return;
		try {
			await pakkiApi('bubble-game/register', {
				seed: seedRef.current || 'pakki',
				score,
				gameMode,
				gameVersion: game.GAME_VERSION,
				logs: DropAndFusionGame.serializeLogs(game.getLogs()),
			});
			setSubmittedScore(true);
			showToast(pk('分数已提交到排行榜！', 'Score submitted to leaderboard!', 'スコアをランキングに送信しました！'), 'success');
			await loadRanking(gameMode);
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('分数提交失败。', 'Score submit failed.', 'スコアの送信に失敗しました。'), 'error');
		}
	}

	return (
		<PageWithHeader title={i18n.ts.bubbleGame} subtitle={`${i18n.ts._bubbleGame._score.score}: ${score.toLocaleString()}`}>
			<div className={s.page}>
				<div className={s.row}>
					<Select<BubbleGameMode>
						value={gameMode}
						onChange={setGameMode}
						options={[
							{ value: 'normal', label: i18n.ts.normal },
							{ value: 'square', label: pk('方形', 'Square', 'スクエア') },
							{ value: 'yen', label: pk('日元硬币', 'Yen', '硬貨') },
							{ value: 'sweets', label: pk('甜点', 'Sweets', 'スイーツ') },
							{ value: 'space', label: pk('宇宙', 'Space', '宇宙') },
						]}
					/>
					<Button variant="tonal" pill icon="arrows-exchange" onClick={() => gameRef.current?.hold()}>
						{i18n.ts._bubbleGame.hold}
					</Button>
					<Button variant="default" pill icon="refresh" onClick={() => startNewGame(gameMode)}>
						{pk('重新开始', 'Restart', 'リスタート')}
					</Button>
					<span className={s.badge}>{i18n.ts._bubbleGame._score.score}: {score.toLocaleString()}</span>
					{combo > 1 ? <span className={s.badge}>{pk(`${combo} 连击`, `Combo x${combo}`, `${combo} コンボ`)}</span> : null}
				</div>

				<div className={s.split}>
					<div className={s.stack}>
						<div className={s.bubbleCanvasWrap}>
							<canvas
								ref={canvasRef}
								width={CANVAS_W}
								height={CANVAS_H}
								className={s.bubbleCanvas}
								onPointerMove={(ev) => {
									const rect = ev.currentTarget.getBoundingClientRect();
									pointerXRef.current = Math.max(25, Math.min(CANVAS_W - 25, ((ev.clientX - rect.left) / rect.width) * CANVAS_W));
								}}
								onClick={(ev) => dropAtClientX(ev.clientX)}
							/>
						</div>
						{isGameOver ? (
							<div className={s.card}>
								<strong>
									{pk(
										`游戏结束！最终得分：${score.toLocaleString()}`,
										`Game Over! Final Score: ${score.toLocaleString()}`,
										`ゲームオーバー！最終スコア: ${score.toLocaleString()}`,
									)}
								</strong>
								<div className={s.row}>
									<Button variant="primary" pill icon="refresh" onClick={() => startNewGame(gameMode)}>
										{pk('再来一局', 'Play Again', 'もう一度遊ぶ')}
									</Button>
									{account && !submittedScore ? (
										<Button variant="tonal" pill icon="upload" onClick={() => { void registerScore(); }}>
											{pk('提交分数', 'Submit Score', 'スコアを送信')}
										</Button>
									) : null}
								</div>
							</div>
						) : null}
					</div>

					<SectionCard title={i18n.ts.ranking} icon="trophy">
						{loadingRank ? (
							<Spinner />
						) : ranking.length === 0 ? (
							<div className={s.muted}>{pk('暂无排行榜记录。', 'No leaderboard scores recorded yet.', 'ランキングの記録はまだありません。')}</div>
						) : (
							<div className={s.stack}>
								{ranking.slice(0, 20).map((entry, idx) => (
									<div key={`${entry.user.id}-${idx}`} className={s.row} style={{ justifyContent: 'space-between' }}>
										<div className={s.row}>
											<strong>#{idx + 1}</strong>
											<Avatar user={entry.user} className={s.miniAvatar} />
											<span>@{entry.user.username}</span>
										</div>
										<strong>{entry.score.toLocaleString()}</strong>
									</div>
								))}
							</div>
						)}
					</SectionCard>
				</div>
			</div>
		</PageWithHeader>
	);
}
