/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { markRaw, ref } from 'vue';
import type * as Misskey from 'misskey-js';
import type { notificationTypes } from 'misskey-js';
import { host } from '@@/js/config.js';
import {
	buildTimelineSnapshotAccountScope,
	captureTimelineSnapshotScope,
	isTimelineSnapshotScopeCurrent,
	purgeAccountTimelineSnapshots,
	registerTimelineSnapshotPurgeListener,
} from '@@/js/timeline-snapshot-cache.js';
import type { TimelineSnapshotScope } from '@@/js/timeline-snapshot-cache.js';
import { createBoundedIncomingBuffer } from '@@/js/bounded-incoming-buffer.js';
import { $i } from '@/i.js';
import { isSigningOut } from '@/signout-state.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { useStream } from '@/stream.js';
import { isDirectMessageNote } from '@/utility/unified-chat.js';
import { Paginator } from '@/utility/paginator.js';
import {
	deleteCachedWidgetNotifications,
	readCachedWidgetNotifications,
	writeCachedWidgetNotifications,
} from '@/utility/widget-swr-cache.js';

export const COMPACT_NOTIFICATIONS_LIMIT = 20;

export type NotificationTypeFilter = readonly typeof notificationTypes[number][] | null | undefined;
export type NotificationsPaginator =
	| Paginator<'i/notifications', Misskey.Endpoints['i/notifications'], Misskey.entities.Notification, true>
	| Paginator<'i/notifications-grouped', Misskey.Endpoints['i/notifications-grouped'], Misskey.entities.Notification, true>;

export function normalizeNotificationExcludeTypes(
	excludeTypes: NotificationTypeFilter,
): typeof notificationTypes[number][] | undefined {
	if (!excludeTypes || excludeTypes.length === 0) return undefined;
	return [...new Set(excludeTypes)].sort();
}

export function normalizeNotificationExcludeTypesKey(excludeTypes: NotificationTypeFilter): string {
	const normalized = normalizeNotificationExcludeTypes(excludeTypes);
	return normalized ? normalized.join(',') : '';
}

export function buildSharedNotificationsKey(params: {
	accountId: string | null;
	grouped: boolean;
	excludeTypes: NotificationTypeFilter;
}): string {
	const accountScope = buildTimelineSnapshotAccountScope(host, params.accountId);
	return `${accountScope}|${params.grouped ? 'g' : 'r'}|${normalizeNotificationExcludeTypesKey(params.excludeTypes)}`;
}

export type NotificationsConsumerHooks = {
	autoTrim: boolean;
	deferBoot: boolean;
	isDeactivated: () => boolean;
	isPageScrollRestoring: () => boolean;
	isActivelyVisible: () => boolean;
	isActivelyAtTop: () => boolean;
	isParkedOffTop: () => boolean;
	isWaitingInitialBoot: () => boolean;
	onStateUpdated: () => void;
	onPurged: () => void;
};

type HeadSnapshot = {
	newestId: string | null;
	total: number;
};

function getPollingIntervalMs(): number {
	const minPollingInterval = 1000 * 10;
	return prefer.s.pollingInterval === 1 ? minPollingInterval * 1.5 * 1.5 :
		prefer.s.pollingInterval === 2 ? minPollingInterval * 1.5 :
		minPollingInterval;
}

export class SharedNotificationsEntry {
	public readonly key: string;
	public readonly grouped: boolean;
	public readonly excludeTypes: typeof notificationTypes[number][] | undefined;
	public readonly paginator: NotificationsPaginator;
	public readonly hasAuthoritativeSync = ref(false);
	public readonly hasNotificationOverflowGap = ref(false);
	public readonly hasUnacknowledgedStreamNotification = ref(false);
	public lastAcknowledgedStateKey: string | null = null;
	public markReadInFlight = false;
	public activeSnapshotScope: TimelineSnapshotScope | null = null;

