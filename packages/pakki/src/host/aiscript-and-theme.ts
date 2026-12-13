/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { compareVersions } from 'compare-versions';
import JSON5 from 'json5';
import tinycolor from 'tinycolor2';
import { apiUrl, isSafeMode, url as serverUrl } from '@@/js/config.js';
import darkTheme from '@@/themes/_dark.json5';
import lightTheme from '@@/themes/_light.json5';
import { parseThemeCode } from '@@/js/theme-code.js';
import type { Interpreter } from '@syuilo/aiscript';
import type { Value } from '@syuilo/aiscript/interpreter/value.js';
import type * as Misskey from 'misskey-js';
import type { AsUiComponent, AsUiRoot } from '@/host/AiScriptTypes.js';
import type {
	PakkiAiScriptPlaySession,
	PakkiAsUiComponent,
	PakkiAsUiRoot,
	PakkiScratchpadInspectorItem,
	PakkiScratchpadLog,
	PakkiScratchpadSession,
	PakkiThemeData,
	PakkiThemeHostBridge,
	PakkiThemeJson,
} from '@/runtime/types.js';
import { pakkiAlert, pakkiInputText } from '@/overlays/PakkiOverlayHost.js';
import { claimAchievement } from '@/runtime/achievements.js';
import { commitPref, getPref, getStoreVal } from '@/runtime/preferences.js';
import { applyCustomSavedTheme, setPreviewTheme } from '@/runtime/theme.js';

function genClientId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function deepCloneValue<T>(value: T): T {
	try {
		return globalThis.structuredClone(value);
	} catch {
		return JSON.parse(JSON.stringify(value)) as T;
	}
}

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

function getIsLegacyAiScript(ver: string | null): boolean {
	if (ver == null) return true;
	try {
		return compareVersions(ver, '1.0.0') < 0;
	} catch {
		return false;
	}
}

function isSupportedAiScriptVersion(ver: string): boolean {
	try {
		return compareVersions(ver, '0.12.0') >= 0;
	} catch {
		return false;
	}
}

export async function runPageViewInterruptors(
	page: Misskey.entities.Page,
): Promise<Misskey.entities.Page> {
	return page;
}

function loadAiScriptRuntime() {
	return Promise.all([import('@syuilo/aiscript'), import('@/host/AiScriptRuntime.js')]);
}

async function loadPlayRuntime(script: string) {
	const [current, bindings] = await loadAiScriptRuntime();
	const mod = getIsLegacyAiScript(current.utils.getLangVersion(script))
		? await import('@syuilo/aiscript-0-19-0') as unknown as typeof current
		: current;
	return { mod, bindings };
}

export function createAiScriptPlaySession(opts?: {
	onError?: (title: string, text: string) => void;
}): PakkiAiScriptPlaySession {
	let runId = 0;
	let activeInterpreter: Interpreter | null = null;
	let currentRoot: AsUiRoot | null = null;
	let ver = 0;
	let snapshot: { root: PakkiAsUiRoot | null; version: number } = { root: null, version: 0 };
	const listeners = new Set<() => void>();

	const emit = () => {
		ver += 1;
		snapshot = {
			root: currentRoot ? cloneAsUiNode(currentRoot) as PakkiAsUiRoot : null,
			version: ver,
		};
		for (const fn of [...listeners]) fn();
	};

	const reportError = (title: string, err: unknown) => {
		const text = err instanceof Error ? err.message : String(err);
		if (opts?.onError) {
			opts.onError(title, text);
		} else {
			void pakkiAlert({ type: 'error', title, text });
		}
	};

	return {
		start: async (script, playOpts) => {
			const id = ++runId;
			if (activeInterpreter) {
				activeInterpreter.abort();
				activeInterpreter = null;
			}
			currentRoot = null;
			emit();

			const runtime = await loadPlayRuntime(script).catch((err) => {
				if (id === runId) reportError('AiScript Error', err);
				return null;
			});
			if (!runtime || id !== runId) return;
			const { mod, bindings: { createMkEnv, createUiBindings } } = runtime;
			const parser = new mod.Parser();
			// Play runs without user token so untrusted scripts cannot call authenticated APIs as the viewer.
			const interpreter = new mod.Interpreter({
				...createMkEnv(`flash:${playOpts.flashId}`, false),
				...createUiBindings((nextRoot) => {
					if (id !== runId) return;
					currentRoot = nextRoot;
					emit();
				}),
				THIS_ID: mod.values.STR(playOpts.flashId),
				THIS_URL: mod.values.STR(playOpts.flashUrl),
			} as ConstructorParameters<typeof mod.Interpreter>[0], {
				in: async (q) => {
					const res = await pakkiInputText({ title: q });
					return res.canceled ? '' : (res.result ?? '');
				},
				out: () => {},
				err: (err) => { if (id === runId) reportError('AiScript Error', err); },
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
				if (id === runId) reportError('AiScript Internal Error', err);
			}
		},
		abort: () => {
			runId++;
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
			return () => listeners.delete(listener);
		},
	};
}

function collectShownComponents(root: AsUiComponent | null): Set<AsUiComponent> {
	const result = new Set<AsUiComponent>();
	if (!root) return result;
	const walk = (c: AsUiComponent) => {
		if (result.has(c)) return;
		result.add(c);
		for (const child of c.children ?? []) walk(child);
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
		(_k, v) => (typeof v === 'function' ? '<function>' : v),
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
	let ver = 0;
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
		ver += 1;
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
			version: ver,
			logs: logs.slice(),
			inspectorItems,
		};
		for (const fn of [...listeners]) fn();
	};

	const pushLog = (type: PakkiScratchpadLog['type'], text: string) => {
		logs = [...logs, { id: genClientId(), type, text }];
		emit();
	};

	const processError = (title: string, err: unknown) => {
		if (aborted) return;
		const text = err instanceof Error ? err.message : String(err);
		pushLog('error', text);
		void pakkiAlert({ type: 'error', title, text });
	};

	void (async () => {
		const [{ Interpreter: AiInterpreter, Parser, utils }, { createMkEnv, createUiBindings }] = await loadAiScriptRuntime();
		if (aborted) return;
		const parser = new Parser();
		const interpreter = new AiInterpreter({
			...createMkEnv('widget', true),
			...createUiBindings((nextRoot) => {
				currentRoot = nextRoot;
				emit();
			}, components),
		}, {
			in: async (q) => {
				const res = await pakkiInputText({ title: q });
				return res.canceled ? '' : (res.result ?? '');
			},
			out: (value) => {
				if (value.type === 'str' && value.value.toLowerCase().replace(',', '').includes('hello world')) {
					void claimAchievement('outputHelloWorldOnScratchpad');
					opts?.onHelloWorld?.();
				}
				pushLog('print', value.type === 'str' ? value.value : utils.valToString(value));
			},
			err: (err) => processError('AiScript Error', err),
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
	})().catch((err) => processError('AiScript Internal Error', err));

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
			return () => listeners.delete(listener);
		},
	};
}

