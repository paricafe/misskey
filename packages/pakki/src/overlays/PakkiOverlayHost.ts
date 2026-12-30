/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { markActionInteraction } from '@@/js/telemetry/index.js';
import { pakkiApi } from '../core/api-client.js';
import { copyPakkiClipboardText, pakkiI18n } from '../core/runtime.js';
import { h } from '../shell/h.js';
import { PakkiDialog, PakkiWaitingDialog } from './PakkiDialog.js';
import { PakkiContextMenu, PakkiPopupMenu } from './PakkiPopupMenu.js';
import { PakkiToast } from './PakkiToast.js';
import { resetPakkiOverlayViewportForTest } from './compose-viewport.js';
import { loadLazyPakkiOverlay, renderLazyPakkiOverlay } from './lazy-overlay.js';
import { trackPakkiPopupActions } from './popup-anchor.js';
import { acquirePakkiInert, resetPakkiInertForTest } from './overlay-stack.js';
import type { PakkiSelectItem, PakkiSelectOptionValue } from '../ui/PakkiSelect.js';
import type { PakkiDialogProps, PakkiDialogResult, PakkiDialogReturnType } from './PakkiDialog.js';
import type { PakkiLightboxContent, PakkiMediaLightboxProps } from './PakkiMediaLightbox.js';
import type { PakkiMenuItemInput } from './PakkiMenu.js';
import type { ReactNode } from 'react';

type OverlayEntry = {
	id: number;
	render: () => ReactNode;
};

let overlaySeq = 0;
let activeOverlays: OverlayEntry[] = [];
const listeners = new Set<(items: OverlayEntry[]) => void>();
let clearTestListeners: Set<() => void> | undefined;

export function registerOverlayClearListenerForTest(listener: () => void): void {
	(clearTestListeners ??= new Set()).add(listener);
}

function acquirePakkiWaitingInert(): () => void {
	if (typeof window === 'undefined' || !window.document) {
		return () => {};
	}
	const target = window.document.getElementById('misskey_app') ?? window.document.body;
	if (!target) {
		return () => {};
	}
	return acquirePakkiInert(target);
}

function notify() {
	const snapshot = activeOverlays.slice();
	for (const fn of listeners) {
		fn(snapshot);
	}
}

export function mountPakkiOverlay(render: (dispose: () => void) => ReactNode): {
	dispose: () => void;
	update: (nextRender: (dispose: () => void) => ReactNode) => void;
} {
	const id = ++overlaySeq;
	const dispose = () => {
		activeOverlays = activeOverlays.filter((entry) => entry.id !== id);
		notify();
	};
	const entry: OverlayEntry = {
		id,
		render: () => render(dispose),
	};
	activeOverlays = [...activeOverlays, entry];
	notify();

	return {
		dispose,
		update: (nextRender) => {
			activeOverlays = activeOverlays.map((item) =>
				item.id === id ? { id, render: () => nextRender(dispose) } : item,
			);
			notify();
		},
	};
}

export function clearPakkiOverlaysForTest(): void {
	activeOverlays = [];
	for (const fn of clearTestListeners ?? []) {
		fn();
	}
	resetPakkiInertForTest();
	resetPakkiOverlayViewportForTest();
	if (typeof window !== 'undefined' && window.document) {
		window.document.body?.removeAttribute('inert');
		window.document.getElementById('misskey_app')?.removeAttribute('inert');
	}
	notify();
}

const PakkiOverlayEntry = memo(({ entry }: { entry: OverlayEntry }) => entry.render());

export function PakkiOverlayHost() {
	const [entries, setEntries] = useState<OverlayEntry[]>(() => activeOverlays.slice());

	useEffect(trackPakkiPopupActions, []);

	useEffect(() => {
		const listener = (next: OverlayEntry[]) => setEntries(next);
		listeners.add(listener);
		setEntries(activeOverlays.slice());
		return () => {
			listeners.delete(listener);
		};
	}, []);

	const children = entries.map((entry) => h(PakkiOverlayEntry, { key: entry.id, entry }));
	return typeof window !== 'undefined' && window.document.body
		? createPortal(children, window.document.body)
		: children;
}

export function pakkiAlert(props: Omit<PakkiDialogProps, 'onDone' | 'onClosed'>): Promise<void> {
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiDialog, {
			...props,
			onDone: () => resolve(),
			onClosed: dispose,
		}));
	});
}

