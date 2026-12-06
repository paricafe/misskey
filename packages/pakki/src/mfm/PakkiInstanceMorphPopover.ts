/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { lerp, remapProgress } from '../core/pakki-motion.js';
import { cx, Fragment, h } from '../shell/h.js';
import {
	fetchRemoteInstanceCached,
	getCachedRemoteInstance,
	getInstanceNameStyle,
	resolveInstanceSummary,
} from './instance-info.js';
import { usePakkiMfmContext, usePakkiMfmNavigate } from './mfm-context.js';
import { computeEffectiveTriggerOpacity } from './morph-popover-portal.js';
import {
	computeSharedLeftAlignedTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
	useMorphPopover,
} from './use-morph-popover.js';
import styles from './pakki-instance-morph.module.scss';
import type {
	MorphFramePayload,
	MorphRectBox,
	RelativeSlotRect,
} from './use-morph-popover.js';
import type { PakkiMfmLocalInstanceInfo } from './mfm-context.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

type InstanceMorphPlan = {
	triggerAt: RelativeSlotRect;
	triggerHost: RelativeSlotRect;
	heroLink: RelativeSlotRect;
	nameText: RelativeSlotRect;
	triggerOpacity: number;
};

export type PakkiInstanceMorphPopoverProps = {
	host: string;
	initialInstance?: Misskey.entities.UserLite['instance'];
	isLocal?: boolean;
	triggerStyle?: CSSProperties | null;
	muted?: boolean;
	localInstance?: PakkiMfmLocalInstanceInfo | null;
	fetchRemoteInstance?: (host: string) => Promise<Misskey.entities.FederationInstance | null>;
	onNavigate?: (path: string) => void;
};

