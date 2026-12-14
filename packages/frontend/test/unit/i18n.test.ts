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
});
