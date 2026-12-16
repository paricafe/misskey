/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { PariDashAudio } from './audio.js';
import {
	CAT_CAR_THEMES,
	PariDashScene3D,
	PLAYER_MAX_X,
	PLAYER_MIN_X,
} from './scene-3d.js';
import {
	getWorldFogAmount,
	getWorldPickupsInView,
	getWorldVehiclesInView,
	pickSafeStartLaneX,
	TRAFFIC_FLOW_SPEED,
} from './world-gen.js';
import type { PeerRenderInfo } from './scene-3d.js';
import type {
	PariDashChannelAdapter,
	PariDashHandle,
	PariDashMountOptions,
	PariDashRankingResponse,
	PariDashRankingScope,
	PariDashSubmitResponse,
} from './types.js';

type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';
type ControlMode = 'split' | 'buttons';

type TrackedPeer = {
	playerId: string;
	name: string;
	targetX: number;
	visX: number;
	vx: number;
	targetTrackPos: number;
	visTrackPos: number;
	speed: number;
	themeId: number;
	nitro: boolean;
	playing: boolean;
	lastSeenAt: number;
	rammedElapsed: number;
	ramDirX: number;
	rearSparkCooldown: number;
};

const STORAGE_PREFIX = 'pari-dash:';
const NITRO_DURATION_SEC = 3.0;
const NITRO_SPEED_MULT = 1.55;

function readPref<T>(key: string, fallback: T): T {
	try {
		const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
		return raw == null ? fallback : (JSON.parse(raw) as T);
	} catch {
		return fallback;
	}
}

function writePref(key: string, val: unknown): void {
	try {
		window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(val));
	} catch {
		// Ignore storage quota errors
	}
}

function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatResetCountdown(iso: string): string {
	const ms = Date.parse(iso) - Date.now();
	if (!Number.isFinite(ms) || ms <= 0) return '即将重置';
	const totalHours = Math.floor(ms / 3_600_000);
	const days = Math.floor(totalHours / 24);
	const hours = totalHours % 24;
	if (days > 0) return `${days} 天 ${hours} 小时后重置`;
	const mins = Math.max(1, Math.floor((ms % 3_600_000) / 60_000));
	return `${hours} 小时 ${mins} 分后重置`;
}

function pickRandomThemeId(excludeId: number): number {
	const total = CAT_CAR_THEMES.length;
	if (total <= 1) return 0;
	let next = Math.floor(Math.random() * total);
	if (next === excludeId) next = (next + 1 + Math.floor(Math.random() * (total - 1))) % total;
	return next;
}

