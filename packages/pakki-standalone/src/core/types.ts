/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export * from '@pakki/core/types.js';

export type PakkiThemeData = {
	id: string;
	name: string;
	author: string;
	desc?: string;
	base?: 'dark' | 'light';
	kind?: 'dark' | 'light';
	props: Record<string, string>;
	codeHighlighter?: {
		base: string;
		overrides?: Record<string, unknown>;
	};
};

export type PakkiCompiledTheme = Record<string, string>;
