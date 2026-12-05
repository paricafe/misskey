/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check
/** Validate backend endpoint registry parity and contract invariants on changed endpoints. */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { DEFAULT_INTEGRATION_REFS, findClosestMergeBase, gitLines, gitMergeBase, gitPaths } from './lib/git.mjs';

const ENDPOINTS_DIR_REL = 'packages/backend/src/server/api/endpoints';
const ENDPOINT_LIST_REL = 'packages/backend/src/server/api/endpoint-list.ts';
const MISSKEY_JS_ENDPOINT_REL = 'packages/misskey-js/src/autogen/endpoint.ts';
const MISSKEY_JS_TYPES_REL = 'packages/misskey-js/src/autogen/types.ts';
const MISSKEY_JS_AUTOGEN_DIR_REL = 'packages/misskey-js/src/autogen/';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CAMEL_CASE_RE = /^[a-z][a-zA-Z0-9]*$/;
const SCREAMING_SNAKE_RE = /^[A-Z][A-Z0-9_]*$/;
const ASCII_PRINTABLE_RE = /^[\x20-\x7e]+$/;
const ID_KEY_RE = /^(?:id|.+Ids?)$/;

/**
 * @param {string} dir
 * @param {string} root
 * @returns {string[]}
 */
export function listEndpointFiles(dir, root = dir) {
	/** @type {string[]} */
	const results = [];
	if (!existsSync(dir)) return results;

	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = resolve(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...listEndpointFiles(full, root));
		} else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
			const rel = relative(root, full).split('\\').join('/');
			results.push(rel.slice(0, -3));
		}
	}
	return results.sort();
}

/**
 * @param {string} sourceText
 * @returns {{ exported: Array<{ name: string, target: string }>, errors: string[] }}
 */
export function parseEndpointList(sourceText) {
	const sf = ts.createSourceFile('endpoint-list.ts', sourceText, ts.ScriptTarget.Latest, true);
	/** @type {Array<{ name: string, target: string }>} */
	const exported = [];
	/** @type {string[]} */
	const errors = [];

	for (const stmt of sf.statements) {
		if (!ts.isExportDeclaration(stmt)) continue;
		if (!stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
		const modulePath = stmt.moduleSpecifier.text;
		if (!stmt.exportClause || !ts.isNamespaceExport(stmt.exportClause)) {
			errors.push(`endpoint-list.ts: unexpected export shape for ${modulePath}`);
			continue;
		}
		const exportName = ts.isStringLiteral(stmt.exportClause.name) || ts.isIdentifier(stmt.exportClause.name)
			? stmt.exportClause.name.text
			: stmt.exportClause.name.getText(sf);
		exported.push({ name: exportName, target: modulePath });
	}
	return { exported, errors };
}

/**
 * @param {string} endpointsDir
 * @param {string} endpointListPath
 * @returns {string[]}
 */
export function checkEndpointRegistry(endpointsDir, endpointListPath) {
	const files = listEndpointFiles(endpointsDir);
	const { exported, errors } = parseEndpointList(readFileSync(endpointListPath, 'utf8'));

	const fileSet = new Set(files);
	/** @type {Map<string, number>} */
	const exportCounts = new Map();

	for (const entry of exported) {
		exportCounts.set(entry.name, (exportCounts.get(entry.name) ?? 0) + 1);
		const expectedTarget = `./endpoints/${entry.name}.js`;
		if (entry.target !== expectedTarget) {
			errors.push(`endpoint-list.ts: '${entry.name}' points to '${entry.target}', expected '${expectedTarget}'`);
		}
		if (!fileSet.has(entry.name)) {
			errors.push(`endpoint-list.ts: registered endpoint '${entry.name}' has no file ${ENDPOINTS_DIR_REL}/${entry.name}.ts`);
		}
	}

	for (const [name, count] of exportCounts.entries()) {
		if (count > 1) {
			errors.push(`endpoint-list.ts: duplicate registration '${name}' (${count} times)`);
		}
	}

	for (const fileName of files) {
		if (!exportCounts.has(fileName)) {
			errors.push(`endpoint-list.ts: missing registration for ${ENDPOINTS_DIR_REL}/${fileName}.ts`);
		}
	}

	return errors;
}

/**
 * @param {ts.Expression | undefined} expr
 * @returns {ts.Expression | undefined}
 */
function unwrapExpression(expr) {
	let cur = expr;
	while (cur && (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur))) {
		cur = cur.expression;
	}
	return cur;
}

