/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { bindThis } from '@/decorators.js';
import { logManager } from './logging/logging-runtime.js';
import type { LogEntryInput, LogLevel, LoggerContext, LogWriteInput } from './logging/types.js';
import type { LogColor } from './logging/colors.js';

type LegacyData = Record<string, any> | null;

// eslint-disable-next-line import/no-default-export
export default class Logger {
	private context: readonly LoggerContext[];
	constructor(context: string, color?: LogColor) { this.context = [{ name: context, color }]; }

	@bindThis
	public createSubLogger(context: string, color?: LogColor): Logger {
		const logger = new Logger(context, color);
		logger.context = [...this.context, ...logger.context];
		return logger;
	}

	@bindThis
	private log(level: LogLevel, message: string, data?: unknown, important = false, legacyLevel?: 'success', error?: unknown): void {
		logManager.write({
			level, message, context: this.context,
			...(typeof error !== 'undefined' ? { error } : {}),
			compatibility: { legacyLevel, important, data },
		});
	}

	@bindThis
	private logStructured(level: LogLevel, input: LogEntryInput): void { this.write({ ...input, level }); }

	@bindThis
	private dispatch(level: LogLevel, x: LogEntryInput | string, data?: LegacyData, important = false): void {
		if (typeof x === 'string') this.log(level, x, data, important);
		else this.logStructured(level, x);
	}

	@bindThis
	public write(input: LogWriteInput): void { logManager.write({ ...input, context: this.context }); }

	public error(input: LogEntryInput): void;
	public error(error: Error, data?: LegacyData, important?: boolean): void;
	public error(message: string, data?: LegacyData, important?: boolean): void;
	public error(errorOrMessage: string | Error, data?: LegacyData, important?: boolean): void;
	@bindThis
	public error(x: LogEntryInput | string | Error, data?: LegacyData, important = false): void {
		if (x instanceof Error) {
			data = data ?? {};
			data.e = x;
			this.log('error', x.toString(), data, important, undefined, x);
		} else {
			this.dispatch('error', x, data, important);
		}
	}

	public warn(input: LogEntryInput): void;
	public warn(message: string): void;
	public warn(message: string, data?: LegacyData, important?: boolean): void;
	@bindThis
	public warn(x: LogEntryInput | string, data?: LegacyData, important = false): void { this.dispatch('warn', x, data, important); }

	@bindThis
	public succ(message: string, data?: Record<string, any> | null, important = false): void {
		this.log('info', message, data, important, 'success');
	}

	@bindThis
	public isLevelEnabled(level: LogLevel): boolean { return logManager.isLevelEnabled(level, this.context); }

	@bindThis
	public isDebugEnabled(): boolean { return this.isLevelEnabled('debug'); }

	public debug(input: LogEntryInput): void;
	public debug(message: string): void;
	public debug(message: string, data?: LegacyData, important?: boolean): void;
	public debug(messageFactory: () => string, data?: LegacyData, important?: boolean): void;
	@bindThis
	public debug(x: LogEntryInput | string | (() => string), data?: LegacyData, important = false): void {
		if (typeof x === 'function') {
			if (this.isDebugEnabled()) this.log('debug', x(), data, important);
		} else {
			this.dispatch('debug', x, data, important);
		}
	}

	public info(input: LogEntryInput): void;
	public info(message: string): void;
	public info(message: string, data?: LegacyData, important?: boolean): void;
	@bindThis
	public info(x: LogEntryInput | string, data?: LegacyData, important = false): void { this.dispatch('info', x, data, important); }

	public fatal(input: LogEntryInput): void;
	public fatal(message: string): void;
	@bindThis
	public fatal(x: LogEntryInput | string): void {
		this.logStructured('fatal', typeof x === 'string' ? { message: x } : x);
	}
}
