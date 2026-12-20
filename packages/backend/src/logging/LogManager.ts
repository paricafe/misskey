/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import cluster from 'node:cluster';
import process from 'node:process';
import { envOption } from '@/env.js';
import { findLegacyLogError, normalizeLogAttributes, normalizeLogValue, serializeLogError, type LogNormalizationProfile } from './LogNormalizer.js';
import type { LogBackend } from './LogBackend.js';
import type {
	AccessLogConfiguration, AccessLogRecord, AccessLogRecordInput, AccessLogStatusClass,
	LogLevel, LogLevelSetting, LoggerContext, LogRecord, LogRecordInput, LogTraceContext, LogTraceContextProvider,
} from './types.js';

export type LogProcessInfo = { readonly processId: number; readonly isPrimary: boolean; readonly workerId: number | null };
export type LogManagerDependencies = {
	readonly now: () => Date; readonly getProcessInfo: () => LogProcessInfo;
	readonly isQuiet: () => boolean; readonly isVerbose: () => boolean; readonly getNodeEnv: () => string | undefined;
};
export type LogManagerOptions = { readonly normalizationProfile?: LogNormalizationProfile };
export type LogManagerConfiguration = {
	readonly level?: LogLevelSetting; readonly domains?: Readonly<Record<string, LogLevelSetting>> | null; readonly access?: AccessLogConfiguration;
};
export type ResolvedAccessLogConfiguration = {
	readonly statusClasses: readonly AccessLogStatusClass[];
	readonly bodies: { readonly request: boolean; readonly response: boolean; readonly maxBytes: number };
};

const LEVEL_ORDER: Readonly<Record<LogLevel, number>> = { debug: 0, info: 1, warn: 2, error: 3, fatal: 4 };
const VALID_LEVELS = new Set<LogLevelSetting>(['debug', 'info', 'warn', 'error', 'fatal', 'off']);
const VALID_STATUS_CLASSES = new Set<AccessLogStatusClass>(['2xx', '3xx', '4xx', '5xx']);
const DEFAULT_BODY_BYTES = 16 * 1024;
const MAX_BODY_BYTES = 128 * 1024;

function validateLogLevel(value: unknown, path: string): LogLevelSetting | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== 'string' || !VALID_LEVELS.has(value as LogLevelSetting)) {
		throw new Error(`${path} must be one of debug, info, warn, error, fatal, or off`);
	}
	return value as LogLevelSetting;
}

const disabledAccess = (): ResolvedAccessLogConfiguration => ({ statusClasses: [], bodies: { request: false, response: false, maxBytes: DEFAULT_BODY_BYTES } });

function resolveAccessConfiguration(configuration: unknown, nodeEnv: string | undefined): { readonly access: ResolvedAccessLogConfiguration; readonly warnings: readonly string[] } {
	if (configuration == null) return { access: disabledAccess(), warnings: [] };
	if (typeof configuration !== 'object' || Array.isArray(configuration)) throw new Error('logging.access must be an object');
	const raw = configuration as { statusClasses?: unknown; bodies?: unknown };
	let statusClasses: AccessLogStatusClass[] = [];
	if (raw.statusClasses !== undefined) {
		if (!Array.isArray(raw.statusClasses)) throw new Error('logging.access.statusClasses must be an array');
		statusClasses = [...new Set(raw.statusClasses.map((sc, i) => {
			if (typeof sc !== 'string' || !VALID_STATUS_CLASSES.has(sc as AccessLogStatusClass)) {
				throw new Error(`logging.access.statusClasses[${i}] must be one of 2xx, 3xx, 4xx, or 5xx`);
			}
			return sc as AccessLogStatusClass;
		}))];
	}
	let request = false, response = false, maxBytes = DEFAULT_BODY_BYTES;
	if (raw.bodies !== undefined) {
		if (typeof raw.bodies !== 'object' || raw.bodies === null || Array.isArray(raw.bodies)) throw new Error('logging.access.bodies must be an object');
		const b = raw.bodies as { request?: unknown; response?: unknown; maxBytes?: unknown };
		if (b.request !== undefined && typeof b.request !== 'boolean') throw new Error('logging.access.bodies.request must be a boolean');
		if (b.response !== undefined && typeof b.response !== 'boolean') throw new Error('logging.access.bodies.response must be a boolean');
		if (b.maxBytes !== undefined && (typeof b.maxBytes !== 'number' || !Number.isSafeInteger(b.maxBytes) || b.maxBytes <= 0 || b.maxBytes > MAX_BODY_BYTES)) {
			throw new Error(`logging.access.bodies.maxBytes must be a positive integer no greater than ${MAX_BODY_BYTES}`);
		}
		request = b.request ?? false;
		response = b.response ?? false;
		maxBytes = typeof b.maxBytes === 'number' ? b.maxBytes : DEFAULT_BODY_BYTES;
	}
	if (nodeEnv === 'production' && (request || response)) {
		return { access: { statusClasses, bodies: { request: false, response: false, maxBytes } }, warnings: ['logging.access.bodies is disabled in production mode'] };
	}
	return { access: { statusClasses, bodies: { request, response, maxBytes } }, warnings: [] };
}

