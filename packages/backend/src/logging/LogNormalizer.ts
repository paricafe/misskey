/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Buffer } from 'node:buffer';
import type { LogAttributeValue, LogAttributes, SerializedError } from './types.js';

export type LogNormalizationProfile = 'standard' | 'detailed';
export type LogNormalizationLimits = { readonly maxDepth: number; readonly maxEntries: number; readonly maxStringBytes: number; readonly maxBytes: number };
export type LogRedactor = (path: readonly string[], key: string) => boolean;
export type LogNormalizationOptions = { readonly profile?: LogNormalizationProfile; readonly limits?: Partial<LogNormalizationLimits>; readonly redactor?: LogRedactor };

export const STANDARD_LOG_NORMALIZATION_LIMITS: LogNormalizationLimits = { maxDepth: 6, maxEntries: 100, maxStringBytes: 8 * 1024, maxBytes: 64 * 1024 };
export const DETAILED_LOG_NORMALIZATION_LIMITS: LogNormalizationLimits = { maxDepth: 10, maxEntries: 1000, maxStringBytes: 64 * 1024, maxBytes: 256 * 1024 };

const REDACTED = '[REDACTED]', CIRCULAR = '[Circular]', TRUNCATED = '[Truncated]', UNSUPPORTED = '[Unsupported]';
const SENSITIVE_PARTS = [
	'password', 'passwd', 'passphrase', 'token', 'secret', 'authorization', 'cookie', 'apikey', 'privatekey',
	'credential', 'captcha', 'hcaptcharesponse', 'grecaptcharesponse', 'turnstileresponse', 'mcaptcharesponse', 'testcaptcharesponse',
];

export function defaultLogRedactor(_path: readonly string[], key: string): boolean {
	const norm = key.toLowerCase().replace(/[-_.\s]/g, '');
	return norm === 'i' || SENSITIVE_PARTS.some(p => norm.includes(p));
}