	private readonly consumers = new Map<symbol, NotificationsConsumerHooks>();
	private readonly pendingNotifications = createBoundedIncomingBuffer<Misskey.entities.Notification>({ maxItems: 100 });
	private notificationFrame: number | null = null;
	private notificationHiddenTimer: number | null = null;
	private isPausingUpdate = false;
	private pendingRecoveryWhileHidden = false;
	private pendingCatchUpOnActivate = false;
	private pendingOnlineRetryOnActivate = false;
	private deferredSyncPromise: Promise<void> | null = null;
	private hasPersistedConsumer = false;
	private connection: Misskey.IChannelConnection<Misskey.Channels['main']> | null = null;
	private detachStreamRecovery: (() => void) | null = null;
	private detachSnapshotPurge: (() => void) | null = null;
	private pollTimerId: number | null = null;
	private disposed = false;

	constructor(params: {
		key: string;
		grouped: boolean;
		excludeTypes: typeof notificationTypes[number][] | undefined;
	}) {
		this.key = params.key;
		this.grouped = params.grouped;
		this.excludeTypes = params.excludeTypes;
		const onAuthError = () => this.purgeSnapshots();
		this.paginator = this.grouped
			? markRaw(new Paginator('i/notifications-grouped', {
				limit: COMPACT_NOTIFICATIONS_LIMIT,
				params: {
					excludeTypes: this.excludeTypes,
					excludeDirectMessages: true,
					markAsRead: false,
				},
				useShallowRef: true,
				onAuthError,
			}))
			: markRaw(new Paginator('i/notifications', {
				limit: COMPACT_NOTIFICATIONS_LIMIT,
				params: {
					excludeTypes: this.excludeTypes,
					excludeDirectMessages: true,
					markAsRead: false,
				},
				useShallowRef: true,
				onAuthError,
			}));
	}

	public get consumerCount(): number {
		return this.consumers.size;
	}

	public hasTypeFilter(): boolean {
		return (this.excludeTypes?.length ?? 0) > 0;
	}

	public currentStateKey(): string {
		return `${this.paginator.getNewestCursorId() ?? ''}:${this.paginator.items.value.length + this.paginator.queuedAheadItemsCount.value}`;
	}

	public snapshotHead(): HeadSnapshot {
		return {
			newestId: this.paginator.getNewestCursorId(),
			total: this.paginator.items.value.length + this.paginator.queuedAheadItemsCount.value,
		};
	}

	private recordFetchedNewIfChanged(before: HeadSnapshot): void {
		const afterNewest = this.paginator.getNewestCursorId();
		const afterTotal = this.paginator.items.value.length + this.paginator.queuedAheadItemsCount.value;
		if ((afterNewest !== before.newestId || afterTotal > before.total) && this.currentStateKey() !== this.lastAcknowledgedStateKey) {
			this.hasUnacknowledgedStreamNotification.value = true;
		}
	}

	private purgeSnapshots(): void {
		const accountId = this.activeSnapshotScope?.accountId ?? $i?.id ?? null;
		if (accountId) {
			void purgeAccountTimelineSnapshots(host, accountId);
		}
	}

