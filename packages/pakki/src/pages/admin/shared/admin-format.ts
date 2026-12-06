/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

let localIdSeq = 0;

export function genAdminLocalId(): string {
	localIdSeq += 1;
	return `adm_${Date.now().toString(36)}_${localIdSeq.toString(36)}`;
}

export function formatPakkiKmg(value: number, fractionDigits = 1): string {
	const abs = Math.abs(value);
	if (abs >= 1_000_000_000) {
		return `${(value / 1_000_000_000).toFixed(fractionDigits)}G`;
	}
	if (abs >= 1_000_000) {
		return `${(value / 1_000_000).toFixed(fractionDigits)}M`;
	}
	if (abs >= 1_000) {
		return `${(value / 1_000).toFixed(fractionDigits)}K`;
	}
	return String(value);
}

export function formatPakkiDurationCompact(ms: number): string {
	const abs = Math.abs(ms);
	if (abs < 1_000) return `${Math.round(ms)}ms`;
	if (abs < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
	if (abs < 3_600_000) return `${(ms / 60_000).toFixed(1)}m`;
	return `${(ms / 3_600_000).toFixed(1)}h`;
}

export function formatDateTimeLocalInput(source: string | Date | number | null | undefined): string {
	if (source == null || source === '') return '';
	const dt = source instanceof Date ? source : new Date(source);
	if (Number.isNaN(dt.getTime())) return '';
	const yyyy = String(dt.getFullYear()).padStart(4, '0');
	const mm = String(dt.getMonth() + 1).padStart(2, '0');
	const dd = String(dt.getDate()).padStart(2, '0');
	const hh = String(dt.getHours()).padStart(2, '0');
	const min = String(dt.getMinutes()).padStart(2, '0');
	return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

export function toEpochMsFromLocalInput(val: string | null | undefined): number | null {
	if (!val || val.trim() === '') return null;
	const ts = new Date(val).getTime();
	return Number.isFinite(ts) ? ts : null;
}

export function deepEqualJson(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
		return false;
	}
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i += 1) {
			if (!deepEqualJson(a[i], b[i])) return false;
		}
		return true;
	}
	const recA = a as Record<string, unknown>;
	const recB = b as Record<string, unknown>;
	const keysA = Object.keys(recA);
	const keysB = Object.keys(recB);
	if (keysA.length !== keysB.length) return false;
	for (const key of keysA) {
		if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
		if (!deepEqualJson(recA[key], recB[key])) return false;
	}
	return true;
}

export function deepCloneJson<T>(value: T): T {
	if (value === null || typeof value !== 'object') return value;
	if (Array.isArray(value)) {
		return value.map((item) => deepCloneJson(item)) as unknown as T;
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		out[k] = deepCloneJson(v);
	}
	return out as T;
}