export function resolveLogNormalizationLimits(options: LogNormalizationOptions = {}): LogNormalizationLimits {
	const limits = { ...(options.profile === 'detailed' ? DETAILED_LOG_NORMALIZATION_LIMITS : STANDARD_LOG_NORMALIZATION_LIMITS), ...options.limits };
	return {
		maxDepth: Math.max(0, limits.maxDepth), maxEntries: Math.max(0, limits.maxEntries),
		maxStringBytes: Math.max(1, limits.maxStringBytes), maxBytes: Math.max(2, limits.maxBytes),
	};
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const attrMap = () => Object.create(null) as Record<string, LogAttributeValue>;
const byteLen = (v: string) => Buffer.byteLength(v, 'utf8');
const serLen = (v: LogAttributeValue) => byteLen(JSON.stringify(v));
const safeStr = (v: unknown) => { try { return String(v); } catch { return UNSUPPORTED; } };
const isErr = (v: unknown): v is Error => { try { return v instanceof Error; } catch { return false; } };
const readProp = (v: Record<string, unknown>, k: string) => { try { return v[k]; } catch { return `${UNSUPPORTED}: property access failed`; } };

function maxPrefix(value: string, suffix: string, maxBytes: number): number {
	let used = byteLen(suffix), i = 0;
	while (i < value.length) {
		// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
		const cp = value.codePointAt(i)!;
		const cb = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
		if (used + cb > maxBytes) break;
		used += cb;
		i += cp < 0x10000 ? 1 : 2;
	}
	return i;
}

function normalizeStr(value: string, maxBytes: number): string {
	if (byteLen(value) <= maxBytes) return value;
	const suffix = `…${TRUNCATED}`;
	return byteLen(suffix) > maxBytes ? value.slice(0, maxPrefix(value, '', maxBytes)) : value.slice(0, maxPrefix(value, suffix, maxBytes)) + suffix;
}

function normalizeValue(v: unknown, path: readonly string[], depth: number, seen: WeakSet<object>, limits: LogNormalizationLimits, redactor: LogRedactor): LogAttributeValue {
	if (v === null) return null;
	if (typeof v === 'string') return normalizeStr(v, limits.maxStringBytes);
	if (typeof v === 'boolean') return v;
	if (typeof v === 'number') return Number.isFinite(v) ? v : safeStr(v);
	if (typeof v === 'bigint') return v.toString(10);
	if (v === undefined) return `${UNSUPPORTED}: undefined`;
	if (typeof v === 'function' || typeof v === 'symbol') return `${UNSUPPORTED}: ${typeof v}`;
	let isArr = false;
	try {
		if (v instanceof Date) return normalizeStr(v.toISOString(), limits.maxStringBytes);
		isArr = Array.isArray(v);
		if (!isArr && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return `${UNSUPPORTED}: object`;
	} catch { return `${UNSUPPORTED}: object access failed`; }
	if (seen.has(v)) return CIRCULAR;
	if (depth >= limits.maxDepth) return TRUNCATED;
	seen.add(v);
	try {
		if (isArr) {
			const arr = v as readonly unknown[], n = Math.min(arr.length, limits.maxEntries);
			const res = Array.from({ length: n }, (_, i) => normalizeValue(arr[i], [...path, String(i)], depth + 1, seen, limits, redactor));
			if (arr.length > n) res.push(TRUNCATED);
			return res;
		}
		const res = attrMap(), keys = Object.keys(v).sort(), n = Math.min(keys.length, limits.maxEntries);
		for (let i = 0; i < n; i++) {
			const k = keys[i];
			res[k] = redactor(path, k) ? REDACTED : normalizeValue(readProp(v as Record<string, unknown>, k), [...path, k], depth + 1, seen, limits, redactor);
		}
		if (keys.length > n) res[TRUNCATED] = TRUNCATED;
		return res;
	} catch { return `${UNSUPPORTED}: object access failed`; } finally { seen.delete(v); }
}

function trimToByteLimit(value: LogAttributeValue, maxBytes: number): LogAttributeValue {
	if (serLen(value) <= maxBytes) return value;
	if (typeof value === 'string') return normalizeStr(value, maxBytes);
	if (Array.isArray(value)) {
		const res: LogAttributeValue[] = [];
		for (const item of value) {
			const t = trimToByteLimit(item, maxBytes);
			if (serLen([...res, t]) > maxBytes) break;
			res.push(t);
		}
		if (res.length < value.length && serLen([...res, TRUNCATED]) <= maxBytes) res.push(TRUNCATED);
		return res;
	}
	if (isObj(value)) {
		const res = attrMap();
		for (const k of Object.keys(value).sort()) {
			const cand = Object.assign(attrMap(), res, { [k]: trimToByteLimit(value[k], maxBytes) });
			if (serLen(cand) > maxBytes) break;
			res[k] = cand[k];
		}
		if (Object.keys(res).length < Object.keys(value).length) {
			const cand = Object.assign(attrMap(), res, { [TRUNCATED]: TRUNCATED });
			if (serLen(cand) <= maxBytes) return cand;
		}
		return res;
	}
	return TRUNCATED;
}

export function normalizeLogAttributes(value: unknown, options: LogNormalizationOptions = {}): LogAttributes {
	const limits = resolveLogNormalizationLimits(options);
	const normalized = normalizeValue(value, [], 0, new WeakSet(), limits, options.redactor ?? defaultLogRedactor);
	const root = isObj(normalized) && !Array.isArray(normalized) ? normalized : { value: normalized };
	return trimToByteLimit(root as LogAttributes, limits.maxBytes) as LogAttributes;
}

export function normalizeLogValue(value: unknown, options: LogNormalizationOptions = {}): LogAttributeValue {
	const limits = resolveLogNormalizationLimits(options);
	return trimToByteLimit(normalizeValue(value, [], 0, new WeakSet(), limits, options.redactor ?? defaultLogRedactor), limits.maxBytes);
}

export function findLegacyLogError(value: unknown): unknown {
	if (isErr(value)) return value;
	if (!isObj(value)) return undefined;
	for (const key of ['e', 'err', 'error', 'stack']) {
		const c = readProp(value, key);
		if (isErr(c)) return c;
	}
	return undefined;
}

const isErrorLike = (v: unknown): v is Record<string, unknown> => isObj(v) && (() => {
	try { return ['name', 'message', 'stack', 'cause'].some(k => k in v); } catch { return false; }
})();

function serializeErrorValue(v: unknown, depth: number, seen: WeakSet<object>, limits: LogNormalizationLimits, redactor: LogRedactor): SerializedError {
	if (!isObj(v)) return { type: v === null ? 'null' : typeof v, message: normalizeStr(safeStr(v), limits.maxStringBytes) };
	if (seen.has(v)) return { type: 'CircularError', message: CIRCULAR };
	seen.add(v);
	try {
		const name = readProp(v, 'name'), msg = readProp(v, 'message'), stack = readProp(v, 'stack'), cause = readProp(v, 'cause'), ctor = readProp(v, 'constructor');
		const ctorName = typeof ctor === 'function' || isObj(ctor) ? readProp(ctor as Record<string, unknown>, 'name') : undefined;
		const type = normalizeStr(typeof name === 'string' && name.length > 0 ? name : typeof ctorName === 'string' && ctorName.length > 0 ? ctorName : 'Error', limits.maxStringBytes);
		const res: { type: string; message: string; stack?: string; cause?: SerializedError | LogAttributeValue } = {
			type, message: normalizeStr(typeof msg === 'string' ? msg : safeStr(v), limits.maxStringBytes),
		};
		if (typeof stack === 'string') res.stack = normalizeStr(stack, limits.maxStringBytes);
		if (cause !== undefined) {
			res.cause = depth < limits.maxDepth
				? (isErr(cause) || isErrorLike(cause) ? serializeErrorValue(cause, depth + 1, seen, limits, redactor) : normalizeValue(cause, ['cause'], depth + 1, seen, limits, redactor))
				: TRUNCATED;
		}
		return res;
	} finally { seen.delete(v); }
}

export function serializeLogError(value: unknown, options: LogNormalizationOptions = {}): SerializedError | undefined {
	if (value === undefined || value === null) return undefined;
	const limits = resolveLogNormalizationLimits(options);
	if (limits.maxBytes < 24) return undefined;
	const ser = serializeErrorValue(value, 0, new WeakSet(), limits, options.redactor ?? defaultLogRedactor);
	const reqLimit = Math.max(0, Math.floor((limits.maxBytes - 24) / 2));
	const res: { type: string; message: string; stack?: string; cause?: SerializedError | LogAttributeValue } = {
		type: normalizeStr(ser.type, reqLimit), message: normalizeStr(ser.message, reqLimit),
	};
	if (serLen(res as unknown as LogAttributeValue) > limits.maxBytes) return { type: '', message: '' };
	if (ser.stack != null && serLen({ ...res, stack: ser.stack } as unknown as LogAttributeValue) <= limits.maxBytes) res.stack = ser.stack;
	if (ser.cause != null) {
		const cause = typeof ser.cause === 'object' ? trimToByteLimit(ser.cause as LogAttributeValue, limits.maxBytes) : ser.cause;
		if (serLen({ ...res, cause } as unknown as LogAttributeValue) <= limits.maxBytes) res.cause = cause as SerializedError | LogAttributeValue;
	}
	return res;
}
