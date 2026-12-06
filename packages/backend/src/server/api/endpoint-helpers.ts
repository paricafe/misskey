/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { p } from '@/misc/schema-dsl.js';
import { defineEndpoint } from './endpoint-base.js';
import type { Schema } from '@/misc/json-schema.js';
import type { BackendContext } from './endpoint-context.js';
import type { EndpointDef } from './endpoint-base.js';

type ChartLike = {
	getChart(span: 'day' | 'hour', limit: number, offset: Date | null, arg?: any): Promise<any>;
};

export function chartEndpoint<const TRes extends Schema, const TTags extends readonly string[]>(
	tags: TTags,
	res: TRes,
	pick: (ctx: BackendContext) => ChartLike,
	extra?: {
		readonly host?: { readonly type: 'string' };
		readonly userId?: { readonly type: 'string'; readonly format: 'misskey:id' };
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
		{ tags, res, allowGet: true, cacheSec: 60 * 60 },
		paramDef,
		async (ps, _me, ctx) => {
			const arg = extraKey ? (ps as Record<string, unknown>)[extraKey] : undefined;
			return await pick(ctx).getChart(ps.span, ps.limit, ps.offset ? new Date(ps.offset) : null, arg);
		},
	);
}
