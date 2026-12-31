/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Children, createElement, isValidElement, lazy } from 'react';
import { retryDynamicImport } from '@@/js/network.js';
import type { ComponentProps, ComponentType, ReactNode } from 'react';
import type { PakkiReactRouteMatch } from '../../core/route-registry.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyReactComponent = ComponentType<any>;

export type PreloadableLazyRouteComponent<P> = ComponentType<P> & {
	preload: () => Promise<unknown>;
	isLoaded?: () => boolean;
};

export type LazyRouteDescriptor = {
	preload: () => Promise<unknown>;
	isLoaded: () => boolean;
};

export function lazyNamedExport<M extends Record<string, unknown>, K extends keyof M>(
	loader: () => Promise<M>,
	exportName: K,
): PreloadableLazyRouteComponent<ComponentProps<Extract<M[K], AnyReactComponent>>> {
	type TargetComponent = Extract<M[K], AnyReactComponent>;
	let failed = false;
	let loaded = false;
	let resolvedComponent: TargetComponent | null = null;
	let inFlightModule: Promise<M> | null = null;

	const loadModule = (): Promise<M> => (
		inFlightModule ??= retryDynamicImport(loader).then((mod) => {
			resolvedComponent = mod[exportName] as TargetComponent;
			loaded = true;
			return mod;
		}).catch((err) => {
			resolvedComponent = null;
			loaded = false;
			inFlightModule = null;
			throw err;
		})
	);

	const createLazyInstance = () => lazy(async () => {
		try {
			const mod = await loadModule();
			return { default: mod[exportName] as TargetComponent };
		} catch (err) {
			failed = true;
			throw err;
		}
	});
	let currentLazy = createLazyInstance();

	function ResilientLazyRoute(props: ComponentProps<TargetComponent>) {
		if (failed) {
			globalThis.setTimeout(() => {
				if (failed) {
					failed = false;
					currentLazy = createLazyInstance();
				}
			}, 0);
		} else if (resolvedComponent !== null) {
			return createElement(resolvedComponent, props);
		}
		return createElement(currentLazy, props);
	}

	ResilientLazyRoute.displayName = `LazyRoute(${String(exportName)})`;
	ResilientLazyRoute.preload = (): Promise<unknown> => loadModule();
	ResilientLazyRoute.isLoaded = (): boolean => loaded;

	return ResilientLazyRoute;
}

export function extractLazyRouteDescriptors(node: ReactNode): LazyRouteDescriptor[] {
	const found: LazyRouteDescriptor[] = [];
	const seen = new Set<() => Promise<unknown>>();

	const visit = (cur: ReactNode): void => {
		if (!cur || typeof cur !== 'object') return;
		if (Array.isArray(cur)) {
			for (const item of cur) visit(item);
			return;
		}
		if (!isValidElement(cur)) return;
		const compType = cur.type as unknown as { preload?: unknown; isLoaded?: unknown } | null;
		if (compType && (typeof compType === 'function' || typeof compType === 'object') && typeof compType.preload === 'function') {
			const fn = compType.preload as () => Promise<unknown>;
			if (!seen.has(fn)) {
				seen.add(fn);
				const isLoaded = typeof compType.isLoaded === 'function'
					? (compType.isLoaded as () => boolean)
					: () => false;
				found.push({ preload: fn, isLoaded });
			}
		}
		const props = cur.props as { children?: ReactNode } | null;
		if (props?.children != null) {
			Children.forEach(props.children, visit);
		}
	};

	visit(node);
	return found;
}

export function extractLazyRoutePreloaders(node: ReactNode): Array<() => Promise<unknown>> {
	return extractLazyRouteDescriptors(node).map((item) => item.preload);
}

const REACT_LAZY_SYMBOL = Symbol.for('react.lazy');

export function hasUnresolvedReactLazy(node: ReactNode): boolean {
	if (!node || typeof node !== 'object') return false;
	if (Array.isArray(node)) {
		return node.some(hasUnresolvedReactLazy);
	}
	if (!isValidElement(node)) return false;
	const compType = node.type as unknown as { $$typeof?: symbol; _payload?: { _status?: number } } | null;
	if (compType && typeof compType === 'object' && compType.$$typeof === REACT_LAZY_SYMBOL) {
		if (compType._payload?._status !== 1) return true;
	}
	const props = node.props as { children?: ReactNode } | null;
	if (props?.children != null) {
		let unresolved = false;
		Children.forEach(props.children, (child) => {
			if (!unresolved && hasUnresolvedReactLazy(child)) {
				unresolved = true;
			}
		});
		if (unresolved) return true;
	}
	return false;
}

export function isPakkiRouteReadySync(
	matched: PakkiReactRouteMatch | null,
	isPreloadSettled?: (fn: () => Promise<unknown>) => boolean,
): boolean {
	if (!matched) return true;
	if (matched.entry.sharedMotion) return true;
	if (matched.entry.preload && (!isPreloadSettled || !isPreloadSettled(matched.entry.preload))) {
		return false;
	}
	let rendered: ReactNode;
	try {
		rendered = matched.entry.render(matched.params, matched.context);
	} catch {
		return false;
	}
	if (hasUnresolvedReactLazy(rendered)) return false;
	const descriptors = extractLazyRouteDescriptors(rendered);
	return descriptors.every((descriptor) => descriptor.isLoaded());
}
