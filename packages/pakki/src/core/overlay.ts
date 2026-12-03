/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { entities } from 'misskey-js';
import type { PakkiVisibility } from './preferences.js';

export type PakkiToastTone = 'info' | 'success' | 'error';

export type PakkiComposerLaunchOptions = {
	reply?: entities.Note | null;
	renote?: entities.Note | null;
	initialText?: string;
	initialCw?: string | null;
	initialVisibility?: PakkiVisibility;
	initialVisibleUsers?: entities.UserLite[];
	initialFiles?: entities.DriveFile[];
	initialPoll?: { choices: string[]; multiple: boolean; expiredAfter: number | null } | null;
	initialLocalOnly?: boolean;
	editingNote?: entities.Note | null;
	onSubmitted?: (note: entities.Note) => void;
};

export type PakkiMenuItem = {
	id: string;
	label: string;
	icon?: string;
	danger?: boolean;
	disabled?: boolean;
	onSelect: () => void;
};

export type PakkiLightboxMediaItem = {
	id: string;
	src: string;
	type: 'image' | 'video' | 'audio';
	alt?: string;
	width?: number;
	height?: number;
	sensitive?: boolean;
	blurhash?: string | null;
	sourceRect?: { top: number; left: number; width: number; height: number } | null;
};

export type PakkiOverlayDialog =
	| {
		id: string;
		kind: 'signin';
		onSignedIn?: () => void;
	}
	| {
		id: string;
		kind: 'confirm';
		title?: string;
		message: string;
		confirmLabel?: string;
		cancelLabel?: string;
		resolve: (confirmed: boolean) => void;
	}
	| {
		id: string;
		kind: 'prompt';
		title: string;
		message?: string;
		initialValue?: string;
		placeholder?: string;
		confirmLabel?: string;
		cancelLabel?: string;
		resolve: (value: string | null) => void;
	}
	| {
		id: string;
		kind: 'composer';
		options: PakkiComposerLaunchOptions;
	}
	| {
		id: string;
		kind: 'reaction-picker';
		onPick: (reaction: string) => void;
		title?: string;
	}
	| {
		id: string;
		kind: 'drive-picker';
		multiple?: boolean;
		initialSelected?: entities.DriveFile[];
		resolve: (files: entities.DriveFile[] | null) => void;
	}
	| {
		id: string;
		kind: 'dm-start';
		onStarted: (path: string) => void;
	}
	| {
		id: string;
		kind: 'menu';
		anchorRect: { top: number; left: number; width: number; height: number };
		items: readonly PakkiMenuItem[];
	}
	| {
		id: string;
		kind: 'lightbox';
		items: readonly PakkiLightboxMediaItem[];
		initialIndex: number;
	};

export type PakkiToastItem = {
	id: string;
	message: string;
	tone: PakkiToastTone;
};

export type PakkiOverlaySnapshot = {
	dialogs: readonly PakkiOverlayDialog[];
	toasts: readonly PakkiToastItem[];
};

export type PakkiOverlayStore = {
	subscribe: (listener: () => void) => () => void;
	getSnapshot: () => PakkiOverlaySnapshot;
	openSignInDialog: (onSignedIn?: () => void) => string;
	openComposer: (options?: PakkiComposerLaunchOptions) => string;
	openReactionPicker: (onPick: (reaction: string) => void, title?: string) => string;
	openDrivePicker: (opts?: { multiple?: boolean; initialSelected?: entities.DriveFile[] }) => Promise<entities.DriveFile[] | null>;
	openDmStartDialog: (onStarted: (path: string) => void) => string;
	openMenu: (anchor: HTMLElement | DOMRect | { top: number; left: number; width: number; height: number }, items: readonly PakkiMenuItem[]) => string;
	openLightbox: (items: readonly PakkiLightboxMediaItem[], initialIndex?: number) => string;
	confirm: (opts: { title?: string; message: string; confirmLabel?: string; cancelLabel?: string }) => Promise<boolean>;
	prompt: (opts: { title: string; message?: string; initialValue?: string; placeholder?: string; confirmLabel?: string; cancelLabel?: string }) => Promise<string | null>;
	dismissDialog: (id: string, confirmResult?: boolean | string | entities.DriveFile[] | null) => void;
	toast: (message: string, tone?: PakkiToastTone, durationMs?: number) => string;
	dismissToast: (id: string) => void;
	dismissAll: () => void;
	dispose: () => void;
};

