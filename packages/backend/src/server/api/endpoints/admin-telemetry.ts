/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	TELEMETRY_CLIENTS,
	TELEMETRY_NET_CLASSES,
	TELEMETRY_PLATFORMS,
} from '@/core/telemetry/client-telemetry-schema.js';
import { p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';

const rangeParam = p.en(['24h', '7d', '30d'] as const, { default: '7d' });
const clientFilterParam = p.en(['all', 'all-pc', 'all-mobile', ...TELEMETRY_CLIENTS] as const, { default: 'all' });
const platformFilterParam = p.en(['all', ...TELEMETRY_PLATFORMS] as const, { default: 'all' });
const netClassFilterParam = p.en(['all', ...TELEMETRY_NET_CLASSES] as const, { default: 'all' });
const versionFilterParam = p.str({ default: 'all', maxLength: 32 });

const quantileSummarySchema = s.obj({
	count: s.int(),
	avg: s.num(),
	p50: s.num(),
	p75: s.num(),
	p95: s.num(),
	p99: s.num(),
	max: s.num(),
	lowConfidence: s.bool(),
});

const headlineSchema = s.obj({
	bootFirstNote: quantileSummarySchema,
	lcp: quantileSummarySchema,
	clsX1000: quantileSummarySchema,
	navSwitch: quantileSummarySchema,
	inp: quantileSummarySchema,
	apiLatency: quantileSummarySchema,
	apiServer: quantileSummarySchema,
	apiNetwork: quantileSummarySchema,
	apiTotal: s.int(),
	apiErrorRatePct: s.num(),
	apiRetryRatePct: s.numN(),
	apiRetrySampleCount: s.int(),
	apiTimeoutRatePct: s.num(),
	apiDedupSavedRatePct: s.num(),
	wsFgDisconnects: s.int(),
	wsProbeReconnects: s.int(),
	chunkFailCount: s.int(),
	uiCrashCount: s.int(),
	outboxRollbackCount: s.int(),
	jsHeapMb: quantileSummarySchema,
	storageUsageMb: quantileSummarySchema,
});

const profileBucketSchema = s.obj({
	key: s.str(),
	count: s.int(),
});

const hardwareProfileSchema = s.obj({
	os: s.arr(profileBucketSchema),
	browser: s.arr(profileBucketSchema),
	cpuTier: s.arr(profileBucketSchema),
	memTier: s.arr(profileBucketSchema),
});

const budgetsSchema = s.obj({
	boot_first_note_ms_p75: s.num(),
	nav_switch_ms_p75: s.num(),
	inp_ms_p75: s.num(),
	cwv_lcp_ms_p75: s.num(),
	cwv_cls_x1000_p75: s.num(),
	api_latency_ms_p95: s.num(),
	api_error_rate_pct: s.num(),
	api_retry_rate_pct: s.num(),
	chunk_fail_count_24h: s.num(),
});

const versionDiffItemSchema = s.obj({
	metric: s.str(),
	label: s.str(),
	unit: s.en(['ms', 'x1000', 'pct', 'count', 'mb'] as const),
	stat: s.en(['p75', 'p95', 'rate', 'count'] as const),
	previous: s.num(),
	current: s.num(),
	deltaPct: s.numN(),
	previousSamples: s.int(),
	currentSamples: s.int(),
	lowConfidence: s.bool(),
	regressed: s.bool(),
});

export const adminTelemetryEndpoints = {
	'admin/telemetry/summary': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:meta',
		res: s.obj({
			range: s.en(['24h', '7d', '30d'] as const),
			sampleRate: s.num(),
			currentVersion: s.strN(),
			previousVersion: s.strN(),
			headline: headlineSchema,
			regressedCount: s.int(),
			budgets: budgetsSchema,
		}),
	}, {
		type: 'object' as const,
		properties: {
			range: rangeParam,
		},
		required: [] as const,
	}, async (ps, _me, ctx) => {
		return await ctx.clientTelemetryService.getSummary(ps.range);
	}),

	'admin/telemetry/overview': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:meta',
		res: s.obj({
			range: s.en(['24h', '7d', '30d'] as const),
			from: s.str(),
			to: s.str(),
			versions: s.arr(s.str()),
			currentVersion: s.strN(),
			config: s.obj({
				sampleRate: s.num(),
				retentionDays: s.int(),
			}),
			budgets: budgetsSchema,
			headline: headlineSchema,
			byClient: s.obj({
				'pakki-web-pc': headlineSchema,
				'pakki-web-mobile': headlineSchema,
				'pakki-pwa-pc': headlineSchema,
				'pakki-pwa-mobile': headlineSchema,
				'classic-web-pc': headlineSchema,
				'classic-web-mobile': headlineSchema,
				'classic-pwa-pc': headlineSchema,
				'classic-pwa-mobile': headlineSchema,
			}),
			hardwareProfile: hardwareProfileSchema,
		}),
	}, {
		type: 'object' as const,
		properties: {
			range: rangeParam,
			client: clientFilterParam,
			platform: platformFilterParam,
			netClass: netClassFilterParam,
			version: versionFilterParam,
		},
		required: [] as const,
	}, async (ps, _me, ctx) => {
		return await ctx.clientTelemetryService.getOverview({
			range: ps.range,
			client: ps.client,
			platform: ps.platform,
			netClass: ps.netClass,
			version: ps.version,
		});
	}),

	'admin/telemetry/compare-versions': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:meta',
		res: s.obj({
			range: s.en(['24h', '7d', '30d'] as const),
			from: s.str(),
			to: s.str(),
			versions: s.arr(s.str()),
			currentVersion: s.strN(),
			previousVersion: s.strN(),
			items: s.arr(versionDiffItemSchema),
		}),
	}, {
		type: 'object' as const,
		properties: {
			range: rangeParam,
			client: clientFilterParam,
			platform: platformFilterParam,
			netClass: netClassFilterParam,
			currentVersion: p.str({ maxLength: 32 }),
			previousVersion: p.str({ maxLength: 32 }),
		},
		required: [] as const,
	}, async (ps, _me, ctx) => {
		return await ctx.clientTelemetryService.compareVersions({
			range: ps.range,
			client: ps.client,
			platform: ps.platform,
			netClass: ps.netClass,
			currentVersion: ps.currentVersion,
			previousVersion: ps.previousVersion,
		});
	}),

	'admin/telemetry/breakdown': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:meta',
		res: s.obj({
			tab: s.en(['performance', 'interaction', 'network', 'server-errors'] as const),
			range: s.en(['24h', '7d', '30d'] as const),
			from: s.str(),
			to: s.str(),
			performance: { type: 'object' as const, optional: true, nullable: false, additionalProperties: true },
			interaction: { type: 'object' as const, optional: true, nullable: false, additionalProperties: true },
			network: { type: 'object' as const, optional: true, nullable: false, additionalProperties: true },
			serverErrors: { type: 'object' as const, optional: true, nullable: false, additionalProperties: true },
		}),
	}, {
		type: 'object' as const,
		properties: {
			tab: p.en(['performance', 'interaction', 'network', 'server-errors'] as const),
			range: rangeParam,
			client: clientFilterParam,
			platform: platformFilterParam,
			netClass: netClassFilterParam,
			version: versionFilterParam,
		},
		required: ['tab'] as const,
	}, async (ps, _me, ctx) => {
		return await ctx.clientTelemetryService.getBreakdown(ps.tab, {
			range: ps.range,
			client: ps.client,
			platform: ps.platform,
			netClass: ps.netClass,
			version: ps.version,
		});
	}),

	'admin/telemetry/clear-server-errors': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:meta',
		res: s.obj({
			cleared: s.int(),
		}),
	}, {
		type: 'object' as const,
		properties: {},
		required: [] as const,
	}, async (_ps, _me, ctx) => {
		return await ctx.clientTelemetryService.clearServerErrors();
	}),

	'admin/telemetry/clear-frontend-errors': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'write:admin:meta',
		res: s.obj({
			cleared: s.int(),
		}),
	}, {
		type: 'object' as const,
		properties: {},
		required: [] as const,
	}, async (_ps, _me, ctx) => {
		return await ctx.clientTelemetryService.clearFrontendErrors();
	}),

	'admin/telemetry/export': defineEndpoint({
		tags: ['admin', 'meta'],
		requireCredential: true,
		requireAdmin: true,
		kind: 'read:admin:meta',
		res: {
			type: 'object' as const,
			optional: false,
			nullable: false,
			additionalProperties: true,
		},
	}, {
		type: 'object' as const,
		properties: {
			range: rangeParam,
			client: clientFilterParam,
			platform: platformFilterParam,
			netClass: netClassFilterParam,
			version: versionFilterParam,
			currentVersion: p.str({ maxLength: 32 }),
			previousVersion: p.str({ maxLength: 32 }),
		},
		required: [] as const,
	}, async (ps, _me, ctx) => {
		return await ctx.clientTelemetryService.exportAiBundle({
			range: ps.range,
			client: ps.client,
			platform: ps.platform,
			netClass: ps.netClass,
			version: ps.version,
			currentVersion: ps.currentVersion,
			previousVersion: ps.previousVersion,
		});
	}),
};
