/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Interpreter, Parser, errors, utils, values } from '@syuilo/aiscript';
import * as Misskey from 'misskey-js';
import { lang, url as serverUrl } from '@@/js/config.js';
import type { AiScriptHandle, AsUiComponent, AsUiRoot, CallFn } from '@/host/AiScriptTypes.js';
import { pakkiApi } from '@/runtime/api.js';
import { i18n } from '@/runtime/i18n.js';
import { pakkiAlert, pakkiConfirm, pakkiInputText, pakkiToast } from '@/overlays/PakkiOverlayHost.js';
import { getAccount, getCustomEmojis } from '@/runtime/session.js';
import {
	ALIGNS,
	BORDER_STYLES,
	ComponentInstanceMap,
	DIALOG_TYPES,
	FONTS,
	ROOT_ID,
	assertIn,
	genCompId,
	optBool,
	optFn,
	optNum,
	optStr,
	readPostFormSpec,
	
} from '@/host/AiScriptTypes.js';

export * from '@/host/AiScriptTypes.js';

export function createUiBindings(
	onTreeChange: (root: AsUiRoot) => void,
	components = new Map<string, AsUiComponent>(),
) {
	const componentByInstance = new WeakMap<values.VObj, AsUiComponent>();
	const instanceByComponent = new WeakMap<AsUiComponent, values.VObj>();
	const placeholders = new Map<string, AsUiComponent>();

	function resolveChild(v: values.Value): AsUiComponent {
		utils.assertObject(v);
		const comp = componentByInstance.get(v);
		if (comp) return comp;
		const id = v.value.get('id');
		utils.assertString(id);
		const existing = components.get(id.value) ?? placeholders.get(id.value);
		if (existing) return existing;
		const ph: AsUiRoot = { id: id.value, type: 'root', children: [] };
		placeholders.set(id.value, ph);
		return ph;
	}

	function extractOptions(type: AsUiComponent['type'], def: values.Value | undefined, call: CallFn): Record<string, unknown> {
		utils.assertObject(def);
		switch (type) {
			case 'root': {
				const children = def.value.get('children');
				utils.assertArray(children);
				return { children: children.value.map(resolveChild) };
			}
			case 'container': {
				const children = def.value.get('children');
				if (children) utils.assertArray(children);
				const align = def.value.get('align');
				if (align) assertIn(align, ALIGNS);
				const font = def.value.get('font');
				if (font) assertIn(font, FONTS);
				const borderStyle = def.value.get('borderStyle');
				if (borderStyle) assertIn(borderStyle, BORDER_STYLES);
				return {
					children: children ? children.value.map(resolveChild) : [],
					align: align?.value,
					bgColor: optStr(def, 'bgColor'),
					fgColor: optStr(def, 'fgColor'),
					font: font?.value,
					borderWidth: optNum(def, 'borderWidth'),
					borderColor: optStr(def, 'borderColor'),
					borderStyle: borderStyle?.value,
					borderRadius: optNum(def, 'borderRadius'),
					padding: optNum(def, 'padding'),
					rounded: optBool(def, 'rounded'),
					hidden: optBool(def, 'hidden'),
				};
			}
			case 'folder': {
				const children = def.value.get('children');
				if (children) utils.assertArray(children);
				return {
					children: children ? children.value.map(resolveChild) : [],
					title: optStr(def, 'title') ?? '',
					opened: optBool(def, 'opened') ?? true,
				};
			}
			case 'text': {
				const font = def.value.get('font');
				if (font) assertIn(font, FONTS);
				return {
					text: optStr(def, 'text'),
					size: optNum(def, 'size'),
					bold: optBool(def, 'bold'),
					color: optStr(def, 'color'),
					font: font?.value,
				};
			}
			case 'mfm': {
				const font = def.value.get('font');
				if (font) assertIn(font, FONTS);
				const onClickEv = optFn(def, 'onClickEv');
				return {
					text: optStr(def, 'text'),
					size: optNum(def, 'size'),
					bold: optBool(def, 'bold'),
					color: optStr(def, 'color'),
					font: font?.value,
					onClickEv: onClickEv ? async (evId: string) => { await call(onClickEv, [values.STR(evId)]); } : undefined,
				};
			}
			case 'button': {
				const onClick = optFn(def, 'onClick');
				return {
					text: optStr(def, 'text'),
					primary: optBool(def, 'primary'),
					rounded: optBool(def, 'rounded'),
					disabled: optBool(def, 'disabled'),
					onClick: async () => { if (onClick) await call(onClick, []); },
				};
			}
			case 'buttons': {
				const buttons = def.value.get('buttons');
				if (buttons) utils.assertArray(buttons);
				return {
					buttons: buttons ? buttons.value.map((btn) => {
						utils.assertObject(btn);
						const t = btn.value.get('text');
						utils.assertString(t);
						const fn = btn.value.get('onClick');
						utils.assertFunction(fn);
						return {
							text: t.value,
							primary: optBool(btn, 'primary'),
							rounded: optBool(btn, 'rounded'),
							disabled: optBool(btn, 'disabled'),
							onClick: async () => { await call(fn, []); },
						};
					}) : [],
				};
			}
			case 'switch': {
				const onChange = optFn(def, 'onChange');
				return {
					default: optBool(def, 'default'),
					label: optStr(def, 'label'),
					caption: optStr(def, 'caption'),
					onChange: async (v: boolean) => { if (onChange) await call(onChange, [utils.jsToVal(v)]); },
				};
			}
			case 'textInput':
			case 'textarea': {
				const onInput = optFn(def, 'onInput');
				return {
					default: optStr(def, 'default'),
					label: optStr(def, 'label'),
					caption: optStr(def, 'caption'),
					onInput: async (v: string) => { if (onInput) await call(onInput, [utils.jsToVal(v)]); },
				};
			}
			case 'numberInput': {
				const onInput = optFn(def, 'onInput');
				return {
					default: optNum(def, 'default'),
					label: optStr(def, 'label'),
					caption: optStr(def, 'caption'),
					onInput: async (v: number) => { if (onInput) await call(onInput, [utils.jsToVal(v)]); },
				};
			}
			case 'select': {
				const items = def.value.get('items');
				if (items) utils.assertArray(items);
				const onChange = optFn(def, 'onChange');
				return {
					items: items ? items.value.map((it) => {
						utils.assertObject(it);
						const t = it.value.get('text');
						utils.assertString(t);
						const v = optStr(it, 'value');
						return { text: t.value, value: v ?? t.value };
					}) : [],
					default: optStr(def, 'default'),
					label: optStr(def, 'label'),
					caption: optStr(def, 'caption'),
					onChange: async (v: string) => { if (onChange) await call(onChange, [utils.jsToVal(v)]); },
				};
			}
			case 'postFormButton': {
				const form = def.value.get('form');
				if (form) utils.assertObject(form);
				return {
					text: optStr(def, 'text'),
					primary: optBool(def, 'primary'),
					rounded: optBool(def, 'rounded'),
					form: form ? readPostFormSpec(form) : { text: '' },
				};
			}
			case 'postForm': {
				const form = def.value.get('form');
				if (form) utils.assertObject(form);
				return {
					form: form ? readPostFormSpec(form) : { text: '' },
				};
			}
		}
	}

	const noopCall: CallFn = async () => values.NULL;
	let rootComponent: AsUiRoot = { id: ROOT_ID, type: 'root', children: [] };

	function makeComponent(
		type: AsUiComponent['type'],
		def: values.Value | undefined,
		idVal: values.Value | undefined,
		call: CallFn,
	): values.VObj {
		if (idVal) {
			utils.assertString(idVal);
			if (idVal.value === ROOT_ID && components.has(ROOT_ID)) {
				throw new errors.AiScriptRuntimeError(`"${ROOT_ID}" is a reserved id`);
			}
		}
		const id = idVal?.value ?? genCompId();
		const props = { ...extractOptions(type, def, call), type, id } as AsUiComponent;
		const existing = idVal ? (components.get(id) ?? placeholders.get(id)) : undefined;
		let comp: AsUiComponent;
		if (existing) {
			for (const k of Object.keys(existing)) {
				if (!Object.hasOwn(props, k)) delete (existing as Record<string, unknown>)[k];
			}
			comp = Object.assign(existing, props);
			placeholders.delete(id);
		} else {
			comp = props;
		}
		if (idVal) components.set(id, comp);

		const instance = values.OBJ(new ComponentInstanceMap([
			['id', values.STR(id)],
			['update', values.FN_NATIVE(([nextDef]) => {
				utils.assertObject(nextDef);
				const updates = extractOptions(type, nextDef, call);
				for (const k of nextDef.value.keys()) {
					if (Object.hasOwn(updates, k)) {
						(comp as Record<string, unknown>)[k] = updates[k];
					}
				}
				onTreeChange(rootComponent);
			})],
		], () => {
			if (!components.has(id)) components.set(id, comp);
		}));
		componentByInstance.set(instance, comp);
		instanceByComponent.set(comp, instance);
		return instance;
	}

	const rootInstance = makeComponent('root', utils.jsToVal({ children: [] }), utils.jsToVal(ROOT_ID), noopCall);
	rootComponent = componentByInstance.get(rootInstance) as AsUiRoot;
	onTreeChange(rootComponent);

	return {
		'Ui:root': rootInstance,
		'Ui:patch': values.FN_NATIVE(([id, val]) => {
			utils.assertString(id);
			utils.assertArray(val);
		}),
		'Ui:get': values.FN_NATIVE(([id]) => {
			utils.assertString(id);
			const comp = components.get(id.value);
			return (comp && instanceByComponent.get(comp)) ?? values.NULL;
		}),
		'Ui:render': values.FN_NATIVE(([children]) => {
			utils.assertArray(children);
			rootComponent = {
				...rootComponent,
				children: children.value.map(resolveChild),
			};
			onTreeChange(rootComponent);
		}),
		'Ui:C:container': values.FN_NATIVE(([def, id], opts) => makeComponent('container', def, id, opts.topCall)),
		'Ui:C:folder': values.FN_NATIVE(([def, id], opts) => makeComponent('folder', def, id, opts.topCall)),
		'Ui:C:text': values.FN_NATIVE(([def, id], opts) => makeComponent('text', def, id, opts.topCall)),
		'Ui:C:mfm': values.FN_NATIVE(([def, id], opts) => makeComponent('mfm', def, id, opts.topCall)),
		'Ui:C:textarea': values.FN_NATIVE(([def, id], opts) => makeComponent('textarea', def, id, opts.topCall)),
		'Ui:C:textInput': values.FN_NATIVE(([def, id], opts) => makeComponent('textInput', def, id, opts.topCall)),
		'Ui:C:numberInput': values.FN_NATIVE(([def, id], opts) => makeComponent('numberInput', def, id, opts.topCall)),
		'Ui:C:button': values.FN_NATIVE(([def, id], opts) => makeComponent('button', def, id, opts.topCall)),
		'Ui:C:buttons': values.FN_NATIVE(([def, id], opts) => makeComponent('buttons', def, id, opts.topCall)),
		'Ui:C:switch': values.FN_NATIVE(([def, id], opts) => makeComponent('switch', def, id, opts.topCall)),
		'Ui:C:select': values.FN_NATIVE(([def, id], opts) => makeComponent('select', def, id, opts.topCall)),
		'Ui:C:postFormButton': values.FN_NATIVE(([def, id], opts) => makeComponent('postFormButton', def, id, opts.topCall)),
		'Ui:C:postForm': values.FN_NATIVE(([def, id], opts) => makeComponent('postForm', def, id, opts.topCall)),
	};
}

