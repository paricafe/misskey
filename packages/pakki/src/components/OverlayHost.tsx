/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { getCopy } from '../core/copy.js';
import { easeOutCubic, runPakkiTween } from '../core/motion.js';
import styles from '../styles/pakki-shell.module.scss';
import { SignInDialog } from './SignInDialog.js';
import type { PakkiOverlayStore } from '../core/overlay.js';
import type { PakkiSessionStore } from '../core/session.js';

export function OverlayHost(props: {
	overlay: PakkiOverlayStore;
	session: PakkiSessionStore;
}) {
	const state = useSyncExternalStore(
		props.overlay.subscribe,
		props.overlay.getSnapshot,
		props.overlay.getSnapshot,
	);
	const backdropRef = useRef<HTMLDivElement | null>(null);
	const topDialog = state.dialogs[state.dialogs.length - 1] ?? null;

	useEffect(() => {
		if (!topDialog || typeof window === 'undefined') return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				props.overlay.dismissDialog(topDialog.id, false);
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => {
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [props.overlay, topDialog]);

	useEffect(() => {
		const el = backdropRef.current;
		if (!el || !topDialog) return;
		const motion = runPakkiTween({
			durationMs: 180,
			from: 0,
			to: 1,
			easing: easeOutCubic,
			onUpdate: (val) => {
				if (!el.isConnected) return;
				el.style.opacity = val.toFixed(3);
			},
		});
		return () => {
			motion.cancel();
		};
	}, [topDialog]);

	if (typeof window === 'undefined' || !window.document.body) {
		return null;
	}

	if (state.dialogs.length === 0 && state.toasts.length === 0) {
		return null;
	}

	return createPortal(
		<div data-pakki-overlay-host="true">
			{topDialog ? (
				<div
					ref={backdropRef}
					className={styles.portalBackdrop}
					role="presentation"
					onClick={(ev) => {
						if (ev.target === ev.currentTarget) {
							props.overlay.dismissDialog(topDialog.id, false);
						}
					}}
				>
					<div role="dialog" aria-modal="true">
						{topDialog.kind === 'signin' ? (
							<SignInDialog
								dialogId={topDialog.id}
								session={props.session}
								overlay={props.overlay}
								onSignedIn={topDialog.onSignedIn}
							/>
						) : topDialog.kind === 'confirm' ? (
							<div className={styles.dialogCard} data-pakki-confirm-dialog="true">
								{topDialog.title ? (
									<h2 className={styles.dialogTitle}>{topDialog.title}</h2>
								) : null}
								<p className={styles.stageLead}>{topDialog.message}</p>
								<div className={styles.actionRow}>
									<button
										type="button"
										className={styles.controlBtn}
										data-pakki-confirm-cancel="true"
										onClick={() => props.overlay.dismissDialog(topDialog.id, false)}
									>
										{topDialog.cancelLabel ?? getCopy('cancel')}
									</button>
									<button
										type="button"
										className={styles.primaryBtn}
										data-pakki-confirm-ok="true"
										onClick={() => props.overlay.dismissDialog(topDialog.id, true)}
									>
										{topDialog.confirmLabel ?? getCopy('confirm')}
									</button>
								</div>
							</div>
						) : null}
					</div>
				</div>
			) : null}

			{state.toasts.length > 0 ? (
				<div className={styles.toastStack} aria-live="polite">
					{state.toasts.map((item) => (
						<div key={item.id} className={styles.toastItem} data-pakki-toast="true" data-tone={item.tone}>
							{item.message}
						</div>
					))}
				</div>
			) : null}
		</div>,
		window.document.body,
	);
}
