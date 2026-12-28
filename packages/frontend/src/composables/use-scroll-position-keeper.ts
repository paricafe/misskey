/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { throttle } from 'throttle-debounce';
import { inject, nextTick, onActivated, onDeactivated, onMounted, onScopeDispose, provide, ref, toValue, watch } from 'vue';
import {
	captureVisibleDomAnchor,
	computeAnchorScrollDelta,
	findDomAnchorElement,
	isPinnedAtAxisOrigin,
} from '@@/js/dom-scroll-anchor.js';
import { recordScrollRestore } from '@@/js/telemetry/index.js';
import { getStickyTop } from '@@/js/scroll.js';
import type { MaybeRefOrGetter, Ref } from 'vue';
import type { ScrollAxis } from '@@/js/dom-scroll-anchor.js';
import { DI } from '@/di.js';
import {
	buildClassicHistoryScrollKey,
	getClassicHistoryScroll,
	getClassicSessionHistoryEntryId,
	isClassicMainHistoryRouter,
	onBeforeClassicHistoryStep,
	setClassicHistoryScroll,
} from '@/utility/history-scroll-store.js';

export interface ScrollPositionKeeperOptions {
	readonly reversed?: MaybeRefOrGetter<boolean>;
}

function resolveAxis(el: HTMLElement | null | undefined, opts?: ScrollPositionKeeperOptions): ScrollAxis {
	if (Boolean(toValue(opts?.reversed)) || el?.classList.contains('_pageScrollableReversed')) {
		return 'column-reverse';
	}
	return 'normal';
}

function hasNonOriginScroll(scrollTop: number, axis: ScrollAxis): boolean {
	return axis === 'column-reverse' ? scrollTop < -1 : scrollTop > 0;
}

