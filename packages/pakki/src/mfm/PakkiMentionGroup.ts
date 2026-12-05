/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { getPakkiCopy } from '../core/pakki-copy.js';
import { lerp, remapProgress } from '../core/pakki-motion.js';
import { cx, Fragment, h } from '../shell/h.js';
import { toUnicodeHost } from './instance-info.js';
import { resolveMfmLocalHost, usePakkiMfmContext, usePakkiMfmNavigate } from './mfm-context.js';
import type { PakkiMfmNavigationBehavior } from './mfm-context.js';
import {
	computeClockwiseAvatarFanTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
	useMorphPopover,
} from './use-morph-popover.js';
import type {
	MorphFramePayload,
	MorphRectBox,
	RelativeSlotRect,
} from './use-morph-popover.js';
import styles from './pakki-mention-group.module.scss';

export type PakkiMentionGroupMember = {
	username: string;
	host: string;
};

export type NormalizedMentionMember = {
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

export const MAX_VISIBLE_MENTION_AVATARS = 5;

export function normalizeMentionGroupMembers(
	members: readonly PakkiMentionGroupMember[],
	localHost: string,
	useStaticAvatar: boolean,
	getStaticImageUrl?: (url: string) => string,
): NormalizedMentionMember[] {
	const seen = new Set<string>();
	const result: NormalizedMentionMember[] = [];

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
			avatarUrl: useStaticAvatar && getStaticImageUrl ? getStaticImageUrl(rawAvatar) : rawAvatar,
		});
	}
	return result;
}

export type PakkiMentionGroupProps = {
	members: readonly PakkiMentionGroupMember[];
	navigationBehavior?: PakkiMfmNavigationBehavior;
	onNavigate?: (path: string, behavior?: PakkiMfmNavigationBehavior) => void;
};

