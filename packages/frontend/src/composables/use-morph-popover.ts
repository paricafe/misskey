/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import type { Ref } from 'vue';
import {
	applyPopoverDomBox,
	computeClockwiseAvatarFanTransform,
	computeLiveTargetBox,
	computeMorphTargetBox,
	computeResizedMorphBox,
	computeSharedLeftAlignedTransform,
	computeSharedSlotTransform,
	measurePopoverSafeArea,
	readFixedContainingBlockOrigin,
	resetPopoverDom,
	resolveMorphPortalHost,
	toRelativeSlot,
} from '@pakki/mfm/morph-popover-portal.js';
import type { MorphRectBox, PopoverSafeArea, RelativeSlotRect } from '@pakki/mfm/morph-popover-portal.js';
import { claimZIndex } from '@/os.js';
import { mainRouter } from '@/router.js';
import {
	PAKKI_SPRINGS,
	clamp,
	createScrollAnchorTracker,
	lerp,
	runPakkiSpring,
	shouldAnimatePakki,
} from '@/utility/pakki-motion.js';
import type {
	PakkiAnchorRect,
	PakkiMotionHandle,
	PakkiScrollAnchorTracker,
	PakkiSpringConfig,
} from '@/utility/pakki-motion.js';

export {
	computeClockwiseAvatarFanTransform,
	computeSharedLeftAlignedTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
};
export type { MorphRectBox, RelativeSlotRect };

export type MorphPhase = 'closed' | 'measuring' | 'opening' | 'open' | 'closing';

export type MorphFramePayload = {
	progress: number;
	rawProgress: number;
	phase: MorphPhase;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	contentBox: MorphRectBox;
	targetBox: MorphRectBox;
};

