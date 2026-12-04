/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare const _VERSION_: string;
declare const _LANGS_: [string, string][];
declare const _DEV_: boolean;

declare module '@pakki-icons' {}

declare module 'virtual:pakki-icons' {
	export type PakkiIconAstNode = readonly [tag: string, attrs: Record<string, string>];
	export type PakkiIconAstEntry = readonly [readonly PakkiIconAstNode[]] | readonly [readonly PakkiIconAstNode[], readonly PakkiIconAstNode[]];
	export const pakkiIcons: Record<string, PakkiIconAstEntry>;
}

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