/**
 * @param {ts.PropertyName} nameNode
 * @param {ts.SourceFile} sf
 * @returns {string}
 */
function propNameText(nameNode, sf) {
	if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
		return nameNode.text;
	}
	return nameNode.getText(sf);
}

/**
 * @param {ts.ObjectLiteralExpression} obj
 * @param {ts.SourceFile} sf
 * @returns {Map<string, ts.Expression>}
 */
function getObjectProps(obj, sf) {
	/** @type {Map<string, ts.Expression>} */
	const map = new Map();
	for (const prop of obj.properties) {
		if (ts.isPropertyAssignment(prop)) {
			map.set(propNameText(prop.name, sf), prop.initializer);
		}
	}
	return map;
}

/**
 * @param {ts.Expression | undefined} expr
 * @returns {string | null}
 */
function readStringLiteral(expr) {
	const inner = unwrapExpression(expr);
	if (inner && (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner))) {
		return inner.text;
	}
	return null;
}

/**
 * @param {string} sourceText
 * @param {string} filePath
 * @returns {Array<{ key: string, id: string, code: string | null, message: string | null }>}
 */
export function extractErrorEntries(sourceText, filePath = 'endpoint.ts') {
	const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
	/** @type {Array<{ key: string, id: string, code: string | null, message: string | null }>} */
	const out = [];

	for (const stmt of sf.statements) {
		if (!ts.isVariableStatement(stmt)) continue;
		for (const decl of stmt.declarationList.declarations) {
			if (!ts.isIdentifier(decl.name) || decl.name.text !== 'meta') continue;
			const metaObj = unwrapExpression(decl.initializer);
			if (!metaObj || !ts.isObjectLiteralExpression(metaObj)) continue;
			const errorsExpr = getObjectProps(metaObj, sf).get('errors');
			const errorsObj = unwrapExpression(errorsExpr);
			if (!errorsObj || !ts.isObjectLiteralExpression(errorsObj)) continue;

			for (const errProp of errorsObj.properties) {
				if (!ts.isPropertyAssignment(errProp)) continue;
				const errKey = propNameText(errProp.name, sf);
				const errVal = unwrapExpression(errProp.initializer);
				if (!errVal || !ts.isObjectLiteralExpression(errVal)) continue;
				const fields = getObjectProps(errVal, sf);
				const id = readStringLiteral(fields.get('id'));
				if (id !== null) {
					out.push({
						key: errKey,
						id,
						code: readStringLiteral(fields.get('code')),
						message: readStringLiteral(fields.get('message')),
					});
				}
			}
		}
	}
	return out;
}

/**
 * @param {ts.ObjectLiteralExpression} schemaObj
 * @param {ts.SourceFile} sf
 * @param {string} pathLabel
 * @param {string[]} errors
 */
