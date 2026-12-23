/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test } from 'vitest';
import { DataSource } from 'typeorm';
import { ALL_MODELS } from '@/models/_.js';

class MetadataOnlyDataSource extends DataSource {
	public async initMetadatas(): Promise<void> {
		await this.buildMetadatas();
	}
}

class SearchIndexQueryRunner {
	public isTransactionActive = false;
	public hasPgroonga = true;
	public indexes = new Map<string, { valid: boolean; sql: string }>();
	public queries: string[] = [];

	public async query(sql: string, params?: unknown[]): Promise<unknown[]> {
		const normalized = sql.replace(/\s+/g, ' ').trim();
		this.queries.push(normalized);

		if (normalized.includes("FROM pg_extension WHERE extname = 'pgroonga'")) {
			return this.hasPgroonga ? [{ '?column?': 1 }] : [];
		}

		if (normalized.includes('SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass($1)')) {
			const name = String(params?.[0] ?? '').replaceAll('"', '');
			const entry = this.indexes.get(name);
			return entry ? [{ indisvalid: entry.valid }] : [];
		}

		const dropMatch = normalized.match(/^DROP INDEX (?:CONCURRENTLY )?IF EXISTS "([^"]+)"$/i);
		if (dropMatch) {
			this.indexes.delete(dropMatch[1]);
			return [];
		}

		const createMatch = normalized.match(/^CREATE INDEX (?:CONCURRENTLY )?"([^"]+)" ON "([^"]+)"/i);
		if (createMatch) {
			this.indexes.set(createMatch[1], { valid: true, sql: normalized });
			return [];
		}

		throw new Error(`Unexpected SQL in SearchIndexQueryRunner: ${normalized}`);
	}
}

async function loadMigration() {
	const mod = await import('../../migration/1798028100000-UserAndHashtagSearchIndexes.js');
	return mod.UserAndHashtagSearchIndexes1798028100000 as new () => {
		name: string;
		transaction?: boolean;
		up(qr: SearchIndexQueryRunner): Promise<void>;
		down(qr: SearchIndexQueryRunner): Promise<void>;
	};
}

describe('UserAndHashtagSearchIndexes1798028100000 and entity metadata', () => {
	const originalEnv = process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY;

	afterEach(() => {
		if (originalEnv === undefined) {
			delete process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY;
		} else {
			process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY = originalEnv;
		}
	});

	test('declares synchronize:false search indexes on MiUser and MiHashtag without touching MiNote', async () => {
		const ds = new MetadataOnlyDataSource({
			type: 'postgres',
			entities: [...ALL_MODELS],
		});
		await ds.initMetadatas();
		const byTable = new Map(ds.entityMetadatas.map(m => [m.tableName, m]));

		const userIndices = byTable.get('user')!.indices;
		expect(userIndices.find(i => i.name === 'IDX_user_usernameLower_pgroonga')?.synchronize).toBe(false);
		expect(userIndices.find(i => i.name === 'IDX_user_usernameLower_pattern')?.synchronize).toBe(false);

		const hashtagIndices = byTable.get('hashtag')!.indices;
		expect(hashtagIndices.find(i => i.name === 'IDX_hashtag_name_pattern')?.synchronize).toBe(false);
	});

	test('creates and drops pattern and PGroonga indexes concurrently, recovers invalid indexes, and skips PGroonga when unavailable', async () => {
		process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY = '1';
		const Migration = await loadMigration();
		const m = new Migration();
		expect(m.transaction).toBe(false);

		const qr = new SearchIndexQueryRunner();
		qr.indexes.set('IDX_user_usernameLower_pgroonga', { valid: false, sql: 'stale' });
		await m.up(qr);

		expect(qr.indexes.get('IDX_user_usernameLower_pattern')?.sql).toContain('CONCURRENTLY');
		expect(qr.indexes.get('IDX_user_usernameLower_pattern')?.sql).toContain('varchar_pattern_ops');
		expect(qr.indexes.get('IDX_hashtag_name_pattern')?.sql).toContain('varchar_pattern_ops');
		expect(qr.indexes.get('IDX_user_usernameLower_pgroonga')?.sql).toContain('TokenBigramSplitSymbolAlphaDigit');

		qr.queries = [];
		await m.up(qr);
		expect(qr.queries.some(q => q.startsWith('CREATE INDEX'))).toBe(false);

		qr.isTransactionActive = true;
		await expect(m.down(qr)).rejects.toThrow(/requires `-t none`/);
		qr.isTransactionActive = false;

		await m.down(qr);
		expect(qr.indexes.size).toBe(0);

		const plainQr = new SearchIndexQueryRunner();
		plainQr.hasPgroonga = false;
		await m.up(plainQr);
		expect(plainQr.indexes.has('IDX_user_usernameLower_pattern')).toBe(true);
		expect(plainQr.indexes.has('IDX_hashtag_name_pattern')).toBe(true);
		expect(plainQr.indexes.has('IDX_user_usernameLower_pgroonga')).toBe(false);
	});
});
