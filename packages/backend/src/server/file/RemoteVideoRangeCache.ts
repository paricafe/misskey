/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { IncomingHttpHeaders } from 'node:http';
import type { DownloadedFileResult } from './FileServerFileResolver.js';

const MAX_ENTRIES = 8;
const MAX_BYTES = 64 * 1024 * 1024;
const TTL_MS = 10_000;

type VideoFile = DownloadedFileResult & { size: number; reusable: boolean };
type Entry = {
	waiters?: PromiseWithResolvers<VideoFile | null>;
	readers: number;
	retained?: { file: VideoFile; timer: NodeJS.Timeout };
};

function lease(file: VideoFile, release = file.cleanup): VideoFile {
	let released = false;
	return {
		...file,
		cleanup: () => {
			if (released) return;
			released = true;
			release();
		},
	};
}

export function canRetainVideo(headers: IncomingHttpHeaders | undefined): boolean {
	if (!headers || headers.expires || headers['set-cookie'] || headers.vary === '*') return false;
	const age = Math.max(Number(headers.age ?? 0), headers.date ? (Date.now() - Date.parse(headers.date)) / 1000 : 0);
	return !headers['cache-control'] || headers['cache-control'].split(',').every(value => {
		const directive = value.trim();
		if (/^(?:public|immutable)$/i.test(directive)) return true;
		const maxAge = /^max-age=(\d+)$/i.exec(directive);
		return maxAge != null && Number(maxAge[1]) > age + TTL_MS / 1000;
	});
}

export class RemoteVideoRangeCache {
	private readonly entries = new Map<string, Entry>();
	private bytes = 0;

	public async acquire(key: string, download: (stopSharing?: () => void) => Promise<VideoFile>): Promise<VideoFile> {
		const existing = this.entries.get(key);
		if (existing) {
			existing.readers++;
			if (existing.retained) return this.share(existing.retained.file, existing);
			existing.waiters ??= Promise.withResolvers<VideoFile | null>();
			const file = await existing.waiters.promise;
			return file ? this.share(file, existing) : lease(await download());
		}
		if (this.entries.size >= MAX_ENTRIES) return lease(await download());
		const entry: Entry = { readers: 1 };
		this.entries.set(key, entry);
		const stopSharing = () => {
			if (this.entries.get(key) === entry) this.entries.delete(key);
			entry.waiters?.resolve(null);
		};

		let file: VideoFile;
		try {
			file = await download(stopSharing);
		} catch (error) {
			if (this.entries.get(key) === entry) this.entries.delete(key);
			entry.waiters?.reject(error);
			throw error;
		}
		if (!file.reusable) {
			stopSharing();
			return lease(file);
		}
		entry.waiters?.resolve(file);
		if (this.entries.get(key) === entry) {
			if (this.bytes + file.size <= MAX_BYTES) {
				this.bytes += file.size;
				entry.retained = { file, timer: setTimeout(() => this.evict(key, entry), TTL_MS).unref() };
			} else {
				this.entries.delete(key);
			}
		}

		return this.share(file, entry);
	}

	private share(file: VideoFile, entry: Entry) {
		return lease(file, () => {
			entry.readers--;
			if (!entry.retained && entry.readers === 0) file.cleanup();
		});
	}

	private evict(key: string, entry: Entry) {
		this.entries.delete(key);
		if (!entry.retained) return;
		const { file, timer } = entry.retained;
		entry.retained = undefined;
		clearTimeout(timer);
		this.bytes -= file.size;
		if (entry.readers === 0) file.cleanup();
	}

	public clear() {
		for (const [key, entry] of this.entries) this.evict(key, entry);
	}
}