export type UseMorphPopoverOptions = {
	anchorEl: Ref<HTMLElement | null>;
	popoverEl: Ref<HTMLDivElement | null>;
	surfaceEl?: Ref<HTMLDivElement | null>;
	clipEl?: Ref<HTMLDivElement | null>;
	borderEl?: Ref<HTMLDivElement | null>;
	innerEl: Ref<HTMLDivElement | null>;
	minWidth?: number;
	maxWidth?: number;
	maxHeight?: number;
	viewportPadding?: number;
	startRadiusPx?: number;
	borderRadiusPx?: number;
	openSpring?: PakkiSpringConfig;
	closeSpring?: PakkiSpringConfig;
	getTriggerBaseOpacity?: () => number;
	onBeforeOpen?: () => void;
	onBeforeMeasure?: () => void;
	onAfterMeasure?: (ctx: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => void;
	onBeforeCollapse?: (ctx: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => void;
	onFrame?: (frame: MorphFramePayload) => void;
};

const OPEN_SCROLL_GRACE_MS = 80;
const SCROLL_TRIGGER_THRESHOLD_PX = 3;
const ZERO_BOX: MorphRectBox = { left: 0, top: 0, width: 0, height: 0 };

function isUsableRect(rect: PakkiAnchorRect | null): rect is PakkiAnchorRect {
	return rect != null && rect.width > 0 && rect.height > 0;
}

export function useMorphPopover(options: UseMorphPopoverOptions) {
	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const radiusPx = options.borderRadiusPx ?? 16;
	const startRadiusOpt = options.startRadiusPx;
	const openSpring = options.openSpring ?? PAKKI_SPRINGS.morphOpen;
	const closeSpring = options.closeSpring ?? PAKKI_SPRINGS.morphClose;

	const isOpen = ref(false);
	const phase = ref<MorphPhase>('closed');
	const zIndex = ref(2000000);
	const portalTarget = ref<HTMLElement | string>('body');

	const useAnimation = computed(() => shouldAnimatePakki());

	let activeMotion: PakkiMotionHandle | null = null;
	let listenersAttached = false;
	let routerBound = false;
	let openBase: MorphRectBox | null = null;
	let anchorOffset = { x: 0, y: 0 };
	let openedAtMs = 0;
	let anchorTracker: PakkiScrollAnchorTracker | null = null;
	let portalContainingBlock: HTMLElement | null = null;
	let safeBounds: PopoverSafeArea = { top: padding, bottom: 9999, left: padding, right: 9999, isInsideModal: false, fabRect: null };
	let currentVelocity = 0;
	let liveState: { box: MorphRectBox; targetBox: MorphRectBox; progress: number } = {
		box: ZERO_BOX,
		targetBox: ZERO_BOX,
		progress: 0,
	};
	let runGeneration = 0;

	function cancelMotion(): void {
		if (activeMotion) {
			activeMotion.cancel();
			activeMotion = null;
		}
	}

	function resolveStartRadius(anchorBox: MorphRectBox): number {
		if (startRadiusOpt != null) return startRadiusOpt;
		return Math.min(radiusPx, Math.max(6, anchorBox.height / 2));
	}

	function applyTriggerFade(curPhase: MorphPhase): void {
		const trigger = options.anchorEl.value;
		if (!trigger) return;
		if (curPhase === 'closed' || curPhase === 'measuring') {
			trigger.style.opacity = '';
			trigger.style.pointerEvents = '';
			return;
		}
		trigger.style.opacity = '0';
		trigger.style.pointerEvents = 'none';
	}

	function writeBoxFrame(
		curBox: MorphRectBox,
		anchorBox: MorphRectBox,
		targetBox: MorphRectBox,
		progress: number,
		rawProgress: number,
		curPhase: MorphPhase,
	): void {
		liveState = { box: curBox, targetBox, progress };
		const startR = resolveStartRadius(anchorBox);
		const curR = lerp(startR, radiusPx, clamp(progress, 0, 1));
		const cbOrigin = readFixedContainingBlockOrigin(portalContainingBlock);
		const contentBox = applyPopoverDomBox({
			popEl: options.popoverEl.value,
			surfaceEl: options.surfaceEl?.value,
			clipEl: options.clipEl?.value,
			borderEl: options.borderEl?.value,
			curBox,
			targetBox,
			curRadiusPx: curR,
			targetRadiusPx: radiusPx,
			pointerEvents: curPhase === 'open' ? 'auto' : 'none',
			cbOrigin,
			clearClip: curPhase === 'open',
		});
		applyTriggerFade(curPhase);
		options.onFrame?.({
			progress,
			rawProgress,
			phase: curPhase,
			anchorBox,
			curBox,
			contentBox,
			targetBox,
		});
	}

	function onOutsidePointerDown(ev: PointerEvent): void {
		if (!isOpen.value) return;
		const target = ev.target;
		if (target instanceof Node && options.popoverEl.value?.contains(target)) return;
		collapse();
	}

	function onOutsideScroll(ev: Event): void {
		if (!isOpen.value || phase.value === 'measuring' || phase.value === 'closing') return;
		const target = ev.target;
		if (target instanceof Node && options.popoverEl.value?.contains(target)) return;
		if (window.performance.now() - openedAtMs < OPEN_SCROLL_GRACE_MS) return;
		if ((anchorTracker?.getMaxScrollDelta() ?? 0) < SCROLL_TRIGGER_THRESHOLD_PX) return;
		collapse();
	}

	function onKeydown(ev: KeyboardEvent): void {
		if (ev.key === 'Escape') {
			ev.stopPropagation();
			collapse();
		}
	}

	function attachListeners(): void {
		if (!listenersAttached) {
			listenersAttached = true;
			window.document.addEventListener('pointerdown', onOutsidePointerDown, true);
			window.document.addEventListener('keydown', onKeydown, true);
			window.addEventListener('scroll', onOutsideScroll, true);
			window.addEventListener('resize', closeImmediate);
		}
		if (!routerBound) {
			routerBound = true;
			mainRouter.on('change', closeImmediate);
		}
	}

	function detachListeners(): void {
		if (listenersAttached) {
			listenersAttached = false;
			window.document.removeEventListener('pointerdown', onOutsidePointerDown, true);
			window.document.removeEventListener('keydown', onKeydown, true);
			window.removeEventListener('scroll', onOutsideScroll, true);
			window.removeEventListener('resize', closeImmediate);
		}
		if (routerBound) {
			routerBound = false;
			mainRouter.off('change', closeImmediate);
		}
	}

	function finishClose(): void {
		const hadPopoverFocus = options.popoverEl.value?.contains(window.document.activeElement) ?? false;
		runGeneration++;
		cancelMotion();
		detachListeners();
		openBase = null;
		anchorTracker = null;
		portalContainingBlock = null;
		currentVelocity = 0;
		liveState = { box: ZERO_BOX, targetBox: ZERO_BOX, progress: 0 };
		isOpen.value = false;
		phase.value = 'closed';
		portalTarget.value = 'body';
		applyTriggerFade('closed');
		options.onFrame?.({
			progress: 0,
			rawProgress: 0,
			phase: 'closed',
			anchorBox: ZERO_BOX,
			curBox: ZERO_BOX,
			contentBox: ZERO_BOX,
			targetBox: ZERO_BOX,
		});
		if (hadPopoverFocus) {
			options.anchorEl.value?.focus({ preventScroll: true });
		}
	}

	function closeImmediate(): void {
		finishClose();
	}

	function measureTargetBox(startRect: PakkiAnchorRect): { box: MorphRectBox; maxHeight: number } {
		safeBounds = measurePopoverSafeArea(options.anchorEl.value, padding);
		return computeMorphTargetBox({
			startRect,
			innerEl: options.innerEl.value,
			safe: safeBounds,
			viewportWidth: window.innerWidth,
			padding,
			minWidth: minWidthOpt,
			maxWidth: maxWidthOpt,
			maxHeight: maxHeightOpt,
		});
	}

	function computeLiveBox(anchor: PakkiAnchorRect, base: MorphRectBox): MorphRectBox {
		return computeLiveTargetBox({
			anchor,
			offset: anchorOffset,
			base,
			safe: safeBounds,
			viewportWidth: window.innerWidth,
			padding,
		});
	}

	function collapse(): void {
		if (!isOpen.value || phase.value === 'closing') return;
		runGeneration++;
		const token = runGeneration;
		const wasOpening = phase.value === 'opening';
		const wasOpen = phase.value === 'open';
		const openingVel = wasOpening ? currentVelocity : 0;
		cancelMotion();
		detachListeners();

		const tracker = anchorTracker ?? createScrollAnchorTracker(options.anchorEl.value);
		const collapseStartAnchor = tracker.sampleRect();
		if (!useAnimation.value || !openBase || !isUsableRect(collapseStartAnchor)) {
			finishClose();
			return;
		}

		safeBounds = measurePopoverSafeArea(options.anchorEl.value, padding);
		const startSnapshot = {
			box: { ...liveState.box },
			targetBox: { ...liveState.targetBox },
			progress: liveState.progress,
		};
		if (wasOpen) {
			options.onBeforeCollapse?.({
				anchorBox: collapseStartAnchor,
				targetBox: startSnapshot.targetBox,
			});
		}

		const startRelX = startSnapshot.box.left - collapseStartAnchor.left;
		const startRelY = startSnapshot.box.top - collapseStartAnchor.top;
		const targetRelX = startSnapshot.targetBox.left - collapseStartAnchor.left;
		const targetRelY = startSnapshot.targetBox.top - collapseStartAnchor.top;
		const initialVel = wasOpening ? -openingVel * 0.35 : 0;

		phase.value = 'closing';
		if (options.popoverEl.value) {
			options.popoverEl.value.style.pointerEvents = 'none';
		}

		activeMotion = runPakkiSpring({
			from: 0,
			to: 1,
			velocity: initialVel,
			config: closeSpring,
			onUpdate: (val) => {
				if (token !== runGeneration || phase.value !== 'closing' || !openBase) {
					cancelMotion();
					return;
				}
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}

				const sClamp = clamp(val, 0, 1);
				const curProgress = clamp(startSnapshot.progress * (1 - sClamp), 0, 1);
				const curX = curAnchor.left + startRelX * (1 - sClamp);
				const curY = curAnchor.top + startRelY * (1 - sClamp);
				const curW = Math.max(1, lerp(startSnapshot.box.width, curAnchor.width, sClamp));
				const curH = Math.max(1, lerp(startSnapshot.box.height, curAnchor.height, sClamp));
				const targetNow: MorphRectBox = {
					left: curAnchor.left + targetRelX,
					top: curAnchor.top + targetRelY,
					width: startSnapshot.targetBox.width,
					height: startSnapshot.targetBox.height,
				};

				writeBoxFrame(
					{ left: curX, top: curY, width: curW, height: curH },
					curAnchor,
					targetNow,
					curProgress,
					curProgress,
					'closing',
				);
			},
			onComplete: () => {
				if (token === runGeneration) {
					finishClose();
				}
			},
		});
	}

	async function open(): Promise<void> {
		if (isOpen.value && phase.value !== 'closing') {
			collapse();
			return;
		}
		const anchor = options.anchorEl.value;
		if (!anchor) return;
		const tracker = createScrollAnchorTracker(anchor);
		const startRect = tracker.sampleRect();
		if (!isUsableRect(startRect)) return;

		options.onBeforeOpen?.();
		const token = ++runGeneration;
		cancelMotion();

		const portal = resolveMorphPortalHost(anchor, () => claimZIndex('middle'));
		portalContainingBlock = portal.containingBlock;
		portalTarget.value = portal.host ?? 'body';
		anchorTracker = tracker;
		openedAtMs = window.performance.now();
		currentVelocity = 0;
		zIndex.value = portal.zIndex;
		phase.value = 'measuring';
		isOpen.value = true;
		attachListeners();

		await nextTick();
		if (token !== runGeneration || !isOpen.value || phase.value !== 'measuring') return;

		const liveStart = tracker.sampleRect();
		if (!isUsableRect(liveStart)) {
			finishClose();
			return;
		}

		const popEl = options.popoverEl.value;
		const inner = options.innerEl.value;
		const surface = options.surfaceEl?.value;
		const clip = options.clipEl?.value;
		const border = options.borderEl?.value;
		resetPopoverDom(popEl, inner, surface, clip, border);
		options.onBeforeMeasure?.();
		const measuredRes = measureTargetBox(liveStart);
		const measured = measuredRes.box;
		openBase = measured;
		anchorOffset = {
			x: measured.left - liveStart.left,
			y: measured.top - liveStart.top,
		};

		if (inner) {
			inner.style.width = `${measured.width}px`;
			inner.style.maxHeight = `${measuredRes.maxHeight}px`;
		}
		const cbOrigin = readFixedContainingBlockOrigin(portalContainingBlock);
		applyPopoverDomBox({
			popEl,
			surfaceEl: surface,
			clipEl: clip,
			borderEl: border,
			curBox: measured,
			targetBox: measured,
			curRadiusPx: radiusPx,
			targetRadiusPx: radiusPx,
			pointerEvents: 'none',
			cbOrigin,
			clearClip: true,
		});
		options.onAfterMeasure?.({ anchorBox: liveStart, targetBox: measured });

		if (!useAnimation.value) {
			phase.value = 'open';
			writeBoxFrame(measured, liveStart, measured, 1, 1, 'open');
			return;
		}

		phase.value = 'opening';
		writeBoxFrame(liveStart, liveStart, measured, 0, 0, 'opening');

		activeMotion = runPakkiSpring({
			from: 0,
			to: 1,
			velocity: 0,
			config: openSpring,
			onUpdate: (val, vel) => {
				if (token !== runGeneration || phase.value !== 'opening' || !openBase) {
					cancelMotion();
					return;
				}
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}

				currentVelocity = vel;
				const pClamp = clamp(val, 0, 1);
				const targetBox = computeLiveBox(curAnchor, openBase);
				const curX = lerp(curAnchor.left, targetBox.left, pClamp);
				const curY = lerp(curAnchor.top, targetBox.top, pClamp);
				const curW = Math.max(1, lerp(curAnchor.width, openBase.width, pClamp));
				const curH = Math.max(1, lerp(curAnchor.height, openBase.height, pClamp));

				writeBoxFrame(
					{ left: curX, top: curY, width: curW, height: curH },
					curAnchor,
					targetBox,
					pClamp,
					pClamp,
					'opening',
				);
			},
			onComplete: () => {
				if (token !== runGeneration || !openBase) return;
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const targetBox = computeLiveBox(curAnchor, openBase);
				currentVelocity = 0;
				phase.value = 'open';
				writeBoxFrame(targetBox, curAnchor, targetBox, 1, 1, 'open');
			},
		});
	}

	async function recomputeSize(): Promise<void> {
		if (!isOpen.value || !openBase) return;
		if (phase.value !== 'open' && phase.value !== 'opening') return;
		await nextTick();
		if (!isOpen.value || !openBase) return;
		if (phase.value !== 'open' && phase.value !== 'opening') return;
		const anchor = options.anchorEl.value;
		const inner = options.innerEl.value;
		if (!anchor || !inner) return;
		const curAnchor = anchor.getBoundingClientRect();
		if (curAnchor.width <= 0 || curAnchor.height <= 0) return;

		options.onBeforeMeasure?.();
		safeBounds = measurePopoverSafeArea(anchor, padding);
		const resized = computeResizedMorphBox({
			curAnchor,
			innerEl: inner,
			curBase: openBase,
			safe: safeBounds,
			viewportWidth: window.innerWidth,
			padding,
			maxWidth: maxWidthOpt,
			maxHeight: maxHeightOpt,
		});
		openBase = resized.box;
		anchorOffset = {
			x: resized.box.left - curAnchor.left,
			y: resized.box.top - curAnchor.top,
		};
		if (phase.value === 'open') {
			writeBoxFrame(resized.box, curAnchor, resized.box, 1, 1, 'open');
			options.onAfterMeasure?.({ anchorBox: curAnchor, targetBox: resized.box });
		}
	}

	onBeforeUnmount(() => {
		finishClose();
	});

	return {
		isOpen,
		phase,
		zIndex,
		portalTarget,
		open,
		collapse,
		closeImmediate,
		recomputeSize,
	};
}
