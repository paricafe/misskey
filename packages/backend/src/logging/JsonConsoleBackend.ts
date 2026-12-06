/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { LogBackend } from './LogBackend.js';
import type { AccessLogRecord, LogRecord } from './types.js';

export type JsonConsoleBackendDependencies = { readonly output: (line: string) => void };
const defaultDeps: JsonConsoleBackendDependencies = { output: line => console.log(line) };

const traceFields = (r: LogRecord | AccessLogRecord) => ({
	processId: r.processId,
	isPrimary: r.isPrimary,
	workerId: r.workerId,
	...(r.traceId != null ? { trace_id: r.traceId } : {}),
	...(r.spanId != null ? { span_id: r.spanId } : {}),
	...(r.traceFlags != null ? { trace_flags: r.traceFlags } : {}),
});

export class JsonConsoleBackend implements LogBackend {
	private readonly dependencies: JsonConsoleBackendDependencies;
	constructor(dependencies: Partial<JsonConsoleBackendDependencies> = {}) {
		this.dependencies = { ...defaultDeps, ...dependencies };
	}

	public write(r: LogRecord): void {
		this.dependencies.output(JSON.stringify({
			timestamp: r.timestamp, level: r.level, message: r.message, loggerName: r.loggerName,
			...(r.eventName != null ? { eventName: r.eventName } : {}),
			...(r.attributes != null ? { attributes: r.attributes } : {}),
			...(r.error != null ? { error: r.error } : {}),
			...traceFields(r),
		}));
	}

	public writeAccess(r: AccessLogRecord): void {
		this.dependencies.output(JSON.stringify({
			type: 'access', timestamp: r.timestamp, method: r.method, route: r.route,
			statusCode: r.statusCode, durationMs: r.durationMs, responseSizeBytes: r.responseSizeBytes,
			...(r.errorType != null ? { errorType: r.errorType } : {}),
			...(r.requestBody !== undefined ? { requestBody: r.requestBody } : {}),
			...(r.responseBody !== undefined ? { responseBody: r.responseBody } : {}),
			...traceFields(r),
		}));
	}
}