export function useScrollPositionKeeper(
	scrollContainerRef: Ref<HTMLElement | null | undefined>,
	options?: ScrollPositionKeeperOptions,
): void {
	const injectedRouter = inject(DI.router, null);
	const boundToMainHistory = isClassicMainHistoryRouter(injectedRouter);
	let instanceHistoryKey: string | null = boundToMainHistory
		? buildClassicHistoryScrollKey(getClassicSessionHistoryEntryId(), injectedRouter.getCurrentFullPath())
		: null;

	const initialPersisted = instanceHistoryKey != null ? getClassicHistoryScroll(instanceHistoryKey) : undefined;

	let anchorId: string | null = initialPersisted?.anchorId ?? null;
	let anchorItemId: string | null = initialPersisted?.anchorItemId ?? null;
	let anchorContainerLocalY = initialPersisted?.anchorLocalY ?? 0;
	let savedScrollTop = initialPersisted?.scrollTop ?? 0;
	let savedAxis: ScrollAxis = initialPersisted?.axis ?? 'normal';
	let ready = initialPersisted == null;
	const restoringRef = ref(
		initialPersisted != null
		&& Boolean(initialPersisted.anchorId || hasNonOriginScroll(initialPersisted.scrollTop, initialPersisted.axis)),
	);
	provide(DI.pageScrollRestoring, restoringRef);
	let active = true;
	let restoreGen = 0;
	let restoreTimerId: number | null = null;
	let restoreResizeObserver: ResizeObserver | null = null;
	let lastRestoredScrollTop: number | null = null;
	let restoreTelemetryPending = false;

	const syncToHistoryStore = () => {
		if (instanceHistoryKey == null) return;
		const el = scrollContainerRef.value;
		setClassicHistoryScroll(instanceHistoryKey, {
			anchorId,
			anchorItemId,
			anchorLocalY: anchorContainerLocalY,
			scrollTop: savedScrollTop,
			axis: savedAxis,
			pinnedAtOrigin: el ? isPinnedAtAxisOrigin(el, savedAxis) : !hasNonOriginScroll(savedScrollTop, savedAxis),
		});
	};

	const cancelPendingRestore = (markReady: boolean) => {
		restoreGen += 1;
		restoreTelemetryPending = false;
		if (restoreTimerId != null) {
			window.clearTimeout(restoreTimerId);
			restoreTimerId = null;
		}
		if (restoreResizeObserver != null) {
			restoreResizeObserver.disconnect();
			restoreResizeObserver = null;
		}
		lastRestoredScrollTop = null;
		if (markReady) {
			ready = true;
			restoringRef.value = false;
		}
	};

	const captureAnchor = () => {
		if (!active) return;
		const el = scrollContainerRef.value;
		if (!el || !el.isConnected) return;
		savedAxis = resolveAxis(el, options);
		savedScrollTop = el.scrollTop;

		if (Math.abs(el.scrollTop) < 100) {
			anchorId = null;
			anchorItemId = null;
			syncToHistoryStore();
			return;
		}

		const containerHeight = el.clientHeight || el.getBoundingClientRect().height;
		const stickyStart = savedAxis === 'normal'
			? getStickyTop((el.firstElementChild as HTMLElement | null) ?? el, el)
			: 0;
		const rawEndInset = savedAxis === 'normal' && containerHeight > 0 ? containerHeight / 2 : 0;
		const maxEndInset = containerHeight > 0 ? Math.max(0, containerHeight - stickyStart - 48) : 0;
		const captured = captureVisibleDomAnchor({
			container: el,
			root: el,
			axis: savedAxis,
			stickyInsetStart: stickyStart,
			stickyInsetEnd: Math.min(rawEndInset, maxEndInset),
		});
		if (captured != null) {
			anchorId = captured.id;
			anchorItemId = captured.itemId ?? null;
			anchorContainerLocalY = captured.visualOffset;
		} else {
			anchorId = null;
			anchorItemId = null;
		}
		syncToHistoryStore();
	};

	const stopBeforeHistoryListener = boundToMainHistory
		? onBeforeClassicHistoryStep(() => {
			if (!active) return;
			if (ready) {
				captureAnchor();
				return;
			}
			const el = scrollContainerRef.value;
			if (el && el.isConnected) {
				savedAxis = resolveAxis(el, options);
				savedScrollTop = el.scrollTop;
				if (Math.abs(savedScrollTop) < 100) {
					anchorId = null;
					anchorItemId = null;
				}
			}
			syncToHistoryStore();
		})
		: null;

	watch(scrollContainerRef, (el, _prev, onCleanup) => {
		if (!el) return;

		const recordScrollTop = () => {
			if (!active || !el.isConnected) return;
			savedAxis = resolveAxis(el, options);
			if (!ready) {
				const virtualStamp = el.dataset.virtualAnchorAdjusted;
				if (virtualStamp != null && Math.abs(el.scrollTop - Number(virtualStamp)) <= 1) {
					delete el.dataset.virtualAnchorAdjusted;
					savedScrollTop = el.scrollTop;
					lastRestoredScrollTop = el.scrollTop;
					syncToHistoryStore();
					return;
				}
				if (lastRestoredScrollTop != null && Math.abs(el.scrollTop - lastRestoredScrollTop) <= 1) {
					return;
				}
				cancelPendingRestore(true);
			}
			savedScrollTop = el.scrollTop;
			if (Math.abs(savedScrollTop) < 100) {
				anchorId = null;
			}
			syncToHistoryStore();
		};

		const cancelRestoreOnUserInput = () => {
			if (!active || ready) return;
			const shouldReportAbort = restoreTelemetryPending;
			cancelPendingRestore(true);
			if (shouldReportAbort) {
				recordScrollRestore(typeof window !== 'undefined' ? window.location.pathname : '/', { aborted: true });
			}
			if (el.isConnected) {
				savedAxis = resolveAxis(el, options);
				savedScrollTop = el.scrollTop;
				syncToHistoryStore();
			}
		};

		const onScrollCaptureAnchor = throttle(1000, () => {
			if (!ready) return;
			captureAnchor();
		});

		const onPointerDown = () => {
			if (!ready) {
				cancelPendingRestore(true);
			}
			captureAnchor();
		};

		el.addEventListener('scroll', recordScrollTop, { passive: true });
		el.addEventListener('scroll', onScrollCaptureAnchor, { passive: true });
		el.addEventListener('pointerdown', onPointerDown, { passive: true });
		el.addEventListener('wheel', cancelRestoreOnUserInput, { passive: true });
		el.addEventListener('touchstart', cancelRestoreOnUserInput, { passive: true });

		onCleanup(() => {
			onScrollCaptureAnchor.cancel();
			el.removeEventListener('scroll', recordScrollTop);
			el.removeEventListener('scroll', onScrollCaptureAnchor);
			el.removeEventListener('pointerdown', onPointerDown);
			el.removeEventListener('wheel', cancelRestoreOnUserInput);
			el.removeEventListener('touchstart', cancelRestoreOnUserInput);
		});
	}, {
		immediate: true,
	});

	const restore = () => {
		const scrollContainer = scrollContainerRef.value;
		if (!scrollContainer) return;
		const axis = resolveAxis(scrollContainer, options);
		if (anchorId) {
			const containerRect = scrollContainer.getBoundingClientRect();
			const hasContainerBox = scrollContainer.clientHeight > 0 || containerRect.width > 0 || containerRect.height > 0;
			const stickyStart = axis === 'normal'
				? getStickyTop((scrollContainer.firstElementChild as HTMLElement | null) ?? scrollContainer, scrollContainer)
				: 0;
			if (hasContainerBox && findDomAnchorElement(scrollContainer, anchorId, undefined, undefined, anchorItemId ?? undefined) != null) {
				const delta = computeAnchorScrollDelta(
					{ container: scrollContainer, root: scrollContainer, axis, stickyInsetStart: stickyStart },
					{
						id: anchorId,
						visualOffset: anchorContainerLocalY,
						...(anchorItemId ? { itemId: anchorItemId } : {}),
					},
				);
				if (delta !== 0) {
					scrollContainer.scrollTop += delta;
				}
				lastRestoredScrollTop = scrollContainer.scrollTop;
				return;
			}
		}
		if (scrollContainer.scrollTop !== savedScrollTop) {
			scrollContainer.scrollTop = savedScrollTop;
		}
		lastRestoredScrollTop = scrollContainer.scrollTop;
	};

	const runRestoreSequence = () => {
		cancelPendingRestore(false);
		const el = scrollContainerRef.value;
		const axis = resolveAxis(el, options);
		if (!anchorId && !hasNonOriginScroll(savedScrollTop, axis)) {
			if (el && el.scrollTop !== savedScrollTop) {
				el.scrollTop = savedScrollTop;
			}
			ready = true;
			restoringRef.value = false;
			return;
		}
		ready = false;
		restoringRef.value = true;
		restoreTelemetryPending = true;
		const gen = restoreGen;
		const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
		const restorePath = typeof window !== 'undefined' ? window.location.pathname : '/';
		restore();
		if (el?.firstElementChild && typeof ResizeObserver !== 'undefined') {
			restoreResizeObserver = new ResizeObserver(() => {
				if (gen !== restoreGen || !active) return;
				restore();
			});
			restoreResizeObserver.observe(el.firstElementChild);
		}
		nextTick(() => {
			if (gen !== restoreGen || !active) return;
			restore();
			restoringRef.value = false;
			if (restoreTelemetryPending) {
				restoreTelemetryPending = false;
				recordScrollRestore(restorePath, {
					durationMs: Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
				});
			}
		});
		restoreTimerId = window.setTimeout(() => {
			restoreTimerId = null;
			if (restoreResizeObserver != null) {
				restoreResizeObserver.disconnect();
				restoreResizeObserver = null;
			}
			if (gen !== restoreGen || !active) return;
			restore();
			restoringRef.value = false;
			if (restoreTelemetryPending) {
				restoreTelemetryPending = false;
				recordScrollRestore(restorePath, {
					durationMs: Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
				});
			}
			lastRestoredScrollTop = null;
			ready = true;
		}, 100);
	};

	onMounted(() => {
		if (initialPersisted != null) {
			runRestoreSequence();
		}
	});

	onDeactivated(() => {
		const el = scrollContainerRef.value;
		if (el && el.isConnected) {
			if (ready) {
				captureAnchor();
			} else {
				savedAxis = resolveAxis(el, options);
				savedScrollTop = el.scrollTop;
				if (Math.abs(savedScrollTop) < 100) {
					anchorId = null;
					anchorItemId = null;
				}
				syncToHistoryStore();
			}
		}
		active = false;
		ready = false;
		restoringRef.value = true;
		cancelPendingRestore(false);
	});

	onActivated(() => {
		active = true;
		if (boundToMainHistory) {
			const nextKey = buildClassicHistoryScrollKey(getClassicSessionHistoryEntryId(), injectedRouter.getCurrentFullPath());
			if (nextKey !== instanceHistoryKey) {
				instanceHistoryKey = nextKey;
				const persisted = getClassicHistoryScroll(nextKey);
				anchorId = persisted?.anchorId ?? null;
				anchorItemId = persisted?.anchorItemId ?? null;
				anchorContainerLocalY = persisted?.anchorLocalY ?? 0;
				savedScrollTop = persisted?.scrollTop ?? 0;
				savedAxis = persisted?.axis ?? resolveAxis(scrollContainerRef.value, options);
			}
		}
		runRestoreSequence();
	});

	onScopeDispose(() => {
		active = false;
		restoringRef.value = false;
		stopBeforeHistoryListener?.();
		cancelPendingRestore(false);
	});
}