function checkResSchemaNode(schemaObj, sf, pathLabel, errors) {
	const props = getObjectProps(schemaObj, sf);
	if (!props.has('optional')) {
		errors.push(`${pathLabel}: meta.res node is missing explicit \`optional\``);
	}
	if (!props.has('nullable')) {
		errors.push(`${pathLabel}: meta.res node is missing explicit \`nullable\``);
	}
	if (props.has('ref')) {
		return;
	}

	const nestedPropsExpr = unwrapExpression(props.get('properties'));
	if (nestedPropsExpr && ts.isObjectLiteralExpression(nestedPropsExpr)) {
		for (const prop of nestedPropsExpr.properties) {
			if (!ts.isPropertyAssignment(prop)) continue;
			const key = propNameText(prop.name, sf);
			const child = unwrapExpression(prop.initializer);
			if (child && ts.isObjectLiteralExpression(child)) {
				checkResSchemaNode(child, sf, `${pathLabel}.properties.${key}`, errors);
			}
		}
	}

	const itemsExpr = unwrapExpression(props.get('items'));
	if (itemsExpr && ts.isObjectLiteralExpression(itemsExpr)) {
		checkResSchemaNode(itemsExpr, sf, `${pathLabel}.items`, errors);
	}
}

/**
 * @param {ts.Expression | undefined} typeExpr
 * @returns {string[]}
 */
function readTypeValues(typeExpr) {
	const inner = unwrapExpression(typeExpr);
	if (!inner) return [];
	const single = readStringLiteral(inner);
	if (single !== null) return [single];
	if (ts.isArrayLiteralExpression(inner)) {
		return inner.elements.map((e) => readStringLiteral(e)).filter((v) => v !== null);
	}
	return [];
}

/**
 * @param {string} filePath
 * @param {string} sourceText
 * @param {Map<string, string[]>} allErrorIdOwners
 * @returns {string[]}
 */
