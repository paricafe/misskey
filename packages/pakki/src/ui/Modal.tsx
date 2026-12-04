/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { claimZIndex, getTopDismissableLayerZIndex, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { Spring1D, SPRING_PRESETS, hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';
import styles from '@/ui/ui-modals.module.scss';

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function getFocusableElements(container: HTMLElement): HTMLElement[] {
	return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
		if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
		if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
		const cs = window.getComputedStyle(el);
		return cs.display !== 'none' && cs.visibility !== 'hidden';
	});
}

export const Modal = memo(({
	open,
	onClose,
	title,
	icon,
	width = 480,
	preferSheet = true,
	tier = 'modal',
	footer,
	children,
}: {
	open: boolean;
	onClose: () => void;
	title?: ReactNode;
	icon?: string;
	width?: number;
	preferSheet?: boolean;
	tier?: 'modal' | 'dialog';
	footer?: ReactNode;
	children: ReactNode;
}) => {
	const cardRef = useRef<HTMLDivElement | null>(null);
	const prevFocusRef = useRef<HTMLElement | null>(null);
	const clickedInsideRef = useRef(false);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;
	const activeZ = useMemo(() => (open ? claimZIndex(tier) : 0), [open, tier]);
	const claimedZRef = useRef(activeZ);
	if (activeZ > 0) {
		claimedZRef.current = activeZ;
	}
	const claimedZ = open ? activeZ : claimedZRef.current;
	const [isNarrow, setIsNarrow] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 720 : false));

	useEffect(() => {
		const onResize = () => setIsNarrow(window.innerWidth < 720);
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const isSheet = preferSheet && isNarrow;

	useEffect(() => {
		if (!open) return;
		const active = window.document.activeElement as HTMLElement | null;
		if (active && !cardRef.current?.contains(active)) {
			prevFocusRef.current = active;
		}
		const unreg = registerDismissableLayer(claimedZ, () => onCloseRef.current());
		const focusRaf = window.requestAnimationFrame(() => {
			const card = cardRef.current;
			if (!card) return;
			const cur = window.document.activeElement;
			if (cur instanceof HTMLElement && card.contains(cur)) return;
			const focusables = getFocusableElements(card);
			(focusables[0] ?? card).focus();
		});
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key !== 'Tab' || claimedZ !== getTopDismissableLayerZIndex()) return;
			const card = cardRef.current;
			if (!card) return;
			const focusables = getFocusableElements(card);
			if (focusables.length === 0) {
				ev.preventDefault();
				card.focus();
				return;
			}
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			const cur = window.document.activeElement as HTMLElement | null;
			if (!cur || !card.contains(cur) || cur === card) {
				ev.preventDefault();
				(ev.shiftKey ? last : first).focus();
				return;
			}
			if (ev.shiftKey && cur === first) {
				ev.preventDefault();
				last.focus();
			} else if (!ev.shiftKey && cur === last) {
				ev.preventDefault();
				first.focus();
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => {
			window.cancelAnimationFrame(focusRaf);
			window.removeEventListener('keydown', onKeyDown);
			unreg();
			const prev = prevFocusRef.current;
			prevFocusRef.current = null;
			if (prev && prev.isConnected) {
				prev.focus();
			}
		};
	}, [claimedZ, open]);

	useEffect(() => {
		const card = cardRef.current;
		if (!open || !isSheet || !card) return;
		const spring = new Spring1D(0);
		let dragging = false;
		let startY = 0;
		let lastY = 0;
		let lastT = 0;
		let velocityY = 0;

		const handle = card.querySelector<HTMLElement>('[data-pakki-sheet-handle="true"]');
		if (!handle) return;

		const onDown = (ev: PointerEvent) => {
			if (ev.button !== 0) return;
			spring.stop();
			dragging = true;
			startY = ev.clientY;
			lastY = ev.clientY;
			lastT = window.performance.now();
			velocityY = 0;
			card.style.transition = 'none';
			handle.setPointerCapture(ev.pointerId);
		};

		const onMove = (ev: PointerEvent) => {
			if (!dragging) return;
			const dy = Math.max(0, ev.clientY - startY);
			const now = window.performance.now();
			const dt = Math.max(0.004, (now - lastT) / 1000);
			velocityY = (ev.clientY - lastY) / dt;
			lastY = ev.clientY;
			lastT = now;
			spring.setImmediate(dy);
			card.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
		};

		const onUp = (ev: PointerEvent) => {
			if (!dragging) return;
			dragging = false;
			const dy = Math.max(0, ev.clientY - startY);
			if (dy > 110 || velocityY > 520) {
				hapticTick('tap');
				card.style.transition = '';
				card.style.transform = '';
				onClose();
			} else {
				spring.animateTo({
					to: 0,
					velocity: velocityY,
					config: SPRING_PRESETS.sheet,
					onWrite: (v) => {
						card.style.transform = `translate3d(0, ${Math.max(0, v).toFixed(1)}px, 0)`;
					},
					onComplete: () => {
						card.style.transition = '';
						card.style.transform = '';
					},
				});
			}
		};

		handle.addEventListener('pointerdown', onDown);
		handle.addEventListener('pointermove', onMove);
		handle.addEventListener('pointerup', onUp);
		handle.addEventListener('pointercancel', onUp);
		return () => {
			spring.stop();
			handle.removeEventListener('pointerdown', onDown);
			handle.removeEventListener('pointermove', onMove);
			handle.removeEventListener('pointerup', onUp);
			handle.removeEventListener('pointercancel', onUp);
		};
	}, [isSheet, onClose, open]);

	return (
		<Presence present={open} exitDurationMs={220}>
			{(stage) => createPortal(
				<div
					role="presentation"
					data-pakki-layer-z={claimedZ}
					style={{ zIndex: claimedZ }}
					className={cx(styles.backdrop, isSheet && styles.backdropSheet, stage === 'entered' && styles.backdropEntered)}
					onMouseDown={() => {
						if (!clickedInsideRef.current) onClose();
						clickedInsideRef.current = false;
					}}
				>
					<div
						ref={cardRef}
						role="dialog"
						aria-modal="true"
						tabIndex={-1}
						style={!isSheet ? { maxWidth: `${width}px` } : undefined}
						className={cx(
							isSheet ? styles.sheetCard : styles.dialogCard,
							stage === 'entered' && (isSheet ? styles.sheetCardEntered : styles.dialogCardEntered),
						)}
						onMouseDown={(ev) => {
							clickedInsideRef.current = true;
							ev.stopPropagation();
							window.setTimeout(() => { clickedInsideRef.current = false; }, 120);
						}}
						onClick={(ev) => ev.stopPropagation()}
					>
						{isSheet && <div data-pakki-sheet-handle="true" className={styles.sheetHandleBar} />}
						{title != null && (
							<div className={styles.modalHeader}>
								<div className={styles.modalTitleWrap}>
									{icon && <Icon name={icon} size={18} />}
									<h2 className={styles.modalTitle}>{title}</h2>
								</div>
								<button
									type="button"
									aria-label="Close"
									onClick={onClose}
									style={{
										appearance: 'none',
										border: 'none',
										background: 'var(--pakki-surface-control)',
										color: 'var(--MI_THEME-fg)',
										width: '30px',
										height: '30px',
										borderRadius: '999px',
										display: 'inline-flex',
										alignItems: 'center',
										justifyContent: 'center',
										cursor: 'pointer',
									}}
								>
									<Icon name="x" size={16} />
								</button>
							</div>
						)}
						<div className={styles.modalBody}>{children}</div>
						{footer != null && <div className={styles.modalFooter}>{footer}</div>}
					</div>
				</div>,
				window.document.body,
			)}
		</Presence>
	);
});
