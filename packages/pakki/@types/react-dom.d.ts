/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare module 'react-dom' {
	import type { Key, ReactNode, ReactPortal } from 'react';

	export function createPortal(
		children: ReactNode,
		container: Element | DocumentFragment,
		key?: Key | null,
	): ReactPortal;

	export function flushSync<R>(fn: () => R): R;
}

declare module 'react-dom/client' {
	import type { ReactNode } from 'react';

	export interface Root {
		render(children: ReactNode): void;
		unmount(): void;
	}

	export function createRoot(container: Element | DocumentFragment): Root;
}