export function inspectEndpointSource(filePath, sourceText, allErrorIdOwners = new Map()) {
	const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
	/** @type {string[]} */
	const errors = [];

	/** @type {ts.Expression | undefined} */
	let metaInit;
	/** @type {ts.Expression | undefined} */
	let paramDefInit;
	let hasDefaultEndpointClass = false;
	let hasInjectableDecorator = false;

	for (const stmt of sf.statements) {
		if (ts.isVariableStatement(stmt) && stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
			for (const decl of stmt.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && decl.name.text === 'meta') metaInit = decl.initializer;
				if (ts.isIdentifier(decl.name) && decl.name.text === 'paramDef') paramDefInit = decl.initializer;
			}
		}

		if (ts.isClassDeclaration(stmt)) {
			const mods = stmt.modifiers ?? [];
			const isDefaultExport = mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
				&& mods.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
			const extendsEndpoint = stmt.heritageClauses?.some((hc) =>
				hc.token === ts.SyntaxKind.ExtendsKeyword
				&& hc.types.some((t) => t.expression.getText(sf) === 'Endpoint'),
			) ?? false;

			if (isDefaultExport && extendsEndpoint) {
				hasDefaultEndpointClass = true;
				hasInjectableDecorator = mods.some((m) => {
					if (!ts.isDecorator(m)) return false;
					const expr = m.expression;
					return ts.isCallExpression(expr) && expr.expression.getText(sf) === 'Injectable';
				});
			}
		}
	}

	if (!metaInit) {
		errors.push(`${filePath}: missing \`export const meta\``);
	}
	if (!paramDefInit) {
		errors.push(`${filePath}: missing \`export const paramDef\``);
	}
	if (!hasDefaultEndpointClass) {
		errors.push(`${filePath}: missing \`export default class extends Endpoint\``);
	} else if (!hasInjectableDecorator) {
		errors.push(`${filePath}: default Endpoint class must have \`@Injectable()\` decorator`);
	}

	if (metaInit) {
		const metaObj = unwrapExpression(metaInit);
		if (!metaObj || !ts.isObjectLiteralExpression(metaObj)) {
			errors.push(`${filePath}: meta must be an object literal`);
		} else {
			const metaProps = getObjectProps(metaObj, sf);

			const resObj = unwrapExpression(metaProps.get('res'));
			if (resObj && ts.isObjectLiteralExpression(resObj)) {
				checkResSchemaNode(resObj, sf, `${filePath} (meta.res)`, errors);
			}

			const errorsObj = unwrapExpression(metaProps.get('errors'));
			if (errorsObj && ts.isObjectLiteralExpression(errorsObj)) {
				/** @type {Set<string>} */
				const localIds = new Set();
				for (const errProp of errorsObj.properties) {
					if (!ts.isPropertyAssignment(errProp)) continue;
					const errKey = propNameText(errProp.name, sf);
					if (!CAMEL_CASE_RE.test(errKey)) {
						errors.push(`${filePath}: meta.errors.${errKey} key must be camelCase`);
					}
					const errVal = unwrapExpression(errProp.initializer);
					if (!errVal || !ts.isObjectLiteralExpression(errVal)) continue;
					const fields = getObjectProps(errVal, sf);
					const code = readStringLiteral(fields.get('code'));
					const id = readStringLiteral(fields.get('id'));
					const message = readStringLiteral(fields.get('message'));

					if (code === null || !SCREAMING_SNAKE_RE.test(code)) {
						errors.push(`${filePath}: meta.errors.${errKey}.code (${String(code)}) must be SCREAMING_SNAKE_CASE`);
					}
					if (id === null || !UUID_V4_RE.test(id)) {
						errors.push(`${filePath}: meta.errors.${errKey}.id (${String(id)}) must be a valid UUID v4`);
					} else {
						if (localIds.has(id.toLowerCase())) {
							errors.push(`${filePath}: duplicate error UUID ${id} within endpoint`);
						}
						localIds.add(id.toLowerCase());
						const owners = allErrorIdOwners.get(id.toLowerCase()) ?? [];
						const otherOwners = owners.filter((o) => o !== filePath);
						if (otherOwners.length > 0) {
							errors.push(`${filePath}: meta.errors.${errKey}.id (${id}) collides with ${otherOwners.join(', ')}`);
						}
					}
					if (message === null || message.trim() === '' || !ASCII_PRINTABLE_RE.test(message)) {
						errors.push(`${filePath}: meta.errors.${errKey}.message must be non-empty ASCII English`);
					}
				}
			}
		}
	}

	if (paramDefInit) {
		const paramObj = unwrapExpression(paramDefInit);
		if (paramObj && ts.isObjectLiteralExpression(paramObj)) {
			const paramProps = getObjectProps(paramObj, sf);
			const propsObj = unwrapExpression(paramProps.get('properties'));
			if (propsObj && ts.isObjectLiteralExpression(propsObj)) {
				for (const p of propsObj.properties) {
					if (!ts.isPropertyAssignment(p)) continue;
					const key = propNameText(p.name, sf);
					if (!ID_KEY_RE.test(key)) continue;
					const schemaVal = unwrapExpression(p.initializer);
					if (!schemaVal || !ts.isObjectLiteralExpression(schemaVal)) continue;
					const fields = getObjectProps(schemaVal, sf);
					const types = readTypeValues(fields.get('type'));

					if (types.includes('string')) {
						const fmt = readStringLiteral(fields.get('format'));
						if (fmt !== 'misskey:id') {
							errors.push(`${filePath}: paramDef.properties.${key} must specify \`format: 'misskey:id'\``);
						}
					} else if (types.includes('array')) {
						const itemsObj = unwrapExpression(fields.get('items'));
						if (itemsObj && ts.isObjectLiteralExpression(itemsObj)) {
							const itemFields = getObjectProps(itemsObj, sf);
							const itemTypes = readTypeValues(itemFields.get('type'));
							if (itemTypes.includes('string')) {
								const fmt = readStringLiteral(itemFields.get('format'));
								if (fmt !== 'misskey:id') {
									errors.push(`${filePath}: paramDef.properties.${key}.items must specify \`format: 'misskey:id'\``);
								}
							}
						}
					}
				}
			}
		}
	}

	return errors;
}

/**
 * Parse endpoint keys from `packages/misskey-js/src/autogen/endpoint.ts`.
 * @param {string} sourceText
 * @returns {string[]}
 */
