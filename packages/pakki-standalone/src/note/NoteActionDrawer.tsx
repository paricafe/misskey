/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import { clamp, lerp, runPakkiSpring, type PakkiMotionHandle } from '@/core/motion.js';
import type { ContextMenuItem } from '@/core/overlay.js';
import styles from '@/note/note-action-drawer.module.scss';
import {
	PAKKI_NOTE_DRAWER_SPRINGS,
	clonePakkiNoteCardSnapshot,
	computePakkiNoteDrawerLayout,
	installPakkiClickSwallower,
	triggerPakkiLightHaptic,
	type PakkiNoteDrawerLayout,
	type StandaloneDrawerItemInput,
} from '@/note/note-action-drawer-utils.js';
import { cx } from '@/shell/h.js';
import { Icon, Switch } from '@/ui/index.js';

export type NoteActionDrawerProps = {
	originEl: HTMLElement;
	items: readonly StandaloneDrawerItemInput[];
	onClose: () => void;
};

type SubmenuFrame = {
	title: string;
	items: readonly StandaloneDrawerItemInput[];
};

function isPromiseDrawerItem(
	value: StandaloneDrawerItemInput,
): value is Promise<ContextMenuItem | null | undefined> {
	return value != null
		&& typeof value === 'object'
		&& 'then' in value
		&& typeof (value as { then?: unknown }).then === 'function';
}

