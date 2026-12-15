/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { LANE_X } from './scene-3d.js';
import type { VehicleKind } from './scene-3d.js';

export const WORLD_EPOCH_SEC = 1_760_000_000;
export const TRAFFIC_FLOW_SPEED = 18; // Uniform m/s so adjacent lanes never drift into a 4-lane wall
export const WAVE_LEN = 36;
export const NITRO_SLOT_LEN = 380;
export const FOG_BLOCK_LEN = 1600;
export const FOG_ZONE_LEN = 210;

export type WorldVehicleSpec = {
	carKey: string;
	waveIdx: number;
	lane: number;
	x: number;
	worldPos: number;
	relZ: number;
	kind: VehicleKind;
	colorHex: number;
};

export type WorldPickupSpec = {
	pickupId: number;
	lane: number;
	x: number;
	worldPos: number;
	relZ: number;
};

const SEDAN_COLORS = [0xf7d8b5, 0xc9a3f2, 0x93d4c7, 0xf29fb4, 0xa8c8f5, 0xf5df8e] as const;
const VAN_COLORS = [0xfff5e4, 0xd8c2f0, 0xbbe0d4] as const;
const BUS_COLORS = [0xd48b4b, 0x9b59b6, 0xe27d60] as const;

function hashU32(seed: number, a: number, b: number): number {
	let h = (Math.imul(seed | 0, 374761393) ^ Math.imul(a | 0, 668265263) ^ Math.imul(b | 0, 2147483647)) >>> 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
	return (h ^ (h >>> 16)) >>> 0;
}

function hash01(seed: number, a: number, b: number): number {
	return hashU32(seed, a, b) / 4294967296;
}

function getGuaranteedOpenLane(seed: number, waveIdx: number): { openLane: number; wideJump: boolean } {
	const pairIdx = Math.floor(waveIdx / 2);
	const isOdd = (waveIdx & 1) !== 0;
	const baseLane = hashU32(seed, pairIdx, 11) % 4;
	if (!isOdd) return { openLane: baseLane, wideJump: false };
	const nextBase = hashU32(seed, pairIdx + 1, 11) % 4;
	const diff = nextBase - baseLane;
	if (Math.abs(diff) <= 1) return { openLane: nextBase, wideJump: false };
	return { openLane: baseLane + Math.sign(diff), wideJump: Math.abs(diff) >= 3 };
}

export function getWorldVehiclesInView(
	trackPos: number,
	worldSec: number,
	worldSeed: number,
	minRelZ = -156,
	maxRelZ = 14,
): WorldVehicleSpec[] {
	// relZ = trackPos - carWorldPos -> carWorldPos in [trackPos - maxRelZ, trackPos - minRelZ]
	const flowOffset = TRAFFIC_FLOW_SPEED * worldSec;
	const minWorldPos = trackPos - maxRelZ;
	const maxWorldPos = trackPos - minRelZ;
	const minWave = Math.floor((minWorldPos - flowOffset) / WAVE_LEN) - 1;
	const maxWave = Math.floor((maxWorldPos - flowOffset) / WAVE_LEN) + 1;

	const out: WorldVehicleSpec[] = [];
	for (let waveIdx = minWave; waveIdx <= maxWave; waveIdx++) {
		const { openLane, wideJump } = getGuaranteedOpenLane(worldSeed, waveIdx);
		const candidates = [0, 1, 2, 3].filter((l) => l !== openLane);

		// Deterministic shuffle of the 3 non-open lanes
		for (let i = candidates.length - 1; i > 0; i--) {
			const j = hashU32(worldSeed, waveIdx, 20 + i) % (i + 1);
			const tmp = candidates[i]!;
			candidates[i] = candidates[j]!;
			candidates[j] = tmp;
		}

		const countRoll = hash01(worldSeed, waveIdx, 31);
		let carCount = countRoll < 0.28 ? 1 : countRoll < 0.72 ? 2 : 3;
		if (wideJump && carCount > 2) carCount = 2;

		for (let i = 0; i < carCount; i++) {
			const lane = candidates[i]!;
			const kindRoll = hash01(worldSeed, waveIdx, 40 + lane);
			const kind: VehicleKind = kindRoll < 0.58 ? 'sedan' : kindRoll < 0.84 ? 'van' : 'bus';
			const colorPalette = kind === 'sedan' ? SEDAN_COLORS : kind === 'van' ? VAN_COLORS : BUS_COLORS;
			const colorHex = colorPalette[hashU32(worldSeed, waveIdx, 50 + lane) % colorPalette.length]!;
			const stagger = hash01(worldSeed, waveIdx, 60 + lane) * 11;
			const worldPos = waveIdx * WAVE_LEN + stagger + flowOffset;
			const relZ = trackPos - worldPos;
			if (relZ < minRelZ || relZ > maxRelZ) continue;
			out.push({
				carKey: `${waveIdx}:${lane}`,
				waveIdx,
				lane,
				x: LANE_X[lane]!,
				worldPos,
				relZ,
				kind,
				colorHex,
			});
		}
	}
	return out;
}