export function parseMisskeyJsEndpoints(sourceText) {
	const blockMatch = sourceText.match(/export type Endpoints = \{([\s\S]*?)\n\};/);
	if (!blockMatch) return [];
	return [...blockMatch[1].matchAll(/^\s*'([^']+)':\s*\{/gm)].map((m) => m[1]);
}

/**
 * Verify backend endpoints stay synchronized with `packages/misskey-js/src/autogen/*`.
 * @param {string[]} registeredNames
 * @param {string} misskeyJsEndpointText
 * @param {string} misskeyJsTypesText
 * @param {string[]} changedEndpointNames
 * @param {boolean} hasAutogenDiff
 * @param {boolean} existingEndpointModified
 * @returns {string[]}
 */
export function checkMisskeyJsAutogenParity(
	registeredNames,
	misskeyJsEndpointText,
	misskeyJsTypesText,
	changedEndpointNames = [],
	hasAutogenDiff = true,
	existingEndpointModified = false,
) {
	/** @type {string[]} */
	const errors = [];
	const mjsNames = parseMisskeyJsEndpoints(misskeyJsEndpointText);
	const mjsSet = new Set(mjsNames);
	const registeredSet = new Set(registeredNames);

	const missingInMjs = registeredNames.filter((name) => !mjsSet.has(name));
	if (missingInMjs.length > 0) {
		const sample = missingInMjs.slice(0, 5).join(', ');
		const extra = missingInMjs.length > 5 ? ` (+${missingInMjs.length - 5} more)` : '';
		errors.push(
			`${MISSKEY_JS_ENDPOINT_REL}: missing ${missingInMjs.length} endpoint(s): ${sample}${extra} (run \`pnpm build-misskey-js-with-types\`)`,
		);
	}

	const staleInMjs = mjsNames.filter((name) => !registeredSet.has(name));
	if (staleInMjs.length > 0) {
		const sample = staleInMjs.slice(0, 5).join(', ');
		const extra = staleInMjs.length > 5 ? ` (+${staleInMjs.length - 5} more)` : '';
		errors.push(
			`${MISSKEY_JS_ENDPOINT_REL}: contains ${staleInMjs.length} removed endpoint(s): ${sample}${extra} (run \`pnpm build-misskey-js-with-types\`)`,
		);
	}

	for (const epName of changedEndpointNames) {
		if (!mjsSet.has(epName)) continue; // already reported above
		const operationId = `${epName.replaceAll('/', '___')}:`;
		if (!misskeyJsTypesText.includes(operationId)) {
			errors.push(
				`${MISSKEY_JS_TYPES_REL}: missing OpenAPI operation for changed endpoint '${epName}' (run \`pnpm build-misskey-js-with-types\`)`,
			);
		}
	}

	if (existingEndpointModified && !hasAutogenDiff) {
		errors.push(
			`${MISSKEY_JS_AUTOGEN_DIR_REL}: endpoint metadata/params changed without regenerating misskey-js autogen (run \`pnpm build-misskey-js-with-types\`)`,
		);
	}

	return errors;
}

/**
 * @param {string} repoRoot
 * @param {string} base
 * @returns {string[]}
 */
function listChangedEndpoints(repoRoot, base) {
	const changed = new Set([
		...gitPaths(['diff', '--name-only', '--diff-filter=d', '-z', `${base}...HEAD`]),
		...gitPaths(['diff', '--name-only', '--diff-filter=d', '-z', 'HEAD']),
		...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
	]);
	return [...changed]
		.filter((file) => (
			file.startsWith(`${ENDPOINTS_DIR_REL}/`)
			&& file.endsWith('.ts')
			&& !file.endsWith('.test.ts')
			&& existsSync(resolve(repoRoot, file))
		))
		.sort();
}

/**
 * @param {string} repoRoot
 * @returns {Map<string, string[]>}
 */
