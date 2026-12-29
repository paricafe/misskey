/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check
/** Validate backend endpoint registry parity and contract invariants on domain modules. */

import { execFileSync } from 'node:child_process';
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

const DSL_RES_EXPLICIT_FLAGS = new Set([
	'str', 'strN', 'strO', 'strON',
	'id', 'idN', 'idO', 'idON',
	'url', 'urlN', 'urlO', 'urlON',
	'date', 'dateN', 'dateO', 'dateON',
	'bool', 'boolN', 'boolO', 'boolON',
	'int', 'intN', 'intO', 'intON',
	'num', 'numN', 'numO', 'numON',
	'any',
	'ref', 'refN', 'refO', 'refON',
	'arr', 'arrN', 'arrO', 'arrON',
	'obj', 'objN', 'objO', 'objON',
	'en', 'enN', 'enO', 'enON',
	'rec', 'recO',
]);
const DSL_RES_OBJ = new Set(['obj', 'objN', 'objO', 'objON', 'bareObj']);
const DSL_RES_ARR = new Set(['arr', 'arrN', 'arrO', 'arrON', 'bareArr']);
const DSL_RES_REC = new Set(['rec', 'recO']);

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
 * Parse domain module imports and spreads from `endpoint-list.ts`.
 * @param {string} sourceText
 * @returns {{ exported: Array<{ name: string, target: string, ident: string }>, errors: string[] }}
 */
export function parseEndpointList(sourceText) {
	const sf = ts.createSourceFile('endpoint-list.ts', sourceText, ts.ScriptTarget.Latest, true);
	/** @type {Map<string, string>} */
	const importedByIdent = new Map();
	/** @type {Array<{ name: string, target: string, ident: string }>} */
	const exported = [];
	/** @type {string[]} */
	const errors = [];

	for (const stmt of sf.statements) {
		if (ts.isImportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
			const modulePath = stmt.moduleSpecifier.text;
			const clause = stmt.importClause;
			if (!clause || clause.isTypeOnly || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) continue;
			if (!modulePath.startsWith('./endpoints/') || !modulePath.endsWith('.js')) continue;
			for (const el of clause.namedBindings.elements) {
				if (el.isTypeOnly) continue;
				importedByIdent.set(el.name.text, modulePath);
			}
			continue;
		}

		if (ts.isVariableStatement(stmt)) {
			for (const decl of stmt.declarationList.declarations) {
				if (!ts.isIdentifier(decl.name) || decl.name.text !== 'endpointRegistry') continue;
				const init = unwrapExpression(decl.initializer);
				if (!init || !ts.isObjectLiteralExpression(init)) {
					errors.push('endpoint-list.ts: endpointRegistry must be an object literal');
					continue;
				}
				for (const prop of init.properties) {
					if (!ts.isSpreadAssignment(prop) || !ts.isIdentifier(prop.expression)) {
						errors.push(`endpoint-list.ts: unexpected property in endpointRegistry: ${prop.getText(sf)}`);
						continue;
					}
					const ident = prop.expression.text;
					const target = importedByIdent.get(ident);
					if (!target) {
						errors.push(`endpoint-list.ts: spread '${ident}' has no matching ./endpoints/*.js import`);
						continue;
					}
					const name = target.slice('./endpoints/'.length, -'.js'.length);
					exported.push({ name, target, ident });
				}
			}
		}
	}

	if (exported.length === 0 && errors.length === 0) {
		errors.push('endpoint-list.ts: missing endpointRegistry export');
	}
	return { exported, errors };
}

/**
 * @param {string} sourceText
 * @param {string} filePath
 * @returns {Array<{ name: string, metaExpr?: ts.Expression, paramDefExpr?: ts.Expression, isChart: boolean, sf: ts.SourceFile }>}
 */
