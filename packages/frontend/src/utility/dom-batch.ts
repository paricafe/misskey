/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const readQueue: (() => void)[] = [];
const writeQueue: (() => void)[] = [];
let scheduled = false;

function flushDomBatch(): void {
	scheduled = false;
	const reads = readQueue.splice(0, readQueue.length);
	for (let i = 0; i < reads.length; i++) {
		reads[i]();
	}
	const writes = writeQueue.splice(0, writeQueue.length);
	for (let i = 0; i < writes.length; i++) {
		writes[i]();
	}
	if (readQueue.length > 0 || writeQueue.length > 0) {
		ensureScheduled();
	}
}

function ensureScheduled(): void {
	if (scheduled) return;
	scheduled = true;
	if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
		window.requestAnimationFrame(flushDomBatch);
	} else {
		queueMicrotask(flushDomBatch);
	}
}

export function scheduleDomRead(fn: () => void): void {
	readQueue.push(fn);
	ensureScheduled();
}

export function scheduleDomWrite(fn: () => void): void {
	writeQueue.push(fn);
	ensureScheduled();
}
