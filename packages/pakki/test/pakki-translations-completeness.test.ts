/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import locales from 'i18n';
import { languages } from 'i18n/const';

const PAKKI_SRC_DIR = path.resolve(import.meta.dirname, '../src');
const PAKKI_TEST_DIR = path.resolve(import.meta.dirname, '.');
const RUNTIME_TS_PATH = path.join(PAKKI_SRC_DIR, 'core/runtime.ts');

function walkTsFiles(dir: string, acc: string[] = []): string[] {
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const fp = path.join(dir, ent.name);
		if (ent.isDirectory()) walkTsFiles(fp, acc);
		else if (ent.name.endsWith('.ts') || ent.name.endsWith('.tsx')) acc.push(fp);
	}
	return acc;
}

function createSourceFile(fp: string, src: string): ts.SourceFile {
	return ts.createSourceFile(
		fp,
		src,
		ts.ScriptTarget.Latest,
		true,
		fp.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);
}

function unwrapExpr(expr: ts.Expression): ts.Expression {
	let cur: ts.Expression = expr;
	while (
		ts.isAsExpression(cur)
		|| ts.isParenthesizedExpression(cur)
		|| ts.isSatisfiesExpression(cur)
		|| ts.isNonNullExpression(cur)
	) {
		cur = cur.expression;
	}
	return cur;
}

function parseObjectStringLiteralValues(filePath: string, constName: string): string[] {
	const src = fs.readFileSync(filePath, 'utf8');
	const sf = createSourceFile(filePath, src);
	const values: string[] = [];
	const visit = (node: ts.Node) => {
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === constName && node.initializer) {
			const init = unwrapExpr(node.initializer);
			if (ts.isObjectLiteralExpression(init)) {
				for (const prop of init.properties) {
					if (ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.initializer)) {
						values.push(prop.initializer.text);
					}
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return values;
}

function collectParameterizedLeaves(obj: unknown, prefix: string, acc: string[] = []): string[] {
	if (obj == null || typeof obj !== 'object') return acc;
	for (const [k, v] of Object.entries(obj)) {
		const next = `${prefix}.${k}`;
		if (typeof v === 'string') {
			if (/\{[a-zA-Z0-9_]+\}/.test(v)) acc.push(next);
		} else if (v && typeof v === 'object') {
			collectParameterizedLeaves(v, next, acc);
		}
	}
	return acc;
}

function getLocalePath(obj: unknown, dotPath: string): unknown {
	let cur = obj;
	for (const seg of dotPath.split('.')) {
		if (cur == null || typeof cur !== 'object') return undefined;
		cur = (cur as Record<string, unknown>)[seg];
	}
	return cur;
}

function extractStrictPlaceholders(text: string): Set<string> {
	return new Set(Array.from(text.matchAll(/\{([^}]+)\}/g), (m) => m[1]!));
}

function extractWordPlaceholders(text: string): Set<string> {
	return new Set(Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]!));
}

function flattenLocaleLeaves(obj: unknown, prefix = '', acc: Array<[string, string]> = []): Array<[string, string]> {
	if (obj == null || typeof obj !== 'object') return acc;
	for (const [k, v] of Object.entries(obj)) {
		const next = prefix ? `${prefix}.${k}` : k;
		if (typeof v === 'string') {
			acc.push([next, v]);
		} else if (v && typeof v === 'object') {
			flattenLocaleLeaves(v, next, acc);
		}
	}
	return acc;
}

function getPropertyKeyText(name: ts.PropertyName): string | null {
	if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
		return name.text;
	}
	return null;
}

const STRING_METHODS = new Set([
	'replace', 'split', 'trim', 'toLowerCase', 'toUpperCase',
	'includes', 'slice', 'startsWith', 'endsWith', 'match', 'length',
]);

function normalizeSegs(rawSegs: readonly string[]): string[] {
	const segs: string[] = [];
	for (const s of rawSegs) {
		if (s === '*') break;
		segs.push(s);
	}
	while (segs.length > 1) {
		const tail = segs[segs.length - 1];
		if (tail !== undefined && STRING_METHODS.has(tail)) {
			segs.pop();
		} else {
			break;
		}
	}
	return segs;
}

