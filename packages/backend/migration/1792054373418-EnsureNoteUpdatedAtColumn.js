/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Upstream Misskey dropped note.updatedAt in RevertNoteEdit1696388600237, which was removed
// from this fork's chain. Ensure the column exists before AlignNoteEditAndDriveFileSchema
// comments on it, while keeping existing timestamps intact on already-migrated pari instances.
export class EnsureNoteUpdatedAtColumn1792054373418 {
	name = 'EnsureNoteUpdatedAtColumn1792054373418';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "note" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP WITH TIME ZONE`);
	}

	async down(queryRunner) {
		// Intentionally preserve note.updatedAt so reverting never drops existing edit timestamps.
		await queryRunner.query(`SELECT 1`);
	}
}