	public persistWidgetSnapshot(): void {
		if (!this.hasPersistedConsumer || !$i || !this.hasAuthoritativeSync.value || this.paginator.error.value) return;
		const scope = this.activeSnapshotScope;
		if (!scope || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
		if (this.paginator.items.value.length === 0) {
			deleteCachedWidgetNotifications({
				scope,
				grouped: this.grouped,
				excludeTypes: this.excludeTypes,
			});
			return;
		}
		writeCachedWidgetNotifications({
			scope,
			grouped: this.grouped,
			excludeTypes: this.excludeTypes,
			notifications: this.paginator.items.value,
			canFetchOlder: this.paginator.canFetchOlder.value,
			rawOldestCursor: this.paginator.items.value.at(-1)?.id ?? null,
		});
	}

	private notifyStateUpdated(): void {
		for (const consumer of [...this.consumers.values()]) {
			consumer.onStateUpdated();
		}
	}

	private hasActiveNonRestoringConsumer(): boolean {
		for (const consumer of this.consumers.values()) {
			if (!consumer.isDeactivated() && !consumer.isPageScrollRestoring()) {
				return true;
			}
		}
		return false;
	}

	private canCommitDirectlyAtTop(): boolean {
		let hasAtTopConsumer = false;
		for (const consumer of this.consumers.values()) {
			if (consumer.isDeactivated() || consumer.isPageScrollRestoring()) continue;
			if (!consumer.isActivelyVisible()) continue;
			if (!consumer.isActivelyAtTop()) return false;
			hasAtTopConsumer = true;
		}
		return hasAtTopConsumer;
	}

	private isAnyConsumerActivelyVisible(): boolean {
		for (const consumer of this.consumers.values()) {
			if (consumer.isActivelyVisible()) return true;
		}
		return false;
	}

	private isAnyConsumerParkedOffTop(): boolean {
		for (const consumer of this.consumers.values()) {
			if (consumer.isParkedOffTop()) return true;
		}
		return false;
	}

	private hasAutoTrimConsumer(): boolean {
		for (const consumer of this.consumers.values()) {
			if (consumer.autoTrim) return true;
		}
		return false;
	}

	private isAnyConsumerWaitingInitialBoot(): boolean {
		for (const consumer of this.consumers.values()) {
			if (!consumer.isDeactivated() && consumer.isWaitingInitialBoot()) {
				return true;
			}
		}
		return false;
	}

	public tryAutoTrim(force = false): boolean {
		if (this.disposed) return false;
		if (!force && !this.hasAutoTrimConsumer()) return false;
		if (this.paginator.items.value.length <= COMPACT_NOTIFICATIONS_LIMIT) return false;
		if (this.isAnyConsumerParkedOffTop()) return false;
		const trimmed = this.paginator.trimTo(COMPACT_NOTIFICATIONS_LIMIT);
		if (trimmed) {
			this.persistWidgetSnapshot();
		}
		return trimmed;
	}

	private cancelNotificationSchedule(): void {
		if (this.notificationFrame != null) {
			window.cancelAnimationFrame(this.notificationFrame);
			this.notificationFrame = null;
		}
		if (this.notificationHiddenTimer != null) {
			window.clearTimeout(this.notificationHiddenTimer);
			this.notificationHiddenTimer = null;
		}
	}

	private flushNotifications(): void {
		this.cancelNotificationSchedule();
		if (this.disposed || this.pendingNotifications.size === 0) return;
		const preFlushCursor = this.paginator.getNewestCursorId();
		const { items: batch, overflowed } = this.pendingNotifications.flush();
		if (overflowed) {
			this.paginator.markCatchUpGap(preFlushCursor);
			this.hasNotificationOverflowGap.value = true;
		}
		if (this.canCommitDirectlyAtTop() && !this.isPausingUpdate) {
			this.paginator.unshiftItems(batch.length === 1 ? batch : [...batch].reverse());
			this.persistWidgetSnapshot();
			if (this.hasNotificationOverflowGap.value) {
				this.hasNotificationOverflowGap.value = false;
				this.catchUp();
			}
		} else {
			if (this.paginator.queuedAheadItemsCount.value + batch.length > 100) {
				this.paginator.markCatchUpGap(preFlushCursor);
				this.hasNotificationOverflowGap.value = true;
			}
			for (let i = 0; i < batch.length; i++) {
				this.paginator.enqueue(batch[i]);
			}
		}
	}

	private scheduleNotificationFlush(): void {
		if (this.notificationFrame != null || this.notificationHiddenTimer != null) return;
		if (window.document.visibilityState === 'hidden') {
			this.notificationHiddenTimer = window.setTimeout(() => this.flushNotifications(), 120);
		} else {
			this.notificationFrame = window.requestAnimationFrame(() => this.flushNotifications());
		}
	}

	private readonly onNotification = (notification: Misskey.entities.Notification): void => {
		if ('note' in notification && isDirectMessageNote(notification.note)) return;
		const hasFilter = this.hasTypeFilter();
		const isMuted = hasFilter ? this.excludeTypes!.includes(notification.type as typeof notificationTypes[number]) : false;
		if (!hasFilter && !isMuted) {
			this.hasUnacknowledgedStreamNotification.value = true;
			this.notifyStateUpdated();
		}
		if (!isMuted) {
			this.pendingNotifications.push(notification);
			this.scheduleNotificationFlush();
		}
	};

	public bindListeners(): void {
		if (this.detachStreamRecovery != null || this.detachSnapshotPurge != null || this.disposed) return;
		this.isPausingUpdate = typeof window !== 'undefined' && window.document.visibilityState === 'hidden';
		this.detachSnapshotPurge = registerTimelineSnapshotPurgeListener((accountScope) => {
			if (this.disposed || !this.hasPersistedConsumer) return;
			const currentScope = this.activeSnapshotScope;
			if (accountScope != null && currentScope != null && accountScope !== currentScope.accountScope) return;
			this.cancelNotificationSchedule();
			this.pendingNotifications.clear();
			this.hasNotificationOverflowGap.value = false;
			this.lastAcknowledgedStateKey = null;
			this.hasAuthoritativeSync.value = false;
			this.paginator.clear?.();
			this.activeSnapshotScope = $i != null ? captureTimelineSnapshotScope(host, $i.id) : null;
			for (const consumer of [...this.consumers.values()]) {
				consumer.onPurged();
			}
			if (this.hasActiveNonRestoringConsumer() && !this.isAnyConsumerWaitingInitialBoot()) {
				void this.reload();
			}
		});

		if (store.s.realtimeMode) {
			const stream = useStream();
			const connection = stream.useChannel('main');
			this.connection = connection;
			connection.on('notification', this.onNotification);
			connection.on('notificationFlushed', () => {
				void this.reload();
			});

			let wasDisconnected = false;
			let disconnectCursor: string | null = null;
			let hiddenAt = 0;
			let hiddenCursor: string | null = null;

			const onDisconnected = () => {
				if (!wasDisconnected) {
					disconnectCursor = this.paginator.getNewestCursorId();
				}
				wasDisconnected = true;
			};

			const onConnected = () => {
				if (!wasDisconnected) return;
				wasDisconnected = false;
				const gapCursor = disconnectCursor;
				disconnectCursor = null;
				this.paginator.markCatchUpGap(gapCursor);
				if (!this.hasActiveNonRestoringConsumer()) {
					this.pendingCatchUpOnActivate = true;
					return;
				}
				if (window.document.visibilityState !== 'visible') {
					this.pendingRecoveryWhileHidden = true;
					return;
				}
				this.pendingRecoveryWhileHidden = false;
				this.catchUp();
			};

			const onVisibilityChange = () => {
				if (window.document.visibilityState === 'hidden') {
					this.isPausingUpdate = true;
					hiddenAt = Date.now();
					hiddenCursor = this.paginator.getNewestCursorId();
					return;
				}
				this.flushNotifications();
				this.isPausingUpdate = false;
				const allowHiddenRecovery = this.pendingRecoveryWhileHidden;
				this.pendingRecoveryWhileHidden = false;
				const timedOutHidden = hiddenAt > 0 && Date.now() - hiddenAt >= 30_000 && this.paginator.syncError.value == null;
				const gapCursor = hiddenCursor;
				hiddenAt = 0;
				hiddenCursor = null;
				if (!this.hasActiveNonRestoringConsumer()) {
					if (allowHiddenRecovery) {
						this.pendingCatchUpOnActivate = true;
					}
					return;
				}
				if (timedOutHidden) {
					this.paginator.markCatchUpGap(gapCursor);
					this.hasNotificationOverflowGap.value = false;
					this.catchUp();
				} else if (this.canCommitDirectlyAtTop()) {
					const hadOverflowGap = this.hasNotificationOverflowGap.value;
					this.releaseQueue();
					if ((allowHiddenRecovery || (this.paginator.hasPendingCatchUpGap() && this.paginator.syncError.value == null)) && !hadOverflowGap) {
						this.catchUp();
					}
				} else if (((this.hasNotificationOverflowGap.value || this.paginator.hasPendingCatchUpGap()) && this.paginator.syncError.value == null) || allowHiddenRecovery) {
					this.hasNotificationOverflowGap.value = false;
					this.catchUp();
				}
				this.notifyStateUpdated();
			};

			const onOnline = () => {
				if (this.paginator.syncError.value == null) return;
				if (!this.hasActiveNonRestoringConsumer()) {
					this.pendingOnlineRetryOnActivate = true;
					this.pendingCatchUpOnActivate = true;
					return;
				}
				if (window.document.visibilityState !== 'visible') {
					this.pendingRecoveryWhileHidden = true;
					return;
				}
				this.pendingRecoveryWhileHidden = false;
				this.catchUp();
			};

			if (typeof stream.on === 'function') {
				stream.on('_disconnected_', onDisconnected);
				stream.on('_connected_', onConnected);
			}
			window.document.addEventListener('visibilitychange', onVisibilityChange);
			window.addEventListener('online', onOnline);
			this.detachStreamRecovery = () => {
				if (typeof stream.off === 'function') {
					stream.off('_disconnected_', onDisconnected);
					stream.off('_connected_', onConnected);
				}
				window.document.removeEventListener('visibilitychange', onVisibilityChange);
				window.removeEventListener('online', onOnline);
			};
		} else {
			const onVisibilityChange = () => {
				if (window.document.visibilityState === 'hidden') {
					this.isPausingUpdate = true;
					return;
				}
				this.flushNotifications();
				this.isPausingUpdate = false;
				const allowHiddenRecovery = this.pendingRecoveryWhileHidden;
				this.pendingRecoveryWhileHidden = false;
				if (!this.hasActiveNonRestoringConsumer()) {
					if (allowHiddenRecovery) {
						this.pendingCatchUpOnActivate = true;
					}
					return;
				}
				if (allowHiddenRecovery || (this.paginator.hasPendingCatchUpGap() && this.paginator.syncError.value == null)) {
					this.hasNotificationOverflowGap.value = false;
					this.catchUp();
				}
				this.notifyStateUpdated();
			};

			const onOnline = () => {
				if (this.paginator.syncError.value == null) return;
				if (!this.hasActiveNonRestoringConsumer()) {
					this.pendingOnlineRetryOnActivate = true;
					this.pendingCatchUpOnActivate = true;
					return;
				}
				if (window.document.visibilityState !== 'visible') {
					this.pendingRecoveryWhileHidden = true;
					return;
				}
				this.pendingRecoveryWhileHidden = false;
				this.catchUp();
			};

			window.document.addEventListener('visibilitychange', onVisibilityChange);
			window.addEventListener('online', onOnline);
			this.pollTimerId = window.setInterval(() => {
				if (this.disposed || !this.isAnyConsumerActivelyVisible()) return;
				if (!this.hasAuthoritativeSync.value) {
					if (!this.isAnyConsumerWaitingInitialBoot() && !this.paginator.fetching.value && !this.paginator.refreshing.value) {
						void this.performDeferredInitialSync();
					}
					return;
				}
				const before = this.snapshotHead();
				void this.paginator.fetchNewer({
					silent: this.paginator.syncError.value != null,
					toQueue: () => !this.canCommitDirectlyAtTop(),
				}).then(() => {
					if (!this.disposed && !this.paginator.error.value && this.paginator.syncError.value == null) {
						this.recordFetchedNewIfChanged(before);
						this.persistWidgetSnapshot();
						this.notifyStateUpdated();
					}
				});
			}, getPollingIntervalMs());

			this.detachStreamRecovery = () => {
				window.document.removeEventListener('visibilitychange', onVisibilityChange);
				window.removeEventListener('online', onOnline);
				if (this.pollTimerId != null) {
					window.clearInterval(this.pollTimerId);
					this.pollTimerId = null;
				}
			};
		}
	}

	public hydrateIfDeferred(): void {
		if (!this.hasAuthoritativeSync.value && this.paginator.items.value.length === 0 && $i != null) {
			const scope = captureTimelineSnapshotScope(host, $i.id);
			this.activeSnapshotScope = scope;
			const cached = readCachedWidgetNotifications({
				scope,
				grouped: this.grouped,
				excludeTypes: this.excludeTypes,
			});
			if (cached != null) {
				this.paginator.hydrateFromSnapshot(cached.notifications, {
					canFetchOlder: cached.canFetchOlder,
					rawOldestCursor: cached.rawOldestCursor,
				});
			}
		}
	}

	public attachConsumer(token: symbol, hooks: NotificationsConsumerHooks): void {
		this.consumers.set(token, hooks);
		if (hooks.deferBoot) {
			this.hasPersistedConsumer = true;
			this.hydrateIfDeferred();
		}
		this.bindListeners();
	}

	public detachConsumer(token: symbol): void {
		const hadAutoTrim = this.consumers.get(token)?.autoTrim === true;
		this.consumers.delete(token);
		if (this.consumers.size === 0) {
			this.dispose();
			sharedNotificationsPool.delete(this.key);
			return;
		}
		if (hadAutoTrim || this.hasAutoTrimConsumer()) {
			this.tryAutoTrim(hadAutoTrim);
		}
	}

	public releaseQueue(): void {
		this.paginator.releaseQueue();
		if (this.hasNotificationOverflowGap.value && !this.isPausingUpdate) {
			this.hasNotificationOverflowGap.value = false;
			this.catchUp();
		}
	}

	public catchUp(): void {
		if (!this.hasActiveNonRestoringConsumer()) {
			this.pendingCatchUpOnActivate = true;
			return;
		}
		if (this.paginator.fetching.value || this.paginator.refreshing.value) return;
		if (!this.hasAuthoritativeSync.value) {
			if (!this.isAnyConsumerWaitingInitialBoot()) {
				void this.performDeferredInitialSync();
			}
			return;
		}
		if (this.paginator.error.value && this.paginator.items.value.length === 0) {
			void this.reload();
			return;
		}
		if (this.paginator.hasEmptyCatchUpGap() || this.paginator.items.value.length === 0) {
			if (!this.paginator.hasEmptyCatchUpGap() && this.paginator.queuedAheadItemsCount.value === 0) return;
			const before = this.snapshotHead();
			void this.paginator.softReload({ preserveLiveItems: true }).then((ok) => {
				if (ok && !this.disposed && !this.paginator.error.value && this.paginator.syncError.value == null) {
					this.recordFetchedNewIfChanged(before);
					this.persistWidgetSnapshot();
					this.notifyStateUpdated();
				}
			});
			return;
		}
		const before = this.snapshotHead();
		void this.paginator.fetchNewer({
			catchUp: true,
			toQueue: () => !this.canCommitDirectlyAtTop(),
			trim: this.canCommitDirectlyAtTop(),
		}).then(() => {
			if (!this.disposed && !this.paginator.error.value && this.paginator.syncError.value == null) {
				this.recordFetchedNewIfChanged(before);
				this.persistWidgetSnapshot();
				this.notifyStateUpdated();
			}
		});
	}

	private isInMemoryScopeValid(scope: TimelineSnapshotScope | null): boolean {
		if (isSigningOut()) return false;
		if (!scope || scope !== this.activeSnapshotScope) return false;
		return ($i?.id ?? null) === scope.accountId;
	}

	public reload(): Promise<void> {
		const reqScope = this.hasPersistedConsumer && $i != null
			? captureTimelineSnapshotScope(host, $i.id)
			: null;
		if (this.hasPersistedConsumer) {
			this.activeSnapshotScope = reqScope;
		}
		const before = this.snapshotHead();
		return this.paginator.reload().then(() => {
			if (this.disposed || this.paginator.error.value) return;
			if (this.hasPersistedConsumer && !this.isInMemoryScopeValid(reqScope)) return;
			this.recordFetchedNewIfChanged(before);
			this.hasAuthoritativeSync.value = true;
			this.persistWidgetSnapshot();
			this.notifyStateUpdated();
		});
	}

	public refresh(): Promise<void> {
		if (!this.hasAuthoritativeSync.value) {
			return this.performDeferredInitialSync({ silent: false });
		}
		if (this.paginator.items.value.length > 0 && !this.paginator.error.value) {
			const syncScope = $i != null ? captureTimelineSnapshotScope(host, $i.id) : null;
			this.activeSnapshotScope = syncScope;
			const before = this.snapshotHead();
			return this.paginator.softReload({
				preserveLiveItems: true,
				onAuthError: () => {
					if (syncScope) {
						void purgeAccountTimelineSnapshots(host, syncScope.accountId);
					}
				},
			}).then((ok) => {
				if (ok && !this.disposed && !this.paginator.error.value) {
					this.recordFetchedNewIfChanged(before);
					this.persistWidgetSnapshot();
					this.notifyStateUpdated();
				}
			});
		}
		return this.reload();
	}

	public performDeferredInitialSync(options?: { silent?: boolean; forceImmediate?: boolean }): Promise<void> {
		if (this.disposed) return Promise.resolve();
		if (!options?.forceImmediate && !this.hasActiveNonRestoringConsumer()) return Promise.resolve();
		if (this.hasAuthoritativeSync.value) return Promise.resolve();
		if (this.deferredSyncPromise != null) return this.deferredSyncPromise;
		const silent = options?.silent ?? true;
		const run = (async () => {
			const syncScope = $i != null ? captureTimelineSnapshotScope(host, $i.id) : null;
			this.activeSnapshotScope = syncScope;
			const before = this.snapshotHead();
			if (this.paginator.items.value.length > 0) {
				const ok = await this.paginator.softReload({
					silent,
					preserveLiveItems: true,
					onAuthError: () => {
						if (syncScope) {
							void purgeAccountTimelineSnapshots(host, syncScope.accountId);
						}
					},
				});
				if (ok && !this.disposed && this.hasActiveNonRestoringConsumer() && (!this.hasPersistedConsumer || this.isInMemoryScopeValid(syncScope))) {
					this.recordFetchedNewIfChanged(before);
					this.hasAuthoritativeSync.value = true;
					this.persistWidgetSnapshot();
					this.notifyStateUpdated();
				}
				return;
			}
			await this.paginator.init(silent ? { silent: true, preserveLiveItems: true } : undefined);
			if (!this.disposed && !this.paginator.error.value && (!this.hasPersistedConsumer || (this.hasActiveNonRestoringConsumer() && this.isInMemoryScopeValid(syncScope)))) {
				this.recordFetchedNewIfChanged(before);
				this.hasAuthoritativeSync.value = true;
				this.persistWidgetSnapshot();
				this.notifyStateUpdated();
			}
		})().finally(() => {
			if (this.deferredSyncPromise === run) {
				this.deferredSyncPromise = null;
			}
		});
		this.deferredSyncPromise = run;
		return run;
	}

	public settleActivatedConsumer(consumer: NotificationsConsumerHooks): void {
		if (this.disposed || consumer.isDeactivated() || consumer.isPageScrollRestoring()) return;
		if (consumer.isActivelyAtTop() && this.paginator.queuedAheadItemsCount.value > 0 && this.canCommitDirectlyAtTop()) {
			this.paginator.releaseQueue();
		}
		const needsSync = Boolean(
			this.pendingCatchUpOnActivate
			|| this.hasNotificationOverflowGap.value
			|| this.paginator.hasPendingCatchUpGap()
			|| this.hasUnacknowledgedStreamNotification.value
			|| $i?.hasUnreadNotification
			|| ($i?.unreadNotificationsCount ?? 0) > 0,
		);
		const allowSync = this.pendingOnlineRetryOnActivate || this.paginator.syncError.value == null;
		if (needsSync && !this.paginator.fetching.value && !this.paginator.refreshing.value && allowSync) {
			this.pendingOnlineRetryOnActivate = false;
			this.pendingCatchUpOnActivate = false;
			this.hasNotificationOverflowGap.value = false;
			if (!this.hasAuthoritativeSync.value) {
				if (!this.isAnyConsumerWaitingInitialBoot()) {
					void this.performDeferredInitialSync();
				}
			} else if (!this.paginator.hasEmptyCatchUpGap() && this.paginator.items.value.length > 0) {
				const before = this.snapshotHead();
				void this.paginator.fetchNewer({
					catchUp: true,
					toQueue: () => !this.canCommitDirectlyAtTop(),
					trim: this.canCommitDirectlyAtTop(),
				}).then(() => {
					if (!this.disposed && !this.paginator.error.value && this.paginator.syncError.value == null) {
						this.recordFetchedNewIfChanged(before);
						this.persistWidgetSnapshot();
						this.notifyStateUpdated();
					}
				});
			} else if (this.paginator.hasEmptyCatchUpGap()) {
				const before = this.snapshotHead();
				void this.paginator.softReload({ preserveLiveItems: true }).then((ok) => {
					if (ok && !this.disposed && !this.paginator.error.value && this.paginator.syncError.value == null) {
						this.recordFetchedNewIfChanged(before);
						this.persistWidgetSnapshot();
						this.notifyStateUpdated();
					}
				});
			} else {
				void this.reload();
			}
		}
	}

	public dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.detachSnapshotPurge?.();
		this.detachSnapshotPurge = null;
		this.detachStreamRecovery?.();
		this.detachStreamRecovery = null;
		if (this.connection) {
			this.connection.dispose();
			this.connection = null;
		}
		this.cancelNotificationSchedule();
		this.pendingNotifications.clear();
		this.consumers.clear();
		this.paginator.dispose();
	}
}

