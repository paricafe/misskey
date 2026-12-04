/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './tools.module.scss';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { pakkiStorage } from '@/core/storage.js';
import { Button, Icon, SectionCard } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

type UpgradeDef = {
	id: string;
	zh: string;
	en: string;
	ja: string;
	baseCost: number;
	cps: number;
};

type ClickerSave = {
	count: number;
	total: number;
	upgrades: Record<string, number>;
};

const UPGRADES: UpgradeDef[] = [
	{ id: 'cursor', zh: '自动光标', en: 'Auto Cursor', ja: 'オートカーソル', baseCost: 15, cps: 1 },
	{ id: 'cat', zh: '键盘猫', en: 'Keyboard Cat', ja: 'キーボードキャット', baseCost: 100, cps: 8 },
	{ id: 'node', zh: '联邦节点', en: 'Fediverse Node', ja: 'Fediverse ノード', baseCost: 600, cps: 36 },
	{ id: 'cluster', zh: 'ActivityPub 中继', en: 'ActivityPub Relay', ja: 'ActivityPub リレー', baseCost: 3200, cps: 180 },
];

const SAVE_KEY = 'miux:pakki:clicker';

function loadSave(): ClickerSave {
	return pakkiStorage.getItemAsJson<ClickerSave>(SAVE_KEY) ?? {
		count: 0,
		total: 0,
		upgrades: {},
	};
}

export function GamesHubView(): ReactElement {
	useEffect(() => {
		updateDocumentTitle(pk('小游戏', 'Games', 'ゲーム'));
	}, []);

	return (
		<PageWithHeader
			title={pk('小游戏', 'Games', 'ゲーム')}
			subtitle={pk('内置的 Misskey 互动小游戏', 'Built-in interactive Misskey mini-games', '組み込みの Misskey ミニゲーム集')}
		>
			<div className={s.page}>
				<div className={s.gamesGrid}>
					<div className={s.gameCard}>
						<div className={s.row}>
							<Icon name="device-gamepad-2" size={26} />
							<strong>{i18n.ts._reversi.reversi}</strong>
						</div>
						<p className={s.muted}>
							{pk(
								'畅玩经典 8×8 或特殊 Misskey 棋盘，支持本地挑战策略机器人或在线对弈。',
								'Play classic 8x8 or irregular Misskey boards locally against a tactical bot or challenge users online.',
								'定番の 8×8 盤面や変則 Misskey ボードで、ローカルの CPU やオンラインユーザーと対戦できます。',
							)}
						</p>
						<Button variant="primary" pill icon="player-play" onClick={() => navigateTo('/reversi')}>
							{pk('游玩黑白棋', 'Play Reversi', 'リバーシを遊ぶ')}
						</Button>
					</div>

					<div className={s.gameCard}>
						<div className={s.row}>
							<Icon name="sparkles" size={26} />
							<strong>{i18n.ts.bubbleGame}</strong>
						</div>
						<p className={s.muted}>
							{pk(
								'投放并合成相同的 Misskey 图标，体验实时物理效果、连击与全站排行榜。',
								'Drop and fuse matching Misskey monos with live physics, combos, and global server rankings.',
								'同じ Misskey モノを落として合体させ、物理演算・コンボ・サーバーランキングを楽しみましょう。',
							)}
						</p>
						<Button variant="primary" pill icon="player-play" onClick={() => navigateTo('/bubble-game')}>
							{pk('游玩泡泡游戏', 'Play Bubble Game', 'バブルゲームを遊ぶ')}
						</Button>
					</div>

					<div className={s.gameCard}>
						<div className={s.row}>
							<Icon name="bolt" size={26} />
							<strong>{pk('Misskey 点击器', 'Misskey Clicker', 'Misskey クリッカー')}</strong>
						</div>
						<p className={s.muted}>
							{pk(
								'轻松休闲的放置点击游戏，支持自动产出与升级存档。',
								'Relaxed incremental clicker with persistent auto-generators and upgrades.',
								'自動生産とアップグレードを保存できる、まったり放置クリッカーゲームです。',
							)}
						</p>
						<Button variant="tonal" pill icon="player-play" onClick={() => navigateTo('/clicker')}>
							{pk('打开点击器', 'Open Clicker', 'クリッカーを開く')}
						</Button>
					</div>
				</div>
			</div>
		</PageWithHeader>
	);
}