export function createMkEnv(storageKey: string, allowAccountToken = false) {
	const me = allowAccountToken ? getAccount() : null;
	const parseDialogArgs = (_title: values.Value | undefined, _text: values.Value | undefined, _type: values.Value | undefined, fallbackType: (typeof DIALOG_TYPES)[number]) => {
		let title: string | undefined;
		let text: string | undefined;
		let type: (typeof DIALOG_TYPES)[number] = fallbackType;
		if (_title && !utils.isNull(_title)) {
			utils.assertString(_title);
			title = _title.value;
		}
		if (_text && !utils.isNull(_text)) {
			utils.assertString(_text);
			text = _text.value;
		}
		if (_type && !utils.isNull(_type)) {
			assertIn(_type, DIALOG_TYPES);
			type = _type.value;
		}
		return { title, text, type };
	};

	const toAlertKind = (t: (typeof DIALOG_TYPES)[number]): 'info' | 'warning' | 'error' => (
		t === 'error' ? 'error' : t === 'warning' ? 'warning' : 'info'
	);

	return {
		USER_ID: me ? values.STR(me.id) : values.NULL,
		USER_NAME: me?.name ? values.STR(me.name) : values.NULL,
		USER_USERNAME: me ? values.STR(me.username) : values.NULL,
		CUSTOM_EMOJIS: utils.jsToVal(getCustomEmojis()),
		LOCALE: values.STR(lang),
		SERVER_URL: values.STR(serverUrl),
		'Mk:dialog': values.FN_NATIVE(async ([_title, _text, _type]) => {
			const { title, text, type } = parseDialogArgs(_title, _text, _type, 'info');
			await pakkiAlert({ title, text: text ?? '', type: toAlertKind(type) });
			return values.NULL;
		}),
		'Mk:confirm': values.FN_NATIVE(async ([_title, _text, _type]) => {
			const { title, text, type } = parseDialogArgs(_title, _text, _type, 'question');
			const { canceled } = await pakkiConfirm({
				title,
				text: text ?? '',
				type: type === 'question' ? 'question' : toAlertKind(type),
			});
			return !canceled ? values.TRUE : values.FALSE;
		}),
		'Mk:toast': values.FN_NATIVE(([text]) => {
			utils.assertString(text);
			pakkiToast(text.value);
			return values.NULL;
		}),
		'Mk:api': values.FN_NATIVE(async ([ep, param, token]) => {
			utils.assertString(ep);
			if (ep.value.includes('://') || ep.value.includes('..')) {
				throw new errors.AiScriptRuntimeError('invalid endpoint');
			}
			let tokenStr: string | null | undefined = allowAccountToken ? undefined : null;
			if (allowAccountToken && token != null && !utils.isNull(token)) {
				utils.assertString(token);
				tokenStr = token.value;
			}
			if (param == null) throw new errors.AiScriptRuntimeError('expected param');
			utils.assertObject(param);
			try {
				const res = await pakkiApi(ep.value, utils.valToJs(param) as Record<string, unknown>, tokenStr);
				return utils.jsToVal(res);
			} catch (err) {
				return values.ERROR('request_failed', utils.jsToVal(err instanceof Error ? { message: err.message } : err));
			}
		}),
		'Mk:save': values.FN_NATIVE(([key, val]) => {
			utils.assertString(key);
			utils.expectAny(val);
			if (typeof window !== 'undefined') {
				window.localStorage.setItem(`aiscript:${storageKey}:${key.value}`, JSON.stringify(utils.valToJs(val)));
			}
			return values.NULL;
		}),
		'Mk:load': values.FN_NATIVE(([key]) => {
			utils.assertString(key);
			if (typeof window === 'undefined') return values.NULL;
			try {
				const raw = window.localStorage.getItem(`aiscript:${storageKey}:${key.value}`);
				return utils.jsToVal(raw ? JSON.parse(raw) : null);
			} catch {
				return values.NULL;
			}
		}),
		'Mk:remove': values.FN_NATIVE(([key]) => {
			utils.assertString(key);
			if (typeof window !== 'undefined') {
				window.localStorage.removeItem(`aiscript:${storageKey}:${key.value}`);
			}
			return values.NULL;
		}),
		'Mk:url': values.FN_NATIVE(() => values.STR(typeof window !== 'undefined' ? window.location.href : serverUrl)),
		'Mk:nyaize': values.FN_NATIVE(([text]) => {
			utils.assertString(text);
			return values.STR(Misskey.nyaize(text.value));
		}),
	};
}

