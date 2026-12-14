/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check
/** Validate diff-gated frontend conventions (i18n sync, tsx usage, Mk naming, SCSS color vars, stories, a11y). */

import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';

import { DEFAULT_INTEGRATION_REFS, findClosestMergeBase, gitLines, gitMergeBase, gitPaths } from './lib/git.mjs';

const JA_JP_PATH = 'locales/ja-JP.yml';
const AUTOGEN_LOCALE_PATH = 'packages/i18n/src/autogen/locale.ts';
const PARAM_RE = /\{(\w+)\}/g;
const ICU_RE = /\{[a-zA-Z0-9_]+\s*,\s*(?:plural|select|selectordinal)\s*,/;
const RAW_HEX_RE = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const RAW_RGB_RE = /\brgba?\(\s*\d/;
const CLICK_DIV_SPAN_RE = /<(?:div|span)\b[^>]*@click\b/;
const KEY_ACCESSIBLE_RE = /(?:\btabindex\b|@keydown|@keyup|role\s*=\s*["']button["'])/;
const DISABLE_NO_DEFAULT_EXPORT_RE = /eslint-disable(?:-next-line|-line)?[^\n]*\bimport\/no-default-export\b/;
const EXPORT_DEFAULT_RE = /(?:^|\n)\s*export\s+default\b/;

/**
 * @param {Record<string, unknown>} obj
 * @param {string} prefix
 * @param {Map<string, Set<string>>} paramKeys
 * @param {Set<string>} allLeafKeys
 * @param {string[]} icuErrors
 */
export function flattenLocaleYaml(obj, prefix = '', paramKeys = new Map(), allLeafKeys = new Set(), icuErrors = []) {
	for (const [key, val] of Object.entries(obj)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof val === 'string') {
			allLeafKeys.add(path);
			if (ICU_RE.test(val)) {
				icuErrors.push(`locales/ja-JP.yml: ICU syntax is not supported at '${path}'`);
			}
			const params = new Set(Array.from(val.matchAll(PARAM_RE), (m) => m[1]));
			if (params.size > 0) {
				paramKeys.set(path, params);
			}
		} else if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
			flattenLocaleYaml(/** @type {Record<string, unknown>} */ (val), path, paramKeys, allLeafKeys, icuErrors);
		}
	}
	return { paramKeys, allLeafKeys, icuErrors };
}

/**
 * Verify that `packages/i18n/src/autogen/locale.ts` matches `locales/ja-JP.yml` leaf keys & parameter types.
 * @param {string} yamlText
 * @param {string} autogenText
 * @returns {string[]}
 */
export function checkLocaleAutogenParity(yamlText, autogenText) {
	/** @type {string[]} */
	const errors = [];
	const parsed = loadYaml(yamlText);
	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return ['locales/ja-JP.yml: failed to parse root YAML object'];
	}
	const record = /** @type {Record<string, unknown>} */ (parsed);
	if (record._lang_ !== '日本語') {
		errors.push(`locales/ja-JP.yml: top-level _lang_ must be '日本語', got ${JSON.stringify(record._lang_)}`);
	}

	const { paramKeys, allLeafKeys, icuErrors } = flattenLocaleYaml(record);
	errors.push(...icuErrors);

	// Check every leaf key and parameterized signature exists in autogen/locale.ts
	for (const keyPath of allLeafKeys) {
		const leafName = keyPath.split('.').pop();
		const params = paramKeys.get(keyPath);
		if (params) {
			const paramUnion = [...params].map((p) => `"${p}"`).join(' | ');
			const expectedDecl = `"${leafName}": ParameterizedString<${paramUnion}>;`;
			if (!autogenText.includes(expectedDecl)) {
				errors.push(`${AUTOGEN_LOCALE_PATH}: missing or stale ParameterizedString declaration for '${keyPath}' (run \`pnpm --filter i18n generate\`)`);
			}
		} else {
			const expectedDecl = `"${leafName}": string;`;
			if (!autogenText.includes(expectedDecl)) {
				errors.push(`${AUTOGEN_LOCALE_PATH}: missing declaration for '${keyPath}' (run \`pnpm --filter i18n generate\`)`);
			}
		}
	}
	return errors;
}

/**
 * Check that changed frontend source does not pass parameterized keys via `i18n.ts.<key>` outside `<I18n :src=...>`.
 * @param {string} filePath
 * @param {string} sourceText
 * @param {Map<string, Set<string>>} paramKeys
 * @returns {string[]}
 */
export function checkParameterizedI18nMisuse(filePath, sourceText, paramKeys) {
	/** @type {string[]} */
	const errors = [];
	const re = /\b(pakkiI18n|i18n)\.ts\.([a-zA-Z0-9_$.]+)/g;
	for (const match of sourceText.matchAll(re)) {
		const ident = match[1];
		const keyPath = match[2];
		if (!paramKeys.has(keyPath)) continue;
		const before = sourceText.slice(Math.max(0, match.index - 80), match.index);
		if (/<I18n\b[^>]*:src\s*=\s*["']?$/.test(before)) continue;
		errors.push(`${filePath}: parameterized locale key '${keyPath}' must use \`${ident}.tsx.${keyPath}(...)\` or \`<I18n :src="i18n.ts.${keyPath}">\`, not \`${ident}.ts.${keyPath}\``);
	}
	return errors;
}

/**
 * Reject redundant `eslint-disable import/no-default-export` directives in files with no default export (e.g. stories).
 * @param {string} filePath
 * @param {string} sourceText
 * @returns {string[]}
 */
export function checkUnusedNoDefaultExportDisable(filePath, sourceText) {
	if (!filePath.endsWith('.ts') && !filePath.endsWith('.tsx')) return [];
	if (DISABLE_NO_DEFAULT_EXPORT_RE.test(sourceText) && !EXPORT_DEFAULT_RE.test(sourceText)) {
		return [`${filePath}: unnecessary \`eslint-disable import/no-default-export\` in file without \`export default\``];
	}
	return [];
}

/**
 * Inspect added lines of a `.vue` file for raw colors inside `<style>` and inaccessible click divs in `<template>`.
 * @param {string} filePath
 * @param {string} fullText
 * @param {Set<number>} addedLineNumbers 1-based line numbers
 * @returns {string[]}
 */
export function inspectVueAddedLines(filePath, fullText, addedLineNumbers) {
	/** @type {string[]} */
	const errors = [];
	const lines = fullText.split('\n');
	let inTemplate = false;
	let inStyle = false;

	for (let idx = 0; idx < lines.length; idx++) {
		const lineNum = idx + 1;
		const line = lines[idx];
		const trimmed = line.trim();

		if (/^<template\b/.test(trimmed)) inTemplate = true;
		if (/^<style\b/.test(trimmed)) inStyle = true;

		if (addedLineNumbers.has(lineNum)) {
			if (inStyle && !trimmed.startsWith('//') && !trimmed.startsWith('/*')) {
				if (RAW_HEX_RE.test(line) || RAW_RGB_RE.test(line)) {
					errors.push(`${filePath}:${lineNum}: avoid hardcoded hex/rgb colors in <style>; use var(--MI_THEME-*) or var(--MI-*)`);
				}
			}
			if (inTemplate && CLICK_DIV_SPAN_RE.test(line) && !KEY_ACCESSIBLE_RE.test(line)) {
				errors.push(`${filePath}:${lineNum}: avoid clickable <div>/<span> without keyboard/button semantics; use <button> or MkButton`);
			}
		}

		if (trimmed.includes('</template>')) inTemplate = false;
		if (trimmed.includes('</style>')) inStyle = false;
	}
	return errors;
}

/**
 * Parse unified=0 git diff hunks to extract 1-based added line numbers per file.
 * @param {string} diffText
 * @returns {Map<string, Set<number>>}
 */
function parseAddedLineMap(diffText) {
	/** @type {Map<string, Set<number>>} */
	const map = new Map();
	let currentFile = null;
	let nextNewLine = 0;

	for (const line of diffText.split('\n')) {
		if (line.startsWith('+++ b/')) {
			currentFile = line.slice(6);
			if (!map.has(currentFile)) map.set(currentFile, new Set());
		} else if (line.startsWith('@@ ')) {
			const m = line.match(/\+(\d+)(?:,(\d+))?/);
			if (m) nextNewLine = Number(m[1]);
		} else if (currentFile && line.startsWith('+') && !line.startsWith('+++')) {
			map.get(currentFile).add(nextNewLine);
			nextNewLine++;
		}
	}
	return map;
}

/**
 * @param {string[]} args
 * @returns {string | null | undefined}
 */
function parseBaseRef(args) {
	if (args.length === 0) return process.env.MISSKEY_BASE_REF || null;
	if (args.length === 2 && args[0] === '--base' && args[1] !== '' && !args[1].startsWith('--')) return args[1];
	return undefined;
}

function main() {
	const baseRef = parseBaseRef(process.argv.slice(2));
	if (baseRef === undefined) {
		console.error('usage: node scripts/check-frontend-conventions.mjs [--base <ref>]');
		return 2;
	}

	const repoRoot = gitLines(['rev-parse', '--show-toplevel'])[0];
	if (repoRoot === undefined) {
		console.error('check-frontend-conventions: not inside a git repository');
		return 2;
	}
	process.chdir(repoRoot);

	const base = baseRef !== null ? gitMergeBase(baseRef) : findClosestMergeBase(DEFAULT_INTEGRATION_REFS);

	const changedFiles = new Set([
		...gitPaths(['diff', '--name-only', '--diff-filter=d', '-z', `${base}...HEAD`]),
		...gitPaths(['diff', '--name-only', '--diff-filter=d', '-z', 'HEAD']),
		...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
	]);

	const newlyAddedFiles = new Set([
		...gitPaths(['diff', '--name-only', '--diff-filter=A', '-z', `${base}...HEAD`]),
		...gitPaths(['diff', '--name-only', '--diff-filter=A', '-z', 'HEAD']),
		...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
	]);

	/** @type {string[]} */
	const errors = [];

	const jaText = readFileSync(resolve(repoRoot, JA_JP_PATH), 'utf8');
	const jaParsed = loadYaml(jaText);
	const { paramKeys } = jaParsed && typeof jaParsed === 'object' && !Array.isArray(jaParsed)
		? flattenLocaleYaml(/** @type {Record<string, unknown>} */ (jaParsed))
		: { paramKeys: new Map() };

	if (changedFiles.has(JA_JP_PATH)) {
		const autogenText = readFileSync(resolve(repoRoot, AUTOGEN_LOCALE_PATH), 'utf8');
		errors.push(...checkLocaleAutogenParity(jaText, autogenText));
	}

	const diffText = gitLines(['diff', '-U0', base, '--', 'packages/frontend/src']).join('\n');
	const addedLinesByFile = parseAddedLineMap(diffText);
	const untrackedFrontend = new Set(
		gitPaths(['ls-files', '--others', '--exclude-standard', '-z', '--', 'packages/frontend/src']),
	);

	for (const relPath of [...changedFiles].sort()) {
		const isFrontendFile = relPath.startsWith('packages/frontend/src/');
		const isPakkiFile = relPath.startsWith('packages/pakki/src/');
		if (!isFrontendFile && !isPakkiFile) continue;
		const fullPath = resolve(repoRoot, relPath);
		if (!existsSync(fullPath)) continue;

		if (isFrontendFile && relPath.endsWith('.stories.ts')) {
			errors.push(`${relPath}: generated *.stories.ts must not be committed; write *.stories.impl.ts only`);
			continue;
		}

		if (
			newlyAddedFiles.has(relPath)
			&& relPath.startsWith('packages/frontend/src/components/')
			&& relPath.endsWith('.vue')
		) {
			const name = basename(relPath);
			if (!name.startsWith('Mk')) {
				errors.push(`${relPath}: new components under packages/frontend/src/components/ must start with 'Mk'`);
			}
		}

		if (
			relPath.endsWith('.ts')
			|| (isPakkiFile && relPath.endsWith('.tsx'))
			|| (isFrontendFile && relPath.endsWith('.vue'))
		) {
			const content = readFileSync(fullPath, 'utf8');
			errors.push(...checkParameterizedI18nMisuse(relPath, content, paramKeys));
			errors.push(...checkUnusedNoDefaultExportDisable(relPath, content));

			if (isFrontendFile && relPath.endsWith('.vue')) {
				const lineSet = untrackedFrontend.has(relPath)
					? new Set(content.split('\n').map((_, i) => i + 1))
					: (addedLinesByFile.get(relPath) ?? new Set());
				if (lineSet.size > 0) {
					errors.push(...inspectVueAddedLines(relPath, content, lineSet));
				}
			}
		}
	}

	if (errors.length > 0) {
		for (const err of errors) console.error(`ERROR: ${err}`);
		return 1;
	}

	console.log('Frontend conventions: PASS');
	return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	process.exitCode = main();
}