export function PakkiMentionGroup({
	members,
	navigationBehavior,
	onNavigate,
}: PakkiMentionGroupProps) {
	const mfmCtx = usePakkiMfmContext();
	const localHost = resolveMfmLocalHost(mfmCtx);
	const navigate = usePakkiMfmNavigate(mfmCtx);
	const useStaticAvatar = Boolean(mfmCtx?.disableShowingAnimatedImages || mfmCtx?.dataSaverAvatar);

	const normalizedMembers = useMemo(
		() => normalizeMentionGroupMembers(members, localHost, useStaticAvatar, mfmCtx?.getStaticImageUrl),
		[localHost, members, mfmCtx?.getStaticImageUrl, useStaticAvatar],
	);

	const visibleAvatars = useMemo(
		() => normalizedMembers.slice(0, MAX_VISIBLE_MENTION_AVATARS),
		[normalizedMembers],
	);
	const overflowCount = Math.max(0, normalizedMembers.length - MAX_VISIBLE_MENTION_AVATARS);
	const ariaLabel = normalizedMembers.map((m) => m.canonical).join(' ');
	const popoverAriaLabel = getPakkiCopy('mentionListLabel');

	const anchorElRef = useRef<HTMLButtonElement | null>(null);
	const triggerAtElRef = useRef<HTMLSpanElement | null>(null);
	const triggerMoreElRef = useRef<HTMLSpanElement | null>(null);
	const popoverElRef = useRef<HTMLDivElement | null>(null);
	const surfaceElRef = useRef<HTMLDivElement | null>(null);
	const clipElRef = useRef<HTMLDivElement | null>(null);
	const borderElRef = useRef<HTMLDivElement | null>(null);
	const innerElRef = useRef<HTMLDivElement | null>(null);
	const morphMoreElRef = useRef<HTMLSpanElement | null>(null);

	const triggerAvatarElsRef = useRef<Array<HTMLImageElement | null>>([]);
	const rowAtElsRef = useRef<Array<HTMLSpanElement | null>>([]);
	const rowAvatarElsRef = useRef<Array<HTMLImageElement | null>>([]);
	const rowHandleElsRef = useRef<Array<HTMLSpanElement | null>>([]);
	const morphPlanRef = useRef<MentionMorphPlan | null>(null);

	triggerAvatarElsRef.current.length = visibleAvatars.length;
	rowAtElsRef.current.length = normalizedMembers.length;
	rowAvatarElsRef.current.length = normalizedMembers.length;
	rowHandleElsRef.current.length = normalizedMembers.length;

	const countRef = useRef(normalizedMembers.length);
	countRef.current = normalizedMembers.length;
	const visibleCountRef = useRef(visibleAvatars.length);
	visibleCountRef.current = visibleAvatars.length;

	const capturePlan = useCallback(({ anchorBox, targetBox }: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => {
		const atNode = triggerAtElRef.current;
		if (!atNode) return;
		const triggerAt = toRelativeSlot(atNode.getBoundingClientRect(), anchorBox);
		const triggerAvatars: RelativeSlotRect[] = [];
		for (let i = 0; i < visibleCountRef.current; i++) {
			const av = triggerAvatarElsRef.current[i];
			if (av) triggerAvatars.push(toRelativeSlot(av.getBoundingClientRect(), anchorBox));
		}
		const triggerMore = triggerMoreElRef.current
			? toRelativeSlot(triggerMoreElRef.current.getBoundingClientRect(), anchorBox)
			: null;

		const rowAts: RelativeSlotRect[] = [];
		const rowAvatars: RelativeSlotRect[] = [];
		for (let i = 0; i < countRef.current; i++) {
			const rAt = rowAtElsRef.current[i];
			const rAv = rowAvatarElsRef.current[i];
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

		morphPlanRef.current = { triggerAt, triggerAvatars, triggerMore, rowAts, rowAvatars };
		if (morphMoreElRef.current && triggerMore) {
			morphMoreElRef.current.style.width = `${triggerMore.width}px`;
			morphMoreElRef.current.style.height = `${triggerMore.height}px`;
		}
	}, []);

	const applyMorphFrame = useCallback(({ progress, phase: curPhase, anchorBox, curBox, contentBox, targetBox }: MorphFramePayload) => {
		if (curPhase === 'closed') {
			morphPlanRef.current = null;
			return;
		}

		const pop = popoverElRef.current;
		const surface = surfaceElRef.current;
		const border = borderElRef.current;
		const moreGhost = morphMoreElRef.current;
		const count = countRef.current;

		if (curPhase === 'open') {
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
			for (let i = 0; i < count; i++) {
				const rAt = rowAtElsRef.current[i];
				const rAv = rowAvatarElsRef.current[i];
				const rHd = rowHandleElsRef.current[i];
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

		const plan = morphPlanRef.current;
		if (!plan) return;

		if (moreGhost && plan.triggerMore) {
			const mx = anchorBox.left + plan.triggerMore.x - contentBox.left;
			const my = anchorBox.top + plan.triggerMore.y - contentBox.top;
			const moreOut = 1 - remapProgress(p, 0, 0.28);
			moreGhost.style.opacity = moreOut.toFixed(3);
			moreGhost.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0) scale(${lerp(0.8, 1, moreOut).toFixed(4)})`;
		}

		const visibleCount = plan.triggerAvatars.length;
		const pivotStartSlot = plan.triggerAvatars[0];
		const pivotEndSlot = plan.rowAvatars[0];

		for (let i = 0; i < count; i++) {
			const rAt = rowAtElsRef.current[i];
			const rAv = rowAvatarElsRef.current[i];
			const rHd = rowHandleElsRef.current[i];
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
	}, []);

	const {
		isOpen,
		phase,
		zIndex,
		portalHost,
		open,
		closeImmediate,
	} = useMorphPopover({
		anchorEl: anchorElRef,
		popoverEl: popoverElRef,
		surfaceEl: surfaceElRef,
		clipEl: clipElRef,
		borderEl: borderElRef,
		innerEl: innerElRef,
		minWidth: 210,
		maxWidth: 360,
		maxHeight: 320,
		viewportPadding: 8,
		borderRadiusPx: 24,
		onAfterMeasure: capturePlan,
		onBeforeCollapse: capturePlan,
		onFrame: applyMorphFrame,
	});

	if (normalizedMembers.length === 0) {
		return null;
	}

	const handleMemberClick = (ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		ev.stopPropagation();
		mfmCtx?.onUserPreviewLeave?.();
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			closeImmediate();
			if (onNavigate) {
				onNavigate(path, navigationBehavior);
			} else {
				navigate(path, navigationBehavior);
			}
			return;
		}
		closeImmediate();
	};

	const popoverNode = isOpen
		? h('div', {
			ref: popoverElRef,
			className: styles.popover,
			'data-mention-group-popover': 'true',
			'data-morph-state': phase,
			role: 'dialog',
			tabIndex: -1,
			'aria-label': popoverAriaLabel,
			style: { zIndex },
			onClick: (ev: ReactMouseEvent<HTMLDivElement>) => ev.stopPropagation(),
		},
		h('div', { ref: surfaceElRef, className: styles.surfaceLayer, 'aria-hidden': true }),
		h('div', { ref: clipElRef, className: styles.clipFrame },
			overflowCount > 0 && h('span', {
				ref: morphMoreElRef,
				className: styles.morphMoreGhost,
				'aria-hidden': true,
			}, `+${overflowCount}`),
			h('div', {
				ref: innerElRef,
				className: cx(styles.popoverInner, phase === 'open' && styles.popoverInnerScroll),
			},
			normalizedMembers.map((member, index) => h('a', {
				key: member.key,
				href: member.url,
				className: styles.memberRow,
				'data-mention-group-item': 'true',
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleMemberClick(ev, member.url),
				onContextMenu: mfmCtx?.onContextMenuLink
					? (ev: ReactMouseEvent<HTMLAnchorElement>) => mfmCtx.onContextMenuLink?.(member.url, ev)
					: undefined,
				onMouseEnter: (ev: ReactMouseEvent<HTMLAnchorElement>) => mfmCtx?.onUserPreviewEnter?.(member.canonical, ev.currentTarget),
				onMouseLeave: () => mfmCtx?.onUserPreviewLeave?.(),
			},
			h('span', {
				ref: (el: HTMLSpanElement | null) => {
					rowAtElsRef.current[index] = el;
				},
				className: styles.rowAt,
			}, '@'),
			h('img', {
				ref: (el: HTMLImageElement | null) => {
					rowAvatarElsRef.current[index] = el;
				},
				src: member.avatarUrl,
				alt: '',
				className: styles.rowAvatar,
			}),
			h('span', {
				ref: (el: HTMLSpanElement | null) => {
					rowHandleElsRef.current[index] = el;
				},
				className: styles.rowHandle,
			}, member.handleText),
			)),
			),
		),
		h('div', { ref: borderElRef, className: styles.surfaceBorder, 'aria-hidden': true }),
		)
		: null;

	return h(Fragment, null,
		h('button', {
			ref: anchorElRef,
			type: 'button',
			className: styles.root,
			'data-mention-group': 'true',
			'data-mention-count': normalizedMembers.length,
			'aria-expanded': isOpen ? 'true' : 'false',
			'aria-label': ariaLabel,
			onMouseDown: (ev: ReactMouseEvent<HTMLButtonElement>) => ev.preventDefault(),
			onPointerDown: (ev: ReactMouseEvent<HTMLButtonElement>) => ev.stopPropagation(),
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				ev.preventDefault();
				open();
			},
		},
		h('span', { ref: triggerAtElRef, className: styles.at }, '@'),
		h('span', { className: styles.avatars },
			visibleAvatars.map((member, index) => h('img', {
				key: member.key,
				ref: (el: HTMLImageElement | null) => {
					triggerAvatarElsRef.current[index] = el;
				},
				src: member.avatarUrl,
				alt: member.canonical,
				className: cx(styles.avatar, index > 0 && styles.avatarOverlap),
			})),
		),
		overflowCount > 0 && h('span', {
			ref: triggerMoreElRef,
			className: styles.moreCount,
		}, `+${overflowCount}`),
		),
		popoverNode && typeof window !== 'undefined' && (portalHost ?? window.document?.body)
			? createPortal(popoverNode, portalHost ?? window.document.body)
			: null,
	);
}
