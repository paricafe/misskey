/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import { closeContextMenu, closeDialog, useOverlaySnapshot } from '@/core/overlay.js';
import styles from '@/modals/modals.module.scss';
import { cx } from '@/shell/h.js';

export const OverlayPortals = memo(() => {
	const { modals, toasts } = useOverlaySnapshot();
	const [promptVal, setPromptVal] = useState('');

	useEffect(() => {
		if (modals.dialog?.kind === 'prompt') {
			setPromptVal(modals.dialog.defaultValue ?? '');
		}
	}, [modals.dialog]);

	useEffect(() => {
		if (!modals.contextMenu && !modals.dialog) return;
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				if (modals.contextMenu) closeContextMenu();
				else if (modals.dialog) closeDialog(modals.dialog.kind === 'prompt' ? null : false);
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [modals.contextMenu, modals.dialog]);

	return (
		<>
			{modals.contextMenu && createPortal(
				<div
					style={{ position: 'fixed', inset: 0, zIndex: 3199999 }}
					onPointerDown={() => closeContextMenu()}
				>
					<div
						className={styles.menu}
						style={{
							left: `${Math.min(modals.contextMenu.x, window.innerWidth - 220)}px`,
							top: `${Math.min(modals.contextMenu.y, window.innerHeight - 260)}px`,
						}}
						onPointerDown={(ev) => ev.stopPropagation()}
					>
						{modals.contextMenu.items.map((item, idx) => {
							if (item.type === 'divider') {
								return <div key={`d-${idx}`} className={styles.menuDivider} />;
							}
							if (item.type === 'label') {
								return <div key={`l-${idx}`} className={styles.menuLabel}>{item.text}</div>;
							}
							return (
								<button
									key={`b-${idx}-${item.text}`}
									type="button"
									className={cx(styles.menuItem, item.danger && styles.menuItemDanger)}
									onClick={() => {
										closeContextMenu();
										void item.action();
									}}
								>
									{item.icon && <i className={item.icon} />}
									<span>{item.text}</span>
								</button>
							);
						})}
					</div>
				</div>,
				window.document.body,
			)}

			{modals.dialog && createPortal(
				<div
					className={styles.backdrop}
					onClick={() => closeDialog(modals.dialog?.kind === 'prompt' ? null : false)}
				>
					<div className={styles.dialogBox} onClick={(ev) => ev.stopPropagation()}>
						{modals.dialog.title && <h3 className={styles.dialogTitle}>{modals.dialog.title}</h3>}
						{modals.dialog.text && <p className={styles.dialogBody}>{modals.dialog.text}</p>}
						{modals.dialog.kind === 'prompt' && (
							<input
								className={styles.dialogInput}
								value={promptVal}
								onChange={(e) => setPromptVal(e.target.value)}
								autoFocus
							/>
						)}
						<div className={styles.dialogActions}>
							{modals.dialog.kind !== 'alert' && (
								<button
									type="button"
									className={styles.btn}
									onClick={() => closeDialog(modals.dialog?.kind === 'prompt' ? null : false)}
								>
									{i18n.ts.cancel}
								</button>
							)}
							<button
								type="button"
								className={cx(styles.btn, styles.btnPrimary)}
								onClick={() => closeDialog(modals.dialog?.kind === 'prompt' ? promptVal : true)}
							>
								{i18n.ts.ok}
							</button>
						</div>
					</div>
				</div>,
				window.document.body,
			)}

			{toasts.length > 0 && createPortal(
				<div className={styles.toastStack}>
					{toasts.map((t) => (
						<div key={t.id} className={cx(styles.toast, t.type === 'error' && styles.toastError)}>
							{t.text}
						</div>
					))}
				</div>,
				window.document.body,
			)}
		</>
	);
});
