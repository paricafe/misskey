/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, markRaw, ref, shallowRef, watch } from 'vue';
import type { ComputedRef, Ref, ShallowRef, WatchStopHandle } from 'vue';
import type * as Misskey from 'misskey-js';
import type { BasicTimelineType } from '@/timelines.js';
import { isBasicTimeline } from '@/timelines.js';
import { applyNoteStreamEditPatch, mergeLiveNoteCapture } from '@/composables/use-note-capture.js';
import type { IPaginator, MisskeyEntity } from '@/utility/paginator.js';
import { Paginator } from '@/utility/paginator.js';
import { useStream } from '@/stream.js';
import { isDirectMessageNote } from '@/utility/unified-chat.js';
import { globalEvents } from '@/events.js';
import type { NoteStreamUpdatedPayload } from '@/events.js';
import { instance } from '@/instance.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { host } from '@@/js/config.js';
import { enqueueClassicMfmWarmup } from '@/utility/mfm-warmup.js';
import { extractSpeculativeNoteMfmTexts } from '@@/js/speculative-note-endpoints.js';
import {
	buildTimelineSnapshotAccountScope,
	registerTimelineSnapshotPurgeListener,
} from '@@/js/timeline-snapshot-cache.js';
import { $i } from '@/i.js';
import {
	cancelFrontendWarmup,
	cancelFrontendWarmupGroup,
	enqueueFrontendWarmup,
	holdFrontendBootGate,
	markFrontendBootSettled,
} from '@/utility/route-warmup.js';

export type TimelineCacheSrc = BasicTimelineType | `list:${string}`;

export type TimelineFilter = {
	withRenotes: boolean;
	withReplies: boolean;
	withSensitive: boolean;
	onlyFiles: boolean;
};

export type EffectiveTimelineFilter = {
	withRenotes: boolean;
	withReplies: boolean;
	onlyFiles: boolean;
};

export type TimelineSoundHandler = (note: Misskey.entities.Note) => void;

export const MAX_BACKGROUND_ENTRIES = 8;
export const MAX_PREWARM_PINNED_LISTS = 4;
export const BACKGROUND_TOP_SCROLL_TOLERANCE_PX = 4;
export const BACKGROUND_MIDWAY_TRIM_THRESHOLD = 120;
export const BACKGROUND_ANCHOR_TAIL_BUFFER = 45;

export function trimTimelinePaginatorForBackground(
	paginator: IPaginator<Misskey.entities.Note>,
	options: { atTopStationary: boolean; anchorEndIndex: number },
): boolean {
	const len = paginator.items.value.length;
	if (options.atTopStationary) {
		if (len <= 30) return false;
		if (paginator.trimTo) {
			return paginator.trimTo(30);
		}
		paginator.trim();
		return paginator.items.value.length < len;
	}
	if (len <= BACKGROUND_MIDWAY_TRIM_THRESHOLD || options.anchorEndIndex <= 0) {
		return false;
	}
	const keepCount = Math.max(30, options.anchorEndIndex + BACKGROUND_ANCHOR_TAIL_BUFFER);
	if (keepCount >= len) return false;
	return paginator.trimTo?.(keepCount) ?? false;
}

export function isHighTrafficTimeline(src: TimelineCacheSrc): boolean {
	return src === 'global';
}

const PREWARM_AFTER_INIT_DELAY_MS = 120;
const PREWARM_STAGGER_MS = 300;
const RECONNECT_STAGGER_MS = 200;
const STALE_SYNC_THRESHOLD_MS = 30_000;
const SWITCH_STALE_THRESHOLD_MS = 15_000;
const HIGH_TRAFFIC_IDLE_DISCONNECT_MS = 5_000;
const BACKGROUND_POLL_MULTIPLIER = 2;
const BACKGROUND_PREPEND_DELAY_MS = 120;

export type TimelineStreamLike = {
	readonly state?: 'initializing' | 'reconnecting' | 'connected';
	useChannel: <C extends keyof Misskey.Channels>(
		channel: C,
		params?: Misskey.Channels[C]['params'],
		name?: string,
	) => Misskey.IChannelConnection<Misskey.Channels[C]>;
	on: (event: '_connected_' | '_disconnected_', fn: () => void) => unknown;
	off?: (event: '_connected_' | '_disconnected_', fn: () => void) => unknown;
};

export type TimelineCacheDeps = {
	getStream: () => TimelineStreamLike;
	isRealtimeMode: () => boolean;
	watchRealtimeMode: (cb: (enabled: boolean) => void) => WatchStopHandle;
	getPollingIntervalMs: () => number;
	getNotesPerOneAd: () => number;
	getVisibilityState: () => DocumentVisibilityState;
	createPaginator: (src: TimelineCacheSrc, filterRef: ShallowRef<EffectiveTimelineFilter>) => IPaginator<Misskey.entities.Note>;
	now: () => number;
	prewarmAfterInitDelayMs: number;
	prewarmStaggerMs: number;
	reconnectStaggerMs: number;
	highTrafficDisconnectDelayMs: number;
	enqueuePrewarmTask?: (task: {
		id: string;
		staggerMs: number;
		run: (signal: AbortSignal) => Promise<void>;
	}) => void;
	cancelPrewarmTask?: (id: string) => void;
	cancelPrewarmTasks?: () => void;
	enqueueMfmWarmup?: (id: string, texts: readonly string[]) => void;
};

export function resolveEffectiveFilter(src: TimelineCacheSrc, filter: TimelineFilter): EffectiveTimelineFilter {
	if (src === 'local' || src === 'social') {
		return {
			withRenotes: filter.withRenotes,
			withReplies: filter.withReplies,
			onlyFiles: filter.onlyFiles,
		};
	}
	return {
		withRenotes: filter.withRenotes,
		withReplies: false,
		onlyFiles: filter.onlyFiles,
	};
}

export function serializeEffectiveFilter(effective: EffectiveTimelineFilter): string {
	return `${effective.withRenotes ? 1 : 0}|${effective.withReplies ? 1 : 0}|${effective.onlyFiles ? 1 : 0}`;
}

function defaultPollingIntervalMs(): number {
	const base = 10_000;
	const level = prefer.s?.pollingInterval;
	if (level === 1) return base * 1.5 * 1.5;
	if (level === 2) return base * 1.5;
	return base;
}

