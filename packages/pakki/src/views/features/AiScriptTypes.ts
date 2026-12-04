/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { AISCRIPT_VERSION, errors, utils, values } from '@syuilo/aiscript';
import * as Misskey from 'misskey-js';

export const ROOT_ID = '___root___';
export const ALIGNS = ['left', 'center', 'right'] as const;
export const FONTS = ['serif', 'sans-serif', 'monospace'] as const;
export const BORDER_STYLES = ['hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset'] as const;
export const DIALOG_TYPES = ['error', 'info', 'success', 'warning', 'waiting', 'question'] as const;

export type AsAlign = (typeof ALIGNS)[number];
export type AsFont = (typeof FONTS)[number];
export type AsBorderStyle = (typeof BORDER_STYLES)[number];

export type AsUiComponentBase = {
	id: string;
	hidden?: boolean;
	children?: AsUiComponent[];
};

export type AsUiRoot = AsUiComponentBase & { type: 'root' };

export type AsUiContainer = AsUiComponentBase & {
	type: 'container';
	align?: AsAlign;
	bgColor?: string;
	fgColor?: string;
	font?: AsFont;
	borderWidth?: number;
	borderColor?: string;
	borderStyle?: AsBorderStyle;
	borderRadius?: number;
	padding?: number;
	rounded?: boolean;
};

export type AsUiText = AsUiComponentBase & {
	type: 'text';
	text?: string;
	size?: number;
	bold?: boolean;
	color?: string;
	font?: AsFont;
};

export type AsUiMfm = AsUiComponentBase & {
	type: 'mfm';
	text?: string;
	size?: number;
	bold?: boolean;
	color?: string;
	font?: AsFont;
	onClickEv?: (evId: string) => Promise<void>;
};

export type AsUiButton = AsUiComponentBase & {
	type: 'button';
	text?: string;
	onClick?: () => Promise<void>;
	primary?: boolean;
	rounded?: boolean;
	disabled?: boolean;
};

export type AsUiButtons = AsUiComponentBase & {
	type: 'buttons';
	buttons?: Omit<AsUiButton, 'id' | 'type'>[];
};

export type AsUiSwitch = AsUiComponentBase & {
	type: 'switch';
	onChange?: (v: boolean) => Promise<void>;
	default?: boolean;
	label?: string;
	caption?: string;
};

export type AsUiTextarea = AsUiComponentBase & {
	type: 'textarea';
	onInput?: (v: string) => Promise<void>;
	default?: string;
	label?: string;
	caption?: string;
};

export type AsUiTextInput = AsUiComponentBase & {
	type: 'textInput';
	onInput?: (v: string) => Promise<void>;
	default?: string;
	label?: string;
	caption?: string;
};

export type AsUiNumberInput = AsUiComponentBase & {
	type: 'numberInput';
	onInput?: (v: number) => Promise<void>;
	default?: number;
	label?: string;
	caption?: string;
};

export type AsUiSelect = AsUiComponentBase & {
	type: 'select';
	items?: { text: string; value: string }[];
	onChange?: (v: string) => Promise<void>;
	default?: string;
	label?: string;
	caption?: string;
};

export type AsUiFolder = AsUiComponentBase & {
	type: 'folder';
	title?: string;
	opened?: boolean;
};

export type AsPostFormSpec = {
	text: string;
	cw?: string;
	visibility?: (typeof Misskey.noteVisibilities)[number];
	localOnly?: boolean;
};

export type AsUiPostFormButton = AsUiComponentBase & {
	type: 'postFormButton';
	text?: string;
	primary?: boolean;
	rounded?: boolean;
	form?: AsPostFormSpec;
};

export type AsUiPostForm = AsUiComponentBase & {
	type: 'postForm';
	form?: AsPostFormSpec;
};

export type AsUiComponent =
	| AsUiRoot
	| AsUiContainer
	| AsUiText
	| AsUiMfm
	| AsUiButton
	| AsUiButtons
	| AsUiSwitch
	| AsUiTextarea
	| AsUiTextInput
	| AsUiNumberInput
	| AsUiSelect
	| AsUiFolder
	| AsUiPostFormButton
	| AsUiPostForm;

