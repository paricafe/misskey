/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { sanitizeInstanceString, sanitizeInstanceUrl } from './FetchInstanceMetadataService.js';

describe('FetchInstanceMetadataService field sanitization', () => {
	test('truncates string metadata to column code-point limits and rejects non-strings', () => {
		expect([...sanitizeInstanceString('x'.repeat(300), 256)!].length).toBe(256);
		expect([...sanitizeInstanceString('👨‍👩‍👧‍👦'.repeat(40), 64)!].length).toBe(64);
		expect(sanitizeInstanceString('   ', 64)).toBeNull();
		expect(sanitizeInstanceString(12345, 64)).toBeNull();
	});

	test('drops data URIs and overlong URLs instead of truncating them into broken links', () => {
		expect(sanitizeInstanceUrl('https://robot.villas/favicon.ico')).toBe('https://robot.villas/favicon.ico');
		expect(sanitizeInstanceUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
		expect(sanitizeInstanceUrl(`https://robot.villas/${'a'.repeat(260)}.png`)).toBeNull();
		expect(sanitizeInstanceUrl('javascript:alert(1)')).toBeNull();
	});
});
