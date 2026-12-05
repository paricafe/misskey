/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	createContext,
	createElement,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useSyncExternalStore,
} from 'react';
import type { DragEvent as ReactDragEvent, ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiToast } from '../overlays/PakkiOverlayHost.js';
import type { PakkiDriveContextValue } from './drive-types.js';

const PakkiDriveContext = createContext<PakkiDriveContextValue | null>(null);

let runtimeSnapshot: PakkiDriveContextValue = {};
const runtimeListeners = new Set<() => void>();

function notifyRuntime(): void {
	for (const listener of runtimeListeners) {
		listener();
	}
}

export function getPakkiDriveRuntime(): PakkiDriveContextValue {
	return runtimeSnapshot;
}

export function setPakkiDriveRuntime(
	next: Partial<PakkiDriveContextValue>,
	options?: { replace?: boolean },
): void {
	if (options?.replace) {
		runtimeSnapshot = { ...next };
	} else {
		runtimeSnapshot = { ...runtimeSnapshot, ...next };
	}
	notifyRuntime();
}

export function subscribePakkiDriveRuntime(listener: () => void): () => void {
	runtimeListeners.add(listener);
	return () => {
		runtimeListeners.delete(listener);
	};
}

export function resetPakkiDriveRuntimeForTest(): void {
	runtimeSnapshot = {};
	notifyRuntime();
}

export function PakkiDriveProvider({
	value,
	children,
}: {
	value: PakkiDriveContextValue;
	children?: ReactNode;
}) {
	return createElement(PakkiDriveContext.Provider, { value }, children);
}

export function usePakkiDriveContext(): PakkiDriveContextValue {
	const ctx = useContext(PakkiDriveContext);
	if (!ctx) {
		throw new Error('usePakkiDriveContext must be used inside PakkiDriveProvider');
	}
	return ctx;
}

export function useOptionalPakkiDriveContext(): PakkiDriveContextValue | null {
	return useContext(PakkiDriveContext);
}

export function useResolvedPakkiDriveContext(): PakkiDriveContextValue {
	const runtime = useSyncExternalStore(
		subscribePakkiDriveRuntime,
		getPakkiDriveRuntime,
		getPakkiDriveRuntime,
	);
	const contextValue = useContext(PakkiDriveContext);

	return useMemo(() => {
		if (!contextValue) return runtime;
		const merged: PakkiDriveContextValue = { ...runtime };
		for (const [k, v] of Object.entries(contextValue) as Array<[keyof PakkiDriveContextValue, unknown]>) {
			if (v !== undefined) {
				(merged as Record<string, unknown>)[k] = v;
			}
		}
		return merged;
	}, [contextValue, runtime]);
}

export type PakkiDriveEventMap = {
	driveFileCreated: Misskey.entities.DriveFile;
	driveFilesUpdated: Misskey.entities.DriveFile[];
	driveFilesDeleted: Misskey.entities.DriveFile[];
	driveFolderCreated: Misskey.entities.DriveFolder;
	driveFoldersUpdated: Misskey.entities.DriveFolder[];
	driveFoldersDeleted: Misskey.entities.DriveFolder[];
	uploadFolderChanged: string | null;
};

type DriveEventListener<K extends keyof PakkiDriveEventMap> = (payload: PakkiDriveEventMap[K]) => void;

const driveEventListeners = new Map<keyof PakkiDriveEventMap, Set<DriveEventListener<never>>>();

export function emitPakkiDriveEvent<K extends keyof PakkiDriveEventMap>(
	event: K,
	payload: PakkiDriveEventMap[K],
): void {
	const listeners = driveEventListeners.get(event);
	if (!listeners) return;
	for (const listener of [...listeners]) {
		(listener as DriveEventListener<K>)(payload);
	}
}

export function subscribePakkiDriveEvent<K extends keyof PakkiDriveEventMap>(
	event: K,
	listener: DriveEventListener<K>,
): () => void {
	let listeners = driveEventListeners.get(event);
	if (!listeners) {
		listeners = new Set();
		driveEventListeners.set(event, listeners);
	}
	listeners.add(listener as DriveEventListener<never>);
	return () => {
		listeners?.delete(listener as DriveEventListener<never>);
	};
}

export function usePakkiDriveEvent<K extends keyof PakkiDriveEventMap>(
	event: K,
	handler: DriveEventListener<K>,
): void {
	const handlerRef = useRef(handler);
	handlerRef.current = handler;

	useEffect(() => {
		return subscribePakkiDriveEvent(event, (payload) => {
			handlerRef.current(payload);
		});
	}, [event]);
}

