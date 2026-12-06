/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EntityNotFoundError, In } from 'typeorm';
import type { FindOptionsWhere } from 'typeorm';
import type { IdService } from '@/core/IdService.js';
import type { Packed } from '@/misc/json-schema.js';
import type { MiUser } from '@/models/User.js';
import type { UserEntityService } from './UserEntityService.js';

export function loadEntity<T extends { id: string }>(
	repo: { findOneByOrFail(where: { id: string }): Promise<T> },
	src: T | string,
): Promise<T> {
	return typeof src === 'object' ? Promise.resolve(src) : repo.findOneByOrFail({ id: src });
}

export async function resolveEntitiesById<T extends { id: string }>(
	repo: { findBy(where: FindOptionsWhere<T>): Promise<T[]> },
	srcs: (string | T)[],
): Promise<T[]> {
	if (srcs.length === 0) return [];
	const loadedById = new Map<string, T>();
	const missingIds = new Set<string>();
	for (const src of srcs) {
		if (typeof src === 'object') {
			loadedById.set(src.id, src);
			missingIds.delete(src.id);
		} else if (!loadedById.has(src)) {
			missingIds.add(src);
		}
	}
	if (missingIds.size > 0) {
		for (const item of await repo.findBy({ id: In([...missingIds]) } as FindOptionsWhere<T>)) {
			loadedById.set(item.id, item);
		}
	}
	return srcs
		.map(src => typeof src === 'object' ? src : loadedById.get(src))
		.filter((x): x is T => x != null);
}

export function isoIdDate(idService: IdService, id: string): string {
	return idService.parse(id).date.toISOString();
}

export async function nullIfEntityNotFound<T>(promise: Promise<T>): Promise<T | null> {
	try {
		return await promise;
	} catch (err) {
		if (err instanceof EntityNotFoundError) return null;
		throw err;
	}
}

export function indexBy<T, K>(items: Iterable<T>, getKey: (item: T) => K): Map<K, T> {
	const map = new Map<K, T>();
	for (const item of items) map.set(getKey(item), item);
	return map;
}

export function groupBy<T, K>(items: Iterable<T>, getKey: (item: T) => K): Map<K, T[]> {
	const map = new Map<K, T[]>();
	for (const item of items) {
		const key = getKey(item);
		const arr = map.get(key);
		if (arr) arr.push(item);
		else map.set(key, [item]);
	}
	return map;
}

export async function packUsersToMap<
	S extends 'MeDetailed' | 'UserDetailedNotMe' | 'UserDetailed' | 'UserLite' = 'UserLite',
>(
	userEntityService: Pick<UserEntityService, 'packMany'>,
	users: Iterable<MiUser | MiUser['id'] | null | undefined>,
	me?: { id: MiUser['id'] } | null,
	options?: { schema?: S },
): Promise<Map<MiUser['id'], Packed<S>>> {
	const list: (MiUser | MiUser['id'])[] = [];
	for (const u of users) {
		if (u != null) list.push(u);
	}
	const map = new Map<MiUser['id'], Packed<S>>();
	if (list.length === 0) return map;
	const packed = await userEntityService.packMany(list, me, options);
	for (const u of packed) {
		if (u != null && typeof u === 'object' && 'id' in u && typeof u.id === 'string') {
			map.set(u.id, u);
		}
	}
	return map;
}
