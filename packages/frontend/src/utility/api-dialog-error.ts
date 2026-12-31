/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { ComponentPublicInstance } from 'vue';

const NON_BUSINESS_API_ERROR_CODES = new Set([
	'INTERNAL_ERROR',
	'PROXY_GATEWAY_ERROR',
	'INVALID_PROXY_RESPONSE',
	'NETWORK_TIMEOUT',
	'RESPONSE_STREAM_READ_ERROR',
]);

const handledApiDialogBusinessErrors = new WeakSet<object>();

export function isApiDialogBusinessRejection(err: unknown): err is object {
	if (err === null || typeof err !== 'object' || Array.isArray(err)) return false;
	if (
		err instanceof TypeError
		|| err instanceof ReferenceError
		|| err instanceof RangeError
		|| err instanceof SyntaxError
	) {
		return false;
	}
	const record = err as Record<string, unknown>;
	if (typeof record.code !== 'string' || record.code.length === 0) return false;
	if (NON_BUSINESS_API_ERROR_CODES.has(record.code)) return false;
	if (record.kind === 'server') return false;
	const rawStatus = typeof record.httpStatus === 'number'
		? record.httpStatus
		: (typeof record.httpStatusCode === 'number' ? record.httpStatusCode : null);
	if (rawStatus !== null && (rawStatus < 400 || rawStatus >= 500)) return false;
	return record.kind === 'client'
		|| record.kind === 'permission'
		|| (rawStatus !== null && rawStatus >= 400 && rawStatus < 500);
}

export function markHandledApiDialogBusinessError(err: unknown): void {
	if (isApiDialogBusinessRejection(err)) {
		handledApiDialogBusinessErrors.add(err);
	}
}

export function isHandledApiDialogBusinessError(err: unknown): boolean {
	return err !== null && typeof err === 'object' && handledApiDialogBusinessErrors.has(err);
}

export function createVueAppErrorHandler(
	onBoundaryCrash: (err: unknown, componentHint?: string) => void,
	prevErrorHandler?: (err: unknown, instance: ComponentPublicInstance | null, info: string) => void,
): (err: unknown, vm: ComponentPublicInstance | null, info: string) => void {
	return (err, vm, info) => {
		if (isHandledApiDialogBusinessError(err)) return;
		const compName = vm?.$options?.__name || vm?.$options?.name || '';
		const hint = compName && info ? `${compName}:${info}` : (compName || info || undefined);
		onBoundaryCrash(err, hint);
		if (prevErrorHandler) {
			prevErrorHandler(err, vm, info);
		} else {
			console.error(err);
		}
	};
}