export function pakkiConfirm(props: Omit<PakkiDialogProps, 'onDone' | 'onClosed' | 'showCancelButton'>): Promise<{ canceled: boolean }> {
	return new Promise((resolve) => {
		let settled = false;
		mountPakkiOverlay((dispose) => h(PakkiDialog, {
			...props,
			showCancelButton: true,
			onDone: (res) => {
				settled = true;
				resolve({ canceled: res.canceled });
			},
			onClosed: () => {
				if (!settled) resolve({ canceled: true });
				dispose();
			},
		}));
	});
}

export function pakkiActions<V = PakkiDialogResult>(props: {
	type?: PakkiDialogProps['type'];
	title?: ReactNode;
	text?: ReactNode;
	icon?: string;
	actions: readonly {
		value: V;
		text: string;
		primary?: boolean;
		danger?: boolean;
	}[];
}): Promise<PakkiDialogReturnType<V>> {
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiDialog, {
			type: props.type,
			title: props.title,
			text: props.text,
			icon: props.icon,
			actions: props.actions.map((a) => ({
				text: a.text,
				primary: a.primary,
				danger: a.danger,
				callback: () => resolve({ canceled: false, result: a.value }),
			})),
			onDone: () => resolve({ canceled: true, result: undefined }),
			onClosed: dispose,
		}));
	});
}

export function pakkiInputText(props: {
	title?: ReactNode;
	text?: ReactNode;
	type?: 'text' | 'password' | 'email' | 'url' | 'search' | 'date' | 'time' | 'datetime-local';
	placeholder?: string | null;
	autocomplete?: string;
	default?: string | null;
	minLength?: number;
	maxLength?: number;
}): Promise<PakkiDialogReturnType<string | null>> {
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiDialog, {
			title: props.title,
			text: props.text,
			input: {
				type: props.type ?? 'text',
				placeholder: props.placeholder ?? null,
				autocomplete: props.autocomplete,
				default: props.default ?? null,
				minLength: props.minLength,
				maxLength: props.maxLength,
			},
			onDone: (res) => resolve(res as PakkiDialogReturnType<string | null>),
			onClosed: dispose,
		}));
	});
}

export function pakkiSelectDialog<T extends PakkiSelectOptionValue = PakkiSelectOptionValue>(props: {
	title?: ReactNode;
	text?: ReactNode;
	items: readonly PakkiSelectItem<T>[];
	default?: T | null;
}): Promise<PakkiDialogReturnType<T>> {
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiDialog, {
			title: props.title,
			text: props.text,
			select: {
				items: props.items as readonly PakkiSelectItem<PakkiSelectOptionValue>[],
				default: props.default ?? null,
			},
			onDone: (res) => resolve(res as PakkiDialogReturnType<T>),
			onClosed: dispose,
		}));
	});
}

export function pakkiWaiting(options?: { text?: string }): (doneOptions?: { success?: boolean }) => void {
	const releaseInert = acquirePakkiWaitingInert();
	let isSuccess = false;
	let showing = true;
	let closed = false;
	let shownCommitted = false;
	let disposed = false;
	let successTimer: number | null = null;
	let handleRef: { dispose: () => void; update: (nextRender: (dispose: () => void) => ReactNode) => void } | null = null;

	const cleanup = () => {
		if (disposed) return;
		disposed = true;
		if (successTimer != null) {
			window.clearTimeout(successTimer);
			successTimer = null;
		}
		releaseInert();
		handleRef?.dispose();
	};

	const renderWaiting = (_dispose: () => void) => h(PakkiWaitingDialog, {
		success: isSuccess,
		showing,
		text: options?.text ?? null,
		onOpening: () => {
			shownCommitted = true;
		},
		onClosed: cleanup,
	});

	handleRef = mountPakkiOverlay(renderWaiting);

	return (doneOptions?: { success?: boolean }) => {
		if (closed) return;
		closed = true;
		if (doneOptions?.success) {
			isSuccess = true;
			handleRef?.update(renderWaiting);
			successTimer = window.setTimeout(() => {
				successTimer = null;
				if (shownCommitted) {
					showing = false;
					handleRef?.update(renderWaiting);
				} else {
					cleanup();
				}
			}, 1000);
		} else if (shownCommitted) {
			showing = false;
			handleRef?.update(renderWaiting);
		} else {
			cleanup();
		}
	};
}

