/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare module 'react-dom' {
	export function createPortal(
		children: import('react').ReactNode,
		container: Element | DocumentFragment,
		key?: null | string,
	): import('react').ReactPortal;
	export function flushSync<R>(fn: () => R): R;
}

declare module 'react-dom/client' {
	export type Root = {
		render(children: import('react').ReactNode): void;
		unmount(): void;
	};
	export function createRoot(container: Element | DocumentFragment): Root;
}
