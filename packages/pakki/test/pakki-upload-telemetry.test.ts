/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as telemetry from '@@/js/telemetry/index.js';
import { pakkiUploadFileWithProgress } from '@/runtime/api.js';

class UploadRequest extends window.EventTarget {
	static latest: UploadRequest;
	status = 0;
	responseText = '{"id":"uploaded"}';
	upload = new window.EventTarget();
	open = vi.fn();
	send = vi.fn();
	abort = () => this.dispatchEvent(new window.Event('abort'));

	constructor() {
		super();
		UploadRequest.latest = this;
	}
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('Pakki file upload telemetry', () => {
	it('counts each upload exactly once including cancellation', async () => {
		vi.stubGlobal('XMLHttpRequest', UploadRequest);
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		const histogram = vi.spyOn(telemetry, 'recordTelemetryHistogram');
		for (const result of [200, 413, 502, 'error', 'cancel'] as const) {
			const { filePromise, abort } = pakkiUploadFileWithProgress(new File(['file'], 'file.txt'));
			const xhr = UploadRequest.latest;
			if (typeof result === 'number') {
				xhr.status = result;
				xhr.dispatchEvent(new window.Event('load'));
			} else if (result === 'cancel') abort();
			else xhr.dispatchEvent(new window.Event('error'));
			if (result === 200) await expect(filePromise).resolves.toMatchObject({ id: 'uploaded' });
			else await expect(filePromise).rejects.toBeInstanceOf(Error);
			abort();
		}
		expect(counter.mock.calls.map(([name]) => name)).toEqual([
			'upload_ok', 'upload_fail', 'upload_4xx', 'upload_fail', 'upload_5xx', 'upload_fail', 'upload_network', 'upload_cancel',
		]);
		expect(histogram).toHaveBeenCalledTimes(5);
		expect(histogram).toHaveBeenCalledWith('upload_duration_ms', 'global', expect.any(Number));
	});
});
