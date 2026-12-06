/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { NestFactory } from '@nestjs/core';
import { CommandModule } from '@/cli/CommandModule.js';
import { NestLogger } from '@/NestLogger.js';
import { CommandService } from '@/cli/CommandService.js';

process.title = 'Misskey Cli';
Error.stackTraceLimit = Infinity;
EventEmitter.defaultMaxListeners = 128;

const app = await NestFactory.createApplicationContext(CommandModule, { logger: new NestLogger() });
const commandService = app.get(CommandService);
const command = process.argv[2] ?? 'help';

if (command === 'help') {
	console.log('Available commands:\n  help - Displays this help message\n  reset-captcha - Resets the captcha');
} else if (command === 'ping') {
	await commandService.ping();
} else if (command === 'reset-captcha') {
	await commandService.resetCaptcha();
	console.log('Captcha has been reset.');
} else {
	console.error(`Unrecognized command: ${command}\nUse "help" to see available commands.`);
	process.exit(1);
}
process.exit(0);