export function validateAiScriptSyntax(script: string): string | null {
	try {
		Parser.parse(script);
		return null;
	} catch (err) {
		return err instanceof Error ? err.message : String(err);
	}
}

export function runAiScriptProgram(opts: {
	flashId: string;
	script: string;
	onTreeChange: (root: AsUiRoot) => void;
	onError: (title: string, detail: string) => void;
}): AiScriptHandle {
	const parser = new Parser();
	const interpreter = new Interpreter({
		...createMkEnv(`flash:${opts.flashId}`),
		...createUiBindings(opts.onTreeChange),
		THIS_ID: values.STR(opts.flashId),
		THIS_URL: values.STR(`${serverUrl}/play/${opts.flashId}`),
	}, {
		in: async (q) => {
			const res = await pakkiInputText({ title: q });
			return res.canceled ? '' : (res.result ?? '');
		},
		out: () => {},
		err: (e) => {
			opts.onError('AiScript Error', String(e));
		},
		log: () => {},
	});

	void (async () => {
		let ast;
		try {
			ast = parser.parse(opts.script);
		} catch (err) {
			opts.onError('Syntax Error', err instanceof Error ? err.message : String(err));
			return;
		}
		try {
			await interpreter.exec(ast);
		} catch (err) {
			opts.onError('AiScript Internal Error', err instanceof Error ? err.message : i18n.ts.somethingHappened);
		}
	})();

	return {
		abort: () => interpreter.abort(),
	};
}
