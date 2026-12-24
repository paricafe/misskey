/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const PARI_WIRE_HEADER = 'X-Pari-Wire';
export const PARI_WIRE_VERSION = '1';
export const DEFAULT_PARI_WIRE_MIN_SAVINGS_BYTES = 256;

export type PariWireEnvelope = {
	__pariWire: 1;
	u: Record<string, unknown>[];
	'e'?: string[];
	d: unknown;
};

export type PariWireEncodeOptions = {
	minSavingsBytes?: number;
};

export type PariWireEncodeResult<T = unknown> =
	| { encoded: true; body: PariWireEnvelope }
	| { encoded: false; body: T };

const USER_LITE_ALLOWED_KEYS = new Set<string>([
	'id',
	'name',
	'username',
	'host',
	'avatarUrl',
	'avatarBlurhash',
	'avatarDecorations',
	'isBot',
	'isCat',
	'requireSigninToViewContents',
	'makeNotesFollowersOnlyBefore',
	'makeNotesHiddenBefore',
	'approved',
	'instance',
	'emojis',
	'onlineStatus',
	'badgeRoles',
]);

const RESERVED_SINGLE_KEYS = new Set<string>(['$u', '$e', '$esc']);
const MIN_EMOJI_URL_LENGTH = 16;
const ENVELOPE_BASE_OVERHEAD_BYTES = 28;
const ENVELOPE_WITH_EMOJI_OVERHEAD_BYTES = 35;
const EMOJI_MAP_WRAPPER_BYTES = 7;
const ESCAPE_WRAPPER_BYTES = 9;
const EXACT_THRESHOLD_MARGIN_BYTES = 64;
const USER_REF_BASE_BYTES = 7;

type UserStat = {
	sample: Record<string, unknown>;
	count: number;
	utf8Bytes: number;
};

type UserMemo = {
	canonicalKey: string;
	utf8Bytes: number;
};

function setOwnProp(target: Record<string, unknown>, key: string, value: unknown): void {
	if (key === '__proto__') {
		Object.defineProperty(target, key, {
			value,
			writable: true,
			enumerable: true,
			configurable: true,
		});
	} else {
		target[key] = value;
	}
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object') return false;
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function isStandardDate(value: object): value is Date {
	return value instanceof Date
		&& Object.getPrototypeOf(value) === Date.prototype
		&& value.toJSON === Date.prototype.toJSON;
}

function hasCustomToJson(value: object): boolean {
	return !isStandardDate(value) && typeof (value as { toJSON?: unknown }).toJSON === 'function';
}

function isJsonSerializablePropertyValue(value: unknown): boolean {
	return value !== undefined && typeof value !== 'function' && typeof value !== 'symbol';
}

function getDefinedOwnKeys(obj: Record<string, unknown>): string[] {
	const keys = Object.keys(obj);
	const defined: string[] = [];
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		if (isJsonSerializablePropertyValue(obj[key])) {
			defined.push(key);
		}
	}
	return defined;
}

function utf8ByteLength(str: string): number {
	let bytes = 0;
	for (let i = 0; i < str.length; i++) {
		const code = str.charCodeAt(i);
		if (code < 0x80) {
			bytes += 1;
		} else if (code < 0x800) {
			bytes += 2;
		} else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
			const next = str.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				i += 1;
			} else {
				bytes += 3;
			}
		} else {
			bytes += 3;
		}
	}
	return bytes;
}

function isPureEmojiUrlMap(value: unknown): value is Record<string, string> {
	if (!isPlainObject(value) || hasCustomToJson(value)) return false;
	const definedKeys = getDefinedOwnKeys(value);
	if (definedKeys.length === 0) return false;
	for (let i = 0; i < definedKeys.length; i++) {
		if (typeof value[definedKeys[i]] !== 'string') return false;
	}
	return true;
}