export function createThemeHostBridge(): PakkiThemeHostBridge {
	const lightBaseProps = (lightTheme as { props: Record<string, string> }).props;
	const darkBaseProps = (darkTheme as { props: Record<string, string> }).props;
	return {
		createInitialTheme: (author) => ({
			id: genClientId(),
			name: 'untitled',
			author,
			base: 'light',
			props: deepCloneValue(lightBaseProps),
		}),
		getBaseThemeProps: (base) => deepCloneValue(base === 'dark' ? darkBaseProps : lightBaseProps),
		colorsEqual: (a, b) => tinycolor(a).toRgbString() === tinycolor(b).toRgbString(),
		stringifyThemeCode: (theme) => JSON5.stringify(theme, null, '\t'),
		parseThemeCode: (code) => parseThemeCode(code) as PakkiThemeJson,
		parseThemeCodeLoose: (code) => JSON5.parse(code) as PakkiThemeJson,
		previewTheme: (theme) => setPreviewTheme(theme as PakkiThemeData),
		clearPreview: () => setPreviewTheme(null),
		saveAndApplyTheme: async (theme) => {
			const themeData = theme as PakkiThemeData;
			const nextThemes = getPref('themes').filter((t) => t.id !== themeData.id).concat(themeData);
			commitPref('themes', nextThemes);
			if (getStoreVal('darkMode')) {
				commitPref('darkTheme', themeData);
			} else {
				commitPref('lightTheme', themeData);
			}
			applyCustomSavedTheme(themeData);
		},
		installThemeCode: async (code) => {
			const parsed = parseThemeCode(code) as PakkiThemeData;
			const existing = getPref('themes');
			if (existing.some((t) => t.id === parsed.id)) {
				throw new Error('Theme already installed');
			}
			commitPref('themes', [...existing, parsed]);
		},
		parsePluginMeta: async (code) => {
			if (!code) throw new Error('code is required');
			const { Interpreter, Parser, utils } = await import('@syuilo/aiscript');
			const lv = utils.getLangVersion(code);
			if (lv == null) throw new Error('No language version annotation found');
			if (!isSupportedAiScriptVersion(lv)) throw new Error(`AiScript version '${lv}' is not supported`);
			const ast = new Parser().parse(code);
			const meta = Interpreter.collectMetadata(ast)?.get(null);
			if (meta == null || typeof meta !== 'object' || Array.isArray(meta)) {
				throw new Error('Metadata not found or invalid');
			}
			const { name, version: ver, author, description, permissions } = meta as Record<string, unknown>;
			if (name == null || ver == null || author == null) {
				throw new Error('Required property not found');
			}
			return {
				name: String(name),
				version: String(ver),
				author: String(author),
				description: description != null ? String(description) : undefined,
				permissions: Array.isArray(permissions) ? permissions.map(String) : undefined,
			};
		},
		installPluginCode: async () => {
			throw new Error('Plugins are disabled in Pakki mode');
		},
		unisonReload: () => {
			void serverUrl;
			void apiUrl;
			void isSafeMode;
			window.location.reload();
		},
	};
}
