/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';
import { lerp, remapProgress } from '@/core/motion.js';
import { useStoreVal } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import {
	fetchRemoteInstanceCached,
	getCachedRemoteInstance,
	getInstanceNameStyle,
	resolveInstanceSummary,
} from '@/mfm/instance-info.js';
import styles from '@/mfm/instance-morph-popover.module.scss';
import {
	computeSharedLeftAlignedTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
	type MorphRectBox,
	type RelativeSlotRect,
} from '@/mfm/morph-popover-geometry.js';
import { useMorphPopover, type MorphFramePayload } from '@/mfm/use-morph-popover.js';
import { computeEffectiveTriggerOpacity } from '@/motion/layers.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';

type InstanceMorphPopoverProps = {
	host: string;
	initialInstance?: Misskey.entities.UserLite['instance'];
	isLocal?: boolean;
	triggerStyle?: CSSProperties | null;
	muted?: boolean;
};

type InstanceMorphPlan = {
	triggerAt: RelativeSlotRect;
	triggerHost: RelativeSlotRect;
	heroLink: RelativeSlotRect;
	nameText: RelativeSlotRect;
	triggerOpacity: number;
};

export const InstanceMorphPopover = memo(({
	host,
	initialInstance,
	isLocal,
	triggerStyle,
	muted,
}: InstanceMorphPopoverProps) => {
	const anchorEl = useRef<HTMLButtonElement | null>(null);
	const triggerAtEl = useRef<HTMLSpanElement | null>(null);
	const triggerHostEl = useRef<HTMLSpanElement | null>(null);
	const popoverEl = useRef<HTMLDivElement | null>(null);
	const surfaceEl = useRef<HTMLDivElement | null>(null);
	const clipEl = useRef<HTMLDivElement | null>(null);
	const borderEl = useRef<HTMLDivElement | null>(null);
	const innerEl = useRef<HTMLDivElement | null>(null);
	const morphAtEl = useRef<HTMLSpanElement | null>(null);
	const morphHostEl = useRef<HTMLSpanElement | null>(null);
	const heroLinkEl = useRef<HTMLAnchorElement | null>(null);
	const bodyRowsEl = useRef<HTMLDivElement | null>(null);
	const nameTextEl = useRef<HTMLSpanElement | null>(null);
	const externalIconEl = useRef<HTMLSpanElement | null>(null);
	const softwareRowEl = useRef<HTMLDivElement | null>(null);
	const infoLinkEl = useRef<HTMLAnchorElement | null>(null);
	const planRef = useRef<InstanceMorphPlan | null>(null);

	const [loadedInstance, setLoadedInstance] = useState<Misskey.entities.FederationInstance | null>(
		() => (isLocal ? null : getCachedRemoteInstance(host)),
	);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		setLoadedInstance(isLocal ? null : getCachedRemoteInstance(host));
		setLoading(false);
	}, [host, isLocal]);

	const summary = useMemo(() => resolveInstanceSummary({
		host,
		isLocal,
		initialInstance,
		fetched: loadedInstance,
	}), [host, isLocal, initialInstance, loadedInstance]);

	const softwareLineText = useMemo(() => {
		if (summary.softwareText) return summary.softwareText;
		if (loading) return `@${summary.unicodeHost} …`;
		return `@${summary.unicodeHost}`;
	}, [loading, summary.softwareText, summary.unicodeHost]);

	const darkMode = useStoreVal('darkMode');
	const instanceNameStyle = useMemo(
		() => getInstanceNameStyle(summary.themeColor, darkMode),
		[darkMode, summary.themeColor],
	);

	const syncLogoSize = useCallback(() => {
		const inner = innerEl.current;
		const rows = bodyRowsEl.current;
		if (!inner || !rows) return;
		const rowsHeight = Math.round(rows.offsetHeight);
		if (rowsHeight > 0) {
			inner.style.setProperty('--inst-logo-size', `${rowsHeight}px`);
		}
	}, []);

	const capturePlan = useCallback(({ anchorBox, targetBox }: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => {
		const atNode = triggerAtEl.current;
		const hostNode = triggerHostEl.current;
		const heroNode = heroLinkEl.current;
		const nameNode = nameTextEl.current;
		if (!atNode || !hostNode || !heroNode || !nameNode) return;

		heroNode.style.transform = '';
		nameNode.style.transform = '';
		const triggerAt = toRelativeSlot(atNode.getBoundingClientRect(), anchorBox);
		const triggerHost = toRelativeSlot(hostNode.getBoundingClientRect(), anchorBox);
		const heroLink = toRelativeSlot(heroNode.getBoundingClientRect(), targetBox);
		const nameText = toRelativeSlot(nameNode.getBoundingClientRect(), targetBox);
		const anchorNode = anchorEl.current;
		const portalHostEl = popoverEl.current?.parentElement ?? null;
		const baseSelfOpacity = muted ? 0.5 : 1;
		const triggerOpacity = anchorNode
			? (anchorNode.style.opacity !== '0'
				? computeEffectiveTriggerOpacity(anchorNode, portalHostEl)
				: (planRef.current?.triggerOpacity ?? (anchorNode.parentElement
					? computeEffectiveTriggerOpacity(anchorNode.parentElement, portalHostEl) * baseSelfOpacity
					: baseSelfOpacity)))
			: baseSelfOpacity;
		planRef.current = { triggerAt, triggerHost, heroLink, nameText, triggerOpacity };

		if (anchorNode) {
			const cs = window.getComputedStyle(anchorNode);
			for (const ghost of [morphAtEl.current, morphHostEl.current]) {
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
		if (morphAtEl.current) {
			morphAtEl.current.style.width = `${triggerAt.width}px`;
			morphAtEl.current.style.height = `${triggerAt.height}px`;
		}
		if (morphHostEl.current) {
			morphHostEl.current.style.height = `${triggerHost.height}px`;
		}
	}, [muted]);

	const applyMorphFrame = useCallback(({ progress, phase, anchorBox, curBox, contentBox, targetBox }: MorphFramePayload) => {
		const baseTriggerOpacity = planRef.current?.triggerOpacity ?? (muted ? 0.5 : 1);

		if (phase === 'closed') {
			planRef.current = null;
			return;
		}

		const pop = popoverEl.current;
		const surface = surfaceEl.current;
		const border = borderEl.current;
		const hero = heroLinkEl.current;
		const nameNode = nameTextEl.current;
		const extNode = externalIconEl.current;
		const softNode = softwareRowEl.current;
		const infoNode = infoLinkEl.current;
		const atGhost = morphAtEl.current;
		const hostGhost = morphHostEl.current;

		if (phase === 'open') {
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

		const plan = planRef.current;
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
	}, [muted]);

	const {
		isOpen,
		phase,
		zIndex,
		portalHost,
		open,
		closeImmediate,
		recomputeSize,
	} = useMorphPopover({
		anchorEl,
		popoverEl,
		surfaceEl,
		clipEl,
		borderEl,
		innerEl,
		minWidth: 264,
		maxWidth: 356,
		maxHeight: 220,
		viewportPadding: 8,
		startRadiusPx: 10,
		borderRadiusPx: 24,
		onBeforeMeasure: syncLogoSize,
		onAfterMeasure: capturePlan,
		onBeforeCollapse: capturePlan,
		onFrame: applyMorphFrame,
	});

	const popoverInlineStyle = useMemo<CSSProperties>(() => ({
		zIndex,
	} as CSSProperties), [zIndex]);

	const handleTriggerClick = useCallback(async (ev: React.MouseEvent<HTMLButtonElement>) => {
		ev.stopPropagation();
		ev.preventDefault();
		const opening = !isOpen || phase === 'closing';
		open();
		if (opening && !isLocal && !loadedInstance) {
			const hostSnapshot = host;
			setLoading(true);
			const res = await fetchRemoteInstanceCached(hostSnapshot);
			setLoading(false);
			if (hostSnapshot === host && res) {
				setLoadedInstance(res);
				recomputeSize();
			}
		}
	}, [host, isLocal, isOpen, loadedInstance, open, phase, recomputeSize]);

	const onInternalNavigate = useCallback((to: string, ev: React.MouseEvent<HTMLAnchorElement>) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
		ev.preventDefault();
		ev.stopPropagation();
		closeImmediate();
		navigateTo(to);
	}, [closeImmediate]);

	return (
		<>
			<button
				ref={anchorEl}
				type="button"
				className={cx(styles.trigger, muted && styles.mutedHost)}
				style={triggerStyle ?? undefined}
				data-instance-host={host}
				aria-expanded={isOpen ? 'true' : 'false'}
				onMouseDown={(ev) => ev.preventDefault()}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => { void handleTriggerClick(ev); }}
			>
				<span ref={triggerAtEl} className={styles.triggerAt}>@</span>
				<span ref={triggerHostEl} className={styles.triggerHost}>{summary.unicodeHost}</span>
			</button>

			{isOpen && createPortal(
				<div
					ref={popoverEl}
					className={styles.popover}
					data-instance-morph-popover="true"
					data-morph-state={phase}
					data-pakki-layer-z={zIndex}
					role="dialog"
					tabIndex={-1}
					aria-label={summary.name}
					style={popoverInlineStyle}
					onClick={(ev) => ev.stopPropagation()}
				>
					<div ref={surfaceEl} className={styles.surfaceLayer} aria-hidden="true" />
					<div ref={clipEl} className={styles.clipFrame}>
						<span ref={morphAtEl} className={styles.morphAtGlyph} aria-hidden="true">@</span>
						<span ref={morphHostEl} className={styles.morphHostGhost} aria-hidden="true">{summary.unicodeHost}</span>

						<div ref={innerEl} className={styles.popoverInner}>
							<a
								ref={heroLinkEl}
								href={summary.instanceHref}
								target={isLocal ? undefined : '_blank'}
								rel={isLocal ? undefined : 'noopener noreferrer'}
								className={styles.heroLink}
								data-instance-morph-logo-link="true"
								onClick={(ev) => {
									if (isLocal) {
										onInternalNavigate(summary.instanceHref, ev);
									} else {
										closeImmediate();
									}
								}}
							>
								<span className={styles.heroLogoWrap}>
									{summary.iconUrl && (
										<>
											<img src={summary.iconUrl} alt="" className={styles.heroAmbient} aria-hidden="true" />
											<img src={summary.iconUrl} alt={summary.name} className={styles.heroLogoImg} />
										</>
									)}
									{!summary.iconUrl && (
										<span className={styles.heroFallbackIcon}><Icon name="server" size={26} /></span>
									)}
								</span>
							</a>

							<div ref={bodyRowsEl} className={styles.bodyRows} data-instance-morph-rows="true">
								<a
									href={summary.instanceHref}
									target={isLocal ? undefined : '_blank'}
									rel={isLocal ? undefined : 'noopener noreferrer'}
									className={styles.nameLink}
									data-instance-morph-name="true"
									onClick={(ev) => {
										if (isLocal) {
											onInternalNavigate(summary.instanceHref, ev);
										} else {
											closeImmediate();
										}
									}}
								>
									<span ref={nameTextEl} className={styles.nameText} style={instanceNameStyle ?? undefined}>{summary.name}</span>
									<span ref={externalIconEl} className={styles.externalIconWrap}>
										<Icon name="arrow-up-right" size={14} className={styles.externalIcon} />
									</span>
								</a>

								<div ref={softwareRowEl} className={styles.softwareRow} data-instance-morph-software="true">
									{softwareLineText}
								</div>

								<a
									ref={infoLinkEl}
									href={summary.serverInfoRoute}
									className={styles.infoLink}
									data-instance-morph-info-link="true"
									onClick={(ev) => onInternalNavigate(summary.serverInfoRoute, ev)}
								>
									<span className={styles.infoLinkLeft}>
										<Icon name="info-circle" size={14} />
										<span>{i18n.ts.instanceInfo}</span>
									</span>
									<Icon name="chevron-right" size={14} className={styles.infoChevron} />
								</a>
							</div>
						</div>
					</div>
					<div ref={borderEl} className={styles.surfaceBorder} aria-hidden="true" />
				</div>,
				portalHost ?? window.document.body,
			)}
		</>
	);
});