function isPureUserLite(value: unknown): value is Record<string, unknown> {
	if (!isPlainObject(value)) return false;
	const definedKeys = getDefinedOwnKeys(value);
	for (let i = 0; i < definedKeys.length; i++) {
		if (!USER_LITE_ALLOWED_KEYS.has(definedKeys[i])) return false;
	}
	if (typeof value.id !== 'string' || value.id.length === 0) return false;
	if (typeof value.username !== 'string') return false;
	if (!Object.hasOwn(value, 'host') || (value.host !== null && typeof value.host !== 'string')) return false;
	if (!Object.hasOwn(value, 'avatarUrl') || (value.avatarUrl !== null && typeof value.avatarUrl !== 'string')) return false;
	if (!Array.isArray(value.avatarDecorations)) return false;
	if (value.emojis !== undefined) {
		if (!isPlainObject(value.emojis)) return false;
		const emojiKeys = getDefinedOwnKeys(value.emojis);
		for (let i = 0; i < emojiKeys.length; i++) {
			if (typeof value.emojis[emojiKeys[i]] !== 'string') return false;
		}
	}
	return true;
}

function isUserLikeObject(parent: Record<string, unknown>): boolean {
	return typeof parent.id === 'string'
		&& typeof parent.username === 'string'
		&& Object.hasOwn(parent, 'host')
		&& Array.isArray(parent.avatarDecorations);
}

function isNoteLikeObject(parent: Record<string, unknown>): boolean {
	return typeof parent.id === 'string'
		&& typeof parent.userId === 'string'
		&& typeof parent.createdAt === 'string'
		&& typeof parent.visibility === 'string';
}

function isEligibleEmojiProperty(
	parent: Record<string, unknown>,
	propKey: string,
	propVal: unknown,
): propVal is Record<string, string> {
	const allowed = (propKey === 'emojis' && isUserLikeObject(parent))
		|| ((propKey === 'emojis' || propKey === 'reactionEmojis') && isNoteLikeObject(parent));
	return allowed && isPureEmojiUrlMap(propVal);
}

function canonicalizeJson(value: unknown, activeAncestors: Set<object>): string | null {
	if (value === null) return 'null';
	const t = typeof value;
	if (t === 'string' || t === 'boolean') return JSON.stringify(value);
	if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
	if (t !== 'object') return 'null';

	const obj = value as object;
	if (activeAncestors.has(obj)) return null;

	if (isStandardDate(obj)) {
		return canonicalizeJson(obj.toJSON(), activeAncestors);
	}
	if (hasCustomToJson(obj)) return null;
	if (!Array.isArray(obj) && !isPlainObject(obj)) return null;

	activeAncestors.add(obj);
	try {
		if (Array.isArray(obj)) {
			const parts: string[] = [];
			for (let i = 0; i < obj.length; i++) {
				const item = obj[i];
				if (!isJsonSerializablePropertyValue(item)) {
					parts.push('null');
				} else {
					const serialized = canonicalizeJson(item, activeAncestors);
					if (serialized === null) return null;
					parts.push(serialized);
				}
			}
			return `[${parts.join(',')}]`;
		}

		const keys = getDefinedOwnKeys(obj).sort();
		const parts: string[] = [];
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			const serialized = canonicalizeJson(obj[key], activeAncestors);
			if (serialized === null) return null;
			parts.push(`${JSON.stringify(key)}:${serialized}`);
		}
		return `{${parts.join(',')}}`;
	} finally {
		activeAncestors.delete(obj);
	}
}

function clonePlainShallow(source: Record<string, unknown>): Record<string, unknown> {
	const copy: Record<string, unknown> = {};
	const keys = Object.keys(source);
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		setOwnProp(copy, key, source[key]);
	}
	return copy;
}

function cloneDecodedUserLite(template: Record<string, unknown>): Record<string, unknown> {
	const copy = clonePlainShallow(template);
	if (Array.isArray(copy.avatarDecorations)) {
		copy.avatarDecorations = copy.avatarDecorations.map((item) => (
			isPlainObject(item) ? clonePlainShallow(item) : item
		));
	}
	if (isPlainObject(copy.emojis)) {
		copy.emojis = clonePlainShallow(copy.emojis);
	}
	if (isPlainObject(copy.instance)) {
		copy.instance = clonePlainShallow(copy.instance);
	}
	if (Array.isArray(copy.badgeRoles)) {
		copy.badgeRoles = copy.badgeRoles.map((item) => (
			isPlainObject(item) ? clonePlainShallow(item) : item
		));
	}
	return copy;
}