export function pakkiSuccess(): Promise<void> {
	return new Promise((resolve) => {
		let showing = true;
		let shownCommitted = false;
		let disposed = false;
		let handleRef: { dispose: () => void; update: (nextRender: (dispose: () => void) => ReactNode) => void } | null = null;
		const cleanup = () => {
			if (disposed) return;
			disposed = true;
			handleRef?.dispose();
			resolve();
		};
		const renderSuccess = (_dispose: () => void) => h(PakkiWaitingDialog, {
			success: true,
			showing,
			onOpening: () => {
				shownCommitted = true;
			},
			onDone: () => resolve(),
			onClosed: cleanup,
		});
		handleRef = mountPakkiOverlay(renderSuccess);
		window.setTimeout(() => {
			if (shownCommitted) {
				showing = false;
				handleRef?.update(renderSuccess);
			} else {
				cleanup();
			}
		}, 1000);
	});
}

export function pakkiPopupMenu(
	items: readonly PakkiMenuItemInput[],
	anchorElement?: HTMLElement | null,
	options?: {
		align?: string;
		width?: number;
		debugDisablePredictionCone?: boolean;
		debugShowPredictionCone?: boolean;
		onClosing?: () => void;
		onClosed?: () => void;
	},
): Promise<void> {
	const returnFocusTo = anchorElement ?? (
		typeof window !== 'undefined' && window.document.activeElement instanceof HTMLElement
			? window.document.activeElement
			: null
	);
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiPopupMenu, {
			items,
			anchorElement: anchorElement ?? null,
			returnFocusTo,
			align: options?.align,
			width: options?.width,
			debugDisablePredictionCone: options?.debugDisablePredictionCone,
			debugShowPredictionCone: options?.debugShowPredictionCone,
			onClosing: options?.onClosing,
			onClosed: () => {
				resolve();
				dispose();
				options?.onClosed?.();
			},
		}));
	});
}

export function pakkiContextMenu(
	items: readonly PakkiMenuItemInput[],
	ev: { pageX: number; pageY: number },
): Promise<void> {
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiContextMenu, {
			items,
			x: ev.pageX,
			y: ev.pageY,
			onClosed: () => {
				resolve();
				dispose();
			},
		}));
	});
}

export function pakkiToast(message: string, durationMs = 4000): void {
	mountPakkiOverlay((dispose) => h(PakkiToast, {
		message,
		durationMs,
		onClosed: dispose,
	}));
}

const MEDIA_LIGHTBOX_OVERLAY_ID = 'media-lightbox';
const loadMediaLightbox = () => import('./PakkiMediaLightbox.js').then((m) => m.PakkiMediaLightbox);

export function warmupPakkiMediaLightbox(): Promise<unknown> {
	return loadLazyPakkiOverlay(MEDIA_LIGHTBOX_OVERLAY_ID, loadMediaLightbox).catch(() => {});
}

export function pakkiOpenLightbox(
	contents: readonly PakkiLightboxContent[],
	options?: Omit<PakkiMediaLightboxProps, 'contents' | 'onClosed' | 'onConfirmSensitiveReveal'> & {
		confirmSensitiveReveal?: boolean;
		onClosed?: () => void;
	},
): void {
	markActionInteraction('lightbox');
	const loadPromise = loadLazyPakkiOverlay(MEDIA_LIGHTBOX_OVERLAY_ID, loadMediaLightbox);
	void loadPromise.catch(() => {});
	mountPakkiOverlay((dispose) => renderLazyPakkiOverlay(
		MEDIA_LIGHTBOX_OVERLAY_ID,
		() => loadPromise,
		{
			...options,
			contents,
			onConfirmSensitiveReveal: options?.confirmSensitiveReveal
				? async () => {
					const res = await pakkiConfirm({
						type: 'warning',
						text: pakkiI18n.ts.sensitiveMediaRevealConfirm,
					});
					return !res.canceled;
				}
				: undefined,
			onClosed: () => {
				dispose();
				options?.onClosed?.();
			},
		},
		(err) => {
			void pakkiAlert({
				type: 'error',
				text: formatUnknownError(err),
			});
			dispose();
			options?.onClosed?.();
		},
	));
}

export type PakkiApiDialogCustomErrors = Record<string, { title?: string; text: string }>;

type PakkiApiErrorLike = {
	id?: string;
	code?: string;
	message?: string;
	info?: unknown;
};

function formatUnknownError(err: unknown): string {
	if (err instanceof Error) return err.message;
	if (err && typeof err === 'object') {
		const obj = err as PakkiApiErrorLike;
		const parts = [obj.message, obj.code, obj.id].filter((part): part is string => typeof part === 'string' && part.length > 0);
		if (parts.length > 0) return parts.join('\n');
	}
	return String(err ?? pakkiI18n.ts.somethingHappened);
}

