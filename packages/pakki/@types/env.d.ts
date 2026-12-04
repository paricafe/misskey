/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare const _VERSION_: string;
declare const _LANGS_: [string, string][];
declare const _DEV_: boolean;

declare module '@pakki-icons' {}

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
