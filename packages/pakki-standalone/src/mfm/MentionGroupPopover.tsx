/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { host as localHost } from '@@/js/config.js';
import { lerp, remapProgress } from '@/core/motion.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { getStaticImageUrl } from '@/note/media-proxy.js';
import { toUnicodeHost } from '@/mfm/instance-info.js';
import styles from '@/mfm/mention-group.module.scss';
import {
	computeClockwiseAvatarFanTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
	type MorphRectBox,
	type RelativeSlotRect,
} from '@/mfm/morph-popover-geometry.js';
import { useMorphPopover, type MorphFramePayload } from '@/mfm/use-morph-popover.js';
import { cx } from '@/shell/h.js';

export type MentionGroupMember = {
	username: string;
	host: string;
};

type NormalizedMember = {
	key: string;
	username: string;
	host: string;
	canonical: string;
	url: string;
	handleText: string;
	avatarUrl: string;
};

type MentionMorphPlan = {
	triggerAt: RelativeSlotRect;
	triggerAvatars: RelativeSlotRect[];
	triggerMore: RelativeSlotRect | null;
	rowAts: RelativeSlotRect[];
	rowAvatars: RelativeSlotRect[];
};

const MAX_VISIBLE_AVATARS = 5;

export const MentionGroupPopover = memo(({ members }: { members: readonly MentionGroupMember[] }) => {
	const anchorEl = useRef<HTMLButtonElement | null>(null);
	const triggerAtEl = useRef<HTMLSpanElement | null>(null);
	const triggerAvatarEls = useRef<(HTMLImageElement | null)[]>([]);
	const triggerMoreEl = useRef<HTMLSpanElement | null>(null);
	const popoverEl = useRef<HTMLDivElement | null>(null);
	const surfaceEl = useRef<HTMLDivElement | null>(null);
	const clipEl = useRef<HTMLDivElement | null>(null);
	const borderEl = useRef<HTMLDivElement | null>(null);
	const innerEl = useRef<HTMLDivElement | null>(null);
	const morphMoreEl = useRef<HTMLSpanElement | null>(null);
	const rowAtEls = useRef<(HTMLSpanElement | null)[]>([]);
	const rowAvatarEls = useRef<(HTMLImageElement | null)[]>([]);
	const rowHandleEls = useRef<(HTMLSpanElement | null)[]>([]);
	const planRef = useRef<MentionMorphPlan | null>(null);

	const disableAnimImg = usePref('disableShowingAnimatedImages');
	const dataSaverAvatar = usePref('dataSaver').avatar;
	const useStaticAvatar = disableAnimImg || dataSaverAvatar;

	const normalizedMembers = useMemo<NormalizedMember[]>(() => {
		const seen = new Set<string>();
		const result: NormalizedMember[] = [];
		for (const raw of members) {
			const username = raw.username.trim();
			const host = (raw.host || localHost).trim();
			if (!username) continue;
			const key = `${username}@${host}`.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);

			const unicodeHost = toUnicodeHost(host);
			const isLocal = host === localHost;
			const canonical = isLocal ? `@${username}` : `@${username}@${unicodeHost}`;
			const rawAvatar = `/avatar/@${username}@${host}`;
			result.push({
				key,
				username,
				host,
				canonical,
				url: `/${canonical}`,
				handleText: isLocal ? username : `${username}@${unicodeHost}`,
				avatarUrl: useStaticAvatar ? getStaticImageUrl(rawAvatar) : rawAvatar,
			});
		}
		return result;
	}, [members, useStaticAvatar]);

	const visibleAvatars = useMemo(() => normalizedMembers.slice(0, MAX_VISIBLE_AVATARS), [normalizedMembers]);
	const overflowCount = Math.max(0, normalizedMembers.length - MAX_VISIBLE_AVATARS);
	const ariaLabel = useMemo(() => normalizedMembers.map((m) => m.canonical).join(' '), [normalizedMembers]);
	const popoverAriaLabel = getPakkiCopy('mentionListLabel');

	const capturePlan = useCallback(({ anchorBox, targetBox }: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => {
		const atNode = triggerAtEl.current;
		if (!atNode) return;
		const triggerAt = toRelativeSlot(atNode.getBoundingClientRect(), anchorBox);
		const triggerAvatars: RelativeSlotRect[] = [];
		for (let i = 0; i < visibleAvatars.length; i++) {
			const av = triggerAvatarEls.current[i];
			if (av) triggerAvatars.push(toRelativeSlot(av.getBoundingClientRect(), anchorBox));
		}
		const triggerMore = triggerMoreEl.current
			? toRelativeSlot(triggerMoreEl.current.getBoundingClientRect(), anchorBox)
			: null;

		const rowAts: RelativeSlotRect[] = [];
		const rowAvatars: RelativeSlotRect[] = [];
		for (let i = 0; i < normalizedMembers.length; i++) {
			const rAt = rowAtEls.current[i];
			const rAv = rowAvatarEls.current[i];
			if (rAt) {
				rAt.style.transform = '';
				rowAts.push(toRelativeSlot(rAt.getBoundingClientRect(), targetBox));
			}
			if (rAv) {
				rAv.style.transform = '';
				rowAvatars.push(toRelativeSlot(rAv.getBoundingClientRect(), targetBox));
			}
		}
		if (triggerAvatars.length === 0 || rowAts.length === 0 || rowAvatars.length === 0) return;

		planRef.current = { triggerAt, triggerAvatars, triggerMore, rowAts, rowAvatars };
		if (morphMoreEl.current && triggerMore) {
			morphMoreEl.current.style.width = `${triggerMore.width}px`;
			morphMoreEl.current.style.height = `${triggerMore.height}px`;
		}
	}, [normalizedMembers.length, visibleAvatars.length]);

	const onFrame = useCallback(({ progress, phase, anchorBox, curBox, contentBox, targetBox }: MorphFramePayload) => {
		if (phase === 'closed') {
			planRef.current = null;
			return;
		}

		const pop = popoverEl.current;
		const surface = surfaceEl.current;
		const border = borderEl.current;
		const moreGhost = morphMoreEl.current;

		if (phase === 'open') {
			if (pop) {
				pop.style.opacity = '1';
				pop.style.setProperty('--morph-surface', '1');
			}
			if (surface) surface.style.opacity = '1';
			if (border) border.style.opacity = '1';
			if (moreGhost) {
				moreGhost.style.opacity = '0';
				moreGhost.style.transform = '';
			}
			for (let i = 0; i < normalizedMembers.length; i++) {
				const rAt = rowAtEls.current[i];
				const rAv = rowAvatarEls.current[i];
				const rHd = rowHandleEls.current[i];
				if (rAt) {
					rAt.style.opacity = '1';
					rAt.style.transform = '';
				}
				if (rAv) {
					rAv.style.opacity = '1';
					rAv.style.transform = '';
					rAv.style.zIndex = '';
				}
				if (rHd) {
					rHd.style.opacity = '1';
					rHd.style.transform = '';
				}
			}
			return;
		}

		const p = Math.max(0, Math.min(1, progress));
		const surfaceOp = remapProgress(p, 0.04, 0.36);
		if (pop) {
			pop.style.opacity = '1';
			pop.style.setProperty('--morph-surface', surfaceOp.toFixed(3));
		}
		if (surface) {
			surface.style.opacity = surfaceOp.toFixed(3);
		}
		if (border) {
			border.style.opacity = '1';
		}

		const plan = planRef.current;
		if (!plan) return;

		if (moreGhost && plan.triggerMore) {
			const mx = anchorBox.left + plan.triggerMore.x - contentBox.left;
			const my = anchorBox.top + plan.triggerMore.y - contentBox.top;
			const moreOut = 1 - remapProgress(p, 0, 0.28);
			moreGhost.style.opacity = moreOut.toFixed(3);
			moreGhost.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0) scale(${lerp(0.8, 1, moreOut).toFixed(4)})`;
		}

		const count = normalizedMembers.length;
		const visibleCount = plan.triggerAvatars.length;
		const pivotStartSlot = plan.triggerAvatars[0];
		const pivotEndSlot = plan.rowAvatars[0];

		for (let i = 0; i < count; i++) {
			const rAt = rowAtEls.current[i];
			const rAv = rowAvatarEls.current[i];
			const rHd = rowHandleEls.current[i];
			const endAt = plan.rowAts[i];
			const endAv = plan.rowAvatars[i];

			if (rAt && endAt) {
				const atTf = computeSharedSlotTransform({
					startSlot: plan.triggerAt,
					endSlot: endAt,
					anchorBox,
					curBox,
					contentBox,
					targetBox,
					progress: p,
				});
				const atOp = i === 0 ? 1 : remapProgress(p, 0.06, 0.56);
				rAt.style.opacity = atOp.toFixed(3);
				rAt.style.transform = `translate3d(${atTf.tx.toFixed(2)}px, ${atTf.ty.toFixed(2)}px, 0) scale(${atTf.scale.toFixed(4)})`;
			}

			let rowTy = 0;
			if (rAv && endAv) {
				const isOverflow = i >= visibleCount;
				const startAv = isOverflow
					? (plan.triggerMore ?? plan.triggerAvatars[visibleCount - 1])
					: plan.triggerAvatars[i];

				if (count === 1) {
					const avTf = computeSharedSlotTransform({
						startSlot: startAv,
						endSlot: endAv,
						anchorBox,
						curBox,
						contentBox,
						targetBox,
						progress: p,
					});
					rowTy = avTf.ty;
					rAv.style.opacity = '1';
					rAv.style.zIndex = '1';
					rAv.style.transform = `translate3d(${avTf.tx.toFixed(2)}px, ${avTf.ty.toFixed(2)}px, 0) scale(${avTf.scale.toFixed(4)})`;
				} else {
					const fan = computeClockwiseAvatarFanTransform({
						index: i,
						pivotStartSlot,
						pivotEndSlot,
						startSlot: startAv,
						endSlot: endAv,
						anchorBox,
						curBox,
						contentBox,
						targetBox,
						progress: p,
						isOverflow,
					});
					rowTy = fan.ty;
					const avOp = isOverflow ? remapProgress(p, 0.12, 0.62) : 1;
					rAv.style.opacity = avOp.toFixed(3);
					rAv.style.zIndex = `${i + 1}`;
					rAv.style.transform = `translate3d(${fan.tx.toFixed(2)}px, ${fan.ty.toFixed(2)}px, 0) rotate(${fan.rotateDeg.toFixed(2)}deg) scale(${fan.scale.toFixed(4)})`;
				}
			}

			if (rHd) {
				if (count === 1) {
					const hdIn = remapProgress(p, 0.18, 0.82);
					rHd.style.opacity = hdIn.toFixed(3);
					rHd.style.transform = `translate3d(${lerp(-10, 0, hdIn).toFixed(2)}px, ${rowTy.toFixed(2)}px, 0)`;
				} else {
					const stagger = Math.min(0.14, i * 0.025);
					const hdIn = remapProgress(p, 0.4 + stagger, Math.min(0.96, 0.86 + stagger));
					rHd.style.opacity = hdIn.toFixed(3);
					rHd.style.transform = `translate3d(${lerp(-8, 0, hdIn).toFixed(2)}px, ${(rowTy * (1 - hdIn) * 0.35).toFixed(2)}px, 0)`;
				}
			}
		}
	}, [normalizedMembers.length]);

	const {
		isOpen,
		phase,
		zIndex,
		portalHost,
		open,
		closeImmediate,
	} = useMorphPopover({
		anchorEl,
		popoverEl,
		surfaceEl,
		clipEl,
		borderEl,
		innerEl,
		minWidth: 210,
		maxWidth: 360,
		maxHeight: 320,
		viewportPadding: 8,
		borderRadiusPx: 24,
		onAfterMeasure: capturePlan,
		onBeforeCollapse: capturePlan,
		onFrame,
	});

	if (normalizedMembers.length === 0) return null;

	return (
		<>
			<button
				ref={anchorEl}
				type="button"
				className={styles.root}
				data-mention-group="true"
				data-mention-count={normalizedMembers.length}
				aria-expanded={isOpen ? 'true' : 'false'}
				aria-label={ariaLabel}
				onMouseDown={(ev) => ev.preventDefault()}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => {
					ev.stopPropagation();
					ev.preventDefault();
					open();
				}}
			>
				<span ref={triggerAtEl} className={styles.at}>@</span>
				<span className={styles.avatars}>
					{visibleAvatars.map((member, index) => (
						<img
							key={member.key}
							ref={(el) => { triggerAvatarEls.current[index] = el; }}
							src={member.avatarUrl}
							alt={member.canonical}
							className={cx(styles.avatar, index > 0 && styles.avatarOverlap)}
						/>
					))}
				</span>
				{overflowCount > 0 && <span ref={triggerMoreEl} className={styles.moreCount}>+{overflowCount}</span>}
			</button>

			{isOpen && createPortal(
				<div
					ref={popoverEl}
					className={styles.popover}
					data-mention-group-popover="true"
					data-morph-state={phase}
					data-pakki-layer-z={zIndex}
					role="dialog"
					tabIndex={-1}
					aria-label={popoverAriaLabel}
					style={{ zIndex }}
					onClick={(ev) => ev.stopPropagation()}
				>
					<div ref={surfaceEl} className={styles.surfaceLayer} aria-hidden="true" />
					<div ref={clipEl} className={styles.clipFrame}>
						{overflowCount > 0 && (
							<span ref={morphMoreEl} className={styles.morphMoreGhost} aria-hidden="true">+{overflowCount}</span>
						)}
						<div
							ref={innerEl}
							className={cx(styles.popoverInner, phase === 'open' && styles.popoverInnerScroll)}
						>
							{normalizedMembers.map((member, index) => (
								<a
									key={member.key}
									href={member.url}
									className={styles.memberRow}
									data-mention-group-item="true"
									onClick={(ev) => {
										if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
										ev.preventDefault();
										ev.stopPropagation();
										closeImmediate();
										navigateTo(member.url);
									}}
								>
									<span ref={(el) => { rowAtEls.current[index] = el; }} className={styles.rowAt}>@</span>
									<img
										ref={(el) => { rowAvatarEls.current[index] = el; }}
										src={member.avatarUrl}
										alt=""
										className={styles.rowAvatar}
									/>
									<span ref={(el) => { rowHandleEls.current[index] = el; }} className={styles.rowHandle}>
										{member.handleText}
									</span>
								</a>
							))}
						</div>
					</div>
					<div ref={borderEl} className={styles.surfaceBorder} aria-hidden="true" />
				</div>,
				portalHost ?? window.document.body,
			)}
		</>
	);
});