export type AiScriptHandle = {
	abort: () => void;
};

export type CallFn = (fn: values.VFn, args: values.Value[]) => Promise<values.Value>;

export { AISCRIPT_VERSION };

export function assertIn<A extends readonly string[]>(v: values.Value | undefined, expects: A): asserts v is values.VStr & { value: A[number] } {
	utils.assertString(v);
	if (!expects.includes(v.value)) {
		throw new errors.AiScriptRuntimeError(`"${v.value}" is not in ${expects.join(', ')}`);
	}
}

export function genCompId(): string {
	return `as-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export class ComponentInstanceMap extends Map<string, values.Value> {
	private onIdRead: () => void;

	constructor(entries: [string, values.Value][], onIdRead: () => void) {
		super(entries);
		this.onIdRead = onIdRead;
	}

	override get(key: string) {
		if (key === 'id') this.onIdRead();
		return super.get(key);
	}

	override entries() {
		this.onIdRead();
		return super.entries();
	}

	override values() {
		this.onIdRead();
		return super.values();
	}

	override forEach(cb: (value: values.Value, key: string, map: Map<string, values.Value>) => void, thisArg?: unknown) {
		this.onIdRead();
		super.forEach(cb, thisArg);
	}

	override [Symbol.iterator]() {
		this.onIdRead();
		return super[Symbol.iterator]();
	}
}

export function optStr(obj: values.VObj, key: string): string | undefined {
	const v = obj.value.get(key);
	if (!v) return undefined;
	utils.assertString(v);
	return v.value;
}

export function optNum(obj: values.VObj, key: string): number | undefined {
	const v = obj.value.get(key);
	if (!v) return undefined;
	utils.assertNumber(v);
	return v.value;
}

export function optBool(obj: values.VObj, key: string): boolean | undefined {
	const v = obj.value.get(key);
	if (!v) return undefined;
	utils.assertBoolean(v);
	return v.value;
}

export function optFn(obj: values.VObj, key: string): values.VFn | undefined {
	const v = obj.value.get(key);
	if (!v) return undefined;
	utils.assertFunction(v);
	return v;
}

export function readPostFormSpec(form: values.VObj): AsPostFormSpec {
	const text = form.value.get('text');
	utils.assertString(text);
	const cw = optStr(form, 'cw');
	const vis = optStr(form, 'visibility');
	const localOnly = optBool(form, 'localOnly');
	return {
		text: text.value,
		cw,
		visibility: vis && (Misskey.noteVisibilities as readonly string[]).includes(vis)
			? (vis as (typeof Misskey.noteVisibilities)[number])
			: undefined,
		localOnly,
	};
}

const AISCRIPT_PRESET_HEADER = `${['/', '/', '/'].join('')} @ ${AISCRIPT_VERSION}`;

export const PLAY_PRESET_DEFAULT = `${AISCRIPT_PRESET_HEADER}

var name = ""

Ui:render([
	Ui:C:textInput({
		label: "Your name"
		onInput: @(v) { name = v }
	})
	Ui:C:button({
		text: "Hello"
		primary: true
		onClick: @() {
			Mk:dialog("Greeting", \`Hello, {name}!\`)
		}
	})
])
`;

export const PLAY_PRESET_COUNTER = `${AISCRIPT_PRESET_HEADER}

var count = 0
let loaded = Mk:load("count")
if (Core:type(loaded) == "num") {
	count = loaded
}

@render() {
	Ui:render([
		Ui:C:container({
			align: "center"
			padding: 16
			rounded: true
			children: [
				Ui:C:text({ text: \`Count: {count}\`, size: 1.4, bold: true })
				Ui:C:buttons({
					buttons: [
						{ text: "+1", primary: true, onClick: @() { count += 1; Mk:save("count", count); render() } }
						{ text: "Reset", onClick: @() { count = 0; Mk:save("count", count); render() } }
					]
				})
			]
		})
	])
}

render()
`;
