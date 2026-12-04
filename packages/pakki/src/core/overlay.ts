/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useSyncExternalStore } from 'react';
import type * as Misskey from 'misskey-js';
import type { PakkiAttachedFile, PakkiOverlayState, PostFormProps } from '@/core/types.js';

export type ContextMenuItem =
	| { type: 'divider' }
	| { type: 'label'; text: string }
	| { type: 'switch'; text: string; icon?: string; checked: boolean; action: (next: boolean) => void | Promise<void> }
	| { type?: 'button'; text: string; icon?: string; danger?: boolean; action?: () => void | Promise<void>; children?: ContextMenuItem[] };

export type ToastItem = {
	id: string;
	text: string;
	type: 'success' | 'info' | 'error';
};

export type DialogEntry =
	| { kind: 'confirm' | 'alert'; title?: string; text: string; type?: 'info' | 'warning' | 'error'; resolve: (ok: boolean) => void }
	| { kind: 'prompt'; title?: string; text?: string; defaultValue?: string; resolve: (value: string | null) => void };

export type ActiveModalState = {
	postForm: { props: PostFormProps } | null;
	lightbox: { files: Misskey.entities.DriveFile[]; index: number } | null;
	reactionPicker: { anchorEl: HTMLElement | null; onChosen: (emoji: string) => void; mode?: 'reaction' | 'emoji' } | null;
	drivePicker: { multiple: boolean; resolve: (files: PakkiAttachedFile[]) => void } | null;
	userPicker: { resolve: (user: Misskey.entities.UserLite | null) => void } | null;
	contextMenu: { x: number; y: number; items: ContextMenuItem[] } | null;
	dialog: DialogEntry | null;
};

type OverlaySnapshot = {
	overlay: PakkiOverlayState;
	modals: ActiveModalState;
	toasts: ToastItem[];
};

const initialModals: ActiveModalState = {
	postForm: null,
	lightbox: null,
	reactionPicker: null,
	drivePicker: null,
	userPicker: null,
	contextMenu: null,
	dialog: null,
};

let state: OverlaySnapshot = {
	overlay: { kind: 'none' },
	modals: initialModals,
	toasts: [],
};

const dialogQueue: DialogEntry[] = [];
const listeners = new Set<() => void>();

function updateState(updater: (prev: OverlaySnapshot) => OverlaySnapshot): void {
	state = updater(state);
	for (const fn of listeners) fn();
}

export function subscribeOverlay(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function getOverlaySnapshot(): OverlaySnapshot {
	return state;
}

export function useOverlaySnapshot(): OverlaySnapshot {
	return useSyncExternalStore(subscribeOverlay, getOverlaySnapshot, getOverlaySnapshot);
}

export function setOverlayState(next: PakkiOverlayState): void {
	updateState((prev) => ({ ...prev, overlay: next }));
}

export function closeOverlay(): void {
	setOverlayState({ kind: 'none' });
}

export function openPostForm(props: PostFormProps = {}): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, postForm: { props } },
	}));
}

export function closePostForm(): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, postForm: null },
	}));
}

export function openLightbox(files: Misskey.entities.DriveFile[], index = 0): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, lightbox: { files, index } },
	}));
}

export function closeLightbox(): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, lightbox: null },
	}));
}

export function openReactionPicker(
	anchorEl: HTMLElement | null,
	onChosen: (emoji: string) => void,
	opts?: { mode?: 'reaction' | 'emoji' },
): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, reactionPicker: { anchorEl, onChosen, mode: opts?.mode ?? 'reaction' } },
	}));
}

export function closeReactionPicker(): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, reactionPicker: null },
	}));
}

export function openDrivePicker(multiple = true): Promise<PakkiAttachedFile[]> {
	return new Promise((resolve) => {
		if (state.modals.drivePicker) {
			state.modals.drivePicker.resolve([]);
		}
		updateState((prev) => ({
			...prev,
			modals: { ...prev.modals, drivePicker: { multiple, resolve } },
		}));
	});
}

export function resolveDrivePicker(files: PakkiAttachedFile[]): void {
	const cur = state.modals.drivePicker;
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, drivePicker: null },
	}));
	cur?.resolve(files);
}

export function openUserPicker(): Promise<Misskey.entities.UserLite | null> {
	return new Promise((resolve) => {
		if (state.modals.userPicker) {
			state.modals.userPicker.resolve(null);
		}
		updateState((prev) => ({
			...prev,
			modals: { ...prev.modals, userPicker: { resolve } },
		}));
	});
}

export function resolveUserPicker(user: Misskey.entities.UserLite | null): void {
	const cur = state.modals.userPicker;
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, userPicker: null },
	}));
	cur?.resolve(user);
}

export function openContextMenu(items: ContextMenuItem[], x: number, y: number): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, contextMenu: { x, y, items } },
	}));
}

export function closeContextMenu(): void {
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, contextMenu: null },
	}));
}

function enqueueDialog(entry: DialogEntry): void {
	if (state.modals.dialog == null) {
		updateState((prev) => ({
			...prev,
			modals: { ...prev.modals, dialog: entry },
		}));
	} else {
		dialogQueue.push(entry);
	}
}

export function confirmDialog(text: string, title?: string): Promise<boolean> {
	return new Promise((resolve) => {
		enqueueDialog({ kind: 'confirm', text, title, resolve });
	});
}

export function alertDialog(text: string, type: 'info' | 'warning' | 'error' = 'info', title?: string): Promise<void> {
	return new Promise((resolve) => {
		enqueueDialog({ kind: 'alert', text, type, title, resolve: () => resolve() });
	});
}

export function promptDialog(opts: { title?: string; text?: string; defaultValue?: string }): Promise<string | null> {
	return new Promise((resolve) => {
		enqueueDialog({ kind: 'prompt', title: opts.title, text: opts.text, defaultValue: opts.defaultValue, resolve });
	});
}

export function closeDialog(confirmedOrValue: boolean | string | null): void {
	const dlg = state.modals.dialog;
	const nextDialog = dialogQueue.shift() ?? null;
	updateState((prev) => ({
		...prev,
		modals: { ...prev.modals, dialog: nextDialog },
	}));
	if (!dlg) return;
	if (dlg.kind === 'prompt') {
		dlg.resolve(typeof confirmedOrValue === 'string' ? confirmedOrValue : null);
	} else {
		dlg.resolve(Boolean(confirmedOrValue));
	}
}

const toastTimers = new Map<string, number>();

export function dismissToast(id: string): void {
	const timer = toastTimers.get(id);
	if (timer != null) {
		window.clearTimeout(timer);
		toastTimers.delete(id);
	}
	updateState((prev) => ({
		...prev,
		toasts: prev.toasts.filter((t) => t.id !== id),
	}));
}

export function showToast(text: string, type: ToastItem['type'] = 'success'): void {
	const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
	updateState((prev) => {
		const trimmed = prev.toasts.length >= 4 ? prev.toasts.slice(-3) : prev.toasts;
		if (prev.toasts.length >= 4) {
			for (const dropped of prev.toasts.slice(0, prev.toasts.length - 3)) {
				const t = toastTimers.get(dropped.id);
				if (t != null) {
					window.clearTimeout(t);
					toastTimers.delete(dropped.id);
				}
			}
		}
		return {
			...prev,
			toasts: [...trimmed, { id, text, type }],
		};
	});
	const timer = window.setTimeout(() => dismissToast(id), 2800);
	toastTimers.set(id, timer);
}