function defaultCreatePaginator(
	src: TimelineCacheSrc,
	filterRef: ShallowRef<EffectiveTimelineFilter>,
): IPaginator<Misskey.entities.Note> {
	if (src === 'home') {
		return markRaw(new Paginator('notes/timeline', {
			computedParams: computed(() => ({
				withRenotes: filterRef.value.withRenotes,
				withFiles: filterRef.value.onlyFiles ? true : undefined,
				excludeDirectMessages: true,
			})),
			useShallowRef: true,
			allowBootPrefetch: true,
		}));
	}
	if (src === 'local') {
		return markRaw(new Paginator('notes/local-timeline', {
			computedParams: computed(() => ({
				withRenotes: filterRef.value.withRenotes,
				withReplies: filterRef.value.withReplies,
				withFiles: filterRef.value.onlyFiles ? true : undefined,
			})),
			useShallowRef: true,
			allowBootPrefetch: true,
		}));
	}
	if (src === 'social') {
		return markRaw(new Paginator('notes/hybrid-timeline', {
			computedParams: computed(() => ({
				withRenotes: filterRef.value.withRenotes,
				withReplies: filterRef.value.withReplies,
				withFiles: filterRef.value.onlyFiles ? true : undefined,
				excludeDirectMessages: true,
			})),
			useShallowRef: true,
			allowBootPrefetch: true,
		}));
	}
	if (src === 'global') {
		return markRaw(new Paginator('notes/global-timeline', {
			computedParams: computed(() => ({
				withRenotes: filterRef.value.withRenotes,
				withFiles: filterRef.value.onlyFiles ? true : undefined,
			})),
			useShallowRef: true,
			allowBootPrefetch: true,
		}));
	}
	const listId = src.slice('list:'.length);
	return markRaw(new Paginator('notes/user-list-timeline', {
		computedParams: computed(() => ({
			withRenotes: filterRef.value.withRenotes,
			withFiles: filterRef.value.onlyFiles ? true : undefined,
			listId,
			excludeDirectMessages: true,
		})),
		useShallowRef: true,
		allowBootPrefetch: true,
	}));
}

function createDefaultDeps(): TimelineCacheDeps {
	return {
		getStream: () => useStream(),
		isRealtimeMode: () => store.s.realtimeMode,
		watchRealtimeMode: (cb) => watch(() => store.r.realtimeMode.value, (val) => cb(val)),
		getPollingIntervalMs: defaultPollingIntervalMs,
		getNotesPerOneAd: () => instance.notesPerOneAd ?? 0,
		getVisibilityState: () => (typeof window !== 'undefined' && typeof window.document !== 'undefined' ? window.document.visibilityState : 'visible'),
		createPaginator: defaultCreatePaginator,
		now: () => Date.now(),
		prewarmAfterInitDelayMs: PREWARM_AFTER_INIT_DELAY_MS,
		prewarmStaggerMs: PREWARM_STAGGER_MS,
		reconnectStaggerMs: RECONNECT_STAGGER_MS,
		highTrafficDisconnectDelayMs: HIGH_TRAFFIC_IDLE_DISCONNECT_MS,
		enqueuePrewarmTask: (task) => {
			enqueueFrontendWarmup({
				id: task.id,
				group: 'timeline:bg-tabs',
				lane: 'idle',
				priority: 2,
				mode: 'repeatable',
				resource: 'network',
				interTaskDelayMs: task.staggerMs,
				run: task.run,
			});
		},
		cancelPrewarmTask: cancelFrontendWarmup,
		cancelPrewarmTasks: () => {
			cancelFrontendWarmupGroup('timeline:bg-tabs');
		},
		enqueueMfmWarmup: enqueueClassicMfmWarmup,
	};
}

export class TimelineCacheEntry {
	public readonly src: TimelineCacheSrc;
	public readonly paginator: IPaginator<Misskey.entities.Note>;
	public readonly initialized: Ref<boolean> = ref(false);
	public readonly isActive: Ref<boolean> = ref(false);
	public readonly isAtTop: Ref<boolean> = ref(true);
	public readonly isSyncing: ComputedRef<boolean>;
	public readonly highTraffic: boolean;
	public scrollTop = 0;
	public lastAnchorEndIndex = 0;
	public measuredHeights = new Map<string, number>();
	public lastSyncedAt = 0;
	public lastUsedAt = 0;
	public needsRefresh = false;
	public disconnectedWhileInactive = false;

	private readonly deps: TimelineCacheDeps;
	private readonly filterRef: ShallowRef<EffectiveTimelineFilter>;
	private filterSignature: string;
	private filterGeneration = 0;
	private adInsertionCounter = 0;
	private pendingPrependNotes: (Misskey.entities.Note & MisskeyEntity)[] = [];
	private prependRafId: number | null = null;
	private prependTimeoutId: number | null = null;
	private pollTimeoutId: number | null = null;
	private idleDisconnectTimer: number | null = null;
	private initPromise: Promise<void> | null = null;
	private soundHandler: TimelineSoundHandler | null = null;
	private anchorEndIndexProvider: (() => number) | null = null;
	private panelVisibleProvider: (() => boolean) | null = null;
	private channelConn: { dispose: () => void } | null = null;
	private disposed = false;
	private pollStaggerIndex = 0;
	private backgroundRefreshActive = false;
	private backgroundRefreshGeneration = 0;

	constructor(src: TimelineCacheSrc, initialFilter: TimelineFilter, deps: TimelineCacheDeps) {
		this.src = src;
		this.highTraffic = isHighTrafficTimeline(src);
		this.deps = deps;
		const effective = resolveEffectiveFilter(src, initialFilter);
		this.filterRef = shallowRef(effective);
		this.filterSignature = serializeEffectiveFilter(effective);
		this.paginator = deps.createPaginator(src, this.filterRef);
		this.paginator.onAuthError ??= () => {
			this.initialized.value = false;
		};
		this.isSyncing = computed(() => this.paginator.fetchingNewer.value || this.paginator.refreshing.value);
		this.lastUsedAt = deps.now();
	}

	public setSoundHandler(handler: TimelineSoundHandler | null): void {
		this.soundHandler = handler;
	}

	public setViewportHooks(hooks: { getAnchorEndIndex: () => number; isPanelVisible: () => boolean } | null): void {
		this.anchorEndIndexProvider = hooks?.getAnchorEndIndex ?? null;
		this.panelVisibleProvider = hooks?.isPanelVisible ?? null;
	}

	public isPanelMountedVisible(): boolean {
		return this.panelVisibleProvider?.() ?? false;
	}

