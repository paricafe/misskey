/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement, useEffect, useRef, useState } from 'react';
import { retryDynamicImport } from '@@/js/network.js';
import type { ComponentType, ReactElement } from 'react';
import { pakkiWaiting, registerOverlayClearListenerForTest } from './PakkiOverlayHost.js';

const LAZY_OVERLAY_LOADING_DELAY_MS = 150;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const loadedOverlays = new Map<string, ComponentType<any>>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const loadingOverlays = new Map<string, Promise<ComponentType<any>>>();
const inFlightOverlayKeys = new Map<string, symbol>();

let clearListenerRegistered = false;

function ensureClearListenerRegistered(): void {
	if (clearListenerRegistered) return;
	clearListenerRegistered = true;
	registerOverlayClearListenerForTest(resetLazyPakkiOverlaysForTest);
}

export function resetLazyPakkiOverlaysForTest(): void {
	loadingOverlays.clear();
	inFlightOverlayKeys.clear();
}

export function registerLazyPakkiOverlay<P>(id: string, component: ComponentType<P>): void {
	loadedOverlays.set(id, component);
}

export function isLazyPakkiOverlayLoading(id: string): boolean {
	return loadingOverlays.has(id);
}

export function runLazyPakkiOverlayExclusive<T>(
	key: string,
	runner: () => Promise<T>,
	busyFallback: T,
): Promise<T>;
export function runLazyPakkiOverlayExclusive(
	key: string,
	runner: () => Promise<void>,
): Promise<void>;
export function runLazyPakkiOverlayExclusive<T>(
	key: string,
	runner: () => Promise<T>,
	busyFallback?: T,
): Promise<T> {
	ensureClearListenerRegistered();
	if (inFlightOverlayKeys.has(key)) {
		return Promise.resolve(busyFallback as T);
	}
	const token = Symbol(key);
	inFlightOverlayKeys.set(key, token);
	let promise: Promise<T>;
	try {
		promise = Promise.resolve(runner());
	} catch (err) {
		if (inFlightOverlayKeys.get(key) === token) {
			inFlightOverlayKeys.delete(key);
		}
		return Promise.reject(err);
	}
	return promise.finally(() => {
		if (inFlightOverlayKeys.get(key) === token) {
			inFlightOverlayKeys.delete(key);
		}
	});
}

export async function withLazyPakkiLoadingFeedback<T>(
	loader: () => Promise<T>,
	delayMs = LAZY_OVERLAY_LOADING_DELAY_MS,
): Promise<T> {
	const waitingRef: { close: (() => void) | null } = { close: null };
	let timer: number | null = null;
	let settled = false;
	if (typeof window !== 'undefined' && delayMs >= 0) {
		timer = window.setTimeout(() => {
			timer = null;
			if (!settled) {
				waitingRef.close = pakkiWaiting();
			}
		}, delayMs);
	}
	try {
		return await loader();
	} finally {
		settled = true;
		if (timer != null && typeof window !== 'undefined') {
			window.clearTimeout(timer);
			timer = null;
		}
		waitingRef.close?.();
		waitingRef.close = null;
	}
}

export function loadLazyPakkiOverlay<P extends object>(
	id: string,
	loader: () => Promise<ComponentType<P>>,
): Promise<ComponentType<P>> {
	ensureClearListenerRegistered();
	const loaded = loadedOverlays.get(id) as ComponentType<P> | undefined;
	if (loaded) return Promise.resolve(loaded);
	const inflight = loadingOverlays.get(id) as Promise<ComponentType<P>> | undefined;
	if (inflight) return inflight;
	let promise: Promise<ComponentType<P>>;
	try {
		promise = retryDynamicImport(() => Promise.resolve(loader()));
	} catch (err) {
		return Promise.reject(err);
	}
	const tracked = promise.then((component) => {
		loadedOverlays.set(id, component);
		return component;
	}).finally(() => {
		if (loadingOverlays.get(id) === tracked) {
			loadingOverlays.delete(id);
		}
	});
	loadingOverlays.set(id, tracked);
	return tracked;
}

export function renderLazyPakkiOverlay<P extends object>(
	id: string,
	loader: () => Promise<ComponentType<P>>,
	props: P,
	onLoadError?: (err: unknown) => void,
): ReactElement {
	return createElement(LazyPakkiOverlayHost<P>, { id, loader, componentProps: props, onLoadError });
}

function LazyPakkiOverlayHost<P extends object>({
	id,
	loader,
	componentProps,
	onLoadError,
}: {
	id: string;
	loader: () => Promise<ComponentType<P>>;
	componentProps: P;
	onLoadError?: (err: unknown) => void;
}) {
	const [Comp, setComp] = useState<ComponentType<P> | null>(
		() => (loadedOverlays.get(id) as ComponentType<P> | undefined) ?? null,
	);
	const loaderRef = useRef(loader);
	loaderRef.current = loader;
	const propsRef = useRef(componentProps);
	propsRef.current = componentProps;
	const onLoadErrorRef = useRef(onLoadError);
	onLoadErrorRef.current = onLoadError;

	useEffect(() => {
		if (Comp) return;
		let active = true;
		const waitingRef: { close: (() => void) | null } = { close: null };
		let waitingTimer: number | null = typeof window !== 'undefined'
			? window.setTimeout(() => {
				waitingTimer = null;
				if (active) {
					waitingRef.close = pakkiWaiting();
				}
			}, LAZY_OVERLAY_LOADING_DELAY_MS)
			: null;

		const dismissWaiting = () => {
			if (waitingTimer != null && typeof window !== 'undefined') {
				window.clearTimeout(waitingTimer);
				waitingTimer = null;
			}
			waitingRef.close?.();
			waitingRef.close = null;
		};

		void loadLazyPakkiOverlay(id, () => loaderRef.current()).then((loaded) => {
			dismissWaiting();
			if (active) setComp(() => loaded);
		}, (err: unknown) => {
			dismissWaiting();
			if (!active) return;
			if (onLoadErrorRef.current) {
				onLoadErrorRef.current(err);
				return;
			}
			if ('onClosed' in propsRef.current && typeof propsRef.current.onClosed === 'function') {
				(propsRef.current.onClosed as () => void)();
			}
			console.error(err);
		});
		return () => {
			active = false;
			dismissWaiting();
		};
	}, [Comp, id]);

	return Comp ? createElement(Comp, componentProps) : null;
}