const sharedNotificationsPool = new Map<string, SharedNotificationsEntry>();

export type SharedNotificationsHandle = {
	entry: SharedNotificationsEntry;
	release: () => void;
};

export function acquireSharedNotificationsEntry(params: {
	excludeTypes: NotificationTypeFilter;
	deferBoot: boolean;
	hooks: NotificationsConsumerHooks;
}): SharedNotificationsHandle {
	const grouped = Boolean(prefer.s.useGroupedNotifications);
	const normalizedExcludeTypes = normalizeNotificationExcludeTypes(params.excludeTypes);
	const key = buildSharedNotificationsKey({
		accountId: $i?.id ?? null,
		grouped,
		excludeTypes: normalizedExcludeTypes,
	});
	let entry = sharedNotificationsPool.get(key);
	if (!entry) {
		entry = new SharedNotificationsEntry({
			key,
			grouped,
			excludeTypes: normalizedExcludeTypes,
		});
		sharedNotificationsPool.set(key, entry);
	}
	const token = Symbol('notifications-consumer');
	entry.attachConsumer(token, params.hooks);
	let released = false;
	return {
		entry,
		release: () => {
			if (released) return;
			released = true;
			entry.detachConsumer(token);
		},
	};
}

export function getSharedNotificationsPoolSizeForTest(): number {
	return sharedNotificationsPool.size;
}

export function clearSharedNotificationsPoolForTest(): void {
	for (const entry of [...sharedNotificationsPool.values()]) {
		entry.dispose();
	}
	sharedNotificationsPool.clear();
}