function resolveConfiguration(configuration: LogManagerConfiguration | undefined, nodeEnv: string | undefined) {
	if (configuration == null) return { level: undefined, domains: [] as (readonly [string, LogLevelSetting])[], access: disabledAccess(), warnings: [] as string[] };
	const level = validateLogLevel(configuration.level, 'logging.level');
	const access = resolveAccessConfiguration(configuration.access, nodeEnv);
	if (configuration.domains == null) return { level, domains: [] as (readonly [string, LogLevelSetting])[], ...access };
	if (typeof configuration.domains !== 'object' || Array.isArray(configuration.domains)) throw new Error('logging.domains must be an object');
	const domains = Object.entries(configuration.domains).map(([domain, val]) => {
		if (!domain.length || domain.trim() !== domain || domain.split('.').some(s => !s.length)) {
			throw new Error(`logging.domains contains an invalid domain name: ${JSON.stringify(domain)}`);
		}
		const lvl = validateLogLevel(val, `logging.domains.${domain}`);
		if (lvl === undefined) throw new Error(`logging.domains.${domain} must be configured`);
		return [domain, lvl] as const;
	}).sort((a, b) => b[0].length - a[0].length);
	return { level, domains, ...access };
}

const defaultDeps: LogManagerDependencies = {
	now: () => new Date(),
	getProcessInfo: () => ({ processId: process.pid, isPrimary: cluster.isPrimary, workerId: cluster.isPrimary ? null : (cluster.worker?.id ?? null) }),
	isQuiet: () => envOption.quiet, isVerbose: () => envOption.verbose, getNodeEnv: () => process.env.NODE_ENV,
};

export class LogManager {
	private backend: LogBackend;
	private readonly dependencies: LogManagerDependencies;
	private normalizationProfile: LogNormalizationProfile;
	private traceContextProvider?: LogTraceContextProvider;
	private configuredLevel?: LogLevelSetting;
	private configuredDomains: readonly (readonly [string, LogLevelSetting])[] = [];
	private accessConfiguration: ResolvedAccessLogConfiguration = disabledAccess();
	private readonly recordListeners = new Set<(record: LogRecord) => void>();
	private recordListenerDepth = 0;
	private shutdownPromise?: Promise<void>;

	constructor(backend: LogBackend, dependencies: Partial<LogManagerDependencies> = {}, options: LogManagerOptions = {}) {
		this.backend = backend;
		this.dependencies = { ...defaultDeps, ...dependencies };
		this.normalizationProfile = options.normalizationProfile ?? 'standard';
	}

	public setBackend(backend: LogBackend): void { this.backend = backend; }
	public getAccessLogConfiguration(): ResolvedAccessLogConfiguration { return this.accessConfiguration; }
	public setNormalizationProfile(profile: LogNormalizationProfile): void { this.normalizationProfile = profile; }
	public setTraceContextProvider(provider?: LogTraceContextProvider): void { this.traceContextProvider = provider; }
	public getActiveTraceContext(): LogTraceContext | undefined { return this.traceContextProvider?.(); }

	public addRecordListener(listener: (record: LogRecord) => void): () => void {
		this.recordListeners.add(listener);
		return () => {
			this.recordListeners.delete(listener);
		};
	}

