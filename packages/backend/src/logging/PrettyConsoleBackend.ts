/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import chalk from 'chalk';
import { default as convertColor } from 'color-convert';
import { format as dateFormat } from 'date-fns';
import { envOption } from '@/env.js';
import type { LogBackend } from './LogBackend.js';
import type { AccessLogRecord, LogAttributeValue, LogRecord } from './types.js';

export type PrettyConsoleBackendDependencies = { readonly output: (...args: unknown[]) => void; readonly withLogTime: () => boolean };
const defaultDeps: PrettyConsoleBackendDependencies = { output: (...args) => console.log(...args), withLogTime: () => envOption.withLogTime };

function toPrettyLogValue(value: LogAttributeValue): LogAttributeValue {
	if (Array.isArray(value)) return value.map(toPrettyLogValue);
	if (value !== null && typeof value === 'object') {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toPrettyLogValue(v)]));
	}
	return value;
}

function escapeControlCharacters(message: string): string {
	// eslint-disable-next-line no-control-regex
	return message.replace(/[\x00-\x08\x0a-\x1f\x7f-\x9f\u2028\u2029]/g, char => {
		switch (char) {
			case '\n': return '\\n';
			case '\r': return '\\r';
			default: return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
		}
	});
}

export class PrettyConsoleBackend implements LogBackend {
	private readonly dependencies: PrettyConsoleBackendDependencies;
	constructor(dependencies: Partial<PrettyConsoleBackendDependencies> = {}) {
		this.dependencies = { ...defaultDeps, ...dependencies };
	}

	private formatLine(timestamp: string, worker: string | number | null, label: string | null, scope: string, body: string | null): string {
		const line = `${label} ${worker}\t[${scope}]\t${body}`;
		return this.dependencies.withLogTime() ? `${chalk.gray(dateFormat(new Date(timestamp), 'HH:mm:ss'))} ${line}` : line;
	}

	public write(record: LogRecord): void {
		const important = record.level === 'fatal' || (record.compatibility?.important ?? false);
		const lvl = record.level === 'fatal' ? 'error' : (record.compatibility?.legacyLevel ?? record.level);
		const label =
			lvl === 'error' ? (important ? chalk.bgRed.white('ERR ') : chalk.red('ERR ')) :
			lvl === 'warn' ? chalk.yellow('WARN') :
			lvl === 'success' ? (important ? chalk.bgGreen.white('DONE') : chalk.green('DONE')) :
			lvl === 'debug' ? chalk.gray('VERB') : lvl === 'info' ? chalk.blue('INFO') : null;
		const contexts = record.context.map(c => (c.color ? chalk.rgb(...convertColor.keyword.rgb(c.color))(c.name) : chalk.white(c.name)));
		const escapedMessage = escapeControlCharacters(record.message);
		const message =
			lvl === 'error' ? chalk.red(escapedMessage) : lvl === 'warn' ? chalk.yellow(escapedMessage) :
			lvl === 'success' ? chalk.green(escapedMessage) : lvl === 'debug' ? chalk.gray(escapedMessage) :
			lvl === 'info' ? escapedMessage : null;
		const log = this.formatLine(record.timestamp, record.isPrimary ? '*' : record.workerId, label, contexts.join(' '), message);
		const args: unknown[] = [important ? chalk.bold(log) : log];
		if (record.compatibility?.data != null) args.push(record.compatibility.data);
		else if (record.eventName != null || record.attributes != null || record.error != null) {
			args.push({
				...(record.eventName != null ? { eventName: record.eventName } : {}),
				...(record.attributes != null ? { attributes: record.attributes } : {}),
				...(record.error != null ? { error: record.error } : {}),
			});
		}
		this.dependencies.output(...args);
	}

	public writeAccess(r: AccessLogRecord): void {
		const label = r.statusCode >= 500 ? chalk.red('ERR ') : r.statusCode >= 400 ? chalk.yellow('WARN') : chalk.blue('INFO');
		const log = this.formatLine(
			r.timestamp, r.isPrimary ? '*' : r.workerId, label, 'access',
			`${r.method} ${r.route ?? '-'} ${r.statusCode} ${r.durationMs.toFixed(2)}ms ${r.responseSizeBytes == null ? '-' : `${r.responseSizeBytes}B`}`,
		);
		const details = {
			...(r.errorType != null ? { errorType: r.errorType } : {}),
			...(r.requestBody !== undefined ? { requestBody: toPrettyLogValue(r.requestBody) } : {}),
			...(r.responseBody !== undefined ? { responseBody: toPrettyLogValue(r.responseBody) } : {}),
		};
		this.dependencies.output(...(Object.keys(details).length > 0 ? [log, details] : [log]));
	}
}