export function createPakkiOverlayStore(): PakkiOverlayStore {
	const listeners = new Set<() => void>();
	const toastTimers = new Map<string, number>();
	let idCounter = 0;

	let snapshot: PakkiOverlaySnapshot = {
		dialogs: [],
		toasts: [],
	};

	const emit = (next: PakkiOverlaySnapshot) => {
		snapshot = next;
		for (const listener of listeners) {
			listener();
		}
	};

	const nextId = (prefix: string) => `${prefix}-${++idCounter}`;

	const settleDialogCancel = (dialog: PakkiOverlayDialog) => {
		if (dialog.kind === 'confirm') {
			dialog.resolve(false);
		} else if (dialog.kind === 'prompt') {
			dialog.resolve(null);
		} else if (dialog.kind === 'drive-picker') {
			dialog.resolve(null);
		}
	};

	const dismissToast = (id: string) => {
		const timer = toastTimers.get(id);
		if (timer != null && typeof window !== 'undefined') {
			window.clearTimeout(timer);
		}
		toastTimers.delete(id);
		if (!snapshot.toasts.some((t) => t.id === id)) return;
		emit({
			...snapshot,
			toasts: snapshot.toasts.filter((t) => t.id !== id),
		});
	};

	const dismissDialog = (id: string, result: boolean | string | entities.DriveFile[] | null = false) => {
		const target = snapshot.dialogs.find((d) => d.id === id);
		if (!target) return;
		if (target.kind === 'confirm') {
			target.resolve(Boolean(result));
		} else if (target.kind === 'prompt') {
			target.resolve(typeof result === 'string' ? result : null);
		} else if (target.kind === 'drive-picker') {
			target.resolve(Array.isArray(result) ? result : null);
		}
		emit({
			...snapshot,
			dialogs: snapshot.dialogs.filter((d) => d.id !== id),
		});
	};

	const pushDialog = (dialog: PakkiOverlayDialog): string => {
		emit({
			...snapshot,
			dialogs: [...snapshot.dialogs, dialog],
		});
		return dialog.id;
	};

	const openSignInDialog = (onSignedIn?: () => void): string => {
		const existing = snapshot.dialogs.find((d) => d.kind === 'signin');
		if (existing) return existing.id;
		return pushDialog({ id: nextId('dlg'), kind: 'signin', onSignedIn });
	};

	const confirm = (opts: {
		title?: string;
		message: string;
		confirmLabel?: string;
		cancelLabel?: string;
	}): Promise<boolean> => {
		return new Promise<boolean>((resolve) => {
			let settled = false;
			const safeResolve = (value: boolean) => {
				if (settled) return;
				settled = true;
				resolve(value);
			};
			pushDialog({
				id: nextId('cfm'),
				kind: 'confirm',
				title: opts.title,
				message: opts.message,
				confirmLabel: opts.confirmLabel,
				cancelLabel: opts.cancelLabel,
				resolve: safeResolve,
			});
		});
	};

	const prompt = (opts: {
		title: string;
		message?: string;
		initialValue?: string;
		placeholder?: string;
		confirmLabel?: string;
		cancelLabel?: string;
	}): Promise<string | null> => {
		return new Promise<string | null>((resolve) => {
			let settled = false;
			const safeResolve = (value: string | null) => {
				if (settled) return;
				settled = true;
				resolve(value);
			};
			pushDialog({
				id: nextId('prm'),
				kind: 'prompt',
				title: opts.title,
				message: opts.message,
				initialValue: opts.initialValue,
				placeholder: opts.placeholder,
				confirmLabel: opts.confirmLabel,
				cancelLabel: opts.cancelLabel,
				resolve: safeResolve,
			});
		});
	};

	const openDrivePicker = (opts?: { multiple?: boolean; initialSelected?: entities.DriveFile[] }): Promise<entities.DriveFile[] | null> => {
		return new Promise<entities.DriveFile[] | null>((resolve) => {
			let settled = false;
			const safeResolve = (files: entities.DriveFile[] | null) => {
				if (settled) return;
				settled = true;
				resolve(files);
			};
			pushDialog({
				id: nextId('drv'),
				kind: 'drive-picker',
				multiple: opts?.multiple,
				initialSelected: opts?.initialSelected,
				resolve: safeResolve,
			});
		});
	};

	const toast = (message: string, tone: PakkiToastTone = 'info', durationMs = 2800): string => {
		const id = nextId('tst');
		emit({
			...snapshot,
			toasts: [...snapshot.toasts, { id, message, tone }],
		});
		if (typeof window !== 'undefined' && durationMs > 0) {
			const timer = window.setTimeout(() => {
				dismissToast(id);
			}, durationMs);
			toastTimers.set(id, timer);
		}
		return id;
	};

	const dismissAll = () => {
		for (const d of snapshot.dialogs) {
			settleDialogCancel(d);
		}
		for (const timer of toastTimers.values()) {
			if (typeof window !== 'undefined') {
				window.clearTimeout(timer);
			}
		}
		toastTimers.clear();
		emit({ dialogs: [], toasts: [] });
	};

	return {
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot: () => snapshot,
		openSignInDialog,
		openComposer: (options = {}) => pushDialog({ id: nextId('cmp'), kind: 'composer', options }),
		openReactionPicker: (onPick, title) => pushDialog({ id: nextId('rct'), kind: 'reaction-picker', onPick, title }),
		openDrivePicker,
		openDmStartDialog: (onStarted) => pushDialog({ id: nextId('dms'), kind: 'dm-start', onStarted }),
		openMenu: (anchor, items) => {
			const rawRect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
			return pushDialog({
				id: nextId('mnu'),
				kind: 'menu',
				anchorRect: { top: rawRect.top, left: rawRect.left, width: rawRect.width, height: rawRect.height },
				items,
			});
		},
		openLightbox: (items, initialIndex = 0) => pushDialog({ id: nextId('lbx'), kind: 'lightbox', items, initialIndex }),
		confirm,
		prompt,
		dismissDialog,
		toast,
		dismissToast,
		dismissAll,
		dispose: () => {
			dismissAll();
			listeners.clear();
		},
	};
}
