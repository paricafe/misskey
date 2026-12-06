/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compareVersions } from 'compare-versions';
import JSON5 from 'json5';
import tinycolor from 'tinycolor2';
import { utils as aiscriptUtils } from '@syuilo/aiscript';
import type { Interpreter } from '@syuilo/aiscript';
import type { Value } from '@syuilo/aiscript/interpreter/value.js';
import type * as Misskey from 'misskey-js';
import darkTheme from '@@/themes/_dark.json5';
import lightTheme from '@@/themes/_light.json5';
import { parseThemeCode } from '@@/js/theme-code.js';
import type { Theme } from '@@/js/theme.js';
import type {
	PakkiAiScriptPlaySession,
	PakkiAsUiComponent,
	PakkiAsUiRoot,
	PakkiScratchpadInspectorItem,
	PakkiScratchpadLog,
	PakkiScratchpadSession,
	PakkiThemeHostBridge,
	PakkiThemeJson,
} from '@pakki/core/types.js';
import { aiScriptReadline, createAiScriptEnv } from '@/aiscript/api.js';
import { registerAsUiLib } from '@/aiscript/ui.js';
import type { AsUiComponent, AsUiRoot } from '@/aiscript/ui.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';
import { getPluginHandlers, installPlugin, parsePluginMeta, waitPluginsReady } from '@/plugin.js';
import type { AiScriptPluginMeta } from '@/plugin.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { addTheme, installTheme, themeManager } from '@/theme.js';
import { claimAchievement } from '@/utility/achievements.js';
import { deepClone } from '@/utility/clone.js';
import { genId } from '@/utility/id.js';
import { unisonReload } from '@/utility/unison-reload.js';

function cloneAsUiNode(node: AsUiComponent, seen = new WeakSet<object>()): PakkiAsUiComponent {
	if (seen.has(node)) {
		return { id: node.id, type: 'text', text: '' };
	}
	seen.add(node);
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(node)) {
		if (k === 'children' && Array.isArray(v)) {
			out.children = v.map((child) => cloneAsUiNode(child as AsUiComponent, seen));
		} else if (k === 'buttons' && Array.isArray(v)) {
			out.buttons = v.map((btn) => ({ ...(btn as Record<string, unknown>) }));
		} else if (k === 'items' && Array.isArray(v)) {
			out.items = v.map((item) => ({ ...(item as Record<string, unknown>) }));
		} else if (k === 'form' && v && typeof v === 'object') {
			out.form = { ...(v as Record<string, unknown>) };
		} else {
			out[k] = v;
		}
	}
	return out as unknown as PakkiAsUiComponent;
}

function getIsLegacyAiScript(version: string | null): boolean {
	if (version == null) return true;
	try {
		return compareVersions(version, '1.0.0') < 0;
	} catch {
		return false;
	}
}

export async function runPageViewInterruptors(
	page: Misskey.entities.Page,
): Promise<Misskey.entities.Page> {
	await waitPluginsReady();
	const interruptors = getPluginHandlers('page_view_interruptor');
	if (interruptors.length === 0) return page;
	let result = deepClone(page);
	for (const interruptor of interruptors) {
		result = await interruptor.handler(result);
	}
	return result;
}

