/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
	fetchRemoteInstanceCached,
	getCachedRemoteInstance,
	parseCssColorRgb,
	resolveInstanceSummary,
} from '../../core/caches.js';
import { usePakkiCopy, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import { lerp, remapProgress } from '../../core/motion.js';
import styles from './motion.module.scss';
import { useMorphPopover } from './useMorphPopover.js';
import type { entities } from 'misskey-js';
import type { CSSProperties } from 'react';

export function InstanceMorphPopover(props: {
	host: string;
	initialInstance?: entities.UserLite['instance'];
	isLocal?: boolean;
	triggerStyle?: CSSProperties;
	muted?: boolean;
}) {
	const { store: router } = usePakkiRouter();
	const { store: session, state: sessionState } = usePakkiSession();
	const { t } = usePakkiCopy();

	const anchorEl = useRef<HTMLButtonElement | null>(null);
	const popoverEl = useRef<HTMLDivElement | null>(null);
	const innerEl = useRef<HTMLDivElement | null>(null);
	const heroAtEl = useRef<HTMLSpanElement | null>(null);
	const heroLogoWrapEl = useRef<HTMLSpanElement | null>(null);
	const bodyRowsEl = useRef<HTMLDivElement | null>(null);

	const [loadedInstance, setLoadedInstance] = useState<entities.FederationInstance | null>(() => (
		props.isLocal ? null : getCachedRemoteInstance(props.host)
	));
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		setLoadedInstance(props.isLocal ? null : getCachedRemoteInstance(props.host));
		setLoading(false);
	}, [props.host, props.isLocal]);

	const summary = useMemo(() => resolveInstanceSummary({
		host: props.host,
		isLocal: props.isLocal,
		localMeta: {
			name: sessionState.meta.name,
			version: sessionState.meta.version,
			iconUrl: sessionState.meta.iconUrl,
			themeColor: sessionState.meta.themeColor,
		},
		initialInstance: props.initialInstance,
		fetched: loadedInstance,
	}), [
		loadedInstance,
		props.host,
		props.initialInstance,
		props.isLocal,
		sessionState.meta.iconUrl,
		sessionState.meta.name,
		sessionState.meta.themeColor,
		sessionState.meta.version,
	]);

	const softwareLineText = summary.softwareText
		? summary.softwareText
		: loading
			? `@${summary.unicodeHost} …`
			: `@${summary.unicodeHost}`;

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

	const applyMorphFrame = useCallback((progress: number) => {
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
		onFrame: ({ progress }) => applyMorphFrame(progress),
	});

	const handleTriggerClick = async () => {
		const opening = !isOpen || phase === 'closing';
		open();
		if (opening && !props.isLocal && !loadedInstance) {
			const hostSnapshot = props.host;
			setLoading(true);
			const res = await fetchRemoteInstanceCached(session.getClient(), hostSnapshot);
			setLoading(false);
			if (hostSnapshot === props.host && res) {
				setLoadedInstance(res);
				window.requestAnimationFrame(() => {
					syncLogoSize();
					recomputeSize();
				});
			}
		}
	};

	const popoverInlineStyle: CSSProperties = {
		...boxStyle,
		...(rgbChannels
			? ({ '--inst-rgb': `${rgbChannels[0]} ${rgbChannels[1]} ${rgbChannels[2]}` } as CSSProperties)
			: {}),
	};

	return (
		<>
			<button
				ref={anchorEl}
				type="button"
				className={`${styles.instTrigger} ${props.muted ? styles.instMuted : ''} ${isOpen ? styles.hiddenPlaceholder : ''}`}
				style={props.triggerStyle}
				data-instance-host={props.host}
				aria-expanded={isOpen ? 'true' : 'false'}
				onMouseDown={(ev) => ev.preventDefault()}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => {
					ev.stopPropagation();
					ev.preventDefault();
					void handleTriggerClick();
				}}
			>
				<span>@</span>
				<span>{summary.unicodeHost}</span>
			</button>

			{isOpen && typeof window !== 'undefined' && window.document.body
				? createPortal(
					<div
						ref={popoverEl}
						className={`${styles.instPopover} ${rgbChannels == null ? styles.instPopoverDefaultTint : ''}`}
						data-instance-morph-popover="true"
						data-morph-state={phase}
						role="dialog"
						aria-label={summary.name}
						style={popoverInlineStyle}
						onClick={(ev) => ev.stopPropagation()}
					>
						<div ref={innerEl} className={styles.instPopoverInner}>
							{props.isLocal ? (
								<a
									href={summary.instanceHref}
									className={styles.instHeroLink}
									data-instance-morph-logo-link="true"
									onClick={(ev) => {
										ev.preventDefault();
										closeImmediate();
										router.navigate(summary.instanceHref, 'peer');
									}}
								>
									<span ref={heroAtEl} className={styles.instHeroAt} aria-hidden="true">@</span>
									<span ref={heroLogoWrapEl} className={styles.instHeroLogoWrap}>
										{summary.iconUrl ? (
											<>
												<img src={summary.iconUrl} alt="" className={styles.instHeroAmbient} aria-hidden="true" />
												<img src={summary.iconUrl} alt={summary.name} className={styles.instHeroLogoImg} />
											</>
										) : (
											<span className={styles.instHeroFallbackIcon}><i className="ti ti-server" aria-hidden="true" /></span>
										)}
									</span>
								</a>
							) : (
								<a
									href={summary.instanceHref}
									target="_blank"
									rel="noopener noreferrer"
									className={styles.instHeroLink}
									data-instance-morph-logo-link="true"
									onClick={closeImmediate}
								>
									<span ref={heroAtEl} className={styles.instHeroAt} aria-hidden="true">@</span>
									<span ref={heroLogoWrapEl} className={styles.instHeroLogoWrap}>
										{summary.iconUrl ? (
											<>
												<img src={summary.iconUrl} alt="" className={styles.instHeroAmbient} aria-hidden="true" />
												<img src={summary.iconUrl} alt={summary.name} className={styles.instHeroLogoImg} />
											</>
										) : (
											<span className={styles.instHeroFallbackIcon}><i className="ti ti-server" aria-hidden="true" /></span>
										)}
									</span>
								</a>
							)}

							<div ref={bodyRowsEl} className={styles.instBodyRows} data-instance-morph-rows="true">
								{props.isLocal ? (
									<a
										href={summary.instanceHref}
										className={styles.instNameLink}
										data-instance-morph-name="true"
										onClick={(ev) => {
											ev.preventDefault();
											closeImmediate();
											router.navigate(summary.instanceHref, 'peer');
										}}
									>
										<span className={styles.instNameText}>{summary.name}</span>
										<i className={`ti ti-arrow-up-right ${styles.instExternalIcon}`} aria-hidden="true" />
									</a>
								) : (
									<a
										href={summary.instanceHref}
										target="_blank"
										rel="noopener noreferrer"
										className={styles.instNameLink}
										data-instance-morph-name="true"
										onClick={closeImmediate}
									>
										<span className={styles.instNameText}>{summary.name}</span>
										<i className={`ti ti-arrow-up-right ${styles.instExternalIcon}`} aria-hidden="true" />
									</a>
								)}

								<div className={styles.instSoftwareRow} data-instance-morph-software="true">
									{softwareLineText}
								</div>

								<a
									href={summary.serverInfoRoute}
									className={styles.instInfoLink}
									data-instance-morph-info-link="true"
									onClick={(ev) => {
										ev.preventDefault();
										closeImmediate();
										router.navigate(summary.serverInfoRoute, 'push');
									}}
								>
									<span className={styles.instInfoLeft}>
										<i className="ti ti-info-circle" aria-hidden="true" />
										<span>{t('instanceInfo')}</span>
									</span>
									<i className={`ti ti-chevron-right ${styles.instExternalIcon}`} aria-hidden="true" />
								</a>
							</div>
						</div>
					</div>,
					window.document.body,
				)
				: null}
		</>
	);
}
