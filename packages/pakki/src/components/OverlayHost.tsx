/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { getCopy } from '../core/copy.js';
import { easeOutCubic, runPakkiTween } from '../core/motion.js';
import styles from '../styles/pakki-shell.module.scss';
import { DirectMessageStartDialog } from '../views/chat/DirectMessageStartDialog.js';
import { ComposerModal } from './composer/ComposerModal.js';
import { ContextMenu } from './note/ContextMenu.js';
import { Lightbox } from './note/Lightbox.js';
import { ReactionPicker } from './note/ReactionPicker.js';
import { SignInDialog } from './SignInDialog.js';
import type { PakkiOverlayDialog, PakkiOverlayStore } from '../core/overlay.js';
import type { PakkiSessionStore } from '../core/session.js';

const DrivePickerModal = lazy(() => import('../views/collections/DrivePickerModal.js').then((m) => ({ default: m.DrivePickerModal })));

function PromptDialog(props: {
	dialog: Extract<PakkiOverlayDialog, { kind: 'prompt' }>;
	overlay: PakkiOverlayStore;
}) {
	const [value, setValue] = useState(props.dialog.initialValue ?? '');
	return (
		<div className={styles.dialogCard} data-pakki-prompt-dialog="true">
			<h2 className={styles.dialogTitle}>{props.dialog.title}</h2>
			{props.dialog.message ? <p className={styles.stageLead}>{props.dialog.message}</p> : null}
			<input
				type="text"
				autoFocus
				className={styles.fieldInput}
				placeholder={props.dialog.placeholder}
				value={value}
				onChange={(ev) => setValue(ev.target.value)}
				onKeyDown={(ev) => {
					if (ev.key === 'Enter') {
						ev.preventDefault();
						props.overlay.dismissDialog(props.dialog.id, value);
					}
				}}
			/>
			<div className={styles.actionRow}>
				<button
					type="button"
					className={styles.controlBtn}
					onClick={() => props.overlay.dismissDialog(props.dialog.id, null)}
				>
					{props.dialog.cancelLabel ?? getCopy('cancel')}
				</button>
				<button
					type="button"
					className={styles.primaryBtn}
					onClick={() => props.overlay.dismissDialog(props.dialog.id, value)}
				>
					{props.dialog.confirmLabel ?? getCopy('confirm')}
				</button>
			</div>
		</div>
	);
}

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
		if (!topDialog || topDialog.kind === 'lightbox' || typeof window === 'undefined') return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				props.overlay.dismissDialog(topDialog.id, topDialog.kind === 'prompt' ? null : false);
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => {
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [props.overlay, topDialog]);

	useEffect(() => {
		const el = backdropRef.current;
		if (!el || !topDialog || topDialog.kind === 'lightbox' || topDialog.kind === 'menu') return;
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

	const dismissCancel = () => {
		if (!topDialog) return;
		props.overlay.dismissDialog(topDialog.id, topDialog.kind === 'prompt' ? null : false);
	};

	const renderDialog = () => {
		if (!topDialog) return null;
		if (topDialog.kind === 'lightbox') {
			return (
				<Lightbox
					items={topDialog.items}
					initialIndex={topDialog.initialIndex}
					onClose={() => props.overlay.dismissDialog(topDialog.id, false)}
				/>
			);
		}
		if (topDialog.kind === 'menu') {
			return (
				<div
					role="presentation"
					style={{ position: 'fixed', inset: 0, zIndex: 115 }}
					onClick={() => props.overlay.dismissDialog(topDialog.id, false)}
				>
					<ContextMenu
						anchorRect={topDialog.anchorRect}
						items={topDialog.items}
						onClose={() => props.overlay.dismissDialog(topDialog.id, false)}
					/>
				</div>
			);
		}
		return (
			<div
				ref={backdropRef}
				className={styles.portalBackdrop}
				role="presentation"
				onClick={(ev) => {
					if (ev.target === ev.currentTarget) {
						dismissCancel();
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
							{topDialog.title ? <h2 className={styles.dialogTitle}>{topDialog.title}</h2> : null}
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
					) : topDialog.kind === 'prompt' ? (
						<PromptDialog key={topDialog.id} dialog={topDialog} overlay={props.overlay} />
					) : topDialog.kind === 'reaction-picker' ? (
						<ReactionPicker
							title={topDialog.title}
							onPick={topDialog.onPick}
							onClose={() => props.overlay.dismissDialog(topDialog.id, false)}
						/>
					) : topDialog.kind === 'composer' ? (
						<ComposerModal
							options={topDialog.options}
							onClose={() => props.overlay.dismissDialog(topDialog.id, false)}
						/>
					) : topDialog.kind === 'dm-start' ? (
						<DirectMessageStartDialog
							onStarted={topDialog.onStarted}
							onClose={() => props.overlay.dismissDialog(topDialog.id, false)}
						/>
					) : topDialog.kind === 'drive-picker' ? (
						<Suspense fallback={<div style={{ padding: '24px', textAlign: 'center', color: 'var(--pakki-fg-muted)' }}>{getCopy('loading')}</div>}>
							<DrivePickerModal
								multiple={topDialog.multiple}
								initialSelected={topDialog.initialSelected}
								onConfirm={(files) => props.overlay.dismissDialog(topDialog.id, files)}
								onClose={() => props.overlay.dismissDialog(topDialog.id, null)}
							/>
						</Suspense>
					) : null}
				</div>
			</div>
		);
	};

	return createPortal(
		<div data-pakki-overlay-host="true">
			{renderDialog()}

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
