/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectNewMigration } from './check-migrations-policy.mjs';

const VALID_MIGRATION = `
export class AddClipFlags1796500000000 {
	name = 'AddClipFlags1796500000000';

	async up(queryRunner) {
		await queryRunner.query('SELECT 1');
	}

	async down(queryRunner) {
		await queryRunner.query('SELECT 1');
	}
}
`;

test('inspectNewMigration accepts valid ESM js migration and rejects ts/invalid/concurrently violations', () => {
	assert.deepEqual(inspectNewMigration('1796500000000-add-clip-flags.js', VALID_MIGRATION), []);

	assert.ok(
		inspectNewMigration('1796500000000-bad.ts', VALID_MIGRATION)
			.some((e) => e.includes('not .ts')),
	);

	const noDown = `
export class Foo1796500000000 {
	name = 'Foo1796500000000';
	async up(queryRunner) {
		await queryRunner.query('CREATE INDEX CONCURRENTLY idx ON t(c)');
	}
	async down(queryRunner) {
	}
}
`;
	const errs = inspectNewMigration('1796500000000-foo.js', noDown);
	assert.ok(errs.some((e) => e.includes('async down')));
	assert.ok(errs.some((e) => e.includes('CREATE INDEX CONCURRENTLY')));

	const spaceIndented = `
export class SpaceIndented1796500000000 {
    name = 'SpaceIndented1796500000000';

    async up(queryRunner) {
        if (true) {
            await queryRunner.query(\`SELECT '{}' AS obj\`);
        }
    }

    async down(queryRunner) {
        await queryRunner.query('SELECT 1');
    }
}
`;
	assert.deepEqual(inspectNewMigration('1796500000000-space-indented.js', spaceIndented), []);

	const commentOnlyDown = `
export class CommentOnly1796500000000 {
    name = 'CommentOnly1796500000000';
    async up(queryRunner) {
        await queryRunner.query('SELECT 1');
    }
    async down(queryRunner) {
        // intentionally empty
    }
}
`;
	assert.ok(
		inspectNewMigration('1796500000000-comment-only.js', commentOnlyDown)
			.some((e) => e.includes('async down')),
	);
});
