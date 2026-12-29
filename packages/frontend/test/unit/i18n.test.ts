/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import { I18n } from '../../../frontend-shared/js/i18n.js';
import type { ParameterizedString } from 'i18n';

describe('i18n', () => {
	it('t', () => {
		const i18n = new I18n({
			foo: 'foo',
			bar: {
				baz: 'baz',
				qux: 'qux {0}' as unknown as ParameterizedString<'0'>,
				quux: 'quux {0} {1}' as unknown as ParameterizedString<'0' | '1'>,
			},
		});

		expect(i18n.t('foo')).toBe('foo');
		expect(i18n.t('bar.baz')).toBe('baz');
		expect(i18n.tsx.bar.qux({ 0: 'hoge' })).toBe('qux hoge');
		expect(i18n.tsx.bar.quux({ 0: 'hoge', 1: 'fuga' })).toBe('quux hoge fuga');
	});
	it('ts', () => {
		const i18n = new I18n({
			foo: 'foo',
			bar: {
				baz: 'baz',
				qux: 'qux {0}' as unknown as ParameterizedString<'0'>,
				quux: 'quux {0} {1}' as unknown as ParameterizedString<'0' | '1'>,
			},
		});

		expect(i18n.ts.foo).toBe('foo');
		expect(i18n.ts.bar.baz).toBe('baz');
	});
	it('tsx', () => {
		const i18n = new I18n({
			foo: 'foo',
			bar: {
				baz: 'baz',
				qux: 'qux {0}' as unknown as ParameterizedString<'0'>,
				quux: 'quux {0} {1}' as unknown as ParameterizedString<'0' | '1'>,
			},
		});

		expect(i18n.tsx.bar.qux({ 0: 'hoge' })).toBe('qux hoge');
		expect(i18n.tsx.bar.quux({ 0: 'hoge', 1: 'fuga' })).toBe('quux hoge fuga');
	});
	it.each([false, true])('invalidates tsxCache when locale is reassigned (devMode=%s)', (devMode) => {
		const i18n = new I18n({
			foo: 'foo-en',
			bar: {
				baz: 'baz-en',
				qux: 'qux-en {0}' as unknown as ParameterizedString<'0'>,
			},
		}, devMode);

		expect(i18n.tsx.bar.qux({ 0: 'v1' })).toBe('qux-en v1');

		i18n.locale = {
			foo: 'foo-ja',
			bar: {
				baz: 'baz-ja',
				qux: 'qux-ja {0}' as unknown as ParameterizedString<'0'>,
			},
		};

		expect(i18n.ts.foo).toBe('foo-ja');
		expect(i18n.tsx.bar.qux({ 0: 'v2' })).toBe('qux-ja v2');
	});
	it('lazily compiles only accessed paths and memoizes proxies and leaf functions in production mode', async () => {
		let adminReads = 0;
		let settingsReads = 0;
		let descriptionReads = 0;
		const locale = {
			plain: 'hello',
			unclosed: 'literal {brace',
			_selfXssPrevention: {
				get description3() {
					descriptionReads++;
					return 'stop {name}';
				},
			},
			get admin() {
				adminReads++;
				return { msg: 'admin {id}' };
			},
			get settings() {
				settingsReads++;
				return { label: 'setting {key}' };
			},
		} as unknown as {
			plain: string;
			unclosed: string;
			_selfXssPrevention: { description3: ParameterizedString<'name'> };
			admin: { msg: ParameterizedString<'id'> };
			settings: { label: ParameterizedString<'key'> };
		};

		const i18n = new I18n(locale, false);
		const root = i18n.tsx;
		expect(adminReads).toBe(0);
		expect(settingsReads).toBe(0);
		expect(descriptionReads).toBe(0);

		const ns1 = root._selfXssPrevention;
		const ns2 = i18n.tsx._selfXssPrevention;
		expect(ns1).toBe(ns2);
		expect(descriptionReads).toBe(0);

		const fn1 = ns1.description3;
		const fn2 = i18n.tsx._selfXssPrevention.description3;
		expect(fn1).toBe(fn2);
		expect(descriptionReads).toBe(1);
		expect(fn1({ name: 'alice' })).toBe('stop alice');
		expect(adminReads).toBe(0);
		expect(settingsReads).toBe(0);

		expect((root as unknown as Record<string, unknown>).plain).toBeUndefined();
		expect((root as unknown as Record<string, unknown>).unclosed).toBeUndefined();
		expect((root as unknown as Record<PropertyKey, unknown>)[Symbol.toStringTag]).toBeUndefined();
		expect((root as unknown as Record<string, unknown>).then).toBeUndefined();
		expect((root as unknown as Record<string, unknown>).__v_isRef).toBeUndefined();
		expect(typeof (root as unknown as Record<string, unknown>).toString).toBe('function');
		await expect(Promise.resolve(root)).resolves.toBe(root);

		const fallbackProxy = new Proxy({}, {
			get(_target, prop) {
				if (typeof prop === 'symbol') return undefined;
				if (prop === 'nUsers') return '{n} users';
				return undefined;
			},
		});
		const fallbackI18n = new I18n(fallbackProxy as unknown as { nUsers: ParameterizedString<'n'> }, false);
		expect(fallbackI18n.tsx.nUsers({ n: 7 })).toBe('7 users');
		expect(fallbackI18n.tsx.nUsers).toBe(fallbackI18n.tsx.nUsers);

		const spreadSource = new I18n({
			a: 'a {n}' as unknown as ParameterizedString<'n'>,
			b: 'plain',
		}, false);
		const spread = { ...spreadSource.tsx };
		expect(spread.a({ n: 3 })).toBe('a 3');
		expect((spread as unknown as Record<string, unknown>).b).toBeUndefined();
	});
});