function isPositiveIntegerIndex(value: unknown, length: number): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length;
}

function decodeValue(
	node: unknown,
	uTable: Record<string, unknown>[] | null,
	eTable: string[],
): unknown {
	if (Array.isArray(node)) {
		const out: unknown[] = new Array(node.length);
		for (let i = 0; i < node.length; i++) {
			out[i] = decodeValue(node[i], uTable, eTable);
		}
		return out;
	}
	if (!isPlainObject(node)) {
		return node;
	}

	const keys = Object.keys(node);
	if (keys.length === 1) {
		const onlyKey = keys[0];
		if (onlyKey === '$u') {
			const idx = node.$u;
			if (uTable === null || !isPositiveIntegerIndex(idx, uTable.length)) {
				throw new Error('Invalid PariWire user reference');
			}
			return cloneDecodedUserLite(uTable[idx]);
		}
		if (onlyKey === '$e') {
			const rawMap = node.$e;
			if (!isPlainObject(rawMap)) {
				throw new Error('Invalid PariWire emoji map');
			}
			const out: Record<string, string> = {};
			const mapKeys = Object.keys(rawMap);
			for (let i = 0; i < mapKeys.length; i++) {
				const mapKey = mapKeys[i];
				const rawVal = rawMap[mapKey];
				if (typeof rawVal === 'number') {
					if (!isPositiveIntegerIndex(rawVal, eTable.length)) {
						throw new Error('Invalid PariWire emoji reference');
					}
					setOwnProp(out, mapKey, eTable[rawVal]);
				} else if (typeof rawVal === 'string') {
					setOwnProp(out, mapKey, rawVal);
				} else {
					throw new Error('Invalid PariWire emoji value');
				}
			}
			return out;
		}
		if (onlyKey === '$esc') {
			const inner = node.$esc;
			if (!isPlainObject(inner)) {
				throw new Error('Invalid PariWire escaped object');
			}
			const out: Record<string, unknown> = {};
			const innerKeys = Object.keys(inner);
			for (let i = 0; i < innerKeys.length; i++) {
				const innerKey = innerKeys[i];
				setOwnProp(out, innerKey, decodeValue(inner[innerKey], uTable, eTable));
			}
			return out;
		}
	}

	const out: Record<string, unknown> = {};
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		setOwnProp(out, key, decodeValue(node[key], uTable, eTable));
	}
	return out;
}