export function NoteActionDrawer({ originEl, items, onClose }: NoteActionDrawerProps) {
	const [submenuStack, setSubmenuStack] = useState<SubmenuFrame[]>([]);
	const [asyncTick, setAsyncTick] = useState(0);
	const asyncCacheRef = useRef(new WeakMap<Promise<unknown>, ContextMenuItem | null>());

	const backdropRef = useRef<HTMLDivElement | null>(null);
	const floatingCardRef = useRef<HTMLDivElement | null>(null);
	const cardCloneHostRef = useRef<HTMLDivElement | null>(null);
	const drawerViewportRef = useRef<HTMLDivElement | null>(null);
	const drawerPanelRef = useRef<HTMLDivElement | null>(null);

	const initialRect = originEl.getBoundingClientRect();
	const [layout, setLayout] = useState<PakkiNoteDrawerLayout>(() => computePakkiNoteDrawerLayout({
		originRect: {
			left: initialRect.left,
			top: initialRect.top,
			width: initialRect.width,
			height: initialRect.height,
		},
		viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1024,
		viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 768,
	}));
	const layoutRef = useRef(layout);
	layoutRef.current = layout;

	const cardProgressRef = useRef(0);
	const drawerProgressRef = useRef(0);
	const cardSpringRef = useRef<PakkiMotionHandle | null>(null);
	const drawerSpringRef = useRef<PakkiMotionHandle | null>(null);
	const closingRef = useRef(false);
	const closedRef = useRef(false);
	const fallbackTimerRef = useRef<number | null>(null);
	const originRestoredRef = useRef(false);
	const savedOriginStyleRef = useRef<{ opacity: string; pointerEvents: string } | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const restoreOrigin = useCallback(() => {
		if (originRestoredRef.current) return;
		originRestoredRef.current = true;
		const saved = savedOriginStyleRef.current;
		originEl.style.opacity = saved?.opacity ?? '';
		originEl.style.pointerEvents = saved?.pointerEvents ?? '';
	}, [originEl]);

	const applyFrame = useCallback(() => {
		const cur = layoutRef.current;
		const cardP = cardProgressRef.current;
		const drawerP = drawerProgressRef.current;
		const clampedCard = clamp(cardP, 0, 1.15);
		const clampedUnit = clamp(cardP, 0, 1);
		const curCardTop = lerp(cur.originTop, cur.cardTargetTop, cardP);
		const curCardHeight = lerp(cur.originHeight, cur.cardDisplayHeight, clampedUnit);
		const curScale = 1 + 0.012 * clampedCard;
		const shadowStrength = clamp(cardP, 0, 1.05);

		if (backdropRef.current) {
			backdropRef.current.style.opacity = clampedUnit.toFixed(3);
		}
		if (floatingCardRef.current) {
			floatingCardRef.current.style.transform = `translate3d(0, ${(cardP * cur.cardDeltaY).toFixed(2)}px, 0) scale(${curScale.toFixed(4)})`;
			floatingCardRef.current.style.height = `${curCardHeight.toFixed(2)}px`;
			floatingCardRef.current.style.boxShadow = `0 ${(18 * shadowStrength).toFixed(1)}px ${(42 * shadowStrength).toFixed(1)}px -8px rgba(0, 0, 0, ${(0.28 * shadowStrength).toFixed(3)}), 0 ${(4 * shadowStrength).toFixed(1)}px ${(14 * shadowStrength).toFixed(1)}px rgba(0, 0, 0, ${(0.14 * shadowStrength).toFixed(3)})`;
		}
		if (drawerViewportRef.current) {
			drawerViewportRef.current.style.top = `${(curCardTop + curCardHeight).toFixed(2)}px`;
		}
		if (drawerPanelRef.current) {
			const drawerTravel = cur.effectiveDrawerHeight + cur.drawerGap + 12;
			const offsetY = (drawerP - 1) * drawerTravel;
			drawerPanelRef.current.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;
			drawerPanelRef.current.style.opacity = clamp(drawerP * 1.35, 0, 1).toFixed(3);
		}
	}, []);

	const remeasureLayout = useCallback(() => {
		const rect = originEl.getBoundingClientRect();
		const panelHeight = drawerPanelRef.current?.scrollHeight ?? undefined;
		const cloneHeight = cardCloneHostRef.current?.scrollHeight ?? 0;
		const nextLayout = computePakkiNoteDrawerLayout({
			originRect: {
				left: rect.left,
				top: rect.top,
				width: rect.width,
				height: Math.max(rect.height, cloneHeight),
			},
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
			measuredDrawerHeight: panelHeight,
		});
		nextLayout.originHeight = Math.max(40, rect.height);
		nextLayout.cardDeltaY = nextLayout.cardTargetTop - rect.top;
		layoutRef.current = nextLayout;
		setLayout(nextLayout);
		applyFrame();
	}, [applyFrame, originEl]);

	const finishClose = useCallback(() => {
		if (closedRef.current) return;
		closedRef.current = true;
		if (fallbackTimerRef.current != null) {
			window.clearTimeout(fallbackTimerRef.current);
			fallbackTimerRef.current = null;
		}
		cardSpringRef.current?.cancel();
		drawerSpringRef.current?.cancel();
		restoreOrigin();
		onCloseRef.current();
	}, [restoreOrigin]);

	const requestClose = useCallback(() => {
		if (closingRef.current || closedRef.current) return;
		closingRef.current = true;
		triggerPakkiLightHaptic(8);
		cardSpringRef.current?.cancel();
		drawerSpringRef.current?.cancel();

		let remaining = 2;
		const onSpringDone = () => {
			remaining -= 1;
			if (remaining <= 0) finishClose();
		};

		fallbackTimerRef.current = window.setTimeout(finishClose, 380);
		cardSpringRef.current = runPakkiSpring({
			from: cardProgressRef.current,
			to: 0,
			config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
			onUpdate: (value) => {
				cardProgressRef.current = value;
				applyFrame();
			},
			onComplete: onSpringDone,
		});
		drawerSpringRef.current = runPakkiSpring({
			from: drawerProgressRef.current,
			to: 0,
			config: PAKKI_NOTE_DRAWER_SPRINGS.drawerPull,
			onUpdate: (value) => {
				drawerProgressRef.current = value;
				applyFrame();
			},
			onComplete: onSpringDone,
		});
	}, [applyFrame, finishClose]);

	const currentItems = submenuStack.length > 0 ? submenuStack[submenuStack.length - 1].items : items;
	const currentSubmenuTitle = submenuStack.length > 0 ? submenuStack[submenuStack.length - 1].title : '';

	const resolvedItems = useMemo<ContextMenuItem[]>(() => {
		void asyncTick;
		const out: ContextMenuItem[] = [];
		for (const entry of currentItems) {
			if (isPromiseDrawerItem(entry)) {
				const cached = asyncCacheRef.current.get(entry);
				if (cached === undefined) {
					asyncCacheRef.current.set(entry, { type: 'label', text: '...' });
					void entry.then((resolved) => {
						asyncCacheRef.current.set(entry, resolved ?? null);
						setAsyncTick((n) => n + 1);
					}).catch(() => {
						asyncCacheRef.current.set(entry, null);
						setAsyncTick((n) => n + 1);
					});
					out.push({ type: 'label', text: '...' });
				} else if (cached != null) {
					out.push(cached);
				}
			} else if (entry != null) {
				out.push(entry);
			}
		}
		return out;
	}, [asyncTick, currentItems]);

	useLayoutEffect(() => {
		savedOriginStyleRef.current = {
			opacity: originEl.style.opacity,
			pointerEvents: originEl.style.pointerEvents,
		};
		originEl.style.opacity = '0';
		originEl.style.pointerEvents = 'none';

		if (cardCloneHostRef.current) {
			cardCloneHostRef.current.innerHTML = '';
			cardCloneHostRef.current.appendChild(clonePakkiNoteCardSnapshot(originEl));
		}

		triggerPakkiLightHaptic(10);
		remeasureLayout();
		drawerPanelRef.current?.focus({ preventScroll: true });

		cardSpringRef.current = runPakkiSpring({
			from: 0,
			to: 1,
			config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
			onUpdate: (value) => {
				cardProgressRef.current = value;
				applyFrame();
			},
		});
		drawerSpringRef.current = runPakkiSpring({
			from: 0,
			to: 1,
			config: PAKKI_NOTE_DRAWER_SPRINGS.drawerPull,
			onUpdate: (value) => {
				drawerProgressRef.current = value;
				applyFrame();
			},
		});

		const onWindowKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				ev.preventDefault();
				ev.stopPropagation();
				requestClose();
			}
		};
		const onWindowResize = () => {
			if (!closingRef.current && !closedRef.current) {
				requestClose();
			}
		};

		window.addEventListener('keydown', onWindowKeyDown, true);
		window.addEventListener('resize', onWindowResize, { passive: true });

		return () => {
			if (fallbackTimerRef.current != null) {
				window.clearTimeout(fallbackTimerRef.current);
				fallbackTimerRef.current = null;
			}
			cardSpringRef.current?.cancel();
			drawerSpringRef.current?.cancel();
			window.removeEventListener('keydown', onWindowKeyDown, true);
			window.removeEventListener('resize', onWindowResize);
			restoreOrigin();
		};
	}, [applyFrame, originEl, remeasureLayout, requestClose, restoreOrigin]);

	useEffect(() => {
		if (!closingRef.current && !closedRef.current) {
			remeasureLayout();
		}
	}, [remeasureLayout, resolvedItems]);

	const node = (
		<div role="presentation" data-pakki-note-action-drawer-root="true" className={styles.overlayRoot}>
			<div
				ref={backdropRef}
				data-pakki-drawer-backdrop="true"
				className={styles.backdrop}
				onPointerDown={(ev) => {
					ev.preventDefault();
					ev.stopPropagation();
					installPakkiClickSwallower(360);
					requestClose();
				}}
				onPointerUp={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onMouseDown={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onMouseUp={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onTouchStart={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onTouchEnd={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onWheel={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onClick={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
			/>

			<div
				ref={floatingCardRef}
				data-pakki-drawer-floating-card="true"
				className={styles.floatingCardWrap}
				style={{
					left: `${layout.cardLeft}px`,
					top: `${layout.originTop}px`,
					width: `${layout.cardWidth}px`,
				}}
				onPointerDown={(ev) => ev.stopPropagation()}
				onWheel={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
				onClick={(ev) => ev.stopPropagation()}
				onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
			>
				<div ref={cardCloneHostRef} className={styles.floatingCardInner} />
				{layout.cardClipped && <div className={styles.floatingCardFade} />}
			</div>

			<div
				ref={drawerViewportRef}
				className={styles.drawerViewport}
				style={{
					left: `${layout.drawerLeft}px`,
					width: `${layout.drawerWidth}px`,
					paddingTop: `${layout.drawerGap}px`,
				}}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => ev.stopPropagation()}
				onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); }}
			>
				<div
					ref={drawerPanelRef}
					role="menu"
					tabIndex={-1}
					data-pakki-drawer-panel="true"
					aria-label={i18n.ts.menu}
					className={styles.drawerPanel}
					style={{ maxHeight: `${layout.maxDrawerHeight}px` }}
				>
					<div className={styles.drawerHandle} aria-hidden="true" />

					{submenuStack.length > 0 && (
						<button
							type="button"
							className={cx('_button', styles.submenuBack)}
							onClick={() => setSubmenuStack((prev) => prev.slice(0, -1))}
						>
							<Icon name="chevron-left" />
							<span className={styles.submenuBackTitle}>{currentSubmenuTitle || i18n.ts.goBack}</span>
						</button>
					)}

					<div className={styles.drawerItems}>
						{resolvedItems.length === 0 ? (
							<div className={cx(styles.item, styles.emptyItem)}>{i18n.ts.none}</div>
						) : (
							resolvedItems.map((item, idx) => {
								if (item.type === 'divider') {
									return <div key={`d-${idx}`} role="separator" className={styles.divider} />;
								}
								if (item.type === 'label') {
									return (
										<div key={`l-${idx}`} role="menuitem" tabIndex={-1} className={styles.label}>
											<span>{item.text}</span>
										</div>
									);
								}
								if (item.type === 'switch') {
									return (
										<button
											key={`s-${idx}`}
											type="button"
											role="menuitemcheckbox"
											aria-checked={item.checked}
											tabIndex={0}
											className={cx('_button', styles.item)}
											onClick={(ev) => {
												ev.preventDefault();
												void item.action(!item.checked);
											}}
										>
											{item.icon && <Icon name={item.icon} className={styles.icon} />}
											<div className={styles.itemContent}>
												<div className={styles.itemTitle}>{item.text}</div>
											</div>
											<span className={styles.switchTrailing}>
												<Switch
													checked={item.checked}
													onChange={(next) => { void item.action(next); }}
												/>
											</span>
										</button>
									);
								}
								if (item.children) {
									const children = item.children;
									return (
										<button
											key={`p-${idx}`}
											type="button"
											role="menuitem"
											tabIndex={0}
											className={cx('_button', styles.item)}
											onClick={() => setSubmenuStack((prev) => [...prev, { title: item.text, items: children }])}
										>
											{item.icon && <Icon name={item.icon} className={styles.icon} />}
											<div className={styles.itemContent}>
												<div className={styles.itemTitle}>{item.text}</div>
											</div>
											<Icon name="chevron-right" className={styles.caret} />
										</button>
									);
								}
								return (
									<button
										key={`b-${idx}`}
										type="button"
										role="menuitem"
										tabIndex={0}
										className={cx('_button', styles.item, item.danger && styles.itemDanger)}
										onClick={() => {
											void item.action?.();
											requestClose();
										}}
									>
										{item.icon && <Icon name={item.icon} className={styles.icon} />}
										<div className={styles.itemContent}>
											<div className={styles.itemTitle}>{item.text}</div>
										</div>
									</button>
								);
							})
						)}
					</div>
				</div>
			</div>
		</div>
	);

	if (typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}