	public trimForBackground(anchorEndIndexOverride?: number): boolean {
		if (this.disposed) return false;
		const anchorEndIndex = anchorEndIndexOverride ?? this.anchorEndIndexProvider?.() ?? this.lastAnchorEndIndex;
		if (anchorEndIndex > 0) {
			this.lastAnchorEndIndex = anchorEndIndex;
		}
		const atTopStationary = this.isAtTop.value && this.scrollTop <= BACKGROUND_TOP_SCROLL_TOLERANCE_PX;
		const trimmed = trimTimelinePaginatorForBackground(this.paginator, {
			atTopStationary,
			anchorEndIndex,
		});
		if (trimmed && this.measuredHeights.size > this.paginator.items.value.length) {
			const retainedIds = new Set(this.paginator.items.value.map(item => item.id));
			for (const id of this.measuredHeights.keys()) {
				if (!retainedIds.has(id)) {
					this.measuredHeights.delete(id);
				}
			}
		}
		if (atTopStationary) {
			this.lastAnchorEndIndex = 0;
		}
		return trimmed;
	}

	public setPollStaggerIndex(index: number): void {
		this.pollStaggerIndex = Math.max(0, index);
	}

	public markVisibilityStale(): void {
		this.needsRefresh = true;
	}

	public hasInFlightInit(): boolean {
		return this.initPromise != null;
	}

	public onStreamConnected(): void {
		this.maybeBridgeBootPrefetch();
	}

	public markStreamDisconnectGap(cursorOverride?: string | null): void {
		if (this.disposed) return;
		if (!this.initialized.value && this.initPromise == null) return;
		const cursor = cursorOverride !== undefined
			? cursorOverride
			: (this.paginator.getNewestCursorId?.() ?? null);
		this.paginator.markCatchUpGap?.(cursor);
	}

	private maybeBridgeBootPrefetch(): void {
		if (this.disposed || !this.initialized.value || this.paginator.error.value) return;
		if (!this.deps.isRealtimeMode() || this.channelConn == null) return;
		const stream = this.deps.getStream();
		if (stream.state !== undefined && stream.state !== 'connected') return;
		const bridge = this.paginator.claimBootPrefetchCatchUp?.() ?? null;
		if (!bridge) return;
		if (bridge.kind === 'empty') {
			const generation = this.filterGeneration;
			void this.paginator.softReload({ preserveLiveItems: true }).then((committed) => {
				if (this.disposed || generation !== this.filterGeneration || committed === false) return;
				this.lastSyncedAt = this.deps.now();
				this.initialized.value = !this.paginator.error.value;
			});
			return;
		}
		void this.syncNewer();
	}

	public ensureInitialized(options?: { background?: boolean }): Promise<void> {
		if (this.disposed) return Promise.resolve();
		if (this.initialized.value && !this.paginator.error.value) {
			return Promise.resolve();
		}
		const isBackground = Boolean(options?.background);
		if (this.initPromise != null) {
			return this.initPromise;
		}
		const releaseHold = !isBackground ? holdFrontendBootGate(`timeline:init:${this.src}`) : null;
		const holder: { run: Promise<void> | null } = { run: null };
		const initOptions = !isBackground ? { ...options, preserveLiveItems: true } : options;
		const run = (async () => {
			try {
				await this.paginator.init(initOptions);
				if (this.disposed || this.initPromise !== holder.run) return;
				if (!this.paginator.error.value) {
					this.lastSyncedAt = this.deps.now();
					this.initialized.value = true;
					this.needsRefresh = false;
					this.maybeBridgeBootPrefetch();
					if (this.paginator.hasPendingCatchUpGap?.() && this.deps.getVisibilityState() === 'visible') {
						void this.syncNewer();
					}
				} else {
					this.initialized.value = false;
				}
			} finally {
				releaseHold?.();
				if (!this.disposed && this.isActive.value && this.initPromise === holder.run) {
					markFrontendBootSettled();
				}
			}
		})().finally(() => {
			if (this.initPromise === holder.run) {
				this.initPromise = null;
			}
		});
		holder.run = run;
		this.initPromise = run;
		return run;
	}

	public syncNewer(options?: { silent?: boolean }): Promise<void> {
		if (this.disposed) return Promise.resolve();
		if (!this.initialized.value) {
			if (this.paginator.error.value && !this.paginator.fetching.value) {
				return this.ensureInitialized();
			}
			return Promise.resolve();
		}
		if (this.paginator.fetching.value || this.paginator.refreshing.value || this.paginator.error.value) {
			return Promise.resolve();
		}
		if (this.needsRefresh) return this.softRefresh({ silent: options?.silent });
		if (this.paginator.hasEmptyCatchUpGap?.()) {
			return this.softRefresh({ silent: options?.silent, preserveLiveItems: true });
		}
		const generation = this.filterGeneration;
		return this.paginator.fetchNewer({
			catchUp: true,
			silent: options?.silent,
			toQueue: () => this.shouldQueueIncoming(),
			trim: true,
			onAuthError: () => {
				this.needsRefresh = false;
				this.initialized.value = false;
			},
		}).then(async () => {
			if (this.disposed || generation !== this.filterGeneration) return;
			if (this.paginator.error.value) {
				this.needsRefresh = false;
				this.initialized.value = false;
				return;
			}
			if (this.paginator.syncError?.value != null) {
				return;
			}
			if (this.paginator.hasPendingCatchUpGap?.() && this.deps.getVisibilityState() === 'visible') {
				await this.syncNewer({ silent: options?.silent });
				return;
			}
			this.lastSyncedAt = this.deps.now();
		});
	}

	public softRefresh(options?: { background?: boolean; silent?: boolean; preserveLiveItems?: boolean }): Promise<void> {
		if (this.disposed) return Promise.resolve();
		this.adInsertionCounter = 0;
		this.needsRefresh = false;
		const isBackground = options?.background === true;
		const isSilent = isBackground || options?.silent === true;
		const refreshGen = isBackground ? ++this.backgroundRefreshGeneration : 0;
		if (isBackground) this.backgroundRefreshActive = true;
		const generation = this.filterGeneration;
		return this.paginator.softReload({
			...options,
			onAuthError: () => {
				this.needsRefresh = false;
				this.initialized.value = false;
			},
			onFeedDenied: () => {
				this.needsRefresh = false;
				this.initialized.value = false;
			},
		}).then((committed) => {
			if (this.disposed || generation !== this.filterGeneration) return;
			if (committed === false) {
				if (!this.paginator.error.value) {
					this.needsRefresh = true;
				}
				return;
			}
			this.lastSyncedAt = this.deps.now();
			this.initialized.value = !this.paginator.error.value;
			if (!isBackground && this.initialized.value && this.paginator.hasPendingCatchUpGap?.() && this.deps.getVisibilityState() === 'visible') {
				void this.syncNewer({ silent: isSilent });
			}
		}).finally(() => {
			if (isBackground && this.backgroundRefreshGeneration === refreshGen) {
				this.backgroundRefreshActive = false;
			}
		});
	}

