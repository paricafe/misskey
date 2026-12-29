/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { p } from '@/misc/schema-dsl.js';
import { ApiError } from './error.js';
import { defineEndpoint, type EndpointDef } from './endpoint-base.js';
import type { Schema } from '@/misc/json-schema.js';
import type { BackendContext } from './endpoint-context.js';

type ChartLike = {
	getChart(span: 'day' | 'hour', limit: number, offset: Date | null, arg?: any): Promise<any>;
};

export type ApiErrorSpec = NonNullable<ConstructorParameters<typeof ApiError>[0]>;

export async function catchIds<T>(promise: Promise<T>, map: Record<string, ApiErrorSpec>): Promise<T> {
	try {
		return await promise;
	} catch (e) {
		if (e != null && typeof e === 'object' && 'id' in e && typeof e.id === 'string' && e.id in map) {
			throw new ApiError(map[e.id]);
		}
		throw e;
	}
}

export const getNoteOr = (ctx: BackendContext, id: string, notFoundErr: ApiErrorSpec, withRelations = false) =>
	catchIds(withRelations ? ctx.getterService.getNoteWithRelations(id) : ctx.getterService.getNote(id), { '9725d0ce-ba28-4dde-95a7-2cbb2c15de24': notFoundErr });

export const getUserOr = (ctx: BackendContext, id: string, notFoundErr: ApiErrorSpec) =>
	catchIds(ctx.getterService.getUser(id), { '15348ddd-432d-49c2-8a5a-8069753becff': notFoundErr });

export const pageBounds = (ps: { untilId?: string | null; untilDate?: number | null; sinceId?: string | null; sinceDate?: number | null }, ctx: BackendContext) => ({
	untilId: ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate) : null),
	sinceId: ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate) : null),
});

export function chartEndpoint<const TRes extends Schema, const TTags extends readonly string[]>(
	tags: TTags,
	res: TRes,
	pick: (ctx: BackendContext) => ChartLike,
	extra?: {
		readonly host?: { readonly type: 'string' };
		readonly userId?: { readonly type: 'string'; readonly format: 'misskey:id' };
	},
	metaOptions?: {
		readonly cacheSec?: number;
	},
): EndpointDef {
	const extraKey = extra ? (Object.keys(extra)[0] as 'host' | 'userId') : undefined;
	const paramDef = {
		type: 'object' as const,
		properties: {
			span: p.en(['day', 'hour']),
			limit: p.int({ minimum: 1, maximum: 500, default: 30 }),
			offset: p.intN({ default: null }),
			...extra,
		},
		required: (extraKey ? ['span', extraKey] : ['span']) as readonly ('span' | 'host' | 'userId')[],
	};
	return defineEndpoint(
		{ tags, res, allowGet: true, cacheSec: metaOptions?.cacheSec ?? 60 * 60 },
		paramDef,
		async (ps, _me, ctx) => {
			const arg = extraKey ? (ps as Record<string, unknown>)[extraKey] : undefined;
			return await pick(ctx).getChart(ps.span, ps.limit, ps.offset ? new Date(ps.offset) : null, arg);
		},
	);
}
