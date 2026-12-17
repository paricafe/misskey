/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createElement, lazy } from 'react';
import { retryDynamicImport } from '@@/js/network.js';
import type { ComponentProps, ComponentType } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyReactComponent = ComponentType<any>;

export function lazyNamedExport<M extends Record<string, unknown>, K extends keyof M>(
	loader: () => Promise<M>,
	exportName: K,
): ComponentType<ComponentProps<Extract<M[K], AnyReactComponent>>> {
	type TargetComponent = Extract<M[K], AnyReactComponent>;
	let failed = false;
	const createLazyInstance = () => lazy(async () => {
		try {
			const mod = await retryDynamicImport(loader);
			return { default: mod[exportName] as TargetComponent };
		} catch (err) {
			failed = true;
			throw err;
		}
	});
	let currentLazy = createLazyInstance();

	function ResilientLazyRoute(props: ComponentProps<TargetComponent>) {
		if (failed) {
			// Allow the rejected React.lazy instance to throw synchronously to PakkiErrorBoundary first,
			// then rotate to a fresh instance after commit so clicking Retry or re-navigating re-runs loader().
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

	return ResilientLazyRoute;
}