function parseDomainEndpoints(sourceText, filePath = 'domain.ts') {
	const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
	/** @type {Array<{ name: string, metaExpr?: ts.Expression, paramDefExpr?: ts.Expression, isChart: boolean, sf: ts.SourceFile }>} */
	const defs = [];

	for (const stmt of sf.statements) {
		if (!ts.isVariableStatement(stmt) || !stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
		for (const decl of stmt.declarationList.declarations) {
			const obj = unwrapExpression(decl.initializer);
			if (!obj || !ts.isObjectLiteralExpression(obj)) continue;
			for (const prop of obj.properties) {
				if (!ts.isPropertyAssignment(prop)) continue;
				const epName = propNameText(prop.name, sf);
				const call = unwrapExpression(prop.initializer);
				if (!call || !ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) continue;
				const fn = call.expression.text;
				if (fn === 'defineEndpoint' || fn === 'defineEndpointWith') {
					defs.push({
						name: epName,
						metaExpr: call.arguments[0],
						paramDefExpr: call.arguments[1],
						isChart: false,
						sf,
					});
				} else if (fn === 'chartEndpoint') {
					defs.push({ name: epName, isChart: true, sf });
				}
			}
		}
	}
	return defs;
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
	const moduleCounts = new Map();
	/** @type {Map<string, string[]>} */
	const endpointOwners = new Map();

	for (const entry of exported) {
		moduleCounts.set(entry.name, (moduleCounts.get(entry.name) ?? 0) + 1);
		const expectedTarget = `./endpoints/${entry.name}.js`;
		if (entry.target !== expectedTarget) {
			errors.push(`endpoint-list.ts: '${entry.name}' points to '${entry.target}', expected '${expectedTarget}'`);
		}
		if (!fileSet.has(entry.name)) {
			errors.push(`endpoint-list.ts: registered module '${entry.name}' has no file ${ENDPOINTS_DIR_REL}/${entry.name}.ts`);
			continue;
		}
		const modText = readFileSync(resolve(endpointsDir, `${entry.name}.ts`), 'utf8');
		for (const ep of parseDomainEndpoints(modText, `${entry.name}.ts`)) {
			const owners = endpointOwners.get(ep.name) ?? [];
			owners.push(`${entry.name}.ts`);
			endpointOwners.set(ep.name, owners);
		}
	}

	for (const [name, count] of moduleCounts.entries()) {
		if (count > 1) {
			errors.push(`endpoint-list.ts: duplicate module registration '${name}' (${count} times)`);
		}
	}

	for (const fileName of files) {
		if (!moduleCounts.has(fileName)) {
			errors.push(`endpoint-list.ts: missing registration for ${ENDPOINTS_DIR_REL}/${fileName}.ts`);
		}
	}

	for (const [epName, owners] of endpointOwners.entries()) {
		if (owners.length > 1) {
			errors.push(`endpoint-list.ts: duplicate endpoint '${epName}' across ${owners.join(', ')}`);
		}
	}

	return errors;
}

/**
 * @param {string} endpointsDir
 * @param {string} endpointListPath
 * @returns {string[]}
 */
function collectRegisteredEndpointNames(endpointsDir, endpointListPath) {
	const { exported } = parseEndpointList(readFileSync(endpointListPath, 'utf8'));
	/** @type {string[]} */
	const names = [];
	const seen = new Set();
	for (const entry of exported) {
		const modPath = resolve(endpointsDir, `${entry.name}.ts`);
		if (!existsSync(modPath)) continue;
		const modText = readFileSync(modPath, 'utf8');
		for (const ep of parseDomainEndpoints(modText, `${entry.name}.ts`)) {
			if (!seen.has(ep.name)) {
				seen.add(ep.name);
				names.push(ep.name);
			}
		}
	}
	return names.sort();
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
 * @param {ts.Expression | undefined} expr
 * @param {ts.SourceFile} sf
 * @returns {{ code: string | null, message: string | null, id: string | null } | null}
 */
function readErrorFields(expr, sf) {
	const inner = unwrapExpression(expr);
	if (!inner) return null;
	if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === 'err') {
		return {
			code: readStringLiteral(inner.arguments[0]),
			message: readStringLiteral(inner.arguments[1]),
			id: readStringLiteral(inner.arguments[2]),
		};
	}
	if (ts.isObjectLiteralExpression(inner)) {
		const fields = getObjectProps(inner, sf);
		return {
			code: readStringLiteral(fields.get('code')),
			message: readStringLiteral(fields.get('message')),
			id: readStringLiteral(fields.get('id')),
		};
	}
	return null;
}

/**
 * @param {string} sourceText
 * @param {string} filePath
 * @returns {Array<{ endpointName: string, key: string, id: string, code: string | null, message: string | null }>}
 */
export function extractErrorEntries(sourceText, filePath = 'endpoint.ts') {
	/** @type {Array<{ endpointName: string, key: string, id: string, code: string | null, message: string | null }>} */
	const out = [];

	for (const def of parseDomainEndpoints(sourceText, filePath)) {
		const metaObj = unwrapExpression(def.metaExpr);
		if (!metaObj || !ts.isObjectLiteralExpression(metaObj)) continue;
		const errorsObj = unwrapExpression(getObjectProps(metaObj, def.sf).get('errors'));
		if (!errorsObj || !ts.isObjectLiteralExpression(errorsObj)) continue;

		for (const errProp of errorsObj.properties) {
			if (!ts.isPropertyAssignment(errProp)) continue;
			const errKey = propNameText(errProp.name, def.sf);
			const parsed = readErrorFields(errProp.initializer, def.sf);
			if (parsed && parsed.id !== null) {
				out.push({
					endpointName: def.name,
					key: errKey,
					id: parsed.id,
					code: parsed.code,
					message: parsed.message,
				});
			}
		}
	}
	return out;
}

/**
 * @param {ts.Expression | undefined} expr
 * @returns {string | null}
 */
function getSchemaDslCallName(expr) {
	const inner = unwrapExpression(expr);
	if (!inner || !ts.isCallExpression(inner) || !ts.isPropertyAccessExpression(inner.expression)) return null;
	if (!ts.isIdentifier(inner.expression.expression)) return null;
	return `${inner.expression.expression.text}.${inner.expression.name.text}`;
}

/**
 * @param {ts.Expression | undefined} schemaExpr
 * @param {ts.SourceFile} sf
 * @param {string} pathLabel
 * @param {string[]} errors
 */
function checkResSchemaExpr(schemaExpr, sf, pathLabel, errors) {
	const inner = unwrapExpression(schemaExpr);
	if (!inner) return;

	const dslName = getSchemaDslCallName(inner);
	if (dslName && dslName.startsWith('s.') && ts.isCallExpression(inner)) {
		const method = dslName.slice(2);
		if (!DSL_RES_EXPLICIT_FLAGS.has(method)) {
			errors.push(`${pathLabel}: meta.res node is missing explicit \`optional\``);
			errors.push(`${pathLabel}: meta.res node is missing explicit \`nullable\``);
		}
		if (DSL_RES_OBJ.has(method)) {
			const propsObj = unwrapExpression(inner.arguments[0]);
			if (propsObj && ts.isObjectLiteralExpression(propsObj)) {
				for (const prop of propsObj.properties) {
					if (!ts.isPropertyAssignment(prop)) continue;
					const key = propNameText(prop.name, sf);
					checkResSchemaExpr(prop.initializer, sf, `${pathLabel}.properties.${key}`, errors);
				}
			}
		} else if (DSL_RES_ARR.has(method)) {
			checkResSchemaExpr(inner.arguments[0], sf, `${pathLabel}.items`, errors);
		} else if (DSL_RES_REC.has(method)) {
			checkResSchemaExpr(inner.arguments[0], sf, `${pathLabel}.additionalProperties`, errors);
		}
		return;
	}

	if (!ts.isObjectLiteralExpression(inner)) return;
	const props = getObjectProps(inner, sf);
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
			checkResSchemaExpr(prop.initializer, sf, `${pathLabel}.properties.${key}`, errors);
		}
	}

	const itemsExpr = unwrapExpression(props.get('items'));
	if (itemsExpr) {
		checkResSchemaExpr(itemsExpr, sf, `${pathLabel}.items`, errors);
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
 * @param {ts.Expression | undefined} schemaExpr
 * @param {ts.SourceFile} sf
 * @param {string} label
 * @param {string[]} errors
 */
function checkParamDefExpr(schemaExpr, sf, label, errors) {
	const inner = unwrapExpression(schemaExpr);
	if (!inner) return;

	if (ts.isCallExpression(inner)) {
		const dslName = getSchemaDslCallName(inner);
		if (dslName === 'p.obj' || dslName === 'p.paged') {
			const propsObj = unwrapExpression(inner.arguments[0]);
			if (propsObj && ts.isObjectLiteralExpression(propsObj)) {
				checkParamProperties(propsObj, sf, label, errors);
			}
		}
		return;
	}

	if (!ts.isObjectLiteralExpression(inner)) return;
	const paramProps = getObjectProps(inner, sf);
	const propsObj = unwrapExpression(paramProps.get('properties'));
	if (propsObj && ts.isObjectLiteralExpression(propsObj)) {
		checkParamProperties(propsObj, sf, label, errors);
	}
	for (const comboKey of ['allOf', 'anyOf', 'oneOf']) {
		const comboExpr = unwrapExpression(paramProps.get(comboKey));
		if (comboExpr && ts.isArrayLiteralExpression(comboExpr)) {
			for (const el of comboExpr.elements) {
				checkParamDefExpr(el, sf, label, errors);
			}
		}
	}
}

/**
 * @param {ts.ObjectLiteralExpression} propsObj
 * @param {ts.SourceFile} sf
 * @param {string} label
 * @param {string[]} errors
 */
function checkParamProperties(propsObj, sf, label, errors) {
	for (const p of propsObj.properties) {
		if (!ts.isPropertyAssignment(p)) continue;
		const key = propNameText(p.name, sf);
		if (!ID_KEY_RE.test(key)) continue;
		const schemaVal = unwrapExpression(p.initializer);
		if (!schemaVal) continue;

		const dslName = getSchemaDslCallName(schemaVal);
		if (dslName === 'p.id' || dslName === 'p.idN') continue;
		if (dslName === 'p.str' || dslName === 'p.strN') {
			errors.push(`${label}: paramDef.properties.${key} must specify \`format: 'misskey:id'\``);
			continue;
		}
		if ((dslName === 'p.arr' || dslName === 'p.arrN') && ts.isCallExpression(schemaVal)) {
			const itemDsl = getSchemaDslCallName(schemaVal.arguments[0]);
			if (itemDsl === 'p.id' || itemDsl === 'p.idN') continue;
			if (itemDsl === 'p.str' || itemDsl === 'p.strN') {
				errors.push(`${label}: paramDef.properties.${key}.items must specify \`format: 'misskey:id'\``);
				continue;
			}
			const itemObj = unwrapExpression(schemaVal.arguments[0]);
			if (itemObj && ts.isObjectLiteralExpression(itemObj)) {
				const itemFields = getObjectProps(itemObj, sf);
				if (readTypeValues(itemFields.get('type')).includes('string') && readStringLiteral(itemFields.get('format')) !== 'misskey:id') {
					errors.push(`${label}: paramDef.properties.${key}.items must specify \`format: 'misskey:id'\``);
				}
			}
			continue;
		}

		if (!ts.isObjectLiteralExpression(schemaVal)) continue;
		const fields = getObjectProps(schemaVal, sf);
		const types = readTypeValues(fields.get('type'));

		if (types.includes('string')) {
			if (readStringLiteral(fields.get('format')) !== 'misskey:id') {
				errors.push(`${label}: paramDef.properties.${key} must specify \`format: 'misskey:id'\``);
			}
		} else if (types.includes('array')) {
			const itemDsl = getSchemaDslCallName(fields.get('items'));
			if (itemDsl === 'p.id' || itemDsl === 'p.idN') continue;
			if (itemDsl === 'p.str' || itemDsl === 'p.strN') {
				errors.push(`${label}: paramDef.properties.${key}.items must specify \`format: 'misskey:id'\``);
				continue;
			}
			const itemsObj = unwrapExpression(fields.get('items'));
			if (itemsObj && ts.isObjectLiteralExpression(itemsObj)) {
				const itemFields = getObjectProps(itemsObj, sf);
				if (readTypeValues(itemFields.get('type')).includes('string') && readStringLiteral(itemFields.get('format')) !== 'misskey:id') {
					errors.push(`${label}: paramDef.properties.${key}.items must specify \`format: 'misskey:id'\``);
				}
			}
		}
	}
}

/**
 * Inspect endpoint metadata, errors, and paramDef contracts in a domain module.
 * @param {string} filePath
 * @param {string} sourceText
 * @param {Map<string, string[]>} allErrorIdOwners
 * @param {{ endpointFilter?: Set<string> }} [options]
 * @returns {string[]}
 */
export function inspectEndpointSource(filePath, sourceText, allErrorIdOwners = new Map(), options = {}) {
	/** @type {string[]} */
	const errors = [];
	const defs = parseDomainEndpoints(sourceText, filePath);

	for (const def of defs) {
		if (options.endpointFilter && !options.endpointFilter.has(def.name)) continue;
		if (def.isChart) continue;
		const label = `${filePath}#${def.name}`;

		const metaObj = unwrapExpression(def.metaExpr);
		if (!metaObj || !ts.isObjectLiteralExpression(metaObj)) {
			errors.push(`${label}: meta must be an object literal`);
		} else {
			const metaProps = getObjectProps(metaObj, def.sf);
			const resExpr = unwrapExpression(metaProps.get('res'));
			if (resExpr) {
				checkResSchemaExpr(resExpr, def.sf, `${label} (meta.res)`, errors);
			}

			const errorsObj = unwrapExpression(metaProps.get('errors'));
			if (errorsObj && ts.isObjectLiteralExpression(errorsObj)) {
				/** @type {Set<string>} */
				const localIds = new Set();
				for (const errProp of errorsObj.properties) {
					if (!ts.isPropertyAssignment(errProp)) continue;
					const errKey = propNameText(errProp.name, def.sf);
					if (!CAMEL_CASE_RE.test(errKey)) {
						errors.push(`${label}: meta.errors.${errKey} key must be camelCase`);
					}
					const parsed = readErrorFields(errProp.initializer, def.sf);
					if (!parsed) continue;
					const { code, id, message } = parsed;

					if (code === null || !SCREAMING_SNAKE_RE.test(code)) {
						errors.push(`${label}: meta.errors.${errKey}.code (${String(code)}) must be SCREAMING_SNAKE_CASE`);
					}
					if (id === null || !UUID_V4_RE.test(id)) {
						errors.push(`${label}: meta.errors.${errKey}.id (${String(id)}) must be a valid UUID v4`);
					} else {
						if (localIds.has(id.toLowerCase())) {
							errors.push(`${label}: duplicate error UUID ${id} within endpoint`);
						}
						localIds.add(id.toLowerCase());
						const owners = allErrorIdOwners.get(id.toLowerCase()) ?? [];
						const otherOwners = owners.filter((o) => o !== def.name && o !== label);
						if (otherOwners.length > 0) {
							errors.push(`${label}: meta.errors.${errKey}.id (${id}) collides with ${otherOwners.join(', ')}`);
						}
					}
					if (message === null || message.trim() === '' || !ASCII_PRINTABLE_RE.test(message)) {
						errors.push(`${label}: meta.errors.${errKey}.message must be non-empty ASCII English`);
					}
				}
			}
		}

		checkParamDefExpr(def.paramDefExpr, def.sf, label, errors);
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
		if (!mjsSet.has(epName)) continue;
		const opKey = epName.replaceAll('/', '___');
		const escapedOpKey = opKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const opPattern = new RegExp(`(?:^|[\\s,{])(?:'${escapedOpKey}'|"${escapedOpKey}"|${escapedOpKey}):`, 'm');
		if (!opPattern.test(misskeyJsTypesText)) {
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
 * @param {string} ref
 * @param {string} relPath
 * @returns {string | null}
 */
function gitShowFile(ref, relPath) {
	try {
		return execFileSync('git', ['show', `${ref}:${relPath}`], {
			maxBuffer: 16 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'ignore'],
			encoding: 'utf8',
		});
	} catch {
		return null;
	}
}

/**
 * @param {string} repoRoot
 * @param {string} base
 * @returns {string[]}
 */
function listChangedModuleFiles(repoRoot, base) {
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
	for (const modName of listEndpointFiles(endpointsDir)) {
		const relPath = posix.join(ENDPOINTS_DIR_REL, `${modName}.ts`);
		const text = readFileSync(resolve(repoRoot, relPath), 'utf8');
		for (const entry of extractErrorEntries(text, relPath)) {
			const lower = entry.id.toLowerCase();
			const list = idOwners.get(lower) ?? [];
			list.push(entry.endpointName);
			idOwners.set(lower, list);
		}
	}
	return idOwners;
}

const NON_OPENAPI_META_KEYS = new Set([
	'allowGet',
	'allowWhenSuspended',
	'cacheSec',
	'errors',
	'prohibitMoved',
	'requireAdmin',
	'requireModerator',
	'requiredRolePolicy',
	'stability',
]);

/**
 * @param {ts.Expression | undefined} metaExpr
 * @param {ts.SourceFile} sf
 * @returns {string}
 */
function autogenMetaFingerprint(metaExpr, sf) {
	if (!metaExpr) return '';
	const inner = unwrapExpression(metaExpr);
	if (!inner || !ts.isObjectLiteralExpression(inner)) {
		return metaExpr.getText(sf).replace(/\s+/g, ' ');
	}
	/** @type {string[]} */
	const parts = [];
	for (const prop of inner.properties) {
		if (!ts.isPropertyAssignment(prop)) {
			return metaExpr.getText(sf).replace(/\s+/g, ' ');
		}
		const key = propNameText(prop.name, sf);
		if (NON_OPENAPI_META_KEYS.has(key)) continue;
		parts.push(`${key}:${prop.initializer.getText(sf).replace(/\s+/g, ' ')}`);
	}
	return parts.sort().join(';');
}

/**
 * @param {string} text
 * @returns {Map<string, string>}
 */
export function autogenContractFingerprints(text) {
	/** @type {Map<string, string>} */
	const map = new Map();
	for (const def of parseDomainEndpoints(text)) {
		const m = autogenMetaFingerprint(def.metaExpr, def.sf);
		const p = def.paramDefExpr ? def.paramDefExpr.getText(def.sf).replace(/\s+/g, ' ') : '';
		map.set(def.name, `${m}|${p}`);
	}
	return map;
}

/**
 * @param {string} text
 * @returns {Map<string, string>}
 */
function contractFingerprints(text) {
	/** @type {Map<string, string>} */
	const map = new Map();
	for (const def of parseDomainEndpoints(text)) {
		const m = def.metaExpr ? def.metaExpr.getText(def.sf).replace(/\s+/g, ' ') : '';
		const p = def.paramDefExpr ? def.paramDefExpr.getText(def.sf).replace(/\s+/g, ' ') : '';
		map.set(def.name, `${m}|${p}`);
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
	const endpointsDir = resolve(repoRoot, ENDPOINTS_DIR_REL);
	const endpointListPath = resolve(repoRoot, ENDPOINT_LIST_REL);

	const registryErrors = checkEndpointRegistry(endpointsDir, endpointListPath);
	const registeredNames = collectRegisteredEndpointNames(endpointsDir, endpointListPath);

	const baseMjsText = gitShowFile(base, MISSKEY_JS_ENDPOINT_REL) ?? '';
	const baseEndpointSet = new Set(parseMisskeyJsEndpoints(baseMjsText));
	const baseListText = gitShowFile(base, ENDPOINT_LIST_REL) ?? '';
	const baseUsedDomainModules = baseListText.includes('endpointRegistry');

	const changedFiles = listChangedModuleFiles(repoRoot, base);
	/** @type {Set<string>} */
	const endpointsToInspect = new Set();
	/** @type {string[]} */
	const changedEndpointNames = [];
	let existingContractModified = false;

	for (const relPath of changedFiles) {
		const text = readFileSync(resolve(repoRoot, relPath), 'utf8');
		const baseText = baseUsedDomainModules ? gitShowFile(base, relPath) : null;
		const baseContracts = baseText ? contractFingerprints(baseText) : new Map();
		const baseAutogenContracts = baseText ? autogenContractFingerprints(baseText) : new Map();
		const curAutogenContracts = autogenContractFingerprints(text);
		for (const def of parseDomainEndpoints(text, relPath)) {
			const isNew = !baseEndpointSet.has(def.name);
			if (isNew) {
				endpointsToInspect.add(def.name);
				changedEndpointNames.push(def.name);
				continue;
			}
			if (baseText !== null) {
				const curFp = `${def.metaExpr ? def.metaExpr.getText(def.sf).replace(/\s+/g, ' ') : ''}|${def.paramDefExpr ? def.paramDefExpr.getText(def.sf).replace(/\s+/g, ' ') : ''}`;
				if (baseContracts.get(def.name) !== curFp) {
					endpointsToInspect.add(def.name);
					changedEndpointNames.push(def.name);
					if (baseAutogenContracts.get(def.name) !== curAutogenContracts.get(def.name)) {
						existingContractModified = true;
					}
				}
			}
		}
	}

	const contractErrors = [];
	if (endpointsToInspect.size > 0) {
		const allErrorIds = collectAllErrorIds(repoRoot);
		for (const relPath of changedFiles) {
			const text = readFileSync(resolve(repoRoot, relPath), 'utf8');
			contractErrors.push(...inspectEndpointSource(relPath, text, allErrorIds, { endpointFilter: endpointsToInspect }));
		}
	}

	const allChangedFiles = [
		...gitPaths(['diff', '--name-only', '-z', `${base}...HEAD`]),
		...gitPaths(['diff', '--name-only', '-z', 'HEAD']),
		...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
	];
	const hasAutogenDiff = allChangedFiles.some((f) => f.startsWith(MISSKEY_JS_AUTOGEN_DIR_REL));
	const misskeyJsEndpointText = readFileSync(resolve(repoRoot, MISSKEY_JS_ENDPOINT_REL), 'utf8');
	const misskeyJsTypesText = readFileSync(resolve(repoRoot, MISSKEY_JS_TYPES_REL), 'utf8');
	const autogenErrors = checkMisskeyJsAutogenParity(
		registeredNames,
		misskeyJsEndpointText,
		misskeyJsTypesText,
		changedEndpointNames,
		hasAutogenDiff,
		existingContractModified,
	);

	const allErrors = [...registryErrors, ...contractErrors, ...autogenErrors];
	if (allErrors.length > 0) {
		for (const err of allErrors) console.error(`ERROR: ${err}`);
		return 1;
	}

	console.log(`Endpoints: PASS (${registeredNames.length} registered; ${endpointsToInspect.size} new/changed endpoints checked)`);
	return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	process.exitCode = main();
}