	public cancelBackgroundPrewarm(): void {
		if (this.disposed || this.isActive.value) return;
		if (this.backgroundRefreshActive) {
			this.backgroundRefreshGeneration += 1;
			this.backgroundRefreshActive = false;
			this.needsRefresh = true;
			this.paginator.cancelPending?.();
			return;
		}
		if (this.initPromise != null && !this.initialized.value) {
			this.initPromise = null;
			this.paginator.cancelPending?.();
		}
	}

	public updateFilter(nextFilter: TimelineFilter): boolean {
		if (this.disposed) return false;
		const effective = resolveEffectiveFilter(this.src, nextFilter);
		const nextSig = serializeEffectiveFilter(effective);
		if (nextSig === this.filterSignature) {
			return false;
		}
		this.filterGeneration++;
		this.cancelPrependFlush();
		this.pendingPrependNotes = [];
		this.filterSignature = nextSig;
		this.filterRef.value = effective;

		if (this.deps.isRealtimeMode() && this.channelConn != null) {
			this.disconnectChannel();
			this.connectChannel();
		}

		if (this.initialized.value || this.initPromise != null) {
			this.initPromise = null;
			this.paginator.cancelPending?.();
			this.needsRefresh = true;
			if (this.isActive.value) {
				if (this.initialized.value) void this.softRefresh();
				else void this.ensureInitialized();
			}
		}
		return true;
	}

	private clearIdleDisconnectTimer(): void {
		if (this.idleDisconnectTimer != null) {
			globalThis.clearTimeout(this.idleDisconnectTimer);
			this.idleDisconnectTimer = null;
		}
	}

	private scheduleIdleDisconnect(): void {
		if (this.idleDisconnectTimer != null || this.channelConn == null) return;
		this.idleDisconnectTimer = globalThis.setTimeout(() => {
			this.idleDisconnectTimer = null;
			if (this.disposed || this.isActive.value) return;
			if (this.channelConn != null) {
				this.disconnectChannel();
				this.disconnectedWhileInactive = true;
				this.markStreamDisconnectGap();
			}
		}, Math.max(0, this.deps.highTrafficDisconnectDelayMs)) as unknown as number;
	}

	public syncTransport(): void {
		if (this.disposed) return;
		if (this.deps.isRealtimeMode()) {
			this.stopPolling();
			if (this.highTraffic && !this.isActive.value) {
				if (this.channelConn != null) {
					this.scheduleIdleDisconnect();
				}
				return;
			}
			this.clearIdleDisconnectTimer();
			if (this.channelConn == null) {
				this.connectChannel();
				this.maybeBridgeBootPrefetch();
			}
		} else {
			this.clearIdleDisconnectTimer();
			this.disconnectChannel();
			this.schedulePolling();
		}
	}

	public onVisibilityChange(visible: boolean): void {
		if (this.disposed) return;
		if (!visible) {
			this.stopPolling();
			return;
		}
		if (this.isActive.value && this.isAtTop.value && this.paginator.queuedAheadItemsCount.value > 0) {
			this.paginator.releaseQueue();
		}
		if (!this.deps.isRealtimeMode()) {
			this.schedulePolling();
		}
	}

	public enqueueIncomingNote(note: Misskey.entities.Note & MisskeyEntity): void {
		if (this.disposed) return;
		this.adInsertionCounter++;
		const perAd = this.deps.getNotesPerOneAd();
		if (perAd > 0 && this.adInsertionCounter % perAd === 0) {
			note._shouldInsertAd_ = true;
		}
		this.pendingPrependNotes.push(note);
		this.schedulePrependFlush();
	}

	private shouldQueueIncoming(): boolean {
		if (!this.isAtTop.value) return true;
		if (this.isActive.value && this.deps.getVisibilityState() === 'hidden') return true;
		return false;
	}

	private schedulePrependFlush(): void {
		if (this.prependRafId != null || this.prependTimeoutId != null) return;
		if (this.deps.getVisibilityState() === 'visible' && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
			this.prependRafId = window.requestAnimationFrame(() => {
				this.prependRafId = null;
				this.flushPendingPrepends();
			});
		} else {
			this.prependTimeoutId = globalThis.setTimeout(() => {
				this.prependTimeoutId = null;
				this.flushPendingPrepends();
			}, BACKGROUND_PREPEND_DELAY_MS) as unknown as number;
		}
	}

	private cancelPrependFlush(): void {
		if (this.prependRafId != null && typeof window !== 'undefined') {
			window.cancelAnimationFrame(this.prependRafId);
			this.prependRafId = null;
		}
		if (this.prependTimeoutId != null) {
			globalThis.clearTimeout(this.prependTimeoutId);
			this.prependTimeoutId = null;
		}
	}

	public flushPendingPrepends(): void {
		this.cancelPrependFlush();
		if (this.disposed || this.pendingPrependNotes.length === 0) return;
		const batch = this.pendingPrependNotes;
		this.pendingPrependNotes = [];

		if (!this.shouldQueueIncoming()) {
			this.paginator.unshiftItems(batch.length === 1 ? batch : [...batch].reverse(), true);
		} else {
			for (let i = 0; i < batch.length; i++) {
				this.paginator.enqueue(batch[i]);
			}
		}

		this.lastSyncedAt = this.deps.now();

		if (this.isActive.value && this.deps.getVisibilityState() === 'visible' && this.soundHandler != null) {
			const lastNote = batch[batch.length - 1];
			if (lastNote) {
				this.soundHandler(lastNote);
			}
		}
	}

	private connectChannel(): void {
		if (this.disposed || this.channelConn != null) return;
		const stream = this.deps.getStream();
		const onNote = (note: Misskey.entities.Note) => {
			if (isDirectMessageNote(note)) return;
			this.enqueueIncomingNote(note as Misskey.entities.Note & MisskeyEntity);
		};

		let conn: { dispose: () => void } | null = null;
		if (this.src === 'home') {
			const c = stream.useChannel('homeTimeline', {
				withRenotes: this.filterRef.value.withRenotes,
				withFiles: this.filterRef.value.onlyFiles ? true : undefined,
			});
			c.on('note', onNote);
			conn = c;
		} else if (this.src === 'local') {
			const c = stream.useChannel('localTimeline', {
				withRenotes: this.filterRef.value.withRenotes,
				withReplies: this.filterRef.value.withReplies,
				withFiles: this.filterRef.value.onlyFiles ? true : undefined,
			});
			c.on('note', onNote);
			conn = c;
		} else if (this.src === 'social') {
			const c = stream.useChannel('hybridTimeline', {
				withRenotes: this.filterRef.value.withRenotes,
				withReplies: this.filterRef.value.withReplies,
				withFiles: this.filterRef.value.onlyFiles ? true : undefined,
			});
			c.on('note', onNote);
			conn = c;
		} else if (this.src === 'global') {
			const c = stream.useChannel('globalTimeline', {
				withRenotes: this.filterRef.value.withRenotes,
				withFiles: this.filterRef.value.onlyFiles ? true : undefined,
			});
			c.on('note', onNote);
			conn = c;
		} else {
			const listId = this.src.slice('list:'.length);
			if (!listId) return;
			const c = stream.useChannel('userList', {
				withRenotes: this.filterRef.value.withRenotes,
				withFiles: this.filterRef.value.onlyFiles ? true : undefined,
				listId,
			});
			c.on('note', onNote);
			conn = c;
		}
		this.channelConn = conn;
	}

