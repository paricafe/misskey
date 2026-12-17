/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Children, createElement, isValidElement, lazy } from 'react';
import { retryDynamicImport } from '@@/js/network.js';
import type { ComponentProps, ComponentType, ReactNode } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyReactComponent = ComponentType<any>;

export type PreloadableLazyRouteComponent<P> = ComponentType<P> & {
	preload: () => Promise<unknown>;
};

export function lazyNamedExport<M extends Record<string, unknown>, K extends keyof M>(
	loader: () => Promise<M>,
	exportName: K,
): PreloadableLazyRouteComponent<ComponentProps<Extract<M[K], AnyReactComponent>>> {
	type TargetComponent = Extract<M[K], AnyReactComponent>;
	let failed = false;
	let inFlightModule: Promise<M> | null = null;

	const loadModule = (): Promise<M> => (
		inFlightModule ??= retryDynamicImport(loader).catch((err) => {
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
		}
		return createElement(currentLazy, props);
	}

	ResilientLazyRoute.displayName = `LazyRoute(${String(exportName)})`;
	ResilientLazyRoute.preload = (): Promise<unknown> => loadModule();

	return ResilientLazyRoute;
}

export function extractLazyRoutePreloaders(node: ReactNode): Array<() => Promise<unknown>> {
	const found: Array<() => Promise<unknown>> = [];
	const seen = new Set<() => Promise<unknown>>();

	const visit = (cur: ReactNode): void => {
		if (!cur || typeof cur !== 'object') return;
		if (Array.isArray(cur)) {
			for (const item of cur) visit(item);
			return;
		}
		if (!isValidElement(cur)) return;
		const compType = cur.type as unknown as { preload?: unknown } | null;
		if (compType && (typeof compType === 'function' || typeof compType === 'object') && typeof compType.preload === 'function') {
			const fn = compType.preload as () => Promise<unknown>;
			if (!seen.has(fn)) {
				seen.add(fn);
				found.push(fn);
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