export function PakkiInstanceMorphPopover({
	host,
	initialInstance,
	isLocal = false,
	triggerStyle = null,
	muted = false,
	localInstance,
	fetchRemoteInstance,
	onNavigate,
}: PakkiInstanceMorphPopoverProps) {
	const mfmCtx = usePakkiMfmContext();
	const snapshot = useOptionalPakkiSnapshot();
	const navigate = usePakkiMfmNavigate(mfmCtx);

	const anchorElRef = useRef<HTMLButtonElement | null>(null);
	const triggerAtElRef = useRef<HTMLSpanElement | null>(null);
	const triggerHostElRef = useRef<HTMLSpanElement | null>(null);
	const popoverElRef = useRef<HTMLDivElement | null>(null);
	const surfaceElRef = useRef<HTMLDivElement | null>(null);
	const clipElRef = useRef<HTMLDivElement | null>(null);
	const borderElRef = useRef<HTMLDivElement | null>(null);
	const innerElRef = useRef<HTMLDivElement | null>(null);
	const morphAtElRef = useRef<HTMLSpanElement | null>(null);
	const morphHostElRef = useRef<HTMLSpanElement | null>(null);
	const heroLinkRef = useRef<HTMLAnchorElement | null>(null);
	const bodyRowsElRef = useRef<HTMLDivElement | null>(null);
	const nameTextElRef = useRef<HTMLSpanElement | null>(null);
	const externalIconElRef = useRef<HTMLSpanElement | null>(null);
	const softwareRowElRef = useRef<HTMLDivElement | null>(null);
	const infoLinkRef = useRef<HTMLAnchorElement | null>(null);
	const morphPlanRef = useRef<InstanceMorphPlan | null>(null);

	const [loadedInstance, setLoadedInstance] = useState<Misskey.entities.FederationInstance | null>(() => (
		isLocal ? null : getCachedRemoteInstance(host)
	));
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		setLoadedInstance(isLocal ? null : getCachedRemoteInstance(host));
		setLoading(false);
	}, [host, isLocal]);

	const effectiveLocalInstance = useMemo<PakkiMfmLocalInstanceInfo | null>(() => (
		localInstance
		?? mfmCtx?.localInstance
		?? (snapshot
			? {
				name: snapshot.instanceName,
				iconUrl: snapshot.instanceIconUrl,
			}
			: null)
	), [localInstance, mfmCtx?.localInstance, snapshot]);

	const summary = useMemo(() => resolveInstanceSummary({
		host,
		isLocal,
		localInstance: effectiveLocalInstance,
		initialInstance,
		fetched: loadedInstance,
	}), [effectiveLocalInstance, host, initialInstance, isLocal, loadedInstance]);

	const softwareLineText = summary.softwareText
		? summary.softwareText
		: (loading ? `@${summary.unicodeHost} …` : `@${summary.unicodeHost}`);

	const isDark = snapshot?.darkMode ?? (
		typeof window !== 'undefined' && window.document.documentElement.dataset.colorScheme === 'dark'
	);
	const instanceNameStyle = useMemo(
		() => getInstanceNameStyle(summary.themeColor, isDark),
		[isDark, summary.themeColor],
	);

	const syncLogoSize = useCallback(() => {
		const inner = innerElRef.current;
		const rows = bodyRowsElRef.current;
		if (!inner || !rows) return;
		const rowsHeight = Math.round(rows.offsetHeight);
		if (rowsHeight > 0) {
			inner.style.setProperty('--inst-logo-size', `${rowsHeight}px`);
		}
	}, []);

	const mutedRef = useRef(muted);
	mutedRef.current = muted;

	const capturePlan = useCallback(({ anchorBox, targetBox }: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => {
		const atNode = triggerAtElRef.current;
		const hostNode = triggerHostElRef.current;
		const heroNode = heroLinkRef.current;
		const nameNode = nameTextElRef.current;
		if (!atNode || !hostNode || !heroNode || !nameNode) return;

		heroNode.style.transform = '';
		nameNode.style.transform = '';
		const triggerAt = toRelativeSlot(atNode.getBoundingClientRect(), anchorBox);
		const triggerHost = toRelativeSlot(hostNode.getBoundingClientRect(), anchorBox);
		const heroLink = toRelativeSlot(heroNode.getBoundingClientRect(), targetBox);
		const nameText = toRelativeSlot(nameNode.getBoundingClientRect(), targetBox);
		const anchorNode = anchorElRef.current;
		const portalHostEl = popoverElRef.current?.parentElement ?? null;
		const baseSelfOpacity = mutedRef.current ? 0.5 : 1;
		const triggerOpacity = anchorNode
			? (anchorNode.style.opacity !== '0'
				? computeEffectiveTriggerOpacity(anchorNode, portalHostEl)
				: (morphPlanRef.current?.triggerOpacity ?? (anchorNode.parentElement
					? computeEffectiveTriggerOpacity(anchorNode.parentElement, portalHostEl) * baseSelfOpacity
					: baseSelfOpacity)))
			: baseSelfOpacity;
		morphPlanRef.current = { triggerAt, triggerHost, heroLink, nameText, triggerOpacity };

		if (anchorNode && typeof window !== 'undefined') {
			const cs = window.getComputedStyle(anchorNode);
			for (const ghost of [morphAtElRef.current, morphHostElRef.current]) {
				if (!ghost) continue;
				ghost.style.fontFamily = cs.fontFamily;
				ghost.style.fontStyle = cs.fontStyle;
				ghost.style.fontSize = cs.fontSize;
				ghost.style.fontWeight = cs.fontWeight;
				ghost.style.lineHeight = cs.lineHeight;
				ghost.style.letterSpacing = cs.letterSpacing;
				ghost.style.color = cs.color;
			}
		}
		if (morphAtElRef.current) {
			morphAtElRef.current.style.width = `${triggerAt.width}px`;
			morphAtElRef.current.style.height = `${triggerAt.height}px`;
		}
		if (morphHostElRef.current) {
			morphHostElRef.current.style.height = `${triggerHost.height}px`;
		}
	}, []);

	const applyMorphFrame = useCallback(({ progress, phase: curPhase, anchorBox, curBox, contentBox, targetBox }: MorphFramePayload) => {
		const baseTriggerOpacity = morphPlanRef.current?.triggerOpacity ?? (mutedRef.current ? 0.5 : 1);

		if (curPhase === 'closed') {
			morphPlanRef.current = null;
			return;
		}

		const pop = popoverElRef.current;
		const surface = surfaceElRef.current;
		const border = borderElRef.current;
		const hero = heroLinkRef.current;
		const nameNode = nameTextElRef.current;
		const extNode = externalIconElRef.current;
		const softNode = softwareRowElRef.current;
		const infoNode = infoLinkRef.current;
		const atGhost = morphAtElRef.current;
		const hostGhost = morphHostElRef.current;

		if (curPhase === 'open') {
			if (pop) {
				pop.style.opacity = '1';
				pop.style.setProperty('--morph-surface', '1');
			}
			if (surface) surface.style.opacity = '1';
			if (border) border.style.opacity = '1';
			if (atGhost) {
				atGhost.style.opacity = '0';
				atGhost.style.transform = '';
			}
			if (hostGhost) {
				hostGhost.style.opacity = '0';
				hostGhost.style.transform = '';
			}
			if (hero) {
				hero.style.opacity = '1';
				hero.style.transform = '';
			}
			if (nameNode) {
				nameNode.style.opacity = '1';
				nameNode.style.transform = '';
			}
			for (const sec of [extNode, softNode, infoNode]) {
				if (sec) {
					sec.style.opacity = '1';
					sec.style.transform = '';
				}
			}
			return;
		}

		const p = Math.max(0, Math.min(1, progress));
		const surfaceOp = remapProgress(p, 0.03, 0.36);
		const handoffIn = 1;
		if (pop) {
			pop.style.opacity = '1';
			pop.style.setProperty('--morph-surface', surfaceOp.toFixed(3));
		}
		if (surface) {
			surface.style.opacity = surfaceOp.toFixed(3);
		}
		if (border) {
			border.style.opacity = surfaceOp.toFixed(3);
		}

		const plan = morphPlanRef.current;
		if (plan) {
			const atStartCx = anchorBox.left + plan.triggerAt.x + plan.triggerAt.width / 2;
			const atStartCy = anchorBox.top + plan.triggerAt.y + plan.triggerAt.height / 2;
			const heroEndCx = targetBox.left + plan.heroLink.x + plan.heroLink.width / 2;
			const heroEndCy = targetBox.top + plan.heroLink.y + plan.heroLink.height / 2;
			const atCx = lerp(atStartCx, heroEndCx, p) - contentBox.left;
			const atCy = lerp(atStartCy, heroEndCy, p) - contentBox.top;

			if (atGhost) {
				const atFadeOut = 1 - remapProgress(p, 0.14, 0.54);
				const atGrow = lerp(1, Math.min(2.3, (plan.heroLink.height * 0.44) / Math.max(1, plan.triggerAt.height)), p);
				atGhost.style.opacity = (baseTriggerOpacity * handoffIn * atFadeOut).toFixed(3);
				atGhost.style.transform = `translate3d(${(atCx - plan.triggerAt.width / 2).toFixed(2)}px, ${(atCy - plan.triggerAt.height / 2).toFixed(2)}px, 0) scale(${atGrow.toFixed(4)})`;
			}

			if (hero) {
				const heroTf = computeSharedSlotTransform({
					startSlot: plan.triggerAt,
					endSlot: plan.heroLink,
					anchorBox,
					curBox,
					contentBox,
					targetBox,
					progress: p,
				});
				const heroScale = Math.max(0.2, heroTf.scale);
				hero.style.opacity = remapProgress(p, 0.12, 0.68).toFixed(3);
				hero.style.transform = `translate3d(${heroTf.tx.toFixed(2)}px, ${heroTf.ty.toFixed(2)}px, 0) scale(${heroScale.toFixed(4)})`;
			}

			const hostStartLeft = anchorBox.left + plan.triggerHost.x;
			const hostStartCy = anchorBox.top + plan.triggerHost.y + plan.triggerHost.height / 2;
			const nameEndLeft = targetBox.left + plan.nameText.x;
			const nameEndCy = targetBox.top + plan.nameText.y + plan.nameText.height / 2;

			if (hostGhost) {
				const hostFadeOut = 1 - remapProgress(p, 0.14, 0.56);
				const hostScale = lerp(1, plan.nameText.height / Math.max(1, plan.triggerHost.height), p);
				const hx = lerp(hostStartLeft, nameEndLeft, p) - contentBox.left;
				const hy = lerp(hostStartCy, nameEndCy, p) - contentBox.top - plan.triggerHost.height / 2;
				hostGhost.style.opacity = (baseTriggerOpacity * handoffIn * hostFadeOut).toFixed(3);
				hostGhost.style.transform = `translate3d(${hx.toFixed(2)}px, ${hy.toFixed(2)}px, 0) scale(${hostScale.toFixed(4)})`;
			}

			if (nameNode) {
				const nameTf = computeSharedLeftAlignedTransform({
					startSlot: plan.triggerHost,
					endSlot: plan.nameText,
					anchorBox,
					curBox,
					contentBox,
					targetBox,
					progress: p,
				});
				nameNode.style.opacity = remapProgress(p, 0.18, 0.72).toFixed(3);
				nameNode.style.transform = `translate3d(${nameTf.tx.toFixed(2)}px, ${nameTf.ty.toFixed(2)}px, 0) scale(${nameTf.scale.toFixed(4)})`;
			}
		}

		const secondaryIn = remapProgress(p, 0.28, 0.9);
		const secShiftY = lerp(6, 0, secondaryIn);
		if (extNode) {
			extNode.style.opacity = secondaryIn.toFixed(3);
			extNode.style.transform = `translate3d(${lerp(-4, 0, secondaryIn).toFixed(2)}px, 0, 0)`;
		}
		if (softNode) {
			softNode.style.opacity = secondaryIn.toFixed(3);
			softNode.style.transform = `translate3d(0, ${secShiftY.toFixed(2)}px, 0)`;
		}
		if (infoNode) {
			const infoIn = remapProgress(p, 0.36, 0.94);
			infoNode.style.opacity = infoIn.toFixed(3);
			infoNode.style.transform = `translate3d(0, ${lerp(8, 0, infoIn).toFixed(2)}px, 0)`;
		}
	}, []);

	const {
		isOpen,
		phase,
		zIndex,
		portalHost,
		open,
		closeImmediate,
		recomputeSize,
	} = useMorphPopover({
		anchorEl: anchorElRef,
		popoverEl: popoverElRef,
		surfaceEl: surfaceElRef,
		clipEl: clipElRef,
		borderEl: borderElRef,
		innerEl: innerElRef,
		minWidth: 264,
		maxWidth: 356,
		maxHeight: 220,
		viewportPadding: 8,
		startRadiusPx: 10,
		borderRadiusPx: 24,
		getTriggerBaseOpacity: () => (mutedRef.current ? 0.5 : 1),
		onBeforeMeasure: syncLogoSize,
		onAfterMeasure: capturePlan,
		onBeforeCollapse: capturePlan,
		onFrame: applyMorphFrame,
	});

	useLayoutEffect(() => {
		if (!isOpen || !loadedInstance) return;
		if (phase === 'open' || phase === 'opening') {
			recomputeSize();
		}
	}, [isOpen, loadedInstance, phase, recomputeSize]);

	const activeHostRef = useRef(host);
	activeHostRef.current = host;

	const handleTriggerClick = useCallback(async () => {
		const opening = !isOpen || phase === 'closing';
		open();
		if (opening && !isLocal && !loadedInstance) {
			const hostSnapshot = host;
			setLoading(true);
			const res = await fetchRemoteInstanceCached(
				hostSnapshot,
				fetchRemoteInstance ?? mfmCtx?.fetchRemoteInstance,
			);
			setLoading(false);
			if (hostSnapshot === activeHostRef.current && res) {
				setLoadedInstance(res);
				recomputeSize();
			}
		}
	}, [fetchRemoteInstance, host, isLocal, isOpen, loadedInstance, mfmCtx?.fetchRemoteInstance, open, phase, recomputeSize]);

	const handleInternalNav = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		ev.stopPropagation();
		if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
			ev.preventDefault();
			closeImmediate();
			if (onNavigate) {
				onNavigate(path);
			} else {
				navigate(path);
			}
			return;
		}
		closeImmediate();
	}, [closeImmediate, navigate, onNavigate]);

	const popoverInlineStyle = { zIndex } as CSSProperties;

	const heroInner = h('span', { className: styles.heroLogoWrap },
		summary.iconUrl
			? [
				h('img', {
					key: 'ambient',
					src: summary.iconUrl,
					alt: '',
					className: styles.heroAmbient,
					'aria-hidden': true,
				}),
				h('img', {
					key: 'logo',
					src: summary.iconUrl,
					alt: summary.name,
					className: styles.heroLogoImg,
				}),
			]
			: h('span', { className: styles.heroFallbackIcon },
				h('i', { className: 'ti ti-server' }),
			),
	);

	const nameChildren = [
		h('span', { key: 'name', ref: nameTextElRef, className: styles.nameText, style: instanceNameStyle ?? undefined }, summary.name),
		h('span', { key: 'ext', ref: externalIconElRef, className: styles.externalIconWrap },
			h('i', { className: cx('ti ti-arrow-up-right', styles.externalIcon) }),
		),
	];

	const popoverNode = isOpen
		? h('div', {
			ref: popoverElRef,
			className: styles.popover,
			'data-instance-morph-popover': 'true',
			'data-morph-state': phase,
			role: 'dialog',
			tabIndex: -1,
			'aria-label': summary.name,
			style: popoverInlineStyle,
			onClick: (ev: ReactMouseEvent<HTMLDivElement>) => ev.stopPropagation(),
		},
		h('div', { ref: surfaceElRef, className: styles.surfaceLayer, 'aria-hidden': true }),
		h('div', { ref: clipElRef, className: styles.clipFrame },
			h('span', { ref: morphAtElRef, className: styles.morphAtGlyph, 'aria-hidden': true }, '@'),
			h('span', { ref: morphHostElRef, className: styles.morphHostGhost, 'aria-hidden': true }, summary.unicodeHost),
			h('div', { ref: innerElRef, className: styles.popoverInner },
				isLocal
					? h('a', {
						ref: heroLinkRef,
						href: summary.instanceHref,
						className: styles.heroLink,
						'data-instance-morph-logo-link': 'true',
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleInternalNav(ev, summary.instanceHref),
					}, heroInner)
					: h('a', {
						ref: heroLinkRef,
						href: summary.instanceHref,
						target: '_blank',
						rel: 'noopener noreferrer',
						className: styles.heroLink,
						'data-instance-morph-logo-link': 'true',
						onClick: () => closeImmediate(),
					}, heroInner),
				h('div', { ref: bodyRowsElRef, className: styles.bodyRows, 'data-instance-morph-rows': 'true' },
					isLocal
						? h('a', {
							href: summary.instanceHref,
							className: styles.nameLink,
							'data-instance-morph-name': 'true',
							onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleInternalNav(ev, summary.instanceHref),
						}, nameChildren)
						: h('a', {
							href: summary.instanceHref,
							target: '_blank',
							rel: 'noopener noreferrer',
							className: styles.nameLink,
							'data-instance-morph-name': 'true',
							onClick: () => closeImmediate(),
						}, nameChildren),
					h('div', { ref: softwareRowElRef, className: styles.softwareRow, 'data-instance-morph-software': 'true' },
						softwareLineText,
					),
					h('a', {
						ref: infoLinkRef,
						href: summary.serverInfoRoute,
						className: styles.infoLink,
						'data-instance-morph-info-link': 'true',
						onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleInternalNav(ev, summary.serverInfoRoute),
					},
					h('span', { className: styles.infoLinkLeft },
						h('i', { className: 'ti ti-info-circle' }),
						h('span', null, pakkiI18n.ts.instanceInfo),
					),
					h('i', { className: cx('ti ti-chevron-right', styles.infoChevron) }),
					),
				),
			),
		),
		h('div', { ref: borderElRef, className: styles.surfaceBorder, 'aria-hidden': true }),
		)
		: null;

	return h(Fragment, null,
		h('button', {
			ref: anchorElRef,
			type: 'button',
			className: cx(styles.trigger, muted && styles.mutedHost),
			style: triggerStyle ?? undefined,
			'data-instance-host': host,
			'aria-expanded': isOpen ? 'true' : 'false',
			onMouseDown: (ev: ReactMouseEvent<HTMLButtonElement>) => ev.preventDefault(),
			onPointerDown: (ev: ReactMouseEvent<HTMLButtonElement>) => ev.stopPropagation(),
			onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
				ev.stopPropagation();
				ev.preventDefault();
				void handleTriggerClick();
			},
		},
		h('span', { ref: triggerAtElRef, className: styles.triggerAt }, '@'),
		h('span', { ref: triggerHostElRef, className: styles.triggerHost }, summary.unicodeHost),
		),
		popoverNode && typeof window !== 'undefined' && (portalHost ?? window.document?.body)
			? createPortal(popoverNode, portalHost ?? window.document.body)
			: null,
	);
}
