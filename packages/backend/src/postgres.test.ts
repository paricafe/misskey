/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import {
	DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
	DEFAULT_POSTGRES_POOL_MAX,
	DEFAULT_POSTGRES_STATEMENT_TIMEOUT_MS,
	buildPostgresExtraOptions,
} from './postgres.js';

describe('buildPostgresExtraOptions', () => {
	test('applies safe pool max, connection timeout, and statement timeout defaults when omitted', () => {
		expect(buildPostgresExtraOptions()).toEqual({
			max: DEFAULT_POSTGRES_POOL_MAX,
			connectionTimeoutMillis: DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
			statement_timeout: DEFAULT_POSTGRES_STATEMENT_TIMEOUT_MS,
		});
		expect(DEFAULT_POSTGRES_POOL_MAX).toBe(25);
		expect(buildPostgresExtraOptions({ max: undefined })).toEqual({
			max: 25,
			connectionTimeoutMillis: 10_000,
			statement_timeout: 10_000,
		});
	});

	test('preserves explicit operator overrides and unrelated extra options', () => {
		expect(buildPostgresExtraOptions({
			max: 50,
			connectionTimeoutMillis: 0,
			statement_timeout: 30_000,
			application_name: 'misskey-web',
		})).toEqual({
			max: 50,
			connectionTimeoutMillis: 0,
			statement_timeout: 30_000,
			application_name: 'misskey-web',
		});
		expect(buildPostgresExtraOptions({ max: '40' }).max).toBe('40');
	});
});