export function encodePariWirePayload<T = unknown>(
	payload: T,
	options?: PariWireEncodeOptions,
): PariWireEncodeResult<T> {
	if (payload === null || typeof payload !== 'object') {
		return { encoded: false, body: payload };
	}

	const minSavingsBytes = options?.minSavingsBytes ?? DEFAULT_PARI_WIRE_MIN_SAVINGS_BYTES;
	const activeAncestors = new Set<object>();
	const userMemo = new WeakMap<object, UserMemo>();
	const userStats = new Map<string, UserStat>();
	const inlineEmojiMaps: Record<string, string>[] = [];

	const collect = (node: unknown): boolean => {
		if (node === null || typeof node !== 'object') return true;
		if (activeAncestors.has(node)) return false;
		if (hasCustomToJson(node)) return false;
		if (isStandardDate(node)) return true;
		if (!Array.isArray(node) && !isPlainObject(node)) return false;

		if (isPureUserLite(node)) {
			let memo = userMemo.get(node);
			if (memo === undefined) {
				const canonicalKey = canonicalizeJson(node, activeAncestors);
				if (canonicalKey === null) return false;
				memo = { canonicalKey, utf8Bytes: utf8ByteLength(canonicalKey) };
				userMemo.set(node, memo);
			}
			const existing = userStats.get(memo.canonicalKey);
			if (existing !== undefined) {
				existing.count += 1;
			} else {
				userStats.set(memo.canonicalKey, {
					sample: node,
					count: 1,
					utf8Bytes: memo.utf8Bytes,
				});
			}
			return true;
		}

		activeAncestors.add(node);
		try {
			if (Array.isArray(node)) {
				for (let i = 0; i < node.length; i++) {
					if (!collect(node[i])) return false;
				}
				return true;
			}
			if (isPlainObject(node)) {
				const keys = getDefinedOwnKeys(node);
				for (let i = 0; i < keys.length; i++) {
					const key = keys[i];
					const val = node[key];
					if (isEligibleEmojiProperty(node, key, val)) {
						inlineEmojiMaps.push(val);
					} else if (!collect(val)) {
						return false;
					}
				}
			}
			return true;
		} finally {
			activeAncestors.delete(node);
		}
	};

	if (!collect(payload)) {
		return { encoded: false, body: payload };
	}

	const userIndexByKey = new Map<string, number>();
	const dedupUserSamples: Record<string, unknown>[] = [];
	let userSavings = 0;

	for (const [key, stat] of userStats) {
		if (stat.count < 2) continue;
		const idx = dedupUserSamples.length;
		const refBytes = USER_REF_BASE_BYTES + String(idx).length;
		const itemSavings = (stat.count - 1) * stat.utf8Bytes - stat.count * refBytes - (idx > 0 ? 1 : 0);
		if (itemSavings <= 0) continue;
		userIndexByKey.set(key, idx);
		dedupUserSamples.push(stat.sample);
		userSavings += itemSavings;
	}

	const postUserEmojiMaps: Record<string, string>[] = [];
	for (const [key, stat] of userStats) {
		if (isPureEmojiUrlMap(stat.sample.emojis)) {
			const copies = userIndexByKey.has(key) ? 1 : stat.count;
			for (let i = 0; i < copies; i++) {
				postUserEmojiMaps.push(stat.sample.emojis);
			}
		}
	}
	for (let i = 0; i < inlineEmojiMaps.length; i++) {
		postUserEmojiMaps.push(inlineEmojiMaps[i]);
	}

	const urlStats = new Map<string, { count: number; jsonBytes: number }>();
	for (let i = 0; i < postUserEmojiMaps.length; i++) {
		const map = postUserEmojiMaps[i];
		const keys = getDefinedOwnKeys(map);
		for (let j = 0; j < keys.length; j++) {
			const url = map[keys[j]];
			if (url.length < MIN_EMOJI_URL_LENGTH) continue;
			const existing = urlStats.get(url);
			if (existing !== undefined) {
				existing.count += 1;
			} else {
				urlStats.set(url, {
					count: 1,
					jsonBytes: utf8ByteLength(JSON.stringify(url)),
				});
			}
		}
	}

	let emojiIndexByUrl = new Map<string, number>();
	let eTable: string[] = [];
	let emojiSavings = 0;

	const computeEmojiSavings = (indexMap: Map<string, number>, table: string[]) => {
		const wrappedCounts = new Map<string, number>();
		let mapSavingsTotal = 0;
		for (let i = 0; i < postUserEmojiMaps.length; i++) {
			const map = postUserEmojiMaps[i];
			const keys = getDefinedOwnKeys(map);
			let mapSaving = -EMOJI_MAP_WRAPPER_BYTES;
			let replacedCount = 0;
			for (let j = 0; j < keys.length; j++) {
				const url = map[keys[j]];
				const idx = indexMap.get(url);
				if (idx === undefined) continue;
				const stat = urlStats.get(url);
				if (stat === undefined) continue;
				mapSaving += stat.jsonBytes - String(idx).length;
				replacedCount += 1;
			}
			if (replacedCount > 0 && mapSaving > 0) {
				mapSavingsTotal += mapSaving;
				for (let j = 0; j < keys.length; j++) {
					const url = map[keys[j]];
					if (indexMap.has(url)) {
						wrappedCounts.set(url, (wrappedCounts.get(url) ?? 0) + 1);
					}
				}
			}
		}
		let tableCost = 0;
		for (let i = 0; i < table.length; i++) {
			const stat = urlStats.get(table[i]);
			if (stat !== undefined) {
				tableCost += stat.jsonBytes + (i > 0 ? 1 : 0);
			}
		}
		return {
			netSavings: mapSavingsTotal - tableCost,
			wrappedCounts,
		};
	};

	const candidateUrls: string[] = [];
	for (const [url, stat] of urlStats) {
		if (stat.count < 2) continue;
		const provisionalSavings = (stat.count - 1) * (stat.jsonBytes + 1) - stat.count * 3;
		if (provisionalSavings > 0) {
			candidateUrls.push(url);
		}
	}

	if (candidateUrls.length > 0) {
		const provisionalMap = new Map<string, number>();
		for (let i = 0; i < candidateUrls.length; i++) {
			provisionalMap.set(candidateUrls[i], i);
		}
		const firstPass = computeEmojiSavings(provisionalMap, candidateUrls);
		const prunedUrls = candidateUrls.filter((url) => (firstPass.wrappedCounts.get(url) ?? 0) >= 2);
		if (prunedUrls.length > 0) {
			const finalMap = new Map<string, number>();
			for (let i = 0; i < prunedUrls.length; i++) {
				finalMap.set(prunedUrls[i], i);
			}
			const secondPass = computeEmojiSavings(finalMap, prunedUrls);
			if (secondPass.netSavings > 0) {
				emojiIndexByUrl = finalMap;
				eTable = prunedUrls;
				emojiSavings = secondPass.netSavings;
			}
		}
	}

	const envelopeOverheadBytes = eTable.length > 0
		? ENVELOPE_WITH_EMOJI_OVERHEAD_BYTES
		: ENVELOPE_BASE_OVERHEAD_BYTES;
	const estimatedNetSavings = userSavings + emojiSavings - envelopeOverheadBytes;
	if ((dedupUserSamples.length === 0 && eTable.length === 0) || estimatedNetSavings < minSavingsBytes) {
		return { encoded: false, body: payload };
	}

	let escapeOverheadBytes = 0;

	const encodeEmojiMap = (map: Record<string, string>): Record<string, unknown> => {
		const keys = getDefinedOwnKeys(map);
		if (emojiIndexByUrl.size > 0) {
			let mapSaving = -EMOJI_MAP_WRAPPER_BYTES;
			let replacedCount = 0;
			for (let i = 0; i < keys.length; i++) {
				const url = map[keys[i]];
				const idx = emojiIndexByUrl.get(url);
				if (idx === undefined) continue;
				const stat = urlStats.get(url);
				if (stat === undefined) continue;
				mapSaving += stat.jsonBytes - String(idx).length;
				replacedCount += 1;
			}
			if (replacedCount > 0 && mapSaving > 0) {
				const compact: Record<string, string | number> = {};
				for (let i = 0; i < keys.length; i++) {
					const key = keys[i];
					const url = map[key];
					const idx = emojiIndexByUrl.get(url);
					setOwnProp(compact, key, idx ?? url);
				}
				return { $e: compact };
			}
		}
		if (keys.length === 1 && RESERVED_SINGLE_KEYS.has(keys[0])) {
			const onlyKey = keys[0];
			const inner: Record<string, unknown> = {};
			setOwnProp(inner, onlyKey, map[onlyKey]);
			escapeOverheadBytes += ESCAPE_WRAPPER_BYTES;
			return { $esc: inner };
		}
		const plain: Record<string, string> = {};
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			setOwnProp(plain, key, map[key]);
		}
		return plain;
	};

	const encodeUserBody = (user: Record<string, unknown>): Record<string, unknown> => {
		const keys = getDefinedOwnKeys(user);
		const out: Record<string, unknown> = {};
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			const val = user[key];
			if (key === 'emojis' && isPureEmojiUrlMap(val)) {
				setOwnProp(out, key, encodeEmojiMap(val));
			} else {
				setOwnProp(out, key, encodeNode(val, false));
			}
		}
		return out;
	};

	const encodeNode = (node: unknown, allowUserRef = true): unknown => {
		if (node === null || typeof node !== 'object') return node;
		if (allowUserRef && isPureUserLite(node)) {
			const memo = userMemo.get(node);
			if (memo !== undefined) {
				const idx = userIndexByKey.get(memo.canonicalKey);
				if (idx !== undefined) {
					return { $u: idx };
				}
			}
			return encodeUserBody(node);
		}
		if (Array.isArray(node)) {
			const out: unknown[] = new Array(node.length);
			for (let i = 0; i < node.length; i++) {
				const item = node[i];
				out[i] = isJsonSerializablePropertyValue(item) ? encodeNode(item, allowUserRef) : null;
			}
			return out;
		}
		if (isPlainObject(node)) {
			const keys = getDefinedOwnKeys(node);
			if (keys.length === 1 && RESERVED_SINGLE_KEYS.has(keys[0])) {
				const onlyKey = keys[0];
				const inner: Record<string, unknown> = {};
				setOwnProp(inner, onlyKey, encodeNode(node[onlyKey], allowUserRef));
				escapeOverheadBytes += ESCAPE_WRAPPER_BYTES;
				return { $esc: inner };
			}
			const out: Record<string, unknown> = {};
			for (let i = 0; i < keys.length; i++) {
				const key = keys[i];
				const val = node[key];
				if (isEligibleEmojiProperty(node, key, val)) {
					setOwnProp(out, key, encodeEmojiMap(val));
				} else {
					setOwnProp(out, key, encodeNode(val, allowUserRef));
				}
			}
			return out;
		}
		return node;
	};

	const uTable: Record<string, unknown>[] = new Array(dedupUserSamples.length);
	for (let i = 0; i < dedupUserSamples.length; i++) {
		uTable[i] = encodeUserBody(dedupUserSamples[i]);
	}
	const d = encodeNode(payload, true);

	const body: PariWireEnvelope = { __pariWire: 1, u: uTable, d };
	if (eTable.length > 0) {
		body['e'] = eTable;
	}
	const adjustedNetSavings = estimatedNetSavings - escapeOverheadBytes;
	if (adjustedNetSavings < minSavingsBytes) {
		return { encoded: false, body: payload };
	}
	if (adjustedNetSavings < minSavingsBytes + EXACT_THRESHOLD_MARGIN_BYTES) {
		const rawBytes = utf8ByteLength(JSON.stringify(payload));
		const wireBytes = utf8ByteLength(JSON.stringify(body));
		if (rawBytes - wireBytes < minSavingsBytes) {
			return { encoded: false, body: payload };
		}
	}
	return {
		encoded: true,
		body,
	};
}