function collectAllErrorIds(repoRoot) {
	/** @type {Map<string, string[]>} */
	const idOwners = new Map();
	const endpointsDir = resolve(repoRoot, ENDPOINTS_DIR_REL);
	for (const epName of listEndpointFiles(endpointsDir)) {
		const relPath = posix.join(ENDPOINTS_DIR_REL, `${epName}.ts`);
		const text = readFileSync(resolve(repoRoot, relPath), 'utf8');
		for (const entry of extractErrorEntries(text, relPath)) {
			const lower = entry.id.toLowerCase();
			const list = idOwners.get(lower) ?? [];
			list.push(relPath);
			idOwners.set(lower, list);
		}
	}
	return idOwners;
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
		console.error('usage: node scripts/check-endpoints.mjs [--base <ref>]');
		return 2;
	}

	const repoRoot = gitLines(['rev-parse', '--show-toplevel'])[0];
	if (repoRoot === undefined) {
		console.error('check-endpoints: not inside a git repository');
		return 2;
	}
	process.chdir(repoRoot);

	const base = baseRef !== null ? gitMergeBase(baseRef) : findClosestMergeBase(DEFAULT_INTEGRATION_REFS);
	const registryErrors = checkEndpointRegistry(
		resolve(repoRoot, ENDPOINTS_DIR_REL),
		resolve(repoRoot, ENDPOINT_LIST_REL),
	);

	const changedEndpoints = listChangedEndpoints(repoRoot, base);
	const contractErrors = [];
	if (changedEndpoints.length > 0) {
		const allErrorIds = collectAllErrorIds(repoRoot);
		for (const relPath of changedEndpoints) {
			const text = readFileSync(resolve(repoRoot, relPath), 'utf8');
			contractErrors.push(...inspectEndpointSource(relPath, text, allErrorIds));
		}
	}

	const registeredNames = parseEndpointList(readFileSync(resolve(repoRoot, ENDPOINT_LIST_REL), 'utf8')).exported.map((e) => e.name);
	const allChangedFiles = [
		...gitPaths(['diff', '--name-only', '-z', `${base}...HEAD`]),
		...gitPaths(['diff', '--name-only', '-z', 'HEAD']),
		...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
	];
	const hasAutogenDiff = allChangedFiles.some((f) => f.startsWith(MISSKEY_JS_AUTOGEN_DIR_REL));
	const changedEndpointNames = changedEndpoints.map((p) => p.slice(ENDPOINTS_DIR_REL.length + 1, -3));
	const trackedExistingEndpointModified = changedEndpoints.some((relPath) => {
		const added = new Set([
			...gitPaths(['diff', '--name-only', '--diff-filter=A', '-z', `${base}...HEAD`]),
			...gitPaths(['diff', '--name-only', '--diff-filter=A', '-z', 'HEAD']),
			...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
		]);
		if (added.has(relPath)) return false;
		const patch = gitLines(['diff', base, '--', relPath]).join('\n');
		return /\bexport const (?:meta|paramDef)\b|^\+\s*(?:requireCredential|kind|res|properties|required|errors)\b/m.test(patch);
	});
	const misskeyJsEndpointText = readFileSync(resolve(repoRoot, MISSKEY_JS_ENDPOINT_REL), 'utf8');
	const misskeyJsTypesText = readFileSync(resolve(repoRoot, MISSKEY_JS_TYPES_REL), 'utf8');
	const autogenErrors = checkMisskeyJsAutogenParity(
		registeredNames,
		misskeyJsEndpointText,
		misskeyJsTypesText,
		changedEndpointNames,
		hasAutogenDiff,
		trackedExistingEndpointModified,
	);

	const allErrors = [...registryErrors, ...contractErrors, ...autogenErrors];
	if (allErrors.length > 0) {
		for (const err of allErrors) console.error(`ERROR: ${err}`);
		return 1;
	}

	console.log(`Endpoints: PASS (registry parity OK; ${changedEndpoints.length} changed endpoints checked)`);
	return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	process.exitCode = main();
}
