/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type PariDashRankingScope = 'weekly' | 'all';

export type PariDashRankingUser = {
	id: string;
	name: string | null;
	username: string;
	host: string | null;
	avatarUrl: string | null;
};

export type PariDashRankingEntry = {
	rank: number;
	recordId: string;
	score: number;
	nearMisses: number;
	playedAt: string;
	user: PariDashRankingUser;
};

export type PariDashRankingResponse = {
	gameId: 'pari-dash';
	scope: PariDashRankingScope;
	weekKey: string;
	weekResetAt: string;
	entries: PariDashRankingEntry[];
	me: {
		bestScore: number;
		rank: number;
	} | null;
};

export type PariDashStartResponse = {
	runToken: string;
	startedAt: string;
	weekKey: string;
	weekResetAt: string;
};

export type PariDashSubmitResponse = {
	recordId: string | null;
	score: number;
	nearMisses: number;
	weekKey: string;
	weeklyBest: number;
	allTimeBest: number;
	weeklyRank: number | null;
	allTimeRank: number | null;
	isNewWeeklyBest: boolean;
	isNewAllTimeBest: boolean;
};

export type PariDashSharePayload = {
	text: string;
};

export type PariDashPeerState = {
	playerId: string;
	name: string;
	x: number;
	trackPos: number;
	speed: number;
	themeId: number;
	nitro: boolean;
	playing: boolean;
	ts: number;
};

export type PariDashHitEvent = {
	fromPlayerId: string;
	fromName: string;
	targetPlayerId: string;
	kind: 'side' | 'nitro' | 'rear';
};

export type PariDashWelcomePayload = {
	playerId: string;
	serverNow: number;
	worldSeed: number;
	claimedPickups: number[];
};

export type PariDashPickupEvent = {
	pickupId: number;
	playerId: string;
	name: string;
};

export type PariDashRamEvent = {
	carKey: string;
	fromX: number;
	playerId: string;
};

export type PariDashChannelAdapter = {
	onWelcome: (cb: (payload: PariDashWelcomePayload) => void) => void;
	onState: (cb: (payload: PariDashPeerState) => void) => void;
	onHit: (cb: (payload: PariDashHitEvent) => void) => void;
	onPickup: (cb: (payload: PariDashPickupEvent) => void) => void;
	onRam: (cb: (payload: PariDashRamEvent) => void) => void;
	onPong: (cb: (payload: { ts: number; serverNow: number }) => void) => void;
	onLeave: (cb: (payload: { playerId: string }) => void) => void;
	sendState: (payload: {
		x: number;
		trackPos: number;
		speed: number;
		themeId: number;
		nitro: boolean;
		playing: boolean;
	}) => void;
	sendHit: (payload: {
		targetPlayerId: string;
		kind: 'side' | 'nitro' | 'rear';
	}) => void;
	sendPickup: (payload: { pickupId: number }) => void;
	sendRam: (payload: { carKey: string; fromX: number }) => void;
	sendPing: (payload: { ts: number }) => void;
	sendLeave: () => void;
	dispose: () => void;
};

export type PariDashMountOptions = {
	user: {
		id: string;
		name: string;
		username: string;
		avatarUrl: string | null;
	} | null;
	gameUrl: string;
	onStartRun: () => Promise<PariDashStartResponse>;
	onSubmitScore: (payload: {
		runToken: string;
		score: number;
		nearMisses: number;
		durationMs: number;
	}) => Promise<PariDashSubmitResponse>;
	onFetchRanking: (scope: PariDashRankingScope) => Promise<PariDashRankingResponse>;
	connectChannel?: () => PariDashChannelAdapter | null;
	onShare?: (payload: PariDashSharePayload) => Promise<void> | void;
	onExit?: () => void;
};

export type PariDashHandle = {
	destroy: () => void;
};