	private disconnectChannel(): void {
		if (this.channelConn != null) {
			this.channelConn.dispose();
			this.channelConn = null;
		}
	}

	private stopPolling(): void {
		if (this.pollTimeoutId != null) {
			globalThis.clearTimeout(this.pollTimeoutId);
			this.pollTimeoutId = null;
		}
	}

	private schedulePolling(initialDelayOverride?: number): void {
		this.stopPolling();
		if (this.disposed || this.deps.isRealtimeMode()) return;
		if (this.highTraffic && !this.isActive.value) return;
		if (this.deps.getVisibilityState() === 'hidden') return;

		const baseInterval = Math.max(1_000, this.deps.getPollingIntervalMs());
		const interval = this.isActive.value ? baseInterval : baseInterval * BACKGROUND_POLL_MULTIPLIER;
		const delay = initialDelayOverride ?? (interval + (this.isActive.value ? 0 : this.pollStaggerIndex * 250));

		this.pollTimeoutId = globalThis.setTimeout(() => {
			this.pollTimeoutId = null;
			if (this.disposed || this.deps.isRealtimeMode() || this.deps.getVisibilityState() === 'hidden') return;
			const silent = this.paginator.syncError?.value != null;
			void this.syncNewer({ silent }).finally(() => {
				if (!this.disposed && !this.deps.isRealtimeMode() && this.deps.getVisibilityState() === 'visible') {
					this.schedulePolling();
				}
			});
		}, delay) as unknown as number;
	}

	public dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.isActive.value = false;
		this.soundHandler = null;
		this.anchorEndIndexProvider = null;
		this.panelVisibleProvider = null;
		this.clearIdleDisconnectTimer();
		this.cancelPrependFlush();
		this.pendingPrependNotes = [];
		this.stopPolling();
		this.disconnectChannel();
		this.paginator.dispose?.();
	}
}

export class TimelineCachePool {
	private readonly deps: TimelineCacheDeps;
	private readonly entries = new Map<TimelineCacheSrc, TimelineCacheEntry>();
	private readonly staggerTimers = new Set<number>();
	private orderedTabs: TimelineCacheSrc[] = [];
	private filterResolver: ((src: TimelineCacheSrc) => TimelineFilter) | null = null;
	private currentFilter: TimelineFilter = {
		withRenotes: true,
		withReplies: true,
		withSensitive: true,
		onlyFiles: false,
	};
	private activeSrc: TimelineCacheSrc | null = null;
	private viewActive = false;
	private hooksInitialized = false;
	private wasDisconnected = false;
	private pendingRecoveryWhileHidden = false;
	private lastHiddenAt = 0;
	private readonly hiddenEntryCursors = new Map<TimelineCacheSrc, string | null>();
	private unwatchRealtime: WatchStopHandle | null = null;
	private onVisibilityBound: (() => void) | null = null;
	private onOnlineBound: (() => void) | null = null;
	private onNoteUpdatedBound: ((note: Misskey.entities.Note) => void) | null = null;
	private onNoteStreamUpdatedBound: ((payload: NoteStreamUpdatedPayload) => void) | null = null;
	private onNoteDeletedBound: ((noteId: string) => void) | null = null;
	private onNotePostedBound: (() => void) | null = null;
	private onStreamDisconnectedBound: (() => void) | null = null;
	private onStreamConnectedBound: (() => void) | null = null;
	private unregisterSnapshotPurge: (() => void) | null = null;
	private subscribedStream: TimelineStreamLike | null = null;
	private prewarmToken = 0;

	constructor(partialDeps: Partial<TimelineCacheDeps> = {}) {
		this.deps = { ...createDefaultDeps(), ...partialDeps };
	}

	private resolveFilterFor(src: TimelineCacheSrc, filter?: TimelineFilter | ((s: TimelineCacheSrc) => TimelineFilter)): TimelineFilter {
		if (typeof filter === 'function') return filter(src);
		if (filter != null) return filter;
		if (this.filterResolver != null) return this.filterResolver(src);
		return this.currentFilter;
	}

