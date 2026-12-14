/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
	checkLocaleAutogenParity,
	checkParameterizedI18nMisuse,
	checkUnusedNoDefaultExportDisable,
	flattenLocaleYaml,
	inspectVueAddedLines,
} from './check-frontend-conventions.mjs';

test('checkLocaleAutogenParity catches stale locale types and ICU syntax', () => {
	const yamlOk = `
_lang_: 日本語
_demo:
  title: テスト
  greeting: "こんにちは、{name}"
`;
	const autogenOk = `
export interface Locale extends ILocale {
	"_lang_": string;
	"_demo": {
		"title": string;
		"greeting": ParameterizedString<"name">;
	};
}
`;
	assert.deepEqual(checkLocaleAutogenParity(yamlOk, autogenOk), []);

	const stale = autogenOk.replace('"greeting": ParameterizedString<"name">;', '');
	assert.ok(checkLocaleAutogenParity(yamlOk, stale).some((e) => e.includes('_demo.greeting')));

	const yamlIcu = `
_lang_: 日本語
items: "{count, plural, one {1 item} other {# items}}"
`;
	assert.ok(checkLocaleAutogenParity(yamlIcu, autogenOk).some((e) => e.includes('ICU')));
});

test('checkParameterizedI18nMisuse rejects direct i18n.ts on parameterized keys while allowing <I18n :src>', () => {
	const { paramKeys } = flattenLocaleYaml({
		plain: 'ok',
		greet: 'hi {name}',
	});
	assert.deepEqual(
		checkParameterizedI18nMisuse('A.vue', '<template><I18n :src="i18n.ts.greet" tag="span"/></template>', paramKeys),
		[],
	);
	assert.deepEqual(
		checkParameterizedI18nMisuse('A.vue', '<script>const x = i18n.tsx.greet({ name: "a" });</script>', paramKeys),
		[],
	);
	assert.ok(
		checkParameterizedI18nMisuse('A.vue', '<template>{{ i18n.ts.greet }}</template>', paramKeys)
			.some((e) => e.includes('i18n.tsx.greet')),
	);
	assert.deepEqual(
		checkParameterizedI18nMisuse('PakkiDemo.tsx', 'const x = pakkiI18n.tsx.greet({ name: "a" });', paramKeys),
		[],
	);
	assert.ok(
		checkParameterizedI18nMisuse('PakkiDemo.tsx', 'const x = pakkiI18n.ts.greet;', paramKeys)
			.some((e) => e.includes('pakkiI18n.tsx.greet')),
	);
});

test('inspectVueAddedLines catches hardcoded style colors and clickable div without keyboard/button semantics', () => {
	const vue = `<template>
<div @click="go">bad</div>
<button @click="go">good</button>
</template>
<style lang="scss" module>
.bad { color: #ff0000; }
.good { color: var(--MI_THEME-fg); }
</style>`;
	const allLines = new Set(vue.split('\n').map((_, i) => i + 1));
	const errs = inspectVueAddedLines('MkTest.vue', vue, allLines);
	assert.equal(errs.length, 2);
	assert.ok(errs[0].includes('clickable <div>/<span>'));
	assert.ok(errs[1].includes('hardcoded hex/rgb'));
});

test('checkUnusedNoDefaultExportDisable catches redundant story directive', () => {
	assert.deepEqual(
		checkUnusedNoDefaultExportDisable(
			'MkDemo.stories.impl.ts',
			'/* eslint-disable import/no-default-export */\nexport const Default = {};\n',
		).length,
		1,
	);
	assert.deepEqual(
		checkUnusedNoDefaultExportDisable(
			'MkDemo.stories.impl.ts',
			'/* eslint-disable import/no-default-export */\nexport default {};\n',
		),
		[],
	);
});
