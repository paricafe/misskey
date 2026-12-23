/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isConcurrentIndexMigrationEnabled } from '../migration/js/migration-config.js';
import db from '../ormconfig.js';

const indexes = [
	['IDX_065d4d8f3b5adb4a08841eae3c', 'user', '"name" pgroonga_varchar_full_text_search_ops_v2', ''],
	['IDX_user_usernameLower_pgroonga', 'user', '"usernameLower" pgroonga_varchar_full_text_search_ops_v2', " WITH (tokenizer='TokenBigramSplitSymbolAlphaDigit')"],
	['IDX_fcb770976ff8240af5799e3ffc', 'user_profile', '"description" pgroonga_varchar_full_text_search_ops_v2', ''],
	['IDX_note_search_text', 'note', 'note_search_text("text", "replyId")', ''],
];

await db.initialize();
try {
	if (await db.showMigrations()) throw new Error('Run pending migrations before creating PGroonga indexes.');
	const extensions = await db.query(`SELECT 1 FROM pg_extension WHERE extname = 'pgroonga'`);
	if (!extensions.length) throw new Error('Enable the pgroonga extension in this database first.');

	const concurrently = isConcurrentIndexMigrationEnabled() ? 'CONCURRENTLY' : '';
	for (const [name, table, expression, withOptions] of indexes) {
		await db.query(`CREATE INDEX ${concurrently} IF NOT EXISTS "${name}" ON "${table}" USING pgroonga (${expression})${withOptions}`);
		const rows = await db.query(`
			SELECT 1 FROM pg_index i
			JOIN pg_class c ON c.oid = i.indexrelid
			JOIN pg_am am ON am.oid = c.relam
			WHERE i.indexrelid = to_regclass($1) AND i.indrelid = to_regclass($2)
				AND i.indisvalid AND am.amname = 'pgroonga'
		`, [`"${name}"`, `"${table}"`]);
		if (!rows.length) throw new Error(`Check the conflicting or invalid index "${name}" before retrying.`);
		console.info(`PGroonga index ready: ${name}`);
	}
} finally {
	await db.destroy();
}
