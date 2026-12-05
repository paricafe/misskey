/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare const _VERSION_: string;
declare const _LANGS_: [string, string][];
declare const _DEV_: boolean;

declare module '*.module.scss' {
	const classes: Record<string, string>;
	export default classes;
}

declare module '*.scss' {
	const css: string;
	export default css;
}

declare module '*.css' {
	const css: string;
	export default css;
}

declare module '@@/themes/*.json5' {
	import type { Theme } from '@@/js/theme.js';
	const theme: Theme;
	export default theme;
}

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
