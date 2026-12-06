/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, useEffect, useState } from 'react';
import { pakkiApi } from '../core/api-client.js';
import { copyPakkiClipboardText, pakkiI18n } from '../core/runtime.js';
import { h } from '../shell/h.js';
import { PakkiDialog, PakkiWaitingDialog } from './PakkiDialog.js';
import { PakkiMediaLightbox } from './PakkiMediaLightbox.js';
import { PakkiContextMenu, PakkiPopupMenu } from './PakkiPopupMenu.js';
import { PakkiToast } from './PakkiToast.js';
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
let waitingInertCount = 0;
let waitingInertTarget: HTMLElement | null = null;
const listeners = new Set<(items: OverlayEntry[]) => void>();

function acquirePakkiWaitingInert(): () => void {
	if (typeof window === 'undefined' || !window.document) {
		return () => {};
	}
	if (waitingInertCount === 0) {
		const target = window.document.getElementById('misskey_app') ?? window.document.body;
		if (target) {
			waitingInertTarget = target;
			target.setAttribute('inert', 'true');
		}
	}
	waitingInertCount += 1;
	let released = false;
	return () => {
		if (released) return;
		released = true;
		waitingInertCount = Math.max(0, waitingInertCount - 1);
		if (waitingInertCount === 0 && waitingInertTarget) {
			waitingInertTarget.removeAttribute('inert');
			waitingInertTarget = null;
		}
	};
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
	waitingInertCount = 0;
	waitingInertTarget?.removeAttribute('inert');
	waitingInertTarget = null;
	if (typeof window !== 'undefined' && window.document) {
		window.document.body?.removeAttribute('inert');
		window.document.getElementById('misskey_app')?.removeAttribute('inert');
	}
	notify();
}

export function PakkiOverlayHost() {
	const [entries, setEntries] = useState<OverlayEntry[]>(() => activeOverlays.slice());

	useEffect(() => {
		const listener = (next: OverlayEntry[]) => setEntries(next);
		listeners.add(listener);
		setEntries(activeOverlays.slice());
		return () => {
			listeners.delete(listener);
		};
	}, []);

	return h(Fragment, null, entries.map((entry) => h(Fragment, { key: entry.id }, entry.render())));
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
	let successTimer: number | null = null;

	const renderWaiting = (dispose: () => void) => h(PakkiWaitingDialog, {
		success: isSuccess,
		showing,
		text: options?.text ?? null,
		onClosed: () => {
			if (successTimer != null) {
				window.clearTimeout(successTimer);
				successTimer = null;
			}
			releaseInert();
			dispose();
		},
	});

	const handle = mountPakkiOverlay(renderWaiting);

	return (doneOptions?: { success?: boolean }) => {
		if (closed) return;
		closed = true;
		if (doneOptions?.success) {
			isSuccess = true;
			handle.update(renderWaiting);
			successTimer = window.setTimeout(() => {
				successTimer = null;
				showing = false;
				handle.update(renderWaiting);
			}, 1000);
		} else {
			showing = false;
			handle.update(renderWaiting);
		}
	};
}

export function pakkiSuccess(): Promise<void> {
	return new Promise((resolve) => {
		let showing = true;
		const renderSuccess = (dispose: () => void) => h(PakkiWaitingDialog, {
			success: true,
			showing,
			onDone: () => resolve(),
			onClosed: dispose,
		});
		const handle = mountPakkiOverlay(renderSuccess);
		window.setTimeout(() => {
			showing = false;
			handle.update(renderSuccess);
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

export function pakkiOpenLightbox(
	contents: readonly PakkiLightboxContent[],
	options?: Omit<PakkiMediaLightboxProps, 'contents' | 'onClosed' | 'onConfirmSensitiveReveal'> & {
		confirmSensitiveReveal?: boolean;
		onClosed?: () => void;
	},
): void {
	mountPakkiOverlay((dispose) => h(PakkiMediaLightbox, {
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
	}));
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
	const renderDialog = (dispose: () => void) => h(PakkiWaitingDialog, {
		success: isSuccess,
		showing,
		text: text ?? null,
		onClosed: dispose,
	});
	const handle = mountPakkiOverlay(renderDialog);

	promise.then((res) => {
		if (onSuccess) {
			showing = false;
			handle.update(renderDialog);
			onSuccess(res);
		} else {
			isSuccess = true;
			handle.update(renderDialog);
			if (typeof window !== 'undefined') {
				window.setTimeout(() => {
					showing = false;
					handle.update(renderDialog);
				}, 1000);
			} else {
				showing = false;
				handle.update(renderDialog);
			}
		}
	}).catch((err) => {
		showing = false;
		handle.update(renderDialog);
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
	void pakkiPromiseDialog(
		promise,
		undefined,
		undefined,
		async (rawErr) => {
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
		},
	);
	return promise;
}
