/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function walkFiles(dir) {
	const entries = await readdir(dir, { withFileTypes: true });
	/** @type {string[]} */
	const files = [];
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			files.push(...await walkFiles(full));
		} else if (entry.isFile()) {
			files.push(full);
		}
	}
	return files;
}

/**
 * @param {string} backendDir
 * @returns {Promise<string[]>}
 */
export async function listBackendUnitTestFiles(backendDir) {
	const resolved = resolve(backendDir);
	const unitFiles = (await walkFiles(join(resolved, 'test', 'unit')))
		.filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'));
	const srcFiles = (await walkFiles(join(resolved, 'src')))
		.filter((file) => file.endsWith('.test.ts'));
	return [...unitFiles, ...srcFiles]
		.map((file) => relative(resolved, file).replaceAll('\\', '/'))
		.sort();
}

/**
 * Classify a unit test file by coupling to internal constructors/mocks vs observable boundaries.
 * @param {string} source
 */
export function classifyTestSource(source) {
	const positionalServiceCtor = /new\s+[A-Z][A-Za-z0-9_]*(?:Service|Processor|Chart|Gateway)\s*\([\s\S]{0,1200}?(?:\bas\s+(?:never|any)\b|mockDeep|vi\.fn\()/.test(source);
	const prototypeInjection = /Object\.create\s*\(\s*[A-Z][A-Za-z0-9_]*\.prototype\s*\)/.test(source);
	const usesTestingModule = /Test\.createTestingModule\s*\(/.test(source);
	const usesGlobalModule = /\bGlobalModule\b/.test(source);
	const usesAutoMocker = /\.useMocker\s*\(/.test(source);
	const internalSpyOn = /vi\.spyOn\s*\(/.test(source);
	const mockCallAssertions = /\.(?:toHaveBeenCalled|toHaveBeenCalledTimes|toHaveBeenCalledWith|toHaveBeenCalledExactlyOnceWith|toHaveBeenLastCalledWith|toHaveBeenNthCalledWith)\b/.test(source);
	const httpBoundary = /\.(?:inject)\s*\(|\brelativeFetch\b|(?<![.\w$])fetch\s*\(/.test(source);
	const wsBoundary = /\bnew\s+WebSocket\b|\bconnectStream\b/.test(source);
	const usesMeilisearch = /\bmeilisearch\b/i.test(source);

	/** @type {string[]} */
	const reasons = [];
	if (positionalServiceCtor) reasons.push('positional-service-constructor-mocks');
	if (prototypeInjection) reasons.push('prototype-internal-field-injection');
	if (usesTestingModule) reasons.push('nestjs-testing-module');
	if (usesGlobalModule) reasons.push('requires-global-module-pg-redis');
	if (usesAutoMocker) reasons.push('nestjs-auto-mocker');
	if (internalSpyOn) reasons.push('vi-spyOn');
	if (mockCallAssertions) reasons.push('mock-call-assertions');
	if (httpBoundary) reasons.push('http-or-fastify-inject-boundary');
	if (wsBoundary) reasons.push('websocket-boundary');
	if (usesMeilisearch) reasons.push('includes-meilisearch-suite');

	/** @type {'implementation-coupled' | 'mixed' | 'behavior-focused'} */
	let category = 'behavior-focused';
	if (positionalServiceCtor || prototypeInjection) {
		category = httpBoundary || wsBoundary ? 'mixed' : 'implementation-coupled';
	} else if (usesTestingModule && (usesAutoMocker || internalSpyOn || mockCallAssertions)) {
		category = 'implementation-coupled';
	} else if (usesTestingModule || usesGlobalModule) {
		category = 'mixed';
	} else if (internalSpyOn || mockCallAssertions) {
		category = httpBoundary || wsBoundary ? 'mixed' : 'implementation-coupled';
	}

	return {
		category,
		usesMeilisearch,
		reasons,
		signals: {
			positionalServiceCtor,
			prototypeInjection,
			usesTestingModule,
			usesGlobalModule,
			usesAutoMocker,
			internalSpyOn,
			mockCallAssertions,
			httpBoundary,
			wsBoundary,
			usesMeilisearch,
		},
	};
}

/**
 * @param {string} backendDir
 */
export async function auditBackendTests(backendDir) {
	const resolved = resolve(backendDir);
	const files = await listBackendUnitTestFiles(resolved);
	const entries = files.map((file) => {
		const source = readFileSync(join(resolved, file), 'utf8');
		return {
			file,
			...classifyTestSource(source),
		};
	});

	const counts = {
		total: entries.length,
		'implementation-coupled': entries.filter((e) => e.category === 'implementation-coupled').length,
		mixed: entries.filter((e) => e.category === 'mixed').length,
		'behavior-focused': entries.filter((e) => e.category === 'behavior-focused').length,
		usesMeilisearch: entries.filter((e) => e.usesMeilisearch).length,
	};

	return {
		schemaVersion: 1,
		counts,
		entries,
	};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const target = process.argv[2] ?? 'packages/backend';
	auditBackendTests(target)
		.then((report) => {
			process.stdout.write(JSON.stringify(report, null, 2) + '\n');
		})
		.catch((error) => {
			console.error(error);
			process.exitCode = 1;
		});
}