export function unpackPariWirePayload<T>(
	payload: unknown,
	wireHeaderValue?: string | null,
): T {
	if (wireHeaderValue?.trim() !== PARI_WIRE_VERSION) {
		return payload as T;
	}
	if (
		!isPlainObject(payload)
		|| payload.__pariWire !== 1
		|| !Array.isArray(payload.u)
		|| !Object.hasOwn(payload, 'd')
		|| (payload['e'] !== undefined && !Array.isArray(payload['e']))
	) {
		return payload as T;
	}

	const rawE = payload['e'] ?? [];
	const eTable: string[] = new Array(rawE.length);
	for (let i = 0; i < rawE.length; i++) {
		const item = rawE[i];
		if (typeof item !== 'string') {
			throw new Error('Invalid PariWire emoji table');
		}
		eTable[i] = item;
	}

	const uTable: Record<string, unknown>[] = new Array(payload.u.length);
	for (let i = 0; i < payload.u.length; i++) {
		const rawUser = payload.u[i];
		if (!isPlainObject(rawUser)) {
			throw new Error('Invalid PariWire user table');
		}
		const userKeys = Object.keys(rawUser);
		if (userKeys.length === 1 && RESERVED_SINGLE_KEYS.has(userKeys[0])) {
			throw new Error('Invalid PariWire user table entry');
		}
		const decodedUser: Record<string, unknown> = {};
		for (let j = 0; j < userKeys.length; j++) {
			const userKey = userKeys[j];
			setOwnProp(decodedUser, userKey, decodeValue(rawUser[userKey], null, eTable));
		}
		uTable[i] = decodedUser;
	}

	return decodeValue(payload.d, uTable, eTable) as T;
}
