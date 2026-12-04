/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import s from './tools.module.scss';
import { showToast } from '@/core/overlay.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { pakkiStorage } from '@/core/storage.js';
import { Button, Icon, SectionCard } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

type UpgradeDef = {
	id: string;
	name: string;
	baseCost: number;
	cps: number;
};

type ClickerSave = {
	count: number;
	total: number;
	upgrades: Record<string, number>;
};

const UPGRADES: UpgradeDef[] = [
	{ id: 'cursor', name: 'Auto Cursor', baseCost: 15, cps: 1 },
	{ id: 'cat', name: 'Keyboard Cat', baseCost: 100, cps: 8 },
	{ id: 'node', name: 'Fediverse Node', baseCost: 600, cps: 36 },
	{ id: 'cluster', name: 'ActivityPub Relay', baseCost: 3200, cps: 180 },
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
		updateDocumentTitle('Games');
	}, []);

	return (
		<PageWithHeader title="Games" subtitle="Built-in interactive Misskey mini-games">
			<div className={s.page}>
				<div className={s.gamesGrid}>
					<div className={s.gameCard}>
						<div className={s.row}>
							<Icon name="device-gamepad-2" size={26} />
							<strong>Reversi</strong>
						</div>
						<p className={s.muted}>
							Play classic 8x8 or irregular Misskey boards locally against a tactical bot or challenge users online.
						</p>
						<Button variant="primary" pill icon="player-play" onClick={() => navigateTo('/reversi')}>
							Play Reversi
						</Button>
					</div>

					<div className={s.gameCard}>
						<div className={s.row}>
							<Icon name="sparkles" size={26} />
							<strong>Bubble Game</strong>
						</div>
						<p className={s.muted}>
							Drop and fuse matching Misskey monos with live physics, combos, and global server rankings.
						</p>
						<Button variant="primary" pill icon="player-play" onClick={() => navigateTo('/bubble-game')}>
							Play Bubble Game
						</Button>
					</div>

					<div className={s.gameCard}>
						<div className={s.row}>
							<Icon name="bolt" size={26} />
							<strong>Misskey Clicker</strong>
						</div>
						<p className={s.muted}>
							Relaxed incremental clicker with persistent auto-generators and upgrades.
						</p>
						<Button variant="tonal" pill icon="player-play" onClick={() => navigateTo('/clicker')}>
							Open Clicker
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
		updateDocumentTitle('Misskey Clicker');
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
		showToast('Clicker progress reset.', 'info');
	}

	return (
		<PageWithHeader title="Misskey Clicker" subtitle={`${totalCps.toLocaleString()} / sec`}>
			<div className={s.page}>
				<div className={s.clickerStage}>
					<div style={{ fontSize: '2rem', fontWeight: 800 }}>
						{Math.floor(save.count).toLocaleString()} Notes
					</div>
					<div className={s.muted}>
						{totalCps.toLocaleString()} CPS · Lifetime: {Math.floor(save.total).toLocaleString()}
					</div>
					<button
						type="button"
						className={s.clickerBigBtn}
						onClick={() => setSave((prev) => ({ ...prev, count: prev.count + 1, total: prev.total + 1 }))}
					>
						<Icon name="sparkles" size={44} />
					</button>
					<Button size="sm" variant="ghost" pill icon="refresh" onClick={resetSave}>
						Reset Save
					</Button>
				</div>

				<SectionCard title="Upgrades" icon="bolt">
					<div className={s.gamesGrid}>
						{UPGRADES.map((up) => {
							const owned = save.upgrades[up.id] ?? 0;
							const cost = getCost(up);
							const affordable = save.count >= cost;
							return (
								<div key={up.id} className={s.card}>
									<div className={s.row} style={{ justifyContent: 'space-between' }}>
										<strong>{up.name}</strong>
										<span className={s.badge}>Owned: {owned}</span>
									</div>
									<div className={s.muted}>+{up.cps} notes/sec each</div>
									<Button
										variant={affordable ? 'primary' : 'default'}
										pill
										disabled={!affordable}
										onClick={() => buyUpgrade(up)}
									>
										Buy ({cost.toLocaleString()})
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