	private ensureGlobalHooks(): void {
		if (this.hooksInitialized) return;
		this.hooksInitialized = true;

		const isPublicOnlySrc = (src: TimelineCacheSrc) => src === 'local' || src === 'global';
		this.onNoteUpdatedBound = (note) => {
			const hasFiles = (note.files?.length ?? 0) > 0 || (note.fileIds?.length ?? 0) > 0;
			for (const entry of this.entries.values()) {
				if (isPublicOnlySrc(entry.src) && note.visibility != null && note.visibility !== 'public') {
					entry.paginator.removeItem(note.id);
				} else if (this.resolveFilterFor(entry.src).onlyFiles && !hasFiles) {
					if (entry.paginator.removeTopLevelOrPureRenote) {
						entry.paginator.removeTopLevelOrPureRenote(note.id);
					} else {
						entry.paginator.removeItem(note.id);
					}
					entry.paginator.updateItem(note.id, () => note);
				} else {
					entry.paginator.updateItem(note.id, () => note);
				}
			}
		};
		this.onNoteStreamUpdatedBound = (payload) => {
			const { id, hasFiles, visibility } = payload;
			for (const entry of this.entries.values()) {
				if (isPublicOnlySrc(entry.src) && visibility != null && visibility !== 'public') {
					entry.paginator.removeItem(id);
				} else if (this.resolveFilterFor(entry.src).onlyFiles && !hasFiles) {
					if (entry.paginator.removeTopLevelOrPureRenote) {
						entry.paginator.removeTopLevelOrPureRenote(id);
					} else {
						entry.paginator.removeItem(id);
					}
					if (payload.updatedAt != null) {
						entry.paginator.updateItem(id, (prev) => applyNoteStreamEditPatch(prev, payload));
					}
				} else if (payload.updatedAt != null) {
					entry.paginator.updateItem(id, (prev) => applyNoteStreamEditPatch(prev, payload));
				}
			}
		};
		this.onNoteDeletedBound = (noteId) => {
			for (const entry of this.entries.values()) {
				entry.paginator.removeItem(noteId);
			}
		};
		this.onNotePostedBound = () => {
			if (!this.deps.isRealtimeMode() && this.activeSrc != null) {
				const activeEntry = this.entries.get(this.activeSrc);
				if (activeEntry) {
					void activeEntry.syncNewer();
				}
			}
		};
		globalEvents.on('noteUpdated', this.onNoteUpdatedBound);
		globalEvents.on('noteStreamUpdated', this.onNoteStreamUpdatedBound);
		globalEvents.on('noteDeleted', this.onNoteDeletedBound);
		globalEvents.on('notePosted', this.onNotePostedBound);

		this.unwatchRealtime = this.deps.watchRealtimeMode(() => {
			this.attachStreamListenersIfRealtime();
			for (const entry of this.entries.values()) {
				entry.syncTransport();
			}
		});

		this.unregisterSnapshotPurge = registerTimelineSnapshotPurgeListener((accountScope) => {
			const currentAccountScope = buildTimelineSnapshotAccountScope(host, $i?.id ?? null);
			const affectsCurrent = accountScope == null || accountScope === currentAccountScope;
			if (!affectsCurrent) return;
			for (const entry of this.entries.values()) {
				entry.markVisibilityStale();
				if (entry.isActive.value && entry.initialized.value && !entry.paginator.fetching.value) {
					void entry.softRefresh();
				}
			}
		});

		this.attachStreamListenersIfRealtime();

		if (typeof window !== 'undefined' && typeof window.document !== 'undefined') {
			this.onVisibilityBound = () => {
				const visible = this.deps.getVisibilityState() === 'visible';
				if (!visible) {
					this.lastHiddenAt = this.deps.now();
					this.hiddenEntryCursors.clear();
					for (const entry of this.entries.values()) {
						if (entry.initialized.value || entry.hasInFlightInit()) {
							this.hiddenEntryCursors.set(entry.src, entry.paginator.getNewestCursorId?.() ?? null);
						}
						entry.onVisibilityChange(false);
					}
					return;
				}
				const hiddenDuration = this.lastHiddenAt > 0 ? this.deps.now() - this.lastHiddenAt : 0;
				const isStaleHidden = hiddenDuration >= STALE_SYNC_THRESHOLD_MS;
				const allowSyncError = this.pendingRecoveryWhileHidden;
				this.pendingRecoveryWhileHidden = false;
				if (isStaleHidden) {
					for (const entry of this.entries.values()) {
						if (this.hiddenEntryCursors.has(entry.src)) {
							entry.markStreamDisconnectGap(this.hiddenEntryCursors.get(entry.src) ?? null);
						}
					}
				}
				this.hiddenEntryCursors.clear();
				for (const entry of this.entries.values()) {
					entry.onVisibilityChange(true);
				}
				this.syncStaleEntries(isStaleHidden || allowSyncError, allowSyncError);
			};
			window.document.addEventListener('visibilitychange', this.onVisibilityBound);
		}
		if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
			this.onOnlineBound = () => {
				if (this.deps.getVisibilityState() !== 'visible') {
					this.pendingRecoveryWhileHidden = true;
					return;
				}
				this.pendingRecoveryWhileHidden = false;
				this.syncStaleEntries(true, true);
			};
			window.addEventListener('online', this.onOnlineBound);
		}
	}

	private attachStreamListenersIfRealtime(): void {
		if (!this.deps.isRealtimeMode() || this.subscribedStream != null) return;
		const stream = this.deps.getStream();
		this.subscribedStream = stream;
		this.onStreamDisconnectedBound = () => {
			if (!this.wasDisconnected) {
				for (const entry of this.entries.values()) {
					entry.markStreamDisconnectGap();
				}
			}
			this.wasDisconnected = true;
		};
		this.onStreamConnectedBound = () => {
			if (this.wasDisconnected) {
				for (const entry of this.entries.values()) {
					entry.markStreamDisconnectGap();
				}
			}
			for (const entry of this.entries.values()) {
				entry.onStreamConnected();
			}
			if (!this.wasDisconnected) return;
			this.wasDisconnected = false;
			if (this.deps.getVisibilityState() !== 'visible') {
				this.pendingRecoveryWhileHidden = true;
				return;
			}
			this.pendingRecoveryWhileHidden = false;
			this.syncStaleEntries(true, true);
		};
		stream.on('_disconnected_', this.onStreamDisconnectedBound);
		stream.on('_connected_', this.onStreamConnectedBound);
	}

	private clearStaggerTimers(): void {
		for (const id of this.staggerTimers) {
			globalThis.clearTimeout(id);
		}
		this.staggerTimers.clear();
	}

	private scheduleTimeout(fn: () => void, delayMs: number): void {
		const id = globalThis.setTimeout(() => {
			this.staggerTimers.delete(id);
			fn();
		}, delayMs) as unknown as number;
		this.staggerTimers.add(id);
	}

	private syncStaleEntries(forceCatchup: boolean, allowWhenSyncError = false): void {
		const now = this.deps.now();
		const active = this.activeSrc ? this.entries.get(this.activeSrc) : undefined;
		let staggerIndex = 0;

		if (active && active.initialized.value && (allowWhenSyncError || active.paginator.syncError?.value == null)) {
			if (forceCatchup || Boolean(active.paginator.hasPendingCatchUpGap?.()) || now - active.lastSyncedAt >= STALE_SYNC_THRESHOLD_MS) {
				void active.syncNewer();
			}
		}

		for (const entry of this.entries.values()) {
			if (entry === active || !entry.initialized.value) continue;
			if (!allowWhenSyncError && entry.paginator.syncError?.value != null) continue;
			if (entry.highTraffic && !entry.isActive.value) continue;
			if (!forceCatchup && !entry.paginator.hasPendingCatchUpGap?.() && now - entry.lastSyncedAt < STALE_SYNC_THRESHOLD_MS) continue;
			const delay = ++staggerIndex * this.deps.reconnectStaggerMs;
			this.scheduleTimeout(() => {
				if (this.entries.get(entry.src) === entry && (allowWhenSyncError || entry.paginator.syncError?.value == null)) {
					void entry.syncNewer();
				}
			}, delay);
		}
	}

	private selectEligibleTabs(allTabs: TimelineCacheSrc[], activeSrc: TimelineCacheSrc): TimelineCacheSrc[] {
		const eligible = new Set<TimelineCacheSrc>();
		let pinnedListCount = 0;

		for (const tab of allTabs) {
			if (isHighTrafficTimeline(tab) && tab !== activeSrc) {
				continue;
			}
			if (isBasicTimeline(tab)) {
				eligible.add(tab);
			} else if (tab.startsWith('list:') && pinnedListCount < MAX_PREWARM_PINNED_LISTS) {
				eligible.add(tab);
				pinnedListCount++;
			}
		}
		if (allTabs.includes(activeSrc)) {
			eligible.add(activeSrc);
		}

		const activeIndex = allTabs.indexOf(activeSrc);
		const ordered = [...eligible].sort((a, b) => {
			if (a === activeSrc) return -1;
			if (b === activeSrc) return 1;
			const distA = activeIndex >= 0 ? Math.abs(allTabs.indexOf(a) - activeIndex) : 0;
			const distB = activeIndex >= 0 ? Math.abs(allTabs.indexOf(b) - activeIndex) : 0;
			if (distA !== distB) return distA - distB;
			return allTabs.indexOf(a) - allTabs.indexOf(b);
		});
		return ordered.slice(0, MAX_BACKGROUND_ENTRIES);
	}

	private evictExcessEntries(allTabs: TimelineCacheSrc[], eligible: TimelineCacheSrc[], activeSrc: TimelineCacheSrc): void {
		if (allTabs.length > 0) {
			for (const [src, entry] of this.entries) {
				if (src !== activeSrc && !allTabs.includes(src)) {
					entry.dispose();
					this.entries.delete(src);
				}
			}
		}

		if (this.entries.size <= MAX_BACKGROUND_ENTRIES) return;

		const eligibleSet = new Set(eligible);
		const activeIndex = allTabs.indexOf(activeSrc);
		const protectedSet = new Set<TimelineCacheSrc>([activeSrc]);
		if (this.activeSrc != null) protectedSet.add(this.activeSrc);
		if (activeIndex > 0) protectedSet.add(allTabs[activeIndex - 1]);
		if (activeIndex >= 0 && activeIndex + 1 < allTabs.length) protectedSet.add(allTabs[activeIndex + 1]);

		const candidates = [...this.entries.values()]
			.filter(e => !protectedSet.has(e.src))
			.sort((a, b) => {
				const aEligible = eligibleSet.has(a.src) ? 1 : 0;
				const bEligible = eligibleSet.has(b.src) ? 1 : 0;
				if (aEligible !== bEligible) return aEligible - bEligible;
				return a.lastUsedAt - b.lastUsedAt;
			});

		for (const candidate of candidates) {
			if (this.entries.size <= MAX_BACKGROUND_ENTRIES) break;
			candidate.dispose();
			this.entries.delete(candidate.src);
		}
	}

	public syncTabs(
		allTabs: TimelineCacheSrc[],
		activeSrc: TimelineCacheSrc,
		filter: TimelineFilter | ((src: TimelineCacheSrc) => TimelineFilter),
	): void {
		this.ensureGlobalHooks();
		this.orderedTabs = [...allTabs];
		if (typeof filter === 'function') {
			this.filterResolver = filter;
			this.currentFilter = { ...filter(activeSrc) };
		} else {
			this.filterResolver = null;
			this.currentFilter = { ...filter };
		}

		const eligible = this.selectEligibleTabs(allTabs, activeSrc);
		this.evictExcessEntries(allTabs, eligible, activeSrc);

		for (const entry of this.entries.values()) {
			entry.updateFilter(this.resolveFilterFor(entry.src, filter));
		}

		for (let i = 0; i < eligible.length; i++) {
			const src = eligible[i];
			const entry = this.getOrCreateEntry(src, this.resolveFilterFor(src, filter));
			entry.setPollStaggerIndex(i);
			entry.syncTransport();
		}

		this.setActive(activeSrc);
		this.schedulePrewarm(eligible, activeSrc);
	}

	private schedulePrewarm(eligible: TimelineCacheSrc[], activeSrc: TimelineCacheSrc): void {
		const token = ++this.prewarmToken;
		this.clearStaggerTimers();
		this.deps.cancelPrewarmTasks?.();

		const pendingBackground = eligible.filter(src => {
			if (src === activeSrc) return false;
			const entry = this.entries.get(src);
			return entry != null && (!entry.initialized.value || entry.needsRefresh);
		});
		if (pendingBackground.length === 0) return;

		const startQueue = () => {
			if (token !== this.prewarmToken) return;
			const activeEntryNow = this.entries.get(activeSrc);
			if (activeEntryNow?.paginator.error.value) return;
			for (const src of pendingBackground) {
				this.deps.enqueuePrewarmTask?.({
					id: `timeline:tab:${src}`,
					staggerMs: this.deps.prewarmStaggerMs,
					run: async (signal) => {
						if (signal.aborted || token !== this.prewarmToken) return;
						const entry = this.entries.get(src);
						if (!entry) return;
						entry.syncTransport();
						const onAbort = () => {
							entry.cancelBackgroundPrewarm();
						};
						signal.addEventListener('abort', onAbort, { once: true });
						try {
							if (entry.needsRefresh && entry.initialized.value) {
								await entry.softRefresh({ background: true });
							} else if (!entry.initialized.value) {
								await entry.ensureInitialized({ background: true });
							}
							if (!signal.aborted && token === this.prewarmToken && !entry.paginator.error.value) {
								const texts = extractSpeculativeNoteMfmTexts(entry.paginator.items.value, 20);
								if (texts.length > 0) {
									this.deps.enqueueMfmWarmup?.(`prep:tl:${src}`, texts);
								}
							}
						} finally {
							signal.removeEventListener('abort', onAbort);
						}
					},
				});
			}
		};

		const activeEntry = this.entries.get(activeSrc);
		if (!activeEntry || activeEntry.initialized.value) {
			if (activeEntry?.paginator.error.value) return;
			this.scheduleTimeout(startQueue, 50);
			return;
		}

		void activeEntry.ensureInitialized().finally(() => {
			if (token !== this.prewarmToken) return;
			if (!activeEntry.initialized.value || activeEntry.paginator.error.value) return;
			this.scheduleTimeout(startQueue, this.deps.prewarmAfterInitDelayMs);
		});
	}

	private getOrCreateEntry(src: TimelineCacheSrc, filter: TimelineFilter): TimelineCacheEntry {
		let entry = this.entries.get(src);
		if (!entry) {
			entry = new TimelineCacheEntry(src, filter, this.deps);
			this.entries.set(src, entry);
			this.evictExcessEntries(this.orderedTabs, this.selectEligibleTabs(this.orderedTabs, this.activeSrc ?? src), src);
		}
		return entry;
	}

	public getEntry(src: TimelineCacheSrc, filter?: TimelineFilter): TimelineCacheEntry {
		this.ensureGlobalHooks();
		const resolvedFilter = this.resolveFilterFor(src, filter);
		const entry = this.getOrCreateEntry(src, resolvedFilter);
		entry.updateFilter(resolvedFilter);
		return entry;
	}

	public hasEntry(src: TimelineCacheSrc): boolean {
		return this.entries.has(src);
	}

	public setActive(src: TimelineCacheSrc): TimelineCacheEntry {
		this.ensureGlobalHooks();
		this.activeSrc = src;
		const now = this.deps.now();

		for (const entry of this.entries.values()) {
			entry.isActive.value = this.viewActive && entry.src === src;
			if (entry.src !== src && !entry.isPanelMountedVisible()) {
				entry.trimForBackground();
			}
			if ((!this.deps.isRealtimeMode() && entry.initialized.value) || entry.highTraffic) {
				entry.syncTransport();
			}
		}

		const activeEntry = this.getOrCreateEntry(src, this.resolveFilterFor(src));
		const wasDisconnectedIdle = activeEntry.disconnectedWhileInactive;
		activeEntry.isActive.value = this.viewActive;
		activeEntry.lastUsedAt = now;
		activeEntry.disconnectedWhileInactive = false;
		activeEntry.flushPendingPrepends();
		activeEntry.syncTransport();

		if (!activeEntry.initialized.value && !activeEntry.hasInFlightInit()) {
			this.deps.cancelPrewarmTask?.(`timeline:tab:${src}`);
		}
		if (!activeEntry.initialized.value || activeEntry.paginator.error.value) {
			void activeEntry.ensureInitialized();
		} else if (activeEntry.needsRefresh && activeEntry.paginator.syncError?.value == null) {
			void activeEntry.softRefresh();
		} else if (
			activeEntry.paginator.syncError?.value == null
			&& (
				wasDisconnectedIdle
				|| Boolean(activeEntry.paginator.hasPendingCatchUpGap?.())
				|| ((!this.deps.isRealtimeMode() || activeEntry.highTraffic) && now - activeEntry.lastSyncedAt >= SWITCH_STALE_THRESHOLD_MS)
			)
		) {
			void activeEntry.syncNewer();
		}

		if (this.viewActive && activeEntry.isAtTop.value && activeEntry.paginator.queuedAheadItemsCount.value > 0) {
			activeEntry.paginator.releaseQueue();
		}

		if (this.viewActive && activeEntry.initialized.value && !activeEntry.paginator.error.value) {
			markFrontendBootSettled();
		}

		return activeEntry;
	}

	public setViewActive(visible: boolean): void {
		this.viewActive = visible;
		for (const entry of this.entries.values()) {
			entry.isActive.value = visible && entry.src === this.activeSrc;
			if (!visible) {
				if (!entry.isPanelMountedVisible()) {
					entry.trimForBackground();
				}
				if (entry.highTraffic) {
					entry.syncTransport();
				}
			}
		}
		if (visible && this.activeSrc != null) {
			this.setActive(this.activeSrc);
		}
	}

	public refreshEntry(src: TimelineCacheSrc): Promise<void> {
		const entry = this.entries.get(src);
		if (!entry) return Promise.resolve();
		return entry.softRefresh();
	}

	public getSavedScrollTop(src: TimelineCacheSrc): number {
		return this.entries.get(src)?.scrollTop ?? 0;
	}

	public saveScrollTop(src: TimelineCacheSrc, top: number): void {
		const entry = this.entries.get(src);
		if (entry) {
			entry.scrollTop = Math.max(0, top);
		}
	}

	public findNoteById(noteId: string): Misskey.entities.Note | null {
		if (!noteId) return null;
		const orderedEntries: TimelineCacheEntry[] = [];
		if (this.activeSrc) {
			const active = this.entries.get(this.activeSrc);
			if (active) orderedEntries.push(active);
		}
		for (const entry of this.entries.values()) {
			if (entry.src !== this.activeSrc) orderedEntries.push(entry);
		}
		let replyMatch: Misskey.entities.Note | null = null;
		for (const entry of orderedEntries) {
			for (const item of entry.paginator.items.value) {
				if (item.id === noteId) return mergeLiveNoteCapture(item);
				if (item.renote?.id === noteId) return mergeLiveNoteCapture(item.renote);
				if (
					replyMatch == null
					&& item.reply?.id === noteId
					&& (item.reply.renoteId == null || item.reply.renote !== undefined)
					&& (item.reply.replyId == null || item.reply.reply !== undefined)
					&& !((item.reply as { hasPoll?: boolean }).hasPoll && item.reply.poll == null)
				) {
					replyMatch = item.reply;
				}
			}
		}
		return replyMatch ? mergeLiveNoteCapture(replyMatch) : null;
	}

	public disposeAll(): void {
		this.prewarmToken++;
		this.clearStaggerTimers();
		this.deps.cancelPrewarmTasks?.();
		for (const entry of this.entries.values()) {
			entry.dispose();
		}
		this.entries.clear();
		this.activeSrc = null;
		this.orderedTabs = [];

		if (this.hooksInitialized) {
			if (this.onNoteUpdatedBound) globalEvents.off('noteUpdated', this.onNoteUpdatedBound);
			if (this.onNoteStreamUpdatedBound) globalEvents.off('noteStreamUpdated', this.onNoteStreamUpdatedBound);
			if (this.onNoteDeletedBound) globalEvents.off('noteDeleted', this.onNoteDeletedBound);
			if (this.onNotePostedBound) globalEvents.off('notePosted', this.onNotePostedBound);
			if (this.unwatchRealtime) this.unwatchRealtime();
			if (this.unregisterSnapshotPurge) {
				this.unregisterSnapshotPurge();
				this.unregisterSnapshotPurge = null;
			}
			if (this.onVisibilityBound && typeof window !== 'undefined' && typeof window.document !== 'undefined') {
				window.document.removeEventListener('visibilitychange', this.onVisibilityBound);
			}
			if (this.onOnlineBound && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
				window.removeEventListener('online', this.onOnlineBound);
			}
			this.onOnlineBound = null;
			this.pendingRecoveryWhileHidden = false;
			if (this.subscribedStream?.off) {
				if (this.onStreamDisconnectedBound) this.subscribedStream.off('_disconnected_', this.onStreamDisconnectedBound);
				if (this.onStreamConnectedBound) this.subscribedStream.off('_connected_', this.onStreamConnectedBound);
			}
			this.hooksInitialized = false;
			this.subscribedStream = null;
			this.unwatchRealtime = null;
		}
	}
}

export const timelineCachePool = new TimelineCachePool();
