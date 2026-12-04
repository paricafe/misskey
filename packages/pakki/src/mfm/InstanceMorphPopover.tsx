/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type * as Misskey from 'misskey-js';
import { i18n } from '@/core/i18n.js';
import { lerp, remapProgress } from '@/core/motion.js';
import { navigateTo } from '@/core/router.js';
import {
	fetchRemoteInstanceCached,
	getCachedRemoteInstance,
	parseCssColorRgb,
	resolveInstanceSummary,
} from '@/mfm/instance-info.js';
import styles from '@/mfm/instance-morph-popover.module.scss';
import { useMorphPopover, type MorphFramePayload } from '@/mfm/use-morph-popover.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';

type InstanceMorphPopoverProps = {
	host: string;
	initialInstance?: Misskey.entities.UserLite['instance'];
	isLocal?: boolean;
	triggerStyle?: CSSProperties | null;
	muted?: boolean;
};

export const InstanceMorphPopover = memo(({
	host,
	initialInstance,
	isLocal,
	triggerStyle,
	muted,
}: InstanceMorphPopoverProps) => {
	const anchorEl = useRef<HTMLButtonElement | null>(null);
	const popoverEl = useRef<HTMLDivElement | null>(null);
	const innerEl = useRef<HTMLDivElement | null>(null);
	const heroAtEl = useRef<HTMLSpanElement | null>(null);
	const heroLogoWrapEl = useRef<HTMLSpanElement | null>(null);
	const bodyRowsEl = useRef<HTMLDivElement | null>(null);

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

	const rgbChannels = useMemo(() => parseCssColorRgb(summary.themeColor), [summary.themeColor]);

	const syncLogoSize = useCallback(() => {
		const inner = innerEl.current;
		const rows = bodyRowsEl.current;
		if (!inner || !rows) return;
		const rowsHeight = Math.round(rows.offsetHeight);
		if (rowsHeight > 0) {
			inner.style.setProperty('--inst-logo-size', `${rowsHeight}px`);
		}
	}, []);

	const applyMorphFrame = useCallback(({ progress }: MorphFramePayload) => {
		if (heroAtEl.current) {
			const atOut = 1 - remapProgress(progress, 0, 0.42);
			const atScale = lerp(0.7, 1, atOut);
			heroAtEl.current.style.opacity = atOut.toFixed(3);
			heroAtEl.current.style.transform = `scale(${atScale.toFixed(4)})`;
		}
		if (heroLogoWrapEl.current) {
			const logoIn = remapProgress(progress, 0.08, 0.92);
			const logoScale = lerp(0.32, 1, logoIn);
			heroLogoWrapEl.current.style.opacity = remapProgress(progress, 0.1, 0.72).toFixed(3);
			heroLogoWrapEl.current.style.transform = `scale(${logoScale.toFixed(4)})`;
		}
		if (bodyRowsEl.current) {
			const rowsIn = remapProgress(progress, 0.14, 0.92);
			const shiftX = lerp(-6, 0, rowsIn);
			bodyRowsEl.current.style.opacity = rowsIn.toFixed(3);
			bodyRowsEl.current.style.transform = `translate3d(${shiftX.toFixed(2)}px, 0, 0)`;
		}
	}, []);

	const {
		isOpen,
		phase,
		zIndex,
		boxStyle,
		open,
		closeImmediate,
		recomputeSize,
	} = useMorphPopover({
		anchorEl,
		popoverEl,
		innerEl,
		minWidth: 264,
		maxWidth: 356,
		maxHeight: 220,
		viewportPadding: 8,
		onBeforeMeasure: syncLogoSize,
		onFrame: applyMorphFrame,
	});

	const popoverInlineStyle = useMemo<CSSProperties>(() => ({
		...boxStyle,
		zIndex,
		...(rgbChannels
			? { '--inst-rgb': `${rgbChannels[0]} ${rgbChannels[1]} ${rgbChannels[2]}` }
			: {}),
	} as CSSProperties), [boxStyle, rgbChannels, zIndex]);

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
				syncLogoSize();
			}
		}
	}, [host, isLocal, isOpen, loadedInstance, open, phase, recomputeSize, syncLogoSize]);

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
				className={cx(styles.trigger, muted && styles.mutedHost, isOpen && styles.hiddenPlaceholder)}
				style={triggerStyle ?? undefined}
				data-instance-host={host}
				aria-expanded={isOpen ? 'true' : 'false'}
				onMouseDown={(ev) => ev.preventDefault()}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => { void handleTriggerClick(ev); }}
			>
				<span className={styles.triggerAt}>@</span>
				<span>{summary.unicodeHost}</span>
			</button>

			{isOpen && createPortal(
				<div
					ref={popoverEl}
					className={cx(styles.popover, rgbChannels == null && styles.popoverDefaultTint)}
					data-instance-morph-popover="true"
					data-morph-state={phase}
					data-pakki-layer-z={zIndex}
					role="dialog"
					aria-label={summary.name}
					style={popoverInlineStyle}
					onClick={(ev) => ev.stopPropagation()}
				>
					<div ref={innerEl} className={styles.popoverInner}>
						<a
							href={summary.instanceHref}
							target={isLocal ? undefined : '_blank'}
							rel={isLocal ? undefined : 'noopener noreferrer'}
							className={cx(styles.heroLink, rgbChannels == null && styles.heroDefaultTint)}
							data-instance-morph-logo-link="true"
							onClick={(ev) => {
								if (isLocal) {
									onInternalNavigate(summary.instanceHref, ev);
								} else {
									closeImmediate();
								}
							}}
						>
							<span ref={heroAtEl} className={styles.heroAt} aria-hidden="true">@</span>
							<span ref={heroLogoWrapEl} className={styles.heroLogoWrap}>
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
								<span className={styles.nameText}>{summary.name}</span>
								<Icon name="arrow-up-right" size={14} className={styles.externalIcon} />
							</a>

							<div className={styles.softwareRow} data-instance-morph-software="true">
								{softwareLineText}
							</div>

							<a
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
				</div>,
				window.document.body,
			)}
		</>
	);
});
