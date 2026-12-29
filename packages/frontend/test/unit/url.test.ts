/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { resolveSafeLinkTarget, tryParseUrl } from '@@/js/url.js';

describe('tryParseUrl', () => {
	test('parses an absolute URL', () => {
		expect(tryParseUrl('https://example.com/path')?.href).toBe('https://example.com/path');
	});

	test('parses a relative URL against a base URL', () => {
		expect(tryParseUrl('/path', 'https://example.com/base')?.href).toBe('https://example.com/path');
	});

	test('returns null for an invalid URL', () => {
		expect(tryParseUrl('https://[invalid')).toBeNull();
	});
});

describe('resolveSafeLinkTarget', () => {
	const base = 'https://pari.example';

	test('normalizes internal paths and same-origin URLs', () => {
		expect(resolveSafeLinkTarget('/notes/abc?x=1#top', base)).toEqual({
			kind: 'internal',
			path: '/notes/abc?x=1#top',
		});
		expect(resolveSafeLinkTarget('https://pari.example/@alice?tab=notes', base)).toEqual({
			kind: 'internal',
			path: '/@alice?tab=notes',
		});
		expect(resolveSafeLinkTarget('#section', base)).toEqual({
			kind: 'internal',
			path: '#section',
		});
	});

	test('classifies cross-origin HTTP(S) URLs as external', () => {
		expect(resolveSafeLinkTarget('https://other.example/post', base)).toEqual({
			kind: 'external',
			href: 'https://other.example/post',
		});
	});

	test('rejects empty, malformed, control-char, and non-HTTP(S) URLs', () => {
		for (const bad of ['', '   ', 'javascript:alert(1)', 'data:text/html,hi', 'https://[invalid', '//evil.example/x', '/ok\nnext', 'not a url']) {
			expect(resolveSafeLinkTarget(bad, base)).toEqual({ kind: 'invalid' });
		}
	});
});