export function ClickerView(): ReactElement {
	const [save, setSave] = useState<ClickerSave>(loadSave);

	useEffect(() => {
		updateDocumentTitle(pk('Misskey 点击器', 'Misskey Clicker', 'Misskey クリッカー'));
	}, []);

	const totalCps = UPGRADES.reduce(
		(acc, item) => acc + item.cps * (save.upgrades[item.id] ?? 0),
		0,
	);

	useEffect(() => {
		pakkiStorage.setItemAsJson(SAVE_KEY, save);
	}, [save]);

	useEffect(() => {
		if (totalCps <= 0) return;
		const id = window.setInterval(() => {
			setSave((prev) => ({
				...prev,
				count: prev.count + totalCps / 5,
				total: prev.total + totalCps / 5,
			}));
		}, 200);
		return () => window.clearInterval(id);
	}, [totalCps]);

	function getCost(def: UpgradeDef): number {
		const owned = save.upgrades[def.id] ?? 0;
		return Math.round(def.baseCost * Math.pow(1.22, owned));
	}

	function buyUpgrade(def: UpgradeDef): void {
		const cost = getCost(def);
		if (save.count < cost) return;
		setSave((prev) => ({
			count: prev.count - cost,
			total: prev.total,
			upgrades: {
				...prev.upgrades,
				[def.id]: (prev.upgrades[def.id] ?? 0) + 1,
			},
		}));
	}

	function resetSave(): void {
		const blank = { count: 0, total: 0, upgrades: {} };
		setSave(blank);
		showToast(pk('已重置点击器进度。', 'Clicker progress reset.', 'クリッカーの進行状況をリセットしました。'), 'info');
	}

	return (
		<PageWithHeader
			title={pk('Misskey 点击器', 'Misskey Clicker', 'Misskey クリッカー')}
			subtitle={pk(`${totalCps.toLocaleString()} / 秒`, `${totalCps.toLocaleString()} / sec`, `${totalCps.toLocaleString()} / 秒`)}
		>
			<div className={s.page}>
				<div className={s.clickerStage}>
					<div style={{ fontSize: '2rem', fontWeight: 800 }}>
						{Math.floor(save.count).toLocaleString()} {i18n.ts.notes}
					</div>
					<div className={s.muted}>
						{pk(
							`每秒 ${totalCps.toLocaleString()} · 累计：${Math.floor(save.total).toLocaleString()}`,
							`${totalCps.toLocaleString()} CPS · Lifetime: ${Math.floor(save.total).toLocaleString()}`,
							`${totalCps.toLocaleString()} CPS · 累計: ${Math.floor(save.total).toLocaleString()}`,
						)}
					</div>
					<button
						type="button"
						className={s.clickerBigBtn}
						onClick={() => setSave((prev) => ({ ...prev, count: prev.count + 1, total: prev.total + 1 }))}
					>
						<Icon name="sparkles" size={44} />
					</button>
					<Button size="sm" variant="ghost" pill icon="refresh" onClick={resetSave}>
						{pk('重置存档', 'Reset Save', 'セーブをリセット')}
					</Button>
				</div>

				<SectionCard title={pk('升级项', 'Upgrades', 'アップグレード')} icon="bolt">
					<div className={s.gamesGrid}>
						{UPGRADES.map((up) => {
							const owned = save.upgrades[up.id] ?? 0;
							const cost = getCost(up);
							const affordable = save.count >= cost;
							return (
								<div key={up.id} className={s.card}>
									<div className={s.row} style={{ justifyContent: 'space-between' }}>
										<strong>{pk(up.zh, up.en, up.ja)}</strong>
										<span className={s.badge}>{pk(`已拥有：${owned}`, `Owned: ${owned}`, `所持: ${owned}`)}</span>
									</div>
									<div className={s.muted}>{pk(`每项 +${up.cps} 帖/秒`, `+${up.cps} notes/sec each`, `1つにつき +${up.cps} ノート/秒`)}</div>
									<Button
										variant={affordable ? 'primary' : 'default'}
										pill
										disabled={!affordable}
										onClick={() => buyUpgrade(up)}
									>
										{pk(`购买 (${cost.toLocaleString()})`, `Buy (${cost.toLocaleString()})`, `購入 (${cost.toLocaleString()})`)}
									</Button>
								</div>
							);
						})}
					</div>
				</SectionCard>
			</div>
		</PageWithHeader>
	);
}