	public configure(configuration?: LogManagerConfiguration): readonly string[] {
		const resolved = resolveConfiguration(configuration, this.dependencies.getNodeEnv());
		this.configuredLevel = resolved.level;
		this.configuredDomains = resolved.domains;
		this.accessConfiguration = resolved.access;
		return resolved.warnings;
	}

	public shutdown(): Promise<void> {
		this.shutdownPromise ??= (async () => {
			try { await this.backend.flush?.(); } finally { await this.backend.close?.(); }
		})();
		return this.shutdownPromise;
	}

	private isThresholdSatisfied(level: LogLevel, loggerName: string): boolean {
		const domainMatch = this.configuredDomains.find(([d]) => loggerName === d || loggerName.startsWith(`${d}.`))?.[1];
		const defLevel: LogLevel = this.dependencies.isVerbose() || this.dependencies.getNodeEnv() !== 'production' ? 'debug' : 'info';
		const raw = domainMatch ?? this.configuredLevel ?? defLevel;
		const threshold = raw === 'off' || !this.dependencies.isVerbose() ? raw : 'debug';
		return threshold !== 'off' && LEVEL_ORDER[level] >= LEVEL_ORDER[threshold];
	}

	public isLevelEnabled(level: LogLevel, context: readonly LoggerContext[]): boolean {
		return !this.dependencies.isQuiet() && this.isThresholdSatisfied(level, context.map(s => s.name).join('.'));
	}

	public write(input: LogRecordInput): void {
		if (this.dependencies.isQuiet()) return;
		const loggerName = input.context.map(s => s.name).join('.');
		if (!this.isThresholdSatisfied(input.level, loggerName)) return;

		const { attributes, error: inputError, ...rest } = input;
		const normAttrs = attributes !== undefined ? normalizeLogAttributes(attributes, { profile: this.normalizationProfile }) : undefined;
		const err = inputError ?? findLegacyLogError(input.compatibility?.data);
		const normErr = err !== undefined ? serializeLogError(err, { profile: this.normalizationProfile }) : undefined;
		const record = {
			...rest, context: [...input.context], timestamp: this.dependencies.now().toISOString(), loggerName,
			...this.dependencies.getProcessInfo(), ...(this.traceContextProvider?.() ?? {}),
			...(normAttrs ? { attributes: normAttrs } : {}), ...(normErr ? { error: normErr } : {}),
		} as LogRecord;
		this.backend.write(record);
		if (this.recordListeners.size > 0 && this.recordListenerDepth === 0) {
			this.recordListenerDepth += 1;
			try {
				for (const listener of this.recordListeners) {
					try {
						listener(record);
					} catch {
						// Never let an observer break or recursively trigger logging
					}
				}
			} finally {
				this.recordListenerDepth -= 1;
			}
		}
	}

	public shouldWriteAccess(statusCode: number): boolean {
		if (this.dependencies.isQuiet()) return false;
		const sc = `${Math.floor(statusCode / 100)}xx` as AccessLogStatusClass;
		return VALID_STATUS_CLASSES.has(sc) && this.accessConfiguration.statusClasses.includes(sc);
	}

	public isAccessLogEnabled(): boolean {
		return !this.dependencies.isQuiet() && this.accessConfiguration.statusClasses.length > 0;
	}

	public writeAccess(input: AccessLogRecordInput): void {
		if (!this.shouldWriteAccess(input.statusCode)) return;
		const { requestBody, responseBody, traceContext, ...rest } = input;
		const opts = { profile: this.normalizationProfile, limits: { maxBytes: this.accessConfiguration.bodies.maxBytes } } as const;
		const reqBody = this.accessConfiguration.bodies.request && requestBody !== undefined ? normalizeLogValue(requestBody, opts) : undefined;
		const resBody = this.accessConfiguration.bodies.response && responseBody !== undefined ? normalizeLogValue(responseBody, opts) : undefined;
		this.backend.writeAccess?.({
			type: 'access', ...rest, timestamp: this.dependencies.now().toISOString(),
			...this.dependencies.getProcessInfo(),
			...(reqBody !== undefined ? { requestBody: reqBody } : {}),
			...(resBody !== undefined ? { responseBody: resBody } : {}),
			...(traceContext ?? {}),
		} as AccessLogRecord);
	}
}