export function createAiScriptPlaySession(opts?: {
	onError?: (title: string, text: string) => void;
}): PakkiAiScriptPlaySession {
	let activeInterpreter: Interpreter | null = null;
	let currentRoot: AsUiRoot | null = null;
	let version = 0;
	let snapshot: { root: PakkiAsUiRoot | null; version: number } = { root: null, version: 0 };
	const listeners = new Set<() => void>();

	const emit = () => {
		version += 1;
		snapshot = {
			root: currentRoot ? cloneAsUiNode(currentRoot) as PakkiAsUiRoot : null,
			version,
		};
		for (const fn of listeners) fn();
	};

	const reportError = (title: string, err: unknown) => {
		const text = String(err);
		if (opts?.onError) {
			opts.onError(title, text);
		} else {
			void os.alert({ type: 'error', title, text });
		}
	};

	return {
		start: async (script, playOpts) => {
			if (activeInterpreter) {
				activeInterpreter.abort();
				activeInterpreter = null;
			}
			currentRoot = null;
			emit();

			const langVersion = aiscriptUtils.getLangVersion(script);
			const isLegacy = getIsLegacyAiScript(langVersion);
			const mod = (isLegacy
				? await import('@syuilo/aiscript-0-19-0')
				: await import('@syuilo/aiscript')) as unknown as typeof import('@syuilo/aiscript');

			const parser = new mod.Parser();
			// Play runs without $i token so untrusted scripts cannot call authenticated APIs as the user.
			const interpreter = new mod.Interpreter({
				...createAiScriptEnv({
					storageKey: 'flash:' + playOpts.flashId,
				}),
				...registerAsUiLib((_root) => {
					currentRoot = _root;
				}, new Map(), emit),
				THIS_ID: mod.values.STR(playOpts.flashId),
				THIS_URL: mod.values.STR(playOpts.flashUrl),
			}, {
				in: aiScriptReadline,
				out: () => {},
				err: (err) => {
					reportError('AiScript Error', err);
				},
				log: () => {},
			}) as unknown as Interpreter;

			activeInterpreter = interpreter;

			let ast;
			try {
				ast = parser.parse(script);
			} catch (err) {
				reportError('Syntax Error', err);
				return;
			}

			try {
				await interpreter.exec(ast);
			} catch (err) {
				reportError('AiScript Internal Error', err);
			}
		},
		abort: () => {
			if (activeInterpreter) {
				activeInterpreter.abort();
				activeInterpreter = null;
			}
			currentRoot = null;
			emit();
		},
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

function collectShownComponents(root: AsUiComponent | null): Set<AsUiComponent> {
	const result = new Set<AsUiComponent>();
	if (!root) return result;
	const walk = (c: AsUiComponent) => {
		if (result.has(c)) return;
		result.add(c);
		for (const child of c.children ?? []) {
			walk(child);
		}
	};
	walk(root);
	return result;
}

function stringifyUiProps(uiProps: AsUiComponent): string {
	return JSON.stringify(
		{
			...uiProps,
			type: undefined,
			id: undefined,
			children: uiProps.children?.map((child) => child.id),
		},
		(_k, v) => typeof v === 'function' ? '<function>' : v,
		2,
	);
}

export function runScratchpadSession(
	code: string,
	opts?: { onHelloWorld?: () => void },
): PakkiScratchpadSession {
	let aborted = false;
	let activeInterpreter: Interpreter | null = null;
	let currentRoot: AsUiRoot | null = null;
	const components = new Map<string, AsUiComponent>();
	let logs: PakkiScratchpadLog[] = [];
	let version = 0;
	const listeners = new Set<() => void>();

	let snapshot: {
		root: PakkiAsUiRoot | null;
		version: number;
		logs: readonly PakkiScratchpadLog[];
		inspectorItems: readonly PakkiScratchpadInspectorItem[];
	} = {
		root: null,
		version: 0,
		logs: [],
		inspectorItems: [],
	};

	const emit = () => {
		if (aborted) return;
		version += 1;
		const shown = collectShownComponents(currentRoot);
		const inspected = new Set<AsUiComponent>([...components.values(), ...shown]);
		const inspectorItems: PakkiScratchpadInspectorItem[] = [];
		for (const item of inspected) {
			inspectorItems.push({
				id: item.id,
				type: item.type,
				shown: shown.has(item),
				propsJson: stringifyUiProps(item),
			});
		}
		snapshot = {
			root: currentRoot ? cloneAsUiNode(currentRoot) as PakkiAsUiRoot : null,
			version,
			logs: logs.slice(),
			inspectorItems,
		};
		for (const fn of listeners) fn();
	};

	const pushLog = (type: PakkiScratchpadLog['type'], text: string) => {
		logs = [...logs, { id: genId(), type, text }];
		emit();
	};

	const processError = (title: string, err: unknown) => {
		const text = String(err);
		pushLog('error', text);
		void os.alert({ type: 'error', title, text });
	};

	void (async () => {
		const { Interpreter: AiInterpreter, Parser, utils } = await import('@syuilo/aiscript');
		if (aborted) return;
		const parser = new Parser();
		const interpreter = new AiInterpreter({
			...createAiScriptEnv({
				storageKey: 'widget',
				token: $i?.token,
			}),
			...registerAsUiLib((_root) => {
				currentRoot = _root;
			}, components, emit),
		}, {
			in: aiScriptReadline,
			out: (value) => {
				if (value.type === 'str' && value.value.toLowerCase().replace(',', '').includes('hello world')) {
					void claimAchievement('outputHelloWorldOnScratchpad');
					opts?.onHelloWorld?.();
				}
				pushLog('print', value.type === 'str' ? value.value : utils.valToString(value));
			},
			err: (err) => {
				processError('AiScript Error', err);
			},
			log: (type, params) => {
				if (type === 'end') {
					pushLog('end', utils.valToString(params.val as Value, true));
				}
			},
		});
		activeInterpreter = interpreter;

		let ast;
		try {
			ast = parser.parse(code);
		} catch (err) {
			processError('Syntax Error', err);
			return;
		}
		try {
			await interpreter.exec(ast);
		} catch (err) {
			processError('AiScript Internal Error', err);
		}
	})();

	return {
		abort: () => {
			aborted = true;
			activeInterpreter?.abort();
			activeInterpreter = null;
			listeners.clear();
		},
		getSnapshot: () => snapshot,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

export function createThemeHostBridge(): PakkiThemeHostBridge {
	return {
		createInitialTheme: (author) => ({
			id: genId(),
			name: 'untitled',
			author,
			base: 'light',
			props: deepClone(lightTheme.props),
		}),
		getBaseThemeProps: (base) => deepClone(base === 'dark' ? darkTheme.props : lightTheme.props),
		colorsEqual: (a, b) => tinycolor(a).toRgbString() === tinycolor(b).toRgbString(),
		stringifyThemeCode: (theme) => JSON5.stringify(theme, null, '\t'),
		parseThemeCode: (code) => parseThemeCode(code) as PakkiThemeJson,
		parseThemeCodeLoose: (code) => JSON5.parse(code) as PakkiThemeJson,
		previewTheme: (theme) => themeManager.previewTheme(theme as Theme),
		clearPreview: () => themeManager.clearPreview(),
		saveAndApplyTheme: async (theme) => {
			await addTheme(theme as Theme);
			themeManager.updateTheme(theme as Theme);
			if (store.s.darkMode) {
				prefer.commit('darkTheme', theme as Theme);
			} else {
				prefer.commit('lightTheme', theme as Theme);
			}
		},
		installThemeCode: async (code) => {
			await installTheme(code);
		},
		parsePluginMeta: async (code) => parsePluginMeta(code),
		installPluginCode: async (code, meta) => {
			await installPlugin(code, meta as AiScriptPluginMeta | undefined);
		},
		unisonReload: () => unisonReload(),
	};
}
