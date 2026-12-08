/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { FileInfoService } from './FileInfoService.js';

function createService() {
	return new FileInfoService(
		{} as never,
		{ getLogger: () => ({ createSubLogger: () => ({ info: vi.fn(), warn: vi.fn() }), info: vi.fn(), warn: vi.fn() }) } as never,
	);
}

describe('FileInfoService', () => {
	test('falls back to octet-stream when filename extension or basename matches Object.prototype properties', async () => {
		const svc = createService();
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'misskey-file-info-'));
		try {
			const filePath = path.join(tmpDir, 'blob.bin');
			fs.writeFileSync(filePath, Buffer.from([0x00, 0x01, 0x02, 0xff]));

			for (const fileName of ['payload.toString', 'constructor', 'payload.valueOf', 'payload.hasOwnProperty', 'payload.__proto__']) {
				const info = await svc.getFileInfo(filePath, { fileName, skipSensitiveDetection: true });
				expect(info.type).toEqual({ mime: 'application/octet-stream', ext: null });
			}

			expect((await svc.getFileInfo(filePath, { fileName: 'notes.txt', skipSensitiveDetection: true })).type).toEqual({ mime: 'text/plain', ext: 'txt' });
			expect((await svc.getFileInfo(filePath, { fileName: 'data.csv', skipSensitiveDetection: true })).type).toEqual({ mime: 'text/csv', ext: 'csv' });
			expect((await svc.getFileInfo(filePath, { fileName: 'config.json', skipSensitiveDetection: true })).type).toEqual({ mime: 'application/json', ext: 'json' });
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	test('fixMime normalizes known MIME aliases and passes unknown or Object.prototype strings verbatim', () => {
		const svc = createService();
		expect(svc.fixMime('audio/x-flac')).toBe('audio/flac');
		expect(svc.fixMime('audio/vnd.wave')).toBe('audio/wav');
		for (const mime of ['toString', 'constructor', '__proto__', 'application/octet-stream']) {
			expect(svc.fixMime(mime)).toBe(mime);
		}
	});
});