export function mountPariDashStage(mountEl: HTMLElement, options: PariDashMountOptions): PariDashHandle {
	const root = window.document.createElement('div');
	root.className = 'pari-dash-root';
	root.innerHTML = `
		<canvas class="pari-dash-canvas" data-pd-canvas></canvas>
		<div class="pari-dash-fog-veil" data-pd-fog-veil></div>
		<div class="pari-dash-split-feedback" aria-hidden="true">
			<div class="pari-dash-split-half pari-dash-split-half--left" data-pd-split-left></div>
			<div class="pari-dash-split-half pari-dash-split-half--right" data-pd-split-right></div>
		</div>
		<div class="pari-dash-edge-layer" data-pd-edge-layer aria-hidden="true"></div>

		<div class="pari-dash-hud">
			<div class="pari-dash-hud-left">
				${options.onExit ? '<button type="button" class="pari-dash-pill-btn" data-pd-exit>← 返回</button>' : ''}
				<button type="button" class="pari-dash-pill-btn" data-pd-open-rank>🏆 榜单</button>
				<div class="pari-dash-online-pill" data-pd-online hidden>
					<span class="pari-dash-online-dot"></span>
					<span data-pd-online-text>在线联机中</span>
					<span class="pari-dash-ping" data-pd-ping hidden></span>
				</div>
			</div>
			<div class="pari-dash-hud-right">
				<button type="button" class="pari-dash-pill-btn pari-dash-pill-btn--icon" data-pd-pause aria-label="暂停" hidden>⏸</button>
				<button type="button" class="pari-dash-pill-btn pari-dash-pill-btn--icon" data-pd-settings aria-label="设置">⚙</button>
			</div>
		</div>

		<div class="pari-dash-score-box" data-pd-score-box hidden>
			<div class="pari-dash-dist"><span data-pd-dist>0</span><span class="pari-dash-dist-unit">m</span></div>
			<div class="pari-dash-sub-metrics">
				<span data-pd-kmh>122 km/h</span>
				<span>✦ 擦车 <b data-pd-nm>0</b></span>
			</div>
			<div class="pari-dash-nitro-pill" data-pd-nitro-pill hidden>⚡ 氮气无敌加速 <span data-pd-nitro-sec>3.0</span>s</div>
		</div>

		<div class="pari-dash-callout" data-pd-callout></div>

		<div class="pari-dash-tap-zones" data-pd-tap-zones>
			<button type="button" class="pari-dash-tap-pad" data-pd-left aria-label="向左变道">◀</button>
			<button type="button" class="pari-dash-tap-pad" data-pd-right aria-label="向右变道">▶</button>
		</div>

		<div class="pari-dash-hint-foot" data-pd-hint>点按屏幕左侧向左、右侧向右平移 · 抢氮气 3s 无敌撞飞</div>

		<!-- Title / Gameover / Pause Overlay -->
		<div class="pari-dash-overlay" data-pd-main-overlay>
			<div class="pari-dash-card" data-pd-main-card></div>
		</div>

		<!-- Ranking Modal -->
		<div class="pari-dash-overlay" data-pd-rank-overlay hidden>
			<div class="pari-dash-card">
				<div class="pari-dash-badge">✦ Pari Dash · 全站榜单</div>
				<div class="pari-dash-tabs" role="tablist">
					<button type="button" class="pari-dash-tab active" data-pd-scope="weekly">本周榜</button>
					<button type="button" class="pari-dash-tab" data-pd-scope="all">全期总榜</button>
				</div>
				<div class="pari-dash-rank-meta" data-pd-rank-meta></div>
				<ol class="pari-dash-rank-list" data-pd-rank-list></ol>
				<button type="button" class="pari-dash-btn-secondary" data-pd-close-rank>关闭</button>
			</div>
		</div>

		<!-- Settings Modal -->
		<div class="pari-dash-overlay" data-pd-settings-overlay hidden>
			<div class="pari-dash-card">
				<div class="pari-dash-badge">⚙ 游戏设置</div>
				<div class="pari-dash-setting-row">
					<span>手机操控方式</span>
					<div class="pari-dash-toggle-group">
						<button type="button" class="pari-dash-toggle-opt" data-pd-ctrl="split">左右分屏</button>
						<button type="button" class="pari-dash-toggle-opt" data-pd-ctrl="buttons">底部按键</button>
					</div>
				</div>
				<div class="pari-dash-setting-row">
					<span>音效与震动</span>
					<div class="pari-dash-toggle-group">
						<button type="button" class="pari-dash-toggle-opt" data-pd-sfx="1">开启</button>
						<button type="button" class="pari-dash-toggle-opt" data-pd-sfx="0">关闭</button>
					</div>
				</div>
				<div class="pari-dash-setting-row">
					<span>电子 BGM</span>
					<div class="pari-dash-toggle-group">
						<button type="button" class="pari-dash-toggle-opt" data-pd-bgm="1">开启</button>
						<button type="button" class="pari-dash-toggle-opt" data-pd-bgm="0">关闭</button>
					</div>
				</div>
				<button type="button" class="pari-dash-btn-secondary" data-pd-close-settings>完成</button>
			</div>
		</div>

		<div class="pari-dash-toast" role="status" aria-live="polite" data-pd-toast></div>
	`;
	mountEl.appendChild(root);

	const q = <T extends Element>(sel: string): T => root.querySelector(sel) as T;
	const canvas = q<HTMLCanvasElement>('[data-pd-canvas]');
	const fogVeil = q<HTMLElement>('[data-pd-fog-veil]');
	const splitLeftEl = q<HTMLElement>('[data-pd-split-left]');
	const splitRightEl = q<HTMLElement>('[data-pd-split-right]');
	const edgeLayer = q<HTMLElement>('[data-pd-edge-layer]');
	const onlinePill = q<HTMLElement>('[data-pd-online]');
	const onlineText = q<HTMLElement>('[data-pd-online-text]');
	const pingEl = q<HTMLElement>('[data-pd-ping]');
	const scoreBox = q<HTMLElement>('[data-pd-score-box]');
	const distEl = q<HTMLElement>('[data-pd-dist]');
	const kmhEl = q<HTMLElement>('[data-pd-kmh]');
	const nmEl = q<HTMLElement>('[data-pd-nm]');
	const nitroPill = q<HTMLElement>('[data-pd-nitro-pill]');
	const nitroSecEl = q<HTMLElement>('[data-pd-nitro-sec]');
	const calloutEl = q<HTMLElement>('[data-pd-callout]');
	const hintEl = q<HTMLElement>('[data-pd-hint]');
	const pauseBtn = q<HTMLButtonElement>('[data-pd-pause]');
	const tapZones = q<HTMLElement>('[data-pd-tap-zones]');
	const mainOverlay = q<HTMLElement>('[data-pd-main-overlay]');
	const mainCard = q<HTMLElement>('[data-pd-main-card]');
	const rankOverlay = q<HTMLElement>('[data-pd-rank-overlay]');
	const rankMeta = q<HTMLElement>('[data-pd-rank-meta]');
	const rankList = q<HTMLElement>('[data-pd-rank-list]');
	const settingsOverlay = q<HTMLElement>('[data-pd-settings-overlay]');
	const toastEl = q<HTMLElement>('[data-pd-toast]');

	const audio = new PariDashAudio();
	audio.sfxEnabled = readPref<boolean>('sfx', true);
	audio.bgmEnabled = readPref<boolean>('bgm', true);
	const savedCtrl = readPref<string>('ctrl', 'split');
	let controlMode: ControlMode = savedCtrl === 'buttons' ? 'buttons' : 'split';
	let localBest = readPref<number>('localBest', 0);

	const scene3d = new PariDashScene3D(canvas);
	let currentThemeId = pickRandomThemeId(-1);
	let currentTheme = scene3d.setPlayerTheme(currentThemeId);

	let phase: GamePhase = 'title';
	let playerX = 0;
	let targetX = 0;
	let playerVx = 0;
	let playerSpeed = 34;
	let maxSpeedKmh = 122;
	let distance = 0;
	let trackPos = 0;
	let bonusDistance = 0;
	let nearMisses = 0;
	let nearMissCombo = 0;
	let nearMissComboTimer = 0;
	let nextMilestone = 500;
	let runElapsedSec = 0;
	let crashElapsed = 0;
	let crashBanner = '☕ 拿铁洒了一地！';
	let crashedPeerSummary: string | null = null;

	// Synchronized deterministic highway world state
	let serverTimeOffsetMs = 0;
	let worldSeed = Math.floor(Date.now() / 86_400_000);
	const claimedPickups = new Set<number>();
	const rammedCarKeys = new Set<string>();
	let lastFogBlockIdx = -999999;

	// Nitro 3s invincible boost
	let nitroTimer = 0;
	let nitroGraceTimer = 0;

	const getWorldSec = (): number => (Date.now() + serverTimeOffsetMs) / 1000 - worldSeed * 86_400;

	const syncGamePlayingAttr = () => {
		if (phase === 'playing') {
			window.document.body.dataset.gamePlaying = '1';
		} else {
			delete window.document.body.dataset.gamePlaying;
		}
	};

	// Multiplayer realtime channel state
	let channel: PariDashChannelAdapter | null = null;
	let myPlayerId: string | null = null;
	const peers = new Map<string, TrackedPeer>();
	const edgeNodes = new Map<string, { el: HTMLElement; labelEl: HTMLElement }>();
	let lastNetSendAt = 0;
	let pingMs: number | null = null;
	let pingTimer = 0;

	let runToken: string | null = null;
	let runStartPromise: Promise<void> | null = null;
	let lastSubmit: PariDashSubmitResponse | null = null;
	let submitting = false;
	let sharing = false;
	let activeScope: PariDashRankingScope = 'weekly';

	const keyState = { left: false, right: false };
	const padState = { left: false, right: false };
	const splitPointers = new Map<number, -1 | 1>();
	const splitPointerOrder: number[] = [];

	const getSplitTouchDir = (): -1 | 0 | 1 => {
		for (let i = splitPointerOrder.length - 1; i >= 0; i--) {
			const dir = splitPointers.get(splitPointerOrder[i]!);
			if (dir) return dir;
		}
		return 0;
	};

	const clearSplitPointers = () => {
		splitPointers.clear();
		splitPointerOrder.length = 0;
		splitLeftEl.classList.remove('active');
		splitRightEl.classList.remove('active');
	};

	let toastTimer = 0;
	let calloutTimer = 0;

	const showToast = (msg: string) => {
		toastEl.textContent = msg;
		toastEl.classList.add('show');
		window.clearTimeout(toastTimer);
		toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2600);
	};

	const showCallout = (msg: string) => {
		calloutEl.textContent = msg;
		calloutEl.classList.add('show');
		window.clearTimeout(calloutTimer);
		calloutTimer = window.setTimeout(() => calloutEl.classList.remove('show'), 950);
	};

	const vibrate = (pattern: number | number[]) => {
		if (!audio.sfxEnabled) return;
		try {
			window.navigator.vibrate?.(pattern);
		} catch {
			// Ignore unsupported devices
		}
	};

	const getLivePeerCount = (): number => {
		let livePeers = 0;
		for (const p of peers.values()) {
			if (p.playing && p.rammedElapsed === 0) livePeers++;
		}
		return livePeers;
	};

	const syncTitleLiveNote = (livePeers: number) => {
		const noteEl = mainCard.querySelector<HTMLElement>('[data-pd-title-live]');
		if (!noteEl) return;
		if (livePeers > 0) {
			noteEl.hidden = false;
			noteEl.innerHTML = `<span class="pari-dash-live-dot"></span><span>已有 ${livePeers} 人在地图中</span>`;
		} else {
			noteEl.hidden = true;
			noteEl.textContent = '';
		}
	};

	const updateOnlineBadge = () => {
		const livePeers = getLivePeerCount();
		const total = livePeers + (phase === 'playing' ? 1 : 0);
		if (channel && (total > 0 || myPlayerId != null)) {
			onlinePill.hidden = false;
			onlineText.textContent = livePeers > 0 ? `${Math.max(livePeers, total)} 人同跑` : '在线联机中';
			if (pingMs != null) {
				pingEl.hidden = false;
				pingEl.textContent = `${pingMs}ms`;
				pingEl.classList.toggle('pari-dash-ping--warn', pingMs >= 80 && pingMs < 160);
				pingEl.classList.toggle('pari-dash-ping--bad', pingMs >= 160);
			} else {
				pingEl.hidden = true;
			}
		} else {
			onlinePill.hidden = true;
		}
		syncTitleLiveNote(livePeers);
	};

	const clearEdgeIndicators = () => {
		for (const node of edgeNodes.values()) node.el.remove();
		edgeNodes.clear();
	};

	const updateOffscreenEdgeIndicators = () => {
		if (phase !== 'playing') {
			if (edgeNodes.size > 0) clearEdgeIndicators();
			return;
		}
		// Pick up to 6 closest off-screen playing peers
		const offscreen: {
			peer: TrackedPeer;
			edge: 'top' | 'bottom' | 'left' | 'right';
			leftPct: number;
			topPct: number;
			distM: number;
		}[] = [];

		for (const peer of peers.values()) {
			if (!peer.playing || peer.rammedElapsed > 0) continue;
			const relZ = trackPos - peer.visTrackPos;
			const proj = scene3d.projectPoint(peer.visX, 1.0, relZ);
			const lanePct = Math.max(14, Math.min(86, 50 + (peer.visX / PLAYER_MAX_X) * 34));
			const distM = Math.max(1, Math.round(Math.abs(relZ)));

			if (relZ < -118) {
				offscreen.push({ peer, edge: 'top', leftPct: lanePct, topPct: 19, distM });
			} else if (proj.behindCam || relZ > 3.2 || proj.ndcY < -1.02) {
				offscreen.push({ peer, edge: 'bottom', leftPct: lanePct, topPct: 91, distM });
			} else if (proj.ndcX < -1.02) {
				const topPct = Math.max(24, Math.min(76, (1 - (proj.ndcY + 1) * 0.5) * 100));
				offscreen.push({ peer, edge: 'left', leftPct: 2, topPct, distM });
			} else if (proj.ndcX > 1.02) {
				const topPct = Math.max(24, Math.min(76, (1 - (proj.ndcY + 1) * 0.5) * 100));
				offscreen.push({ peer, edge: 'right', leftPct: 98, topPct, distM });
			}
		}

		offscreen.sort((a, b) => a.distM - b.distM);
		const shown = offscreen.slice(0, 6);
		const activeIds = new Set<string>();

		for (const item of shown) {
			activeIds.add(item.peer.playerId);
			let node = edgeNodes.get(item.peer.playerId);
			if (!node) {
				const el = window.document.createElement('div');
				const tri = window.document.createElement('span');
				tri.className = 'pari-dash-edge-tri';
				const labelEl = window.document.createElement('span');
				labelEl.className = 'pari-dash-edge-label';
				el.appendChild(tri);
				el.appendChild(labelEl);
				edgeLayer.appendChild(el);
				node = { el, labelEl };
				edgeNodes.set(item.peer.playerId, node);
			}
			const theme = CAT_CAR_THEMES[((item.peer.themeId % CAT_CAR_THEMES.length) + CAT_CAR_THEMES.length) % CAT_CAR_THEMES.length]!;
			node.el.className = `pari-dash-edge-ind pari-dash-edge-ind--${item.edge}`;
			node.el.style.setProperty('--pd-peer-color', theme.swatch);
			node.el.style.left = `${item.leftPct.toFixed(1)}%`;
			node.el.style.top = item.edge === 'bottom' ? '' : `${item.topPct.toFixed(1)}%`;
			const shortName = item.peer.name.length > 7 ? `${item.peer.name.slice(0, 6)}…` : item.peer.name;
			node.labelEl.textContent = `${shortName} ${item.distM}m`;
		}

		for (const [id, node] of edgeNodes) {
			if (!activeIds.has(id)) {
				node.el.remove();
				edgeNodes.delete(id);
			}
		}
	};

	const broadcastState = (playing: boolean, speedVal: number) => {
		if (!channel) return;
		channel.sendState({
			x: playerX,
			trackPos,
			speed: speedVal,
			themeId: currentThemeId,
			nitro: nitroTimer > 0,
			playing,
		});
	};

	// Connect multiplayer channel if host supports it
	try {
		channel = options.connectChannel?.() ?? null;
	} catch {
		channel = null;
	}

	if (channel) {
		channel.onWelcome(({ playerId, serverNow, worldSeed: seed, claimedPickups: initialClaimed }) => {
			myPlayerId = playerId;
			if (Number.isFinite(serverNow)) {
				serverTimeOffsetMs = serverNow - Date.now();
			}
			if (Number.isInteger(seed)) {
				worldSeed = seed;
			}
			if (Array.isArray(initialClaimed)) {
				for (const id of initialClaimed) {
					if (Number.isInteger(id)) claimedPickups.add(id);
				}
			}
			channel?.sendPing({ ts: Date.now() });
			updateOnlineBadge();
		});
		channel.onPong(({ ts, serverNow }) => {
			const now = Date.now();
			const rtt = Math.max(1, Math.min(9999, Math.round(now - ts)));
			pingMs = pingMs == null ? rtt : Math.round(pingMs * 0.65 + rtt * 0.35);
			if (Number.isFinite(serverNow)) {
				const estOffset = serverNow + rtt * 0.5 - now;
				serverTimeOffsetMs = serverTimeOffsetMs * 0.7 + estOffset * 0.3;
			}
			updateOnlineBadge();
		});
		pingTimer = window.setInterval(() => {
			if (channel && !window.document.hidden) {
				channel.sendPing({ ts: Date.now() });
			}
		}, 2500);
		channel.onState((st) => {
			if (!st.playerId || st.playerId === myPlayerId) return;
			const now = Date.now();
			const ageSec = Number.isFinite(st.ts) ? Math.max(0, Math.min(0.35, (now + serverTimeOffsetMs - st.ts) / 1000)) : 0;
			const projectedTrackPos = st.trackPos + (st.playing ? st.speed * ageSec : 0);
			const existing = peers.get(st.playerId);
			if (!existing) {
				peers.set(st.playerId, {
					playerId: st.playerId,
					name: st.name || '小猫车手',
					targetX: st.x,
					visX: st.x,
					vx: 0,
					targetTrackPos: projectedTrackPos,
					visTrackPos: projectedTrackPos,
					speed: st.speed,
					themeId: st.themeId,
					nitro: st.nitro,
					playing: st.playing,
					lastSeenAt: now,
					rammedElapsed: 0,
					ramDirX: 1,
					rearSparkCooldown: 0,
				});
			} else {
				existing.name = st.name || existing.name;
				existing.targetX = st.x;
				existing.targetTrackPos = projectedTrackPos;
				if (Math.abs(existing.visTrackPos - projectedTrackPos) > 22 || (!existing.playing && st.playing)) {
					existing.visTrackPos = projectedTrackPos;
					existing.visX = st.x;
					existing.rammedElapsed = 0;
				}
				existing.speed = st.speed;
				existing.themeId = st.themeId;
				existing.nitro = st.nitro;
				existing.playing = st.playing;
				existing.lastSeenAt = now;
			}
			updateOnlineBadge();
		});
		channel.onHit((ev) => {
			if (!myPlayerId || ev.targetPlayerId !== myPlayerId || phase !== 'playing') return;
			if (ev.kind === 'rear') {
				showCallout(`✦ ${ev.fromName} 追尾你翻车了！`);
				scene3d.burstSparks(playerX, 0.85, 0.9, 10, 'gold');
				return;
			}
			if (nitroTimer > 0 || nitroGraceTimer > 0) return;
			if (ev.kind === 'side') {
				void triggerCrash(`💥 与 ${ev.fromName} 侧面相撞，同归于尽！`, `与 ${ev.fromName} 侧面相撞同归于尽`);
			} else if (ev.kind === 'nitro') {
				void triggerCrash(`⚡ 被 ${ev.fromName} 的氮气小猫车撞飞！`, `被 ${ev.fromName} 的氮气小猫车撞飞`);
			}
		});
		channel.onPickup((ev) => {
			claimedPickups.add(ev.pickupId);
			const matched = scene3d.getPickups().find((p) => p.active && p.pickupId === ev.pickupId);
			if (matched) {
				matched.active = false;
				matched.pickupId = null;
				matched.mesh.visible = false;
				scene3d.burstSparks(matched.x, 0.9, matched.z, 12, 'cyan');
				if (phase === 'playing') {
					showCallout(`⚡ ${ev.name} 抢走了前方氮气！`);
				}
			}
		});
		channel.onRam((ev) => {
			rammedCarKeys.add(ev.carKey);
			if (rammedCarKeys.size > 240) {
				const first = rammedCarKeys.values().next().value;
				if (first !== undefined) rammedCarKeys.delete(first);
			}
			const flipped = scene3d.launchVehicleByKey(ev.carKey, ev.fromX);
			if (flipped) {
				scene3d.burstSparks(flipped.x, 1.0, flipped.z, 12, 'cyan');
			}
		});
		channel.onLeave(({ playerId }) => {
			peers.delete(playerId);
			updateOnlineBadge();
		});
	}

	const syncControlUI = () => {
		tapZones.classList.toggle('active', phase === 'playing' && controlMode === 'buttons');
		hintEl.textContent = controlMode === 'buttons'
			? '按住左下/右下按键平移 · 抢氮气 3s 无敌撞飞'
			: '点按屏幕左侧向左、右侧向右平移 · 抢氮气 3s 无敌撞飞';
		root.querySelectorAll<HTMLButtonElement>('[data-pd-ctrl]').forEach((b) => {
			b.classList.toggle('active', b.dataset.pdCtrl === controlMode);
		});
		root.querySelectorAll<HTMLButtonElement>('[data-pd-sfx]').forEach((b) => {
			b.classList.toggle('active', (b.dataset.pdSfx === '1') === audio.sfxEnabled);
		});
		root.querySelectorAll<HTMLButtonElement>('[data-pd-bgm]').forEach((b) => {
			b.classList.toggle('active', (b.dataset.pdBgm === '1') === audio.bgmEnabled);
		});
	};

	const renderMainOverlay = () => {
		syncGamePlayingAttr();
		updateOnlineBadge();
		if (phase === 'playing') {
			mainOverlay.hidden = true;
			pauseBtn.hidden = false;
			scoreBox.hidden = false;
			syncControlUI();
			return;
		}
		mainOverlay.hidden = false;
		pauseBtn.hidden = phase === 'title' || phase === 'gameover';
		scoreBox.hidden = phase === 'title';
		nitroPill.hidden = true;
		syncControlUI();

		if (phase === 'title') {
			mainCard.innerHTML = `
				<div class="pari-dash-badge-stack">
					<div class="pari-dash-badge">☕ Pari Cafe 实时联机 3D 小游戏</div>
					<div class="pari-dash-live-note" data-pd-title-live hidden></div>
				</div>
				<h1 class="pari-dash-title">Pari Dash</h1>
				<div class="pari-dash-theme-chip">
					<span class="pari-dash-theme-swatch" style="background:${currentTheme.swatch}"></span>
					<span>随机涂装 · ${escapeHtml(currentTheme.name)}</span>
				</div>
				<p class="pari-dash-desc">驾驶咖啡师小猫车全员同图飙车！地面氮气先抢先得（3 秒无敌撞飞前车）、全员同步入雾；追尾后车输、侧面互撞一起输。</p>
				<div class="pari-dash-stat-grid">
					<div class="pari-dash-stat-cell">
						<div class="pari-dash-stat-val pari-dash-stat-val--accent">${localBest.toLocaleString()} m</div>
						<div class="pari-dash-stat-lbl">本机最高纪录</div>
					</div>
					<div class="pari-dash-stat-cell">
						<div class="pari-dash-stat-val">${options.user ? escapeHtml(options.user.name) : '游客模式'}</div>
						<div class="pari-dash-stat-lbl">${options.user ? '已接入全站周榜/总榜' : '登录后计入全站榜单'}</div>
					</div>
				</div>
				<div class="pari-dash-actions">
					<button type="button" class="pari-dash-btn-primary" data-pd-start>开始 Dash!</button>
					<div class="pari-dash-actions-row">
						<button type="button" class="pari-dash-btn-secondary" data-pd-card-rank>🏆 周榜 / 总榜</button>
						<button type="button" class="pari-dash-btn-secondary" data-pd-card-settings>⚙ 操作与音效</button>
					</div>
				</div>
			`;
			syncTitleLiveNote(getLivePeerCount());
			mainCard.querySelector<HTMLButtonElement>('[data-pd-start]')?.addEventListener('click', () => startGame());
			mainCard.querySelector<HTMLButtonElement>('[data-pd-card-rank]')?.addEventListener('click', () => { void openRanking('weekly'); });
			mainCard.querySelector<HTMLButtonElement>('[data-pd-card-settings]')?.addEventListener('click', () => { settingsOverlay.hidden = false; });
			return;
		}

		if (phase === 'paused') {
			mainCard.innerHTML = `
				<div class="pari-dash-badge">⏸ 外送暂歇</div>
				<h2 class="pari-dash-title">已暂停</h2>
				<p class="pari-dash-desc">当前已冲刺 <strong>${Math.floor(distance).toLocaleString()} m</strong>，拿铁还热着呢！</p>
				<div class="pari-dash-actions">
					<button type="button" class="pari-dash-btn-primary" data-pd-resume>继续冲刺 ▶</button>
					<div class="pari-dash-actions-row">
						<button type="button" class="pari-dash-btn-secondary" data-pd-restart>重新开跑</button>
						<button type="button" class="pari-dash-btn-secondary" data-pd-card-settings>⚙ 设置</button>
					</div>
				</div>
			`;
			mainCard.querySelector<HTMLButtonElement>('[data-pd-resume]')?.addEventListener('click', () => resumeGame());
			mainCard.querySelector<HTMLButtonElement>('[data-pd-restart]')?.addEventListener('click', () => startGame());
			mainCard.querySelector<HTMLButtonElement>('[data-pd-card-settings]')?.addEventListener('click', () => { settingsOverlay.hidden = false; });
			return;
		}

		// Gameover
		const finalScore = Math.floor(distance);
		const recordText = lastSubmit?.isNewAllTimeBest
			? '🎉 刷新个人历史总纪录！'
			: lastSubmit?.isNewWeeklyBest
				? '✨ 刷新本周个人最佳成绩！'
				: '';
		const rankSummary = submitting
			? '正在同步全站榜单…'
			: lastSubmit
				? `本周 ${lastSubmit.weeklyRank != null ? `#${lastSubmit.weeklyRank}` : '—'} · 总榜 ${lastSubmit.allTimeRank != null ? `#${lastSubmit.allTimeRank}` : '—'}`
				: options.user
					? '本局未入榜（网络异常或距离过短）'
					: '登录后即可参与全站周榜与总榜';

		mainCard.innerHTML = `
			<div class="pari-dash-badge">${escapeHtml(crashBanner)}</div>
			<h2 class="pari-dash-title">${finalScore.toLocaleString()} m</h2>
			<div class="pari-dash-theme-chip">
				<span class="pari-dash-theme-swatch" style="background:${currentTheme.swatch}"></span>
				<span>本局涂装 · ${escapeHtml(currentTheme.name)}</span>
			</div>
			${recordText ? `<div class="pari-dash-record-banner">${recordText}</div>` : ''}
			<div class="pari-dash-stat-grid">
				<div class="pari-dash-stat-cell">
					<div class="pari-dash-stat-val pari-dash-stat-val--accent">${maxSpeedKmh} km/h</div>
					<div class="pari-dash-stat-lbl">本局最高时速 · 擦车 ${nearMisses} 次</div>
				</div>
				<div class="pari-dash-stat-cell">
					<div class="pari-dash-stat-val">${(lastSubmit?.allTimeBest ?? localBest).toLocaleString()} m</div>
					<div class="pari-dash-stat-lbl">个人最高纪录</div>
				</div>
			</div>
			<p class="pari-dash-desc">${escapeHtml(rankSummary)}</p>
			<div class="pari-dash-actions">
				<button type="button" class="pari-dash-btn-primary" data-pd-restart>再来一局 ↻</button>
				<div class="pari-dash-actions-row">
					${options.onShare ? `<button type="button" class="pari-dash-btn-secondary" data-pd-share ${sharing ? 'disabled' : ''}>${sharing ? '打开中…' : '发帖分享'}</button>` : ''}
					<button type="button" class="pari-dash-btn-secondary" data-pd-card-rank>🏆 查看榜单</button>
				</div>
			</div>
		`;
		mainCard.querySelector<HTMLButtonElement>('[data-pd-restart]')?.addEventListener('click', () => startGame());
		mainCard.querySelector<HTMLButtonElement>('[data-pd-card-rank]')?.addEventListener('click', () => { void openRanking('weekly'); });
		mainCard.querySelector<HTMLButtonElement>('[data-pd-share]')?.addEventListener('click', () => { void handleShare(); });
	};

	const renderRanking = (res: PariDashRankingResponse) => {
		rankMeta.innerHTML = res.scope === 'weekly'
			? `<span>自然周 ${escapeHtml(res.weekKey)}（周一 0:00 重置）</span><span>${escapeHtml(formatResetCountdown(res.weekResetAt))}</span>`
			: `<span>全站历史最高里程（每人保留最佳）</span><span>${res.me ? `我的排名 #${res.me.rank}` : ''}</span>`;

		if (res.entries.length === 0) {
			rankList.innerHTML = '<li class="pari-dash-desc" style="padding:20px 0;text-align:center;">暂时还没有外送纪录，快来抢占第 1 名！</li>';
			return;
		}
		rankList.innerHTML = res.entries.map((item) => {
			const isMe = Boolean(options.user && item.user.id === options.user.id);
			const displayName = item.user.name ?? item.user.username;
			const av = item.user.avatarUrl
				? `<img src="${escapeHtml(item.user.avatarUrl)}" alt="" />`
				: escapeHtml(displayName.slice(0, 1).toUpperCase());
			return `
				<li class="pari-dash-rank-row ${isMe ? 'pari-dash-rank-row--me' : ''}">
					<span class="pari-dash-rank-num">${item.rank}</span>
					<div class="pari-dash-rank-av">${av}</div>
					<div class="pari-dash-rank-user">
						<div class="pari-dash-rank-name">${escapeHtml(displayName)}</div>
						<div class="pari-dash-rank-sub">@${escapeHtml(item.user.username)} · 擦车 ${item.nearMisses} 次</div>
					</div>
					<span class="pari-dash-rank-score">${item.score.toLocaleString()} m</span>
				</li>
			`;
		}).join('');
	};

	const openRanking = async (scope: PariDashRankingScope) => {
		activeScope = scope;
		if (phase === 'playing') pauseGame();
		rankOverlay.hidden = false;
		root.querySelectorAll<HTMLButtonElement>('[data-pd-scope]').forEach((b) => {
			b.classList.toggle('active', b.dataset.pdScope === scope);
		});
		rankMeta.textContent = '加载榜单中…';
		rankList.innerHTML = '';
		try {
			const res = await options.onFetchRanking(scope);
			if (activeScope === scope) renderRanking(res);
		} catch {
			rankMeta.textContent = '榜单加载失败，请稍后重试';
		}
	};

	const startGame = () => {
		audio.unlock();
		audio.playStart();
		audio.setBgmActive(true);
		scene3d.reset();

		// Roll a fresh random Cat-Car livery each run
		currentThemeId = pickRandomThemeId(currentThemeId);
		currentTheme = scene3d.setPlayerTheme(currentThemeId);

		// Join active multiplayer highway pack if peers are live, else join shared world highway at current flow position
		const worldSec = getWorldSec();
		const livePeerPositions: number[] = [];
		for (const p of peers.values()) {
			if (p.playing && p.rammedElapsed === 0) livePeerPositions.push(p.visTrackPos);
		}
		if (livePeerPositions.length > 0) {
			livePeerPositions.sort((a, b) => a - b);
			const medianPos = livePeerPositions[Math.floor(livePeerPositions.length / 2)]!;
			trackPos = medianPos - 10;
		} else {
			trackPos = Math.round(worldSec * TRAFFIC_FLOW_SPEED);
		}
		const occupiedPeerXs: number[] = [];
		for (const p of peers.values()) {
			if (p.playing && Math.abs(p.visTrackPos - trackPos) < 10) {
				occupiedPeerXs.push(p.visX);
			}
		}
		playerX = pickSafeStartLaneX(trackPos, worldSec, worldSeed, occupiedPeerXs);
		targetX = playerX;

		phase = 'playing';
		playerVx = 0;
		playerSpeed = 34;
		maxSpeedKmh = Math.round(playerSpeed * 3.6);
		distance = 0;
		bonusDistance = 0;
		nearMisses = 0;
		nearMissCombo = 0;
		nearMissComboTimer = 0;
		nextMilestone = 500;
		runElapsedSec = 0;
		crashElapsed = 0;
		crashBanner = '☕ 拿铁洒了一地！';
		crashedPeerSummary = null;
		lastFogBlockIdx = -999999;
		fogVeil.style.opacity = '0';

		nitroTimer = 0;
		nitroGraceTimer = 0;

		lastSubmit = null;
		submitting = false;
		runToken = null;
		clearSplitPointers();

		hintEl.classList.remove('hidden');
		distEl.textContent = '0';
		kmhEl.textContent = '122 km/h';
		nmEl.textContent = '0';
		nitroPill.hidden = true;
		renderMainOverlay();
		showCallout(`🐱 ${currentTheme.name} · 出发！`);
		broadcastState(true, playerSpeed);
		lastNetSendAt = performance.now();

		if (options.user) {
			runStartPromise = options.onStartRun()
				.then((res) => { runToken = res.runToken; })
				.catch(() => { runToken = null; });
		} else {
			runStartPromise = null;
		}
	};

	const pauseGame = () => {
		if (phase !== 'playing') return;
		phase = 'paused';
		audio.setBgmActive(false);
		clearSplitPointers();
		clearEdgeIndicators();
		keyState.left = false;
		keyState.right = false;
		padState.left = false;
		padState.right = false;
		broadcastState(false, 0);
		renderMainOverlay();
	};

	const resumeGame = () => {
		if (phase !== 'paused') return;
		const worldSec = getWorldSec();
		const occupiedPeerXs: number[] = [];
		for (const p of peers.values()) {
			if (p.playing && Math.abs(p.visTrackPos - trackPos) < 10) occupiedPeerXs.push(p.visX);
		}
		playerX = pickSafeStartLaneX(trackPos, worldSec, worldSeed, occupiedPeerXs);
		targetX = playerX;
		nitroGraceTimer = Math.max(nitroGraceTimer, 0.6);
		phase = 'playing';
		audio.setBgmActive(true);
		broadcastState(true, playerSpeed);
		renderMainOverlay();
	};

	const triggerCrash = async (bannerText = '☕ 拿铁洒了一地！', peerSummary: string | null = null) => {
		if (phase !== 'playing') return;
		phase = 'gameover';
		crashBanner = bannerText;
		crashedPeerSummary = peerSummary;
		crashElapsed = 0;
		nitroTimer = 0;
		nitroGraceTimer = 0;
		nitroPill.hidden = true;
		clearSplitPointers();
		audio.setBgmActive(false);
		audio.playCrash();
		vibrate([30, 40, 45]);
		scene3d.burstSparks(playerX, 0.9, 0, 18, 'gold');
		broadcastState(false, 0);

		const finalScore = Math.floor(distance);
		const durationMs = Math.max(400, Math.round(runElapsedSec * 1000));
		if (finalScore > localBest) {
			localBest = finalScore;
			writePref('localBest', localBest);
		}

		submitting = Boolean(options.user && finalScore > 0);
		renderMainOverlay();

		if (options.user && finalScore > 0) {
			try {
				if (runStartPromise) await runStartPromise;
				if (runToken) {
					const token = runToken;
					runToken = null;
					const res = await options.onSubmitScore({
						runToken: token,
						score: finalScore,
						nearMisses,
						durationMs,
					});
					lastSubmit = res;
					if (res.isNewAllTimeBest || res.isNewWeeklyBest) {
						audio.playNewRecord();
					}
				}
			} catch {
				showToast('成绩上传失败，已在本地保存');
			} finally {
				submitting = false;
				renderMainOverlay();
			}
		}
	};

	const handleShare = async () => {
		if (!options.onShare || sharing) return;
		sharing = true;
		renderMainOverlay();
		try {
			const finalScore = Math.floor(distance);
			const rankParts: string[] = [];
			if (lastSubmit?.weeklyRank != null) rankParts.push(`本周榜 #${lastSubmit.weeklyRank}`);
			if (lastSubmit?.allTimeRank != null) rankParts.push(`总榜 #${lastSubmit.allTimeRank}`);
			const rankLine = rankParts.length > 0 ? ` · ${rankParts.join(' / ')}` : '';
			const lines = [
				`☕ 我在「Pari Dash」驾驶 ${currentTheme.name} 小猫车狂飙了 ${finalScore.toLocaleString()}m！`,
				`⚡ 最高时速 ${maxSpeedKmh} km/h · 惊险擦车 ${nearMisses} 次（奖励 +${bonusDistance}m）${rankLine}`,
			];
			if (crashedPeerSummary) {
				lines.push(`💥 结局：${crashedPeerSummary}！`);
			}
			lines.push(`▶ 来挑战：${options.gameUrl}`);
			lines.push('#PariCafe #PariDash');
			const text = lines.join('\n');
			await options.onShare({ text });
		} catch {
			showToast('打开发帖窗失败，请重试');
		} finally {
			sharing = false;
			if (phase === 'gameover') renderMainOverlay();
		}
	};

	// Bind UI controls
	root.querySelector<HTMLButtonElement>('[data-pd-exit]')?.addEventListener('click', () => options.onExit?.());
	q<HTMLButtonElement>('[data-pd-open-rank]').addEventListener('click', () => { void openRanking(activeScope); });
	q<HTMLButtonElement>('[data-pd-close-rank]').addEventListener('click', () => { rankOverlay.hidden = true; });
	q<HTMLButtonElement>('[data-pd-pause]').addEventListener('click', () => {
		if (phase === 'playing') pauseGame();
		else if (phase === 'paused') resumeGame();
	});
	q<HTMLButtonElement>('[data-pd-settings]').addEventListener('click', () => {
		if (phase === 'playing') pauseGame();
		settingsOverlay.hidden = false;
	});
	q<HTMLButtonElement>('[data-pd-close-settings]').addEventListener('click', () => { settingsOverlay.hidden = true; });

	root.querySelectorAll<HTMLButtonElement>('[data-pd-scope]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const sc = btn.dataset.pdScope === 'all' ? 'all' : 'weekly';
			void openRanking(sc);
		});
	});
	root.querySelectorAll<HTMLButtonElement>('[data-pd-ctrl]').forEach((btn) => {
		btn.addEventListener('click', () => {
			controlMode = btn.dataset.pdCtrl === 'buttons' ? 'buttons' : 'split';
			writePref('ctrl', controlMode);
			clearSplitPointers();
			syncControlUI();
		});
	});
	root.querySelectorAll<HTMLButtonElement>('[data-pd-sfx]').forEach((btn) => {
		btn.addEventListener('click', () => {
			audio.sfxEnabled = btn.dataset.pdSfx === '1';
			writePref('sfx', audio.sfxEnabled);
			syncControlUI();
		});
	});
	root.querySelectorAll<HTMLButtonElement>('[data-pd-bgm]').forEach((btn) => {
		btn.addEventListener('click', () => {
			audio.bgmEnabled = btn.dataset.pdBgm === '1';
			writePref('bgm', audio.bgmEnabled);
			if (!audio.bgmEnabled) audio.setBgmActive(false);
			else if (phase === 'playing') audio.setBgmActive(true);
			syncControlUI();
		});
	});

	// Left/Right half-screen tap-hold steering (multi-touch safe, latest press wins, no shaky dragging)
	const syncSplitFeedback = () => {
		const dir = getSplitTouchDir();
		splitLeftEl.classList.toggle('active', dir < 0);
		splitRightEl.classList.toggle('active', dir > 0);
	};
	const onPointerDown = (ev: PointerEvent) => {
		if (phase !== 'playing' || controlMode !== 'split') return;
		const rect = canvas.getBoundingClientRect();
		const dir: -1 | 1 = ev.clientX < rect.left + rect.width * 0.5 ? -1 : 1;
		splitPointers.set(ev.pointerId, dir);
		const idx = splitPointerOrder.indexOf(ev.pointerId);
		if (idx !== -1) splitPointerOrder.splice(idx, 1);
		splitPointerOrder.push(ev.pointerId);
		try { canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
		syncSplitFeedback();
		hintEl.classList.add('hidden');
	};
	const onPointerUp = (ev: PointerEvent) => {
		if (splitPointers.delete(ev.pointerId)) {
			const idx = splitPointerOrder.indexOf(ev.pointerId);
			if (idx !== -1) splitPointerOrder.splice(idx, 1);
			try { canvas.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
			syncSplitFeedback();
		}
	};
	canvas.addEventListener('pointerdown', onPointerDown);
	canvas.addEventListener('pointerup', onPointerUp);
	canvas.addEventListener('pointercancel', onPointerUp);

	const bindPad = (el: HTMLElement, dir: 'left' | 'right') => {
		const down = (ev: PointerEvent) => {
			ev.preventDefault();
			padState[dir] = true;
			hintEl.classList.add('hidden');
		};
		const up = () => { padState[dir] = false; };
		el.addEventListener('pointerdown', down);
		el.addEventListener('pointerup', up);
		el.addEventListener('pointercancel', up);
		el.addEventListener('pointerleave', up);
	};
	bindPad(q<HTMLElement>('[data-pd-left]'), 'left');
	bindPad(q<HTMLElement>('[data-pd-right]'), 'right');

	const isEditableTarget = (target: EventTarget | null): boolean => {
		if (!(target instanceof HTMLElement)) return false;
		const tag = target.tagName.toUpperCase();
		return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
	};
	const GAME_KEYS = new Set([
		'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
		'a', 'A', 'd', 'D', 'w', 'W', 's', 'S', 'p', 'P', 'Escape', ' ',
	]);

	window.document.body.dataset.gameKeyboardLock = '1';

	const onKeyDown = (ev: KeyboardEvent) => {
		if (ev.metaKey || ev.ctrlKey || ev.altKey || isEditableTarget(ev.target)) return;
		if (!GAME_KEYS.has(ev.key)) return;
		ev.preventDefault();
		ev.stopPropagation();
		if (ev.key === 'ArrowLeft' || ev.key === 'a' || ev.key === 'A') {
			keyState.left = true;
			hintEl.classList.add('hidden');
		} else if (ev.key === 'ArrowRight' || ev.key === 'd' || ev.key === 'D') {
			keyState.right = true;
			hintEl.classList.add('hidden');
		} else if (ev.key === 'Escape' || ev.key === 'p' || ev.key === 'P') {
			if (!rankOverlay.hidden) { rankOverlay.hidden = true; return; }
			if (!settingsOverlay.hidden) { settingsOverlay.hidden = true; return; }
			if (phase === 'playing') pauseGame();
			else if (phase === 'paused') resumeGame();
		} else if (ev.key === ' ' && (phase === 'title' || phase === 'gameover') && rankOverlay.hidden && settingsOverlay.hidden) {
			startGame();
		}
	};
	const onKeyUp = (ev: KeyboardEvent) => {
		if (ev.key === 'ArrowLeft' || ev.key === 'a' || ev.key === 'A') keyState.left = false;
		else if (ev.key === 'ArrowRight' || ev.key === 'd' || ev.key === 'D') keyState.right = false;
	};
	window.addEventListener('keydown', onKeyDown, true);
	window.addEventListener('keyup', onKeyUp, true);

	const onVisibilityChange = () => {
		if (window.document.hidden && phase === 'playing') {
			pauseGame();
		}
	};
	window.document.addEventListener('visibilitychange', onVisibilityChange);

	const ro = new ResizeObserver(() => {
		scene3d.resize(root.clientWidth, root.clientHeight);
	});
	ro.observe(root);
	scene3d.resize(root.clientWidth, root.clientHeight);
	syncControlUI();
	renderMainOverlay();

	let disposed = false;
	let rafId = 0;
	let lastTs = performance.now();
	let idleSec = 0;

	const tick = (now: number) => {
		if (disposed) return;
		const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
		lastTs = now;
		const wallNow = Date.now();

		// Update & prune multiplayer peers
		let peersChanged = false;
		const peerRenderList: PeerRenderInfo[] = [];
		for (const [id, peer] of peers) {
			if (wallNow - peer.lastSeenAt > 4500) {
				peers.delete(id);
				peersChanged = true;
				continue;
			}
			if (peer.rearSparkCooldown > 0) peer.rearSparkCooldown = Math.max(0, peer.rearSparkCooldown - dt);
			if (peer.rammedElapsed > 0) {
				peer.rammedElapsed += dt;
				if (peer.rammedElapsed > 0.75) {
					peer.rammedElapsed = 0;
					peer.playing = false;
				}
			} else if (peer.playing) {
				const prevX = peer.visX;
				peer.targetTrackPos += peer.speed * dt;
				peer.visTrackPos += (peer.targetTrackPos - peer.visTrackPos) * Math.min(1, dt * 10);
				peer.visX += (peer.targetX - peer.visX) * Math.min(1, dt * 12);
				peer.vx = (peer.visX - prevX) / dt;
			}

			const relZ = trackPos - peer.visTrackPos;
			const visible = phase === 'playing' && (peer.playing || peer.rammedElapsed > 0) && relZ > -145 && relZ < 24;
			peerRenderList.push({
				playerId: peer.playerId,
				name: peer.name,
				x: peer.visX,
				vx: peer.vx,
				relZ,
				speed: peer.speed,
				themeId: peer.themeId,
				nitro: peer.nitro,
				visible,
				rammedElapsed: peer.rammedElapsed,
				ramDirX: peer.ramDirX,
			});
		}
		if (peersChanged) updateOnlineBadge();

		if (phase === 'playing') {
			runElapsedSec += dt;
			// Base cruise 34 -> 92 m/s, plus permanent +1.6 m/s (~5.8 km/h) per near-miss (capped at +36 m/s)
			const nearMissSpeedBonus = Math.min(36, nearMisses * 1.6);
			playerSpeed = Math.min(92, 34 + Math.pow(runElapsedSec, 0.88) * 1.65) + nearMissSpeedBonus;

			// Nitro countdown
			if (nitroTimer > 0) {
				nitroTimer = Math.max(0, nitroTimer - dt);
				if (nitroTimer === 0) {
					nitroGraceTimer = 0.45;
					nitroPill.hidden = true;
				} else {
					nitroPill.hidden = false;
					nitroSecEl.textContent = nitroTimer.toFixed(1);
				}
			} else if (nitroGraceTimer > 0) {
				nitroGraceTimer = Math.max(0, nitroGraceTimer - dt);
			}

			const nitroActive = nitroTimer > 0;
			const effectiveSpeed = nitroActive ? playerSpeed * NITRO_SPEED_MULT : playerSpeed;
			const curKmh = Math.round(effectiveSpeed * 3.6);
			if (curKmh > maxSpeedKmh) maxSpeedKmh = curKmh;
			distance += effectiveSpeed * dt;
			trackPos += effectiveSpeed * dt;

			const worldSec = getWorldSec();

			// Synchronized deterministic short fog bank (everyone enters & exits the exact same fog stretch)
			const { amount: fogAmount, blockIdx } = getWorldFogAmount(trackPos, worldSeed);
			if (fogAmount > 0.08 && blockIdx !== lastFogBlockIdx) {
				lastFogBlockIdx = blockIdx;
				showCallout('🌫 前方短时起雾 · 注意车距');
			}
			fogVeil.style.opacity = String((fogAmount * 0.85).toFixed(3));

			const splitDir = controlMode === 'split' ? getSplitTouchDir() : 0;
			const keyPadDir = (keyState.right || padState.right ? 1 : 0) - (keyState.left || padState.left ? 1 : 0);
			const moveDir = splitDir !== 0 ? splitDir : keyPadDir;
			if (moveDir !== 0) {
				targetX = Math.max(PLAYER_MIN_X, Math.min(PLAYER_MAX_X, targetX + moveDir * 11.8 * dt));
			}

			const prevX = playerX;
			playerX += (targetX - playerX) * Math.min(1, dt * 18);
			playerVx = (playerX - prevX) / dt;

			if (nearMissComboTimer > 0) {
				nearMissComboTimer -= dt;
				if (nearMissComboTimer <= 0) nearMissCombo = 0;
			}

			// Sync deterministic shared highway vehicles & nitro pickups
			const worldCars = getWorldVehiclesInView(trackPos, worldSec, worldSeed);
			scene3d.syncWorldVehicles(worldCars, rammedCarKeys);

			const worldPickups = getWorldPickupsInView(trackPos, worldSeed, claimedPickups);
			scene3d.syncWorldPickups(worldPickups);

			// Check first-come-first-served Nitro pickup
			for (const p of scene3d.getPickups()) {
				if (!p.active || p.pickupId == null) continue;
				if (Math.abs(playerX - p.x) < 1.08 && Math.abs(p.z) < 1.45) {
					const pid = p.pickupId;
					claimedPickups.add(pid);
					p.active = false;
					p.pickupId = null;
					p.mesh.visible = false;
					channel?.sendPickup({ pickupId: pid });
					nitroTimer = NITRO_DURATION_SEC;
					nitroGraceTimer = 0;
					nitroPill.hidden = false;
					nitroSecEl.textContent = nitroTimer.toFixed(1);
					audio.playNitroPickup();
					vibrate([18, 25, 36]);
					scene3d.burstSparks(playerX, 0.9, 0, 16, 'cyan');
					showCallout('⚡ 氮气加速！3s 无敌撞飞');
				}
			}

			// Check traffic collision / nitro ramming / tight near-miss
			let crashReason: string | null = null;
			let crashPeerNote: string | null = null;
			const catHalfW = 0.5;
			const catHalfL = 0.78;
			for (const v of scene3d.getVehicles()) {
				if (!v.active || v.launched) continue;

				const dx = Math.abs(playerX - v.x);
				const dz = Math.abs(v.z);
				if (dx < (v.halfW + catHalfW) * 0.86 && dz < (v.halfL + catHalfL) * 0.86) {
					if (nitroTimer > 0) {
						if (v.carKey) {
							rammedCarKeys.add(v.carKey);
							channel?.sendRam({ carKey: v.carKey, fromX: playerX });
						}
						scene3d.launchVehicle(v, playerX);
						const gain = 30;
						distance += gain;
						bonusDistance += gain;
						audio.playRamFlip();
						vibrate(24);
						scene3d.burstSparks(v.x, 1.0, v.z, 16, 'cyan');
						scene3d.burstSparks(v.x, 1.0, v.z, 8, 'gold');
						showCallout(`⚡ 撞飞车辆 +${gain}m`);
						continue;
					}
					if (nitroGraceTimer <= 0 && runElapsedSec > 0.6) {
						crashReason = '☕ 拿铁洒了一地！';
						break;
					}
				}
				if (!v.nearMissed) {
					const hitHalfW = (v.halfW + catHalfW) * 0.86;
					const hitHalfL = (v.halfL + catHalfL) * 0.86;
					// Arm rear close-shave when rushing up right behind a car's bumper
					if (v.z < -hitHalfL && v.z > -(v.halfL + catHalfL + 1.55) && dx < hitHalfW) {
						v.nearMissArmed = true;
					}
					const rearDodgeCleared = v.nearMissArmed && (dx >= hitHalfW || v.z > 0.25);
					const frontCutInClose = v.z > hitHalfL && v.z < v.halfL + catHalfL + 1.55 && dx < v.halfW + catHalfW * 0.85;
					const sideNearMiss = v.z > 0.25 && v.z < v.halfL + 1.05 && dx < v.halfW + catHalfW + 0.36;
					if (rearDodgeCleared || frontCutInClose || sideNearMiss) {
						v.nearMissed = true;
						v.nearMissArmed = false;
						nearMisses++;
						nearMissCombo++;
						nearMissComboTimer = 2.6;
						const gain = 20;
						distance += gain;
						bonusDistance += gain;
						audio.playNearMiss(nearMissCombo);
						vibrate(14);
						scene3d.burstSparks(playerX, 0.95, 0, 8, 'gold');
						const spdTag = nearMisses * 1.6 <= 36 ? ' · 极速+6' : '';
						showCallout(nearMissCombo > 1 ? `✦ 擦车 ×${nearMissCombo} +${gain}m${spdTag}` : `✦ 惊险擦车 +${gain}m${spdTag}`);
					}
				}
			}

			// Multiplayer Cat-Car vs Cat-Car collisions (rear-end: behind loses; side-to-side: both lose)
			if (!crashReason && runElapsedSec > 1.0) {
				for (const peer of peers.values()) {
					if (!peer.playing || peer.rammedElapsed > 0) continue;
					const relZ = trackPos - peer.visTrackPos;
					const dx = Math.abs(playerX - peer.visX);
					const dz = Math.abs(relZ);
					if (dx >= 0.92 || dz >= 1.38) continue;

					if (nitroTimer > 0) {
						if (!peer.nitro) {
							peer.rammedElapsed = 0.001;
							peer.ramDirX = peer.visX >= playerX ? 1 : -1;
							channel?.sendHit({ targetPlayerId: peer.playerId, kind: 'nitro' });
							distance += 40;
							bonusDistance += 40;
							audio.playRamFlip();
							vibrate(26);
							scene3d.burstSparks(peer.visX, 1.0, relZ, 16, 'cyan');
							showCallout(`⚡ 氮气撞飞 ${peer.name}！+40m`);
						} else {
							// Both invincible -> push apart with sparks
							targetX = Math.max(PLAYER_MIN_X, Math.min(PLAYER_MAX_X, playerX + (playerX >= peer.visX ? 1.1 : -1.1)));
							scene3d.burstSparks((playerX + peer.visX) * 0.5, 0.9, relZ * 0.5, 10, 'cyan');
						}
						continue;
					}

					if (peer.nitro) {
						if (nitroGraceTimer <= 0) {
							crashReason = `⚡ 被 ${peer.name} 的氮气小猫车撞飞！`;
							crashPeerNote = `被 ${peer.name} 的氮气小猫车撞飞`;
							break;
						}
						continue;
					}

					if (nitroGraceTimer <= 0) {
						if (dz > 0.68) {
							if (relZ < 0) {
								// Peer is ahead, I am behind -> I lose!
								channel?.sendHit({ targetPlayerId: peer.playerId, kind: 'rear' });
								crashReason = `💥 追尾撞上 ${peer.name} 啦！`;
								crashPeerNote = `追尾撞上了 ${peer.name}`;
								break;
							} else if (peer.rearSparkCooldown <= 0) {
								// I am ahead, peer hit my rear -> I survive!
								peer.rearSparkCooldown = 1.2;
								scene3d.burstSparks(playerX, 0.85, 0.9, 10, 'gold');
								showCallout(`✦ 险胜！${peer.name} 追尾翻车`);
							}
						} else {
							// Side-by-side collision -> both lose!
							channel?.sendHit({ targetPlayerId: peer.playerId, kind: 'side' });
							crashReason = `💥 与 ${peer.name} 侧面相撞，同归于尽！`;
							crashPeerNote = `与 ${peer.name} 侧面相撞同归于尽`;
							break;
						}
					}
				}
			}

			if (distance >= nextMilestone) {
				showCallout(`☕ 突破 ${nextMilestone.toLocaleString()} m！`);
				audio.playMilestone();
				nextMilestone += 500;
			}

			if (now - lastNetSendAt >= 65) {
				lastNetSendAt = now;
				broadcastState(true, effectiveSpeed);
			}

			distEl.textContent = Math.floor(distance).toLocaleString();
			kmhEl.textContent = `${Math.round(effectiveSpeed * 3.6)} km/h`;
			nmEl.textContent = String(nearMisses);

			scene3d.syncPeers(dt, runElapsedSec, peerRenderList);
			scene3d.stepVisuals(dt, runElapsedSec, playerX, playerVx, effectiveSpeed, trackPos, false, 0, nitroActive, fogAmount);
			scene3d.render();
			updateOffscreenEdgeIndicators();

			if (crashReason) {
				void triggerCrash(crashReason, crashPeerNote);
			}
		} else if (phase === 'title') {
			idleSec += dt;
			const idleX = Math.sin(idleSec * 0.9) * 1.4;
			scene3d.syncPeers(dt, idleSec, peerRenderList);
			scene3d.stepVisuals(dt, idleSec, idleX, Math.cos(idleSec * 0.9) * 1.2, 26, idleSec * 14, false, 0, false, 0);
			scene3d.render();
			updateOffscreenEdgeIndicators();
		} else if (phase === 'gameover') {
			crashElapsed += dt;
			fogVeil.style.opacity = '0';
			scene3d.syncPeers(dt, runElapsedSec, peerRenderList);
			scene3d.stepVisuals(dt, runElapsedSec, playerX, 0, Math.max(0, 16 - crashElapsed * 22), trackPos, true, crashElapsed, false, 0);
			scene3d.render();
			updateOffscreenEdgeIndicators();
		}

		rafId = window.requestAnimationFrame(tick);
	};
	rafId = window.requestAnimationFrame(tick);

	return {
		destroy() {
			disposed = true;
			window.cancelAnimationFrame(rafId);
			window.clearTimeout(toastTimer);
			window.clearTimeout(calloutTimer);
			window.clearInterval(pingTimer);
			clearEdgeIndicators();
			ro.disconnect();
			canvas.removeEventListener('pointerdown', onPointerDown);
			canvas.removeEventListener('pointerup', onPointerUp);
			canvas.removeEventListener('pointercancel', onPointerUp);
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('keyup', onKeyUp, true);
			delete window.document.body.dataset.gameKeyboardLock;
			delete window.document.body.dataset.gamePlaying;
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
			if (channel) {
				channel.sendLeave();
				channel.dispose();
				channel = null;
			}
			audio.destroy();
			scene3d.destroy();
			root.remove();
		},
	};
}