describe('Pakki translations locale completeness and production safety', () => {
	const ja = locales['ja-JP'];
	const localeEntries = languages.map((lang) => [lang, locales[lang]] as const);

	it('covers dynamic SIGNIN_ERROR_KEY_BY_ID keys in PakkiSigninForm across all 28 locales', () => {
		const signinFile = path.join(PAKKI_SRC_DIR, 'pages/auth/PakkiSigninForm.ts');
		const keys = parseObjectStringLiteralValues(signinFile, 'SIGNIN_ERROR_KEY_BY_ID');
		expect(keys.length).toBeGreaterThan(0);

		const missingLocale: string[] = [];
		const paramInTs: string[] = [];

		for (const key of keys) {
			for (const [locName, locObj] of localeEntries) {
				const val = getLocalePath(locObj, key);
				if (val === undefined) missingLocale.push(`${locName}:ts.${key}`);
				else if (typeof val === 'string' && /\{[^}]+\}/.test(val)) {
					paramInTs.push(`ts.${key} (${locName})`);
				}
			}
		}

		expect(missingLocale).toEqual([]);
		expect(paramInTs).toEqual([]);
	});

	it('maintains placeholder parity across all 28 built locales without missing or extra placeholders', () => {
		const jaLeaves = flattenLocaleLeaves(ja);
		expect(jaLeaves.length).toBeGreaterThan(0);
		expect(languages).toHaveLength(28);

		const errors: string[] = [];
		for (const [locName, locObj] of localeEntries) {
			expect(locObj, locName).toBeDefined();
			if (locName === 'ja-JP') continue;
			for (const [keyPath, jaText] of jaLeaves) {
				const target = getLocalePath(locObj, keyPath);
				if (typeof target !== 'string') {
					errors.push(`${locName}:${keyPath} expected string, got ${typeof target}`);
					continue;
				}
				const expected = extractStrictPlaceholders(jaText);
				const actual = extractStrictPlaceholders(target);
				for (const param of expected) {
					if (!actual.has(param)) {
						errors.push(`${locName}:${keyPath} missing_parameter {${param}}`);
					}
				}
				for (const param of actual) {
					if (!expected.has(param)) {
						errors.push(`${locName}:${keyPath} extra_parameter {${param}}`);
					}
				}
			}
		}

		expect(errors).toEqual([]);
	});

	it('covers every pakkiI18n and i18n alias usage in packages/pakki/src (.ts/.tsx) across all 28 locales with matching tsx args', () => {
		const files = walkTsFiles(PAKKI_SRC_DIR);
		expect(files.some((fp) => fp.endsWith('boot.tsx'))).toBe(true);

		const missingLocale: string[] = [];
		const topLevelEvals: string[] = [];
		const paramInTsCall: string[] = [];
		const tsxArgMismatches: string[] = [];

		for (const fp of files) {
			const src = fs.readFileSync(fp, 'utf8');
			if (!src.includes('pakkiI18n') && !src.includes('i18n')) continue;
			const rel = path.relative(PAKKI_SRC_DIR, fp);
			const sf = createSourceFile(fp, src);
			const i18nIdents = new Set<string>();
			for (const stmt of sf.statements) {
				if (ts.isImportDeclaration(stmt) && stmt.importClause?.namedBindings && ts.isNamedImports(stmt.importClause.namedBindings)) {
					if (ts.isStringLiteral(stmt.moduleSpecifier) && stmt.moduleSpecifier.text.includes('runtime')) {
						for (const el of stmt.importClause.namedBindings.elements) {
							const orig = (el.propertyName ?? el.name).text;
							if (orig === 'pakkiI18n' || orig === 'i18n') {
								i18nIdents.add(el.name.text);
							}
						}
					}
				}
			}
			if (i18nIdents.size === 0) continue;

			const varPaths = new Map<string, { kind: 'ts' | 'tsx'; segs: string[] }>();
			const resolveChain = (expr: ts.Expression): { kind: 'ts' | 'tsx'; segs: string[] } | null => {
				const segs: string[] = [];
				let cur: ts.Expression = expr;
				while (true) {
					if (ts.isPropertyAccessExpression(cur)) {
						segs.unshift(cur.name.text);
						cur = cur.expression;
					} else if (ts.isElementAccessExpression(cur)) {
						segs.unshift(ts.isStringLiteral(cur.argumentExpression) ? cur.argumentExpression.text : '*');
						cur = cur.expression;
					} else if (
						ts.isNonNullExpression(cur)
						|| ts.isParenthesizedExpression(cur)
						|| ts.isAsExpression(cur)
						|| ts.isSatisfiesExpression(cur)
					) {
						cur = cur.expression;
					} else {
						break;
					}
				}
				if (ts.isIdentifier(cur)) {
					if (i18nIdents.has(cur.text) && (segs[0] === 'ts' || segs[0] === 'tsx')) {
						return { kind: segs[0], segs: segs.slice(1) };
					}
					const base = varPaths.get(cur.text);
					if (base) {
						return { kind: base.kind, segs: [...base.segs, ...segs] };
					}
				}
				return null;
			};

			const recordUsage = (kind: 'ts' | 'tsx', rawSegs: readonly string[], node: ts.Node, inFn: boolean) => {
				const segs = normalizeSegs(rawSegs);
				if (segs.length === 0) return;

				const fullPath = segs.join('.');
				const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
				if (!inFn) {
					topLevelEvals.push(`${rel}:${line} -> ${kind}.${fullPath}`);
				}
				if (kind === 'ts') {
					for (const [locName, locObj] of localeEntries) {
						const val = getLocalePath(locObj, fullPath);
						if (val === undefined) missingLocale.push(`${locName}:${rel}:${line} ts.${fullPath}`);
						else if (typeof val === 'string' && /\{[^}]+\}/.test(val)) {
							paramInTsCall.push(`${locName}:${rel}:${line} ts.${fullPath}`);
						}
					}
				} else {
					for (const [locName, locObj] of localeEntries) {
						const val = getLocalePath(locObj, fullPath);
						if (val === undefined) {
							missingLocale.push(`${locName}:${rel}:${line} tsx.${fullPath}`);
						}
					}
					const jaVal = getLocalePath(ja, fullPath);
					if (jaVal != null && typeof jaVal === 'object' && !Array.isArray(jaVal)) {
						expect(collectParameterizedLeaves(jaVal, fullPath).length).toBeGreaterThan(0);
					}
				}
			};

			const checkTsxCallArgs = (callExpr: ts.CallExpression) => {
				const chain = resolveChain(unwrapExpr(callExpr.expression));
				if (!chain || chain.kind !== 'tsx' || chain.segs.length === 0 || chain.segs.includes('*')) return;
				const segs = normalizeSegs(chain.segs);
				if (segs.length === 0) return;
				const fullPath = segs.join('.');
				const jaVal = getLocalePath(ja, fullPath);
				if (typeof jaVal !== 'string') return;
				const line = sf.getLineAndCharacterOfPosition(callExpr.getStart(sf)).line + 1;
				const expectedKeys = extractWordPlaceholders(jaVal);
				if (callExpr.arguments.length === 0) {
					if (expectedKeys.size > 0) {
						tsxArgMismatches.push(`${rel}:${line} tsx.${fullPath} missing args object`);
					}
					return;
				}
				const arg0 = unwrapExpr(callExpr.arguments[0]!);
				if (!ts.isObjectLiteralExpression(arg0) || arg0.properties.some((p) => ts.isSpreadAssignment(p))) {
					return;
				}
				const providedKeys = new Set<string>();
				for (const prop of arg0.properties) {
					if (ts.isPropertyAssignment(prop)) {
						const keyText = getPropertyKeyText(prop.name);
						if (!keyText) return;
						providedKeys.add(keyText);
					} else if (ts.isShorthandPropertyAssignment(prop)) {
						providedKeys.add(prop.name.text);
					} else {
						return;
					}
				}
				for (const k of expectedKeys) {
					if (!providedKeys.has(k)) {
						tsxArgMismatches.push(`${rel}:${line} tsx.${fullPath} missing arg "${k}"`);
					}
				}
				for (const k of providedKeys) {
					if (!expectedKeys.has(k)) {
						tsxArgMismatches.push(`${rel}:${line} tsx.${fullPath} extra arg "${k}"`);
					}
				}
			};

			const visit = (node: ts.Node, inFn: boolean) => {
				const nextInFn = inFn
					|| ts.isFunctionDeclaration(node)
					|| ts.isFunctionExpression(node)
					|| ts.isArrowFunction(node)
					|| ts.isMethodDeclaration(node)
					|| ts.isGetAccessorDeclaration(node);

				if (ts.isCallExpression(node)) {
					checkTsxCallArgs(node);
				}

				if (ts.isVariableDeclaration(node) && node.initializer) {
					const unwrappedInit = unwrapExpr(node.initializer);
					if (ts.isIdentifier(node.name)) {
						if (ts.isIdentifier(unwrappedInit) && i18nIdents.has(unwrappedInit.text)) {
							i18nIdents.add(node.name.text);
						} else {
							const chain = resolveChain(unwrappedInit);
							if (chain) {
								varPaths.set(node.name.text, chain);
							}
						}
					} else if (ts.isObjectBindingPattern(node.name)) {
						if (ts.isIdentifier(unwrappedInit) && i18nIdents.has(unwrappedInit.text)) {
							for (const el of node.name.elements) {
								const propName = el.propertyName && ts.isIdentifier(el.propertyName)
									? el.propertyName.text
									: ts.isIdentifier(el.name)
										? el.name.text
										: null;
								if ((propName === 'ts' || propName === 'tsx') && ts.isIdentifier(el.name)) {
									varPaths.set(el.name.text, { kind: propName, segs: [] });
								}
							}
						} else {
							const chain = resolveChain(unwrappedInit);
							if (chain) {
								for (const el of node.name.elements) {
									const propName = el.propertyName && ts.isIdentifier(el.propertyName)
										? el.propertyName.text
										: ts.isIdentifier(el.name)
											? el.name.text
											: null;
									if (!propName) continue;
									const nextSegs = [...chain.segs, propName];
									if (ts.isIdentifier(el.name)) {
										varPaths.set(el.name.text, { kind: chain.kind, segs: nextSegs });
									}
									recordUsage(chain.kind, nextSegs, el, inFn);
								}
							}
						}
					}
				}

				const parent = node.parent;
				const isOutermost = (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
					&& !(
						parent !== undefined
						&& (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent))
						&& parent.expression === node
					);

				if (isOutermost && ts.isExpression(node)) {
					const chain = resolveChain(node);
					if (chain && chain.segs.length > 0) {
						recordUsage(chain.kind, chain.segs, node, inFn);
					}
				}
				ts.forEachChild(node, (child) => visit(child, nextInFn));
			};
			visit(sf, false);
		}

		expect(topLevelEvals).toEqual([]);
		expect(missingLocale).toEqual([]);
		expect(paramInTsCall).toEqual([]);
		expect(tsxArgMismatches).toEqual([]);
	});

	it('keeps explicitFallbackTsx in core/runtime.ts aligned with ja-JP locale keys and parameter names', () => {
		const runtimeSrc = fs.readFileSync(RUNTIME_TS_PATH, 'utf8');
		const sf = createSourceFile(RUNTIME_TS_PATH, runtimeSrc);

		let fallbackObj: ts.ObjectLiteralExpression | null = null;
		const findDecl = (node: ts.Node) => {
			if (
				ts.isVariableDeclaration(node)
				&& ts.isIdentifier(node.name)
				&& node.name.text === 'explicitFallbackTsx'
				&& node.initializer
			) {
				const init = unwrapExpr(node.initializer);
				if (ts.isObjectLiteralExpression(init)) {
					fallbackObj = init;
				}
			}
			ts.forEachChild(node, findDecl);
		};
		findDecl(sf);

		expect(fallbackObj).not.toBeNull();

		const mismatches: string[] = [];
		let leafCount = 0;

		const inspectObject = (obj: ts.ObjectLiteralExpression, prefix: string) => {
			for (const prop of obj.properties) {
				if (!ts.isPropertyAssignment(prop)) {
					mismatches.push(`${prefix}: unexpected property kind`);
					continue;
				}
				const key = getPropertyKeyText(prop.name);
				if (!key) {
					mismatches.push(`${prefix}: computed property key`);
					continue;
				}
				const fullPath = prefix ? `${prefix}.${key}` : key;
				const init = unwrapExpr(prop.initializer);
				if (ts.isObjectLiteralExpression(init)) {
					inspectObject(init, fullPath);
				} else if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
					leafCount++;
					const jaVal = getLocalePath(ja, fullPath);
					if (typeof jaVal !== 'string') {
						mismatches.push(`${fullPath}: missing or non-string in ja-JP`);
						continue;
					}
					const expectedParams = extractWordPlaceholders(jaVal);
					if (expectedParams.size === 0) {
						mismatches.push(`${fullPath}: ja-JP entry has no placeholders`);
						continue;
					}
					const actualParams = new Set<string>();
					const firstParam = init.parameters[0];
					if (firstParam && ts.isObjectBindingPattern(firstParam.name)) {
						for (const el of firstParam.name.elements) {
							if (el.propertyName && ts.isIdentifier(el.propertyName)) {
								actualParams.add(el.propertyName.text);
							} else if (ts.isIdentifier(el.name)) {
								actualParams.add(el.name.text);
							}
						}
					}
					for (const p of expectedParams) {
						if (!actualParams.has(p)) {
							mismatches.push(`${fullPath}: fallback missing param "${p}"`);
						}
					}
					for (const p of actualParams) {
						if (!expectedParams.has(p)) {
							mismatches.push(`${fullPath}: fallback extra param "${p}"`);
						}
					}
				} else {
					mismatches.push(`${fullPath}: expected object or function`);
				}
			}
		};

		inspectObject(fallbackObj!, '');
		expect(leafCount).toBeGreaterThan(50);
		expect(mismatches).toEqual([]);
	});

	it('removes legacy pakki-copy module and all references', () => {
		expect(fs.existsSync(path.join(PAKKI_SRC_DIR, 'core/pakki-copy.ts'))).toBe(false);
		const allFiles = [...walkTsFiles(PAKKI_SRC_DIR), ...walkTsFiles(PAKKI_TEST_DIR)]
			.filter((fp) => path.resolve(fp) !== path.resolve(import.meta.filename));
		const leftover = allFiles.filter((fp) => {
			const text = fs.readFileSync(fp, 'utf8');
			return text.includes('pakki-copy') || text.includes('getPakkiCopy') || text.includes('formatPakkiCopy');
		});
		expect(leftover).toEqual([]);
	});
});
