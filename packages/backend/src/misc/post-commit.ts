/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { setTimeout as delay } from 'node:timers/promises';
import type Logger from '@/logger.js';

// Only retry idempotent notifications and invalidations. An enqueue error can hide a successful write.
export async function runPostCommit(
	logger: Logger,
	action: string,
	effect: () => Promise<unknown> | void,
	retryIf?: true | (() => Promise<boolean>),
): Promise<void> {
	try {
		await effect();
	} catch (error) {
		if (!retryIf) {
			logger.error({ message: `Post-commit failure: ${action}`, error });
			return;
		}
		logger.warn({ message: `Checking retry for ${action}`, error });
		await delay(100);
		try {
			if (retryIf === true || await retryIf()) await effect();
		} catch (retryError) {
			logger.error({ message: `Post-commit retry failed: ${action}`, error: retryError });
		}
	}
}
