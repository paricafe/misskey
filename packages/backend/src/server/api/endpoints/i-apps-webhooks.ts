/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { IsNull, Not } from 'typeorm';
import { WebhookTestService } from '@/core/WebhookTestService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { webhookEventTypes } from '@/models/system-models.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';

async function getRegistryValues(ctx: BackendContext, userId: string, domain: string | null, scope: string[]) {
	const items = await ctx.registryApiService.getAllItemsOfScope(userId, domain, scope);
	const values: Record<string, unknown> = {};
	for (const item of items) {
		values[item.key] = item.value;
	}
	return values;
}

export const iAppsWebhooksEndpoints = {
	'i/apps': defineEndpoint({
		requireCredential: true,
		secure: true,
		res: s.bareArr(s.bareObj({
			id: { type: 'string', optional: false, format: 'misskey:id' },
			name: { type: 'string', optional: true },
			createdAt: { type: 'string', optional: false, format: 'date-time' },
			lastUsedAt: { type: 'string', optional: true, format: 'date-time' },
			permission: { type: 'array', optional: false, uniqueItems: true, items: { type: 'string' } },
			iconUrl: s.strON(),
			description: s.strON(),
		})),
	}, p.obj({ sort: p.en(['+createdAt', '-createdAt', '+lastUsedAt', '-lastUsedAt']) }, []), async (ps, me, ctx) => {
		const query = ctx.accessTokensRepository.createQueryBuilder('token')
			.where('token.userId = :userId', { userId: me.id })
			.leftJoinAndSelect('token.app', 'app');

		switch (ps.sort) {
			case '+createdAt': query.orderBy('token.id', 'DESC'); break;
			case '-createdAt': query.orderBy('token.id', 'ASC'); break;
			case '+lastUsedAt': query.orderBy('token.lastUsedAt', 'DESC'); break;
			case '-lastUsedAt': query.orderBy('token.lastUsedAt', 'ASC'); break;
			default: query.orderBy('token.id', 'ASC'); break;
		}

		const tokens = await query.getMany();

		return await Promise.all(tokens.map(token => ({
			id: token.id,
			name: token.name ?? token.app?.name,
			createdAt: ctx.idService.parse(token.id).date.toISOString(),
			lastUsedAt: token.lastUsedAt?.toISOString(),
			permission: token.app ? token.app.permission : token.permission,
			iconUrl: token.iconUrl,
			description: token.description ?? token.app?.description ?? null,
		})));
	}),
	'i/authorized-apps': defineEndpoint({
		requireCredential: true,
		secure: true,
		res: s.bareArr(s.bareObj({
			id: { type: 'string', format: 'misskey:id', optional: false },
			name: { type: 'string', optional: false },
			callbackUrl: s.strN(),
			permission: { type: 'array', optional: false, uniqueItems: true, items: { type: 'string' } },
			isAuthorized: { type: 'boolean', optional: true },
		})),
	}, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		offset: p.int({ default: 0 }),
		sort: p.en(['desc', 'asc'], { default: 'desc' }),
	}, []), async (ps, me, ctx) => {
		const tokens = await ctx.accessTokensRepository.find({
			where: {
				userId: me.id,
				appId: Not(IsNull()),
			},
			take: ps.limit,
			skip: ps.offset,
			order: {
				id: ps.sort === 'asc' ? 1 : -1,
			},
		});

		return await Promise.all(tokens.map(token => ctx.appEntityService.pack(token.appId!, me, {
			detail: true,
		})));
	}),
	'i/registry/get-all': defineEndpoint({ requireCredential: true, kind: 'read:account', res: { type: 'object' } }, p.obj({
		scope: p.arr(p.str({ pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1) }), { default: [] }),
		domain: p.strN(),
	}, ['scope']), async (ps, me, ctx, ext) => {
		return getRegistryValues(ctx, me.id, ext.token?.id ?? ps.domain ?? null, ps.scope);
	}),
	'i/registry/get-all-bulk': defineEndpoint({
		requireCredential: true, kind: 'read:account',
		res: s.arr(s.objN({}, { additionalProperties: true })),
	}, p.obj({
		scopes: p.arr(p.arr(p.str({ pattern: '^[a-zA-Z0-9_]+$' })), { minItems: 2, maxItems: 3, uniqueItems: true }),
	}, ['scopes']), async (ps, me, ctx, ext) => {
		return Promise.all(ps.scopes.map(scope => getRegistryValues(ctx, me.id, ext.token?.id ?? null, scope).catch(error => {
			ctx.apiLoggerService.logger.warn({ message: 'Failed to load registry scope', error });
			return null;
		})));
	}),
	'i/registry/get-detail': defineEndpoint({
		requireCredential: true,
		kind: 'read:account',
		errors: { noSuchKey: err('NO_SUCH_KEY', 'No such key.', '97a1e8e7-c0f7-47d2-957a-92e61256e01a') },
		res: s.bareObj({ updatedAt: { type: 'string', optional: false }, value: { optional: false } }),
	}, p.obj({
		key: p.str(),
		scope: p.arr(p.str({ pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1) }), { default: [] }),
		domain: p.strN(),
	}, ['key', 'scope']), async (ps, me, ctx, ext) => {
		const item = await ctx.registryApiService.getItem(me.id, ext.token != null ? ext.token.id : (ps.domain ?? null), ps.scope, ps.key);

		if (item == null) {
			throw new ApiError(ext.errors.noSuchKey);
		}

		return {
			updatedAt: item.updatedAt.toISOString(),
			value: item.value,
		};
	}),
	'i/registry/get': defineEndpoint({
		requireCredential: true,
		kind: 'read:account',
		errors: { noSuchKey: err('NO_SUCH_KEY', 'No such key.', 'ac3ed68a-62f0-422b-a7bc-d5e09e8f6a6a') },
		res: { type: 'object' },
	}, p.obj({
		key: p.str(),
		scope: p.arr(p.str({ pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1) }), { default: [] }),
		domain: p.strN(),
	}, ['key', 'scope']), async (ps, me, ctx, ext) => {
		const item = await ctx.registryApiService.getItem(me.id, ext.token != null ? ext.token.id : (ps.domain ?? null), ps.scope, ps.key);

		if (item == null) {
			throw new ApiError(ext.errors.noSuchKey);
		}

		return item.value;
	}),
	'i/registry/keys-with-type': defineEndpoint({
		requireCredential: true,
		kind: 'read:account',
		res: { type: 'object', additionalProperties: { type: 'string' } },
	}, p.obj({
		scope: p.arr(p.str({ pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1) }), { default: [] }),
		domain: p.strN(),
	}, ['scope']), async (ps, me, ctx, ext) => {
		const items = await ctx.registryApiService.getAllItemsOfScope(me.id, ext.token != null ? ext.token.id : (ps.domain ?? null), ps.scope);

		const res = {} as Record<string, string>;

		for (const item of items) {
			const type = typeof item.value;
			res[item.key] =
				item.value === null ? 'null' :
				Array.isArray(item.value) ? 'array' :
				type === 'number' ? 'number' :
				type === 'string' ? 'string' :
				type === 'boolean' ? 'boolean' :
				type === 'object' ? 'object' :
				null as never;
		}

		return res;
	}),
	'i/registry/keys': defineEndpoint({ requireCredential: true, kind: 'read:account', res: s.bareArr({ type: 'string' }) }, p.obj({
		scope: p.arr(p.str({ pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1) }), { default: [] }),
		domain: p.strN(),
	}, ['scope']), async (ps, me, ctx, ext) => {
		return await ctx.registryApiService.getAllKeysOfScope(me.id, ext.token != null ? ext.token.id : (ps.domain ?? null), ps.scope);
	}),
	'i/registry/remove': defineEndpoint({
		requireCredential: true,
		kind: 'write:account',
		errors: { noSuchKey: err('NO_SUCH_KEY', 'No such key.', '1fac4e8a-a6cd-4e39-a4a5-3a7e11f1b019') },
	}, p.obj({
		key: p.str(),
		scope: p.arr(p.str({ pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1) }), { default: [] }),
		domain: p.strN(),
	}, ['key', 'scope']), async (ps, me, ctx, ext) => {
		await ctx.registryApiService.remove(me.id, ext.token != null ? ext.token.id : (ps.domain ?? null), ps.scope, ps.key);
	}),
	'i/registry/scopes-with-domain': defineEndpoint({
		requireCredential: true,
		secure: true,
		res: s.bareArr(s.bareObj({
			scopes: s.bareArr(s.bareArr({ type: 'string' })),
			domain: { type: 'string', nullable: true },
		})),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		return await ctx.registryApiService.getAllScopeAndDomains(me.id);
	}),
	'i/registry/set': defineEndpoint({ requireCredential: true, kind: 'write:account' }, p.obj({
		key: p.str({ minLength: 1 }),
		value: {},
		scope: p.arr(p.str({ pattern: /^[a-zA-Z0-9_]+$/.toString().slice(1, -1) }), { default: [] }),
		domain: p.strN(),
	}, ['key', 'value', 'scope']), async (ps, me, ctx, ext) => {
		await ctx.registryApiService.set(me.id, ext.token ? ext.token.id : (ps.domain ?? null), ps.scope, ps.key, ps.value);
	}),
	'i/webhooks/create': defineEndpoint({
		tags: ['webhooks'],
		requireCredential: true,
		kind: 'write:account',
		errors: {
			tooManyWebhooks: err('TOO_MANY_WEBHOOKS', 'You cannot create webhook any more.', '87a9bb19-111e-4e37-81d3-a3e7426453b0'),
		},
		res: s.bareObj({
			id: { type: 'string', format: 'misskey:id' },
			userId: { type: 'string', format: 'misskey:id' },
			name: { type: 'string' },
			on: s.bareArr({ type: 'string', enum: webhookEventTypes }),
			url: { type: 'string' },
			secret: { type: 'string' },
			active: { type: 'boolean' },
			latestSentAt: { type: 'string', format: 'date-time', nullable: true },
			latestStatus: { type: 'integer', nullable: true },
		}),
	}, p.obj({
		name: p.str({ minLength: 1, maxLength: 100 }),
		url: p.str({ minLength: 1, maxLength: 1024 }),
		secret: p.str({ maxLength: 1024, default: '' }),
		on: p.arr(p.en(webhookEventTypes)),
	}, ['name', 'url', 'on']), async (ps, me, ctx, ext) => {
		const currentWebhooksCount = await ctx.webhooksRepository.countBy({
			userId: me.id,
		});
		if (currentWebhooksCount >= (await ctx.roleService.getUserPolicies(me.id)).webhookLimit) {
			throw new ApiError(ext.errors.tooManyWebhooks);
		}

		const webhook = await ctx.webhooksRepository.insertOne({
			id: ctx.idService.gen(),
			userId: me.id,
			name: ps.name,
			url: ps.url,
			secret: ps.secret,
			on: ps.on,
		});

		ctx.globalEventService.publishInternalEvent('webhookCreated', webhook);

		return {
			id: webhook.id,
			userId: webhook.userId,
			name: webhook.name,
			on: webhook.on,
			url: webhook.url,
			secret: webhook.secret,
			active: webhook.active,
			latestSentAt: webhook.latestSentAt ? webhook.latestSentAt.toISOString() : null,
			latestStatus: webhook.latestStatus,
		};
	}),
	'i/webhooks/delete': defineEndpoint({
		tags: ['webhooks'],
		requireCredential: true,
		kind: 'write:account',
		errors: {
			noSuchWebhook: err('NO_SUCH_WEBHOOK', 'No such webhook.', 'bae73e5a-5522-4965-ae19-3a8688e71d82'),
		},
	}, p.obj({ webhookId: p.id() }, ['webhookId']), async (ps, me, ctx, ext) => {
		const webhook = await ctx.webhooksRepository.findOneBy({
			id: ps.webhookId,
			userId: me.id,
		});

		if (webhook == null) {
			throw new ApiError(ext.errors.noSuchWebhook);
		}

		await ctx.webhooksRepository.delete(webhook.id);

		ctx.globalEventService.publishInternalEvent('webhookDeleted', webhook);
	}),
	'i/webhooks/list': defineEndpoint({
		tags: ['webhooks', 'account'],
		requireCredential: true,
		kind: 'read:account',
		res: s.bareArr({ type: 'object', ref: 'UserWebhook' }),
	}, p.obj({}, []), async (_ps, me, ctx) => {
		const webhooks = await ctx.webhooksRepository.findBy({
			userId: me.id,
		});

		return webhooks.map(webhook => ({
			id: webhook.id,
			userId: webhook.userId,
			name: webhook.name,
			on: webhook.on,
			url: webhook.url,
			secret: webhook.secret,
			active: webhook.active,
			latestSentAt: webhook.latestSentAt ? webhook.latestSentAt.toISOString() : null,
			latestStatus: webhook.latestStatus,
		}));
	}),
	'i/webhooks/show': defineEndpoint({
		tags: ['webhooks'],
		requireCredential: true,
		kind: 'read:account',
		errors: {
			noSuchWebhook: err('NO_SUCH_WEBHOOK', 'No such webhook.', '50f614d9-3047-4f7e-90d8-ad6b2d5fb098'),
		},
		res: { type: 'object', ref: 'UserWebhook' },
	}, p.obj({ webhookId: p.id() }, ['webhookId']), async (ps, me, ctx, ext) => {
		const webhook = await ctx.webhooksRepository.findOneBy({
			id: ps.webhookId,
			userId: me.id,
		});

		if (webhook == null) {
			throw new ApiError(ext.errors.noSuchWebhook);
		}

		return {
			id: webhook.id,
			userId: webhook.userId,
			name: webhook.name,
			on: webhook.on,
			url: webhook.url,
			secret: webhook.secret,
			active: webhook.active,
			latestSentAt: webhook.latestSentAt ? webhook.latestSentAt.toISOString() : null,
			latestStatus: webhook.latestStatus,
		};
	}),
	'i/webhooks/test': defineEndpoint({
		tags: ['webhooks'],
		requireCredential: true,
		secure: true,
		kind: 'read:account',
		limit: {
			duration: ms('15min'),
			max: 60,
		},
		errors: {
			noSuchWebhook: err('NO_SUCH_WEBHOOK', 'No such webhook.', '0c52149c-e913-18f8-5dc7-74870bfe0cf9'),
		},
	}, p.obj({
		webhookId: p.id(),
		type: p.en(webhookEventTypes),
		override: p.obj({ url: p.str(), secret: p.str() }),
	}, ['webhookId', 'type']), async (ps, me, ctx, ext) => {
		try {
			await ctx.webhookTestService.testUserWebhook({
				webhookId: ps.webhookId,
				type: ps.type,
				override: ps.override,
			}, me);
		} catch (e) {
			if (e instanceof WebhookTestService.NoSuchWebhookError) {
				throw new ApiError(ext.errors.noSuchWebhook);
			}
			throw e;
		}
	}),
	'i/webhooks/update': defineEndpoint({
		tags: ['webhooks'],
		requireCredential: true,
		kind: 'write:account',
		errors: {
			noSuchWebhook: err('NO_SUCH_WEBHOOK', 'No such webhook.', 'fb0fea69-da18-45b1-828d-bd4fd1612518'),
		},
	}, p.obj({
		webhookId: p.id(),
		name: p.str({ minLength: 1, maxLength: 100 }),
		url: p.str({ minLength: 1, maxLength: 1024 }),
		secret: p.strN({ maxLength: 1024 }),
		on: p.arr(p.en(webhookEventTypes)),
		active: p.bool(),
	}, ['webhookId']), async (ps, me, ctx, ext) => {
		const webhook = await ctx.webhooksRepository.findOneBy({
			id: ps.webhookId,
			userId: me.id,
		});

		if (webhook == null) {
			throw new ApiError(ext.errors.noSuchWebhook);
		}

		await ctx.webhooksRepository.update(webhook.id, {
			name: ps.name,
			url: ps.url,
			secret: ps.secret === null ? '' : ps.secret,
			on: ps.on,
			active: ps.active,
		});

		const updated = await ctx.webhooksRepository.findOneByOrFail({
			id: ps.webhookId,
		});

		ctx.globalEventService.publishInternalEvent('webhookUpdated', updated);
	}),
};