export function resetPakkiDriveEventsForTest(): void {
	driveEventListeners.clear();
}

const TIME2000 = 946684800000;
let idCounter = Math.floor(Math.random() * 10000);

export function genPakkiDriveId(): string {
	idCounter++;
	const time = Math.max(0, Date.now() - TIME2000);
	const timeStr = time.toString(36).padStart(8, '0');
	const noiseStr = idCounter.toString(36).padStart(2, '0').slice(-2);
	return timeStr + noiseStr;
}

export function copyPakkiDriveToClipboard(text: string | null | undefined): void {
	if (!text) return;
	if (typeof window !== 'undefined' && window.navigator?.clipboard?.writeText) {
		void window.navigator.clipboard.writeText(text).catch(() => {});
	}
	pakkiToast(pakkiI18n.ts.copiedToClipboard);
}

function readErrorField(err: unknown, key: 'code' | 'id' | 'message'): string | null {
	if (err == null || typeof err !== 'object') return null;
	const rec = err as Record<string, unknown>;
	if (typeof rec[key] === 'string') return rec[key];
	if (rec.info != null && typeof rec.info === 'object') {
		const nested = (rec.info as Record<string, unknown>)[key];
		if (typeof nested === 'string') return nested;
	}
	return null;
}

export function isPakkiCircularReferenceError(err: unknown): boolean {
	const code = readErrorField(err, 'code');
	const id = readErrorField(err, 'id');
	const message = readErrorField(err, 'message');
	return (
		code === 'RECURSIVE_NESTING'
		|| id === 'dbeb024837894013aed44279f9199740'
		|| (message != null && message.includes('RECURSIVE_NESTING'))
	);
}

export function isPakkiFolderNotEmptyError(err: unknown): boolean {
	const code = readErrorField(err, 'code');
	const id = readErrorField(err, 'id');
	return (
		id === 'b0fc8a17-963c-405d-bfbc-859a487295e1'
		|| code === 'HAS_CHILD_FILES_OR_FOLDERS'
	);
}

export type PakkiDriveDragDataMap = {
	driveFiles: Misskey.entities.DriveFile[];
	driveFolders: Misskey.entities.DriveFolder[];
};

export function setPakkiDragData<T extends keyof PakkiDriveDragDataMap>(
	event: DragEvent | ReactDragEvent<HTMLElement>,
	type: T,
	data: PakkiDriveDragDataMap[T],
): void {
	if (event.dataTransfer == null) return;
	event.dataTransfer.setData(`misskey/${type}`.toLowerCase(), JSON.stringify(data));
}

export function getPakkiDragData<T extends keyof PakkiDriveDragDataMap>(
	event: DragEvent | ReactDragEvent<HTMLElement>,
	type: T,
): PakkiDriveDragDataMap[T] | null {
	if (event.dataTransfer == null) return null;
	const data = event.dataTransfer.getData(`misskey/${type}`.toLowerCase());
	if (data == null || data === '') return null;
	try {
		return JSON.parse(data) as PakkiDriveDragDataMap[T];
	} catch {
		return null;
	}
}

export function checkPakkiDragDataType(
	event: DragEvent | ReactDragEvent<HTMLElement>,
	types: ReadonlyArray<keyof PakkiDriveDragDataMap>,
): boolean {
	if (event.dataTransfer == null) return false;
	const dataTypes = Array.from(event.dataTransfer.types ?? []);
	if (dataTypes.length === 0) return false;
	return types.some((type) => {
		const target = `misskey/${type}`.toLowerCase();
		return dataTypes.some((dt) => dt.toLowerCase() === target);
	});
}

export function isFileDragEvent(event: DragEvent | ReactDragEvent<HTMLElement>): boolean {
	const dt = event.dataTransfer;
	if (!dt) return false;
	if (dt.items?.[0]?.kind === 'file') return true;
	if ((dt.files?.length ?? 0) > 0) return true;
	return Array.from(dt.types ?? []).some((t) => t === 'Files');
}

export function resolveDropEffectForDrag(event: DragEvent | ReactDragEvent<HTMLElement>): DataTransfer['dropEffect'] {
	const dt = event.dataTransfer;
	if (!dt) return 'none';
	switch (dt.effectAllowed) {
		case 'all':
		case 'uninitialized':
		case 'copy':
		case 'copyLink':
		case 'copyMove':
			return 'copy';
		case 'linkMove':
		case 'move':
			return 'move';
		default:
			return 'none';
	}
}
