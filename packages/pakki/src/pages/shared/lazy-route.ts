/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyReactComponent = ComponentType<any>;

export function lazyNamedExport<M extends Record<string, unknown>, K extends keyof M>(
	loader: () => Promise<M>,
	exportName: K,
): LazyExoticComponent<Extract<M[K], AnyReactComponent>> {
	return lazy(async () => {
		const mod = await loader();
		return { default: mod[exportName] as Extract<M[K], AnyReactComponent> };
	});
}