export function pickSafeStartLaneX(trackPos: number, worldSec: number, worldSeed: number, occupiedXs: readonly number[] = []): number {
	const nearby = getWorldVehiclesInView(trackPos, worldSec, worldSeed, -40, 12);
	let bestLane = 1;
	let bestScore = -1e9;
	for (let lane = 0; lane < 4; lane++) {
		const lx = LANE_X[lane]!;
		let score = 0;
		for (const v of nearby) {
			if (v.lane === lane) {
				const distZ = Math.abs(v.relZ);
				score -= distZ < 10 ? 1000 : (50 - distZ) * 4;
			}
		}
		for (const ox of occupiedXs) {
			if (Math.abs(ox - lx) < 1.2) score -= 500;
		}
		if (score > bestScore) {
			bestScore = score;
			bestLane = lane;
		}
	}
	return LANE_X[bestLane]!;
}

export function getWorldPickupsInView(
	trackPos: number,
	worldSeed: number,
	claimedIds: ReadonlySet<number>,
	minRelZ = -148,
	maxRelZ = 12,
): WorldPickupSpec[] {
	const minWorldPos = trackPos - maxRelZ;
	const maxWorldPos = trackPos - minRelZ;
	const minSlot = Math.floor(minWorldPos / NITRO_SLOT_LEN) - 1;
	const maxSlot = Math.floor(maxWorldPos / NITRO_SLOT_LEN) + 1;

	const out: WorldPickupSpec[] = [];
	for (let slotIdx = minSlot; slotIdx <= maxSlot; slotIdx++) {
		if (slotIdx === 0 || claimedIds.has(slotIdx)) continue;
		// ~62% of 380m slots spawn a Nitro pickup -> avg ~610m spacing (slightly more frequent & lively)
		if (hash01(worldSeed, slotIdx, 101) >= 0.62) continue;
		const worldPos = slotIdx * NITRO_SLOT_LEN + 95 + hash01(worldSeed, slotIdx, 102) * 190;
		const relZ = trackPos - worldPos;
		if (relZ < minRelZ || relZ > maxRelZ) continue;
		const lane = hashU32(worldSeed, slotIdx, 103) % 4;
		out.push({
			pickupId: slotIdx,
			lane,
			x: LANE_X[lane]!,
			worldPos,
			relZ,
		});
	}
	return out;
}

export function getWorldFogAmount(trackPos: number, worldSeed: number): { amount: number; blockIdx: number } {
	const blockIdx = Math.floor(trackPos / FOG_BLOCK_LEN);
	if (blockIdx === 0) return { amount: 0, blockIdx };
	// ~44% of 1600m highway blocks contain a short 210m mist bank (~4-5s drive-through)
	if (hash01(worldSeed, blockIdx, 201) >= 0.44) return { amount: 0, blockIdx };
	const offsetInBlock = 380 + hash01(worldSeed, blockIdx, 202) * (FOG_BLOCK_LEN - FOG_ZONE_LEN - 560);
	const startPos = blockIdx * FOG_BLOCK_LEN + offsetInBlock;
	const local = trackPos - startPos;
	if (local <= 0 || local >= FOG_ZONE_LEN) return { amount: 0, blockIdx };
	const fade = 40;
	if (local < fade) return { amount: local / fade, blockIdx };
	if (local > FOG_ZONE_LEN - fade) return { amount: (FOG_ZONE_LEN - local) / fade, blockIdx };
	return { amount: 1, blockIdx };
}