export function pakkiPromiseDialog<T>(
	promise: Promise<T>,
	text?: string,
	onSuccess?: (res: T) => void,
	onFailure?: (err: unknown) => void,
): Promise<T> {
	let showing = true;
	let isSuccess = false;
	let shownCommitted = false;
	let disposed = false;
	let handleRef: { dispose: () => void; update: (nextRender: (dispose: () => void) => ReactNode) => void } | null = null;
	const renderDialog = (dispose: () => void) => h(PakkiWaitingDialog, {
		success: isSuccess,
		showing,
		text: text ?? null,
		onOpening: () => {
			shownCommitted = true;
		},
		onClosed: () => {
			if (!disposed) {
				disposed = true;
				dispose();
			}
		},
	});
	const handle = mountPakkiOverlay(renderDialog);
	handleRef = handle;

	const closeDialog = () => {
		if (disposed) return;
		if (shownCommitted) {
			showing = false;
			handleRef?.update(renderDialog);
		} else {
			disposed = true;
			handleRef?.dispose();
		}
	};

	promise.then((res) => {
		if (onSuccess) {
			closeDialog();
			onSuccess(res);
		} else {
			isSuccess = true;
			handle.update(renderDialog);
			if (typeof window !== 'undefined') {
				window.setTimeout(() => {
					closeDialog();
				}, 1000);
			} else {
				closeDialog();
			}
		}
	}).catch((err) => {
		closeDialog();
		if (onFailure) {
			onFailure(err);
		} else {
			void pakkiAlert({
				type: 'error',
				text: formatUnknownError(err),
			});
		}
	});

	return promise;
}

export function pakkiApiWithDialog<T = unknown>(
	endpoint: string,
	params?: Record<string, unknown>,
	customErrors?: PakkiApiDialogCustomErrors,
): Promise<T> {
	const promise = pakkiApi<T>(endpoint, params);
	void pakkiPromiseDialog(promise, undefined, undefined, err => showPakkiApiError(endpoint, err, customErrors));
	return promise;
}

export async function showPakkiApiError(endpoint: string, rawErr: unknown, customErrors?: PakkiApiDialogCustomErrors): Promise<void> {
	const err = (rawErr && typeof rawErr === 'object' ? rawErr : {}) as PakkiApiErrorLike;
	const message = typeof err.message === 'string' ? err.message : pakkiI18n.ts.somethingHappened;
	const id = typeof err.id === 'string' ? err.id : '';
	const code = typeof err.code === 'string' ? err.code : '';
	let title: string | undefined;
	let text = id ? `${message}\n${id}` : message;

	if (code === 'INTERNAL_ERROR') {
		title = pakkiI18n.ts.internalServerError;
		text = pakkiI18n.ts.internalServerErrorDescription;
		const date = new Date().toISOString();
		const { result } = await pakkiActions({
			type: 'error',
			title,
			text,
			actions: [
				{ value: 'ok', text: pakkiI18n.ts.gotIt, primary: true },
				{ value: 'copy', text: pakkiI18n.ts.copyErrorInfo },
			],
		});
		if (result === 'copy') {
			copyPakkiClipboardText(`Endpoint: ${endpoint}\nInfo: ${JSON.stringify(err.info)}\nDate: ${date}`);
		}
		return;
	}
	if (code === 'RATE_LIMIT_EXCEEDED') {
		title = pakkiI18n.ts.cannotPerformTemporary;
		text = pakkiI18n.ts.cannotPerformTemporaryDescription;
	} else if (code === 'INVALID_PARAM') {
		title = pakkiI18n.ts.invalidParamError;
		text = pakkiI18n.ts.invalidParamErrorDescription;
	} else if (code === 'ROLE_PERMISSION_DENIED') {
		title = pakkiI18n.ts.permissionDeniedError;
		text = pakkiI18n.ts.permissionDeniedErrorDescription;
	} else if (code.startsWith('TOO_MANY')) {
		title = pakkiI18n.ts.youCannotCreateAnymore;
		text = `${pakkiI18n.ts.error}: ${id}`;
	} else if (message.startsWith('Unexpected token')) {
		title = pakkiI18n.ts.gotInvalidResponseError;
		text = pakkiI18n.ts.gotInvalidResponseErrorDescription;
	} else if (customErrors && id && customErrors[id] != null) {
		title = customErrors[id].title;
		text = customErrors[id].text;
	}

	void pakkiAlert({
		type: 'error',
		title,
		text,
	});
}
