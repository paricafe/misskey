/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import locales from 'i18n';

const PAKKI_SRC_DIR = path.resolve(import.meta.dirname, '../src');

function walkTsFiles(dir: string, acc: string[] = []): string[] {
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const fp = path.join(dir, ent.name);
		if (ent.isDirectory()) walkTsFiles(fp, acc);
		else if (ent.name.endsWith('.ts')) acc.push(fp);
	}
	return acc;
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
	const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true);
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

describe('Pakki translations locale completeness and production safety', () => {
	const ja = locales['ja-JP'];
	const zh = locales['zh-CN'];
	const en = locales['en-US'];

	it('covers dynamic SIGNIN_ERROR_KEY_BY_ID keys in PakkiSigninForm', () => {
		const signinFile = path.join(PAKKI_SRC_DIR, 'pages/auth/PakkiSigninForm.ts');
		const keys = parseObjectStringLiteralValues(signinFile, 'SIGNIN_ERROR_KEY_BY_ID');
		expect(keys.length).toBeGreaterThan(0);

		const missingLocale: string[] = [];
		const paramInTs: string[] = [];

		for (const key of keys) {
			for (const [locName, locObj] of [['ja-JP', ja], ['zh-CN', zh], ['en-US', en]] as const) {
				const val = getLocalePath(locObj, key);
				if (val === undefined) missingLocale.push(`${locName}:ts.${key}`);
				else if (typeof val === 'string' && /\{[a-zA-Z0-9_]+\}/.test(val)) {
					paramInTs.push(`ts.${key} (${locName})`);
				}
			}
		}

		expect(missingLocale).toEqual([]);
		expect(paramInTs).toEqual([]);
	});

	it('covers every pakkiI18n and i18n alias usage in packages/pakki/src with no top-level evaluation', () => {
		const files = walkTsFiles(PAKKI_SRC_DIR);
		const missingLocale: string[] = [];
		const topLevelEvals: string[] = [];
		const paramInTsCall: string[] = [];

		for (const fp of files) {
			const src = fs.readFileSync(fp, 'utf8');
			if (!src.includes('pakkiI18n') && !src.includes('i18n')) continue;
			const rel = path.relative(PAKKI_SRC_DIR, fp);
			const sf = ts.createSourceFile(fp, src, ts.ScriptTarget.Latest, true);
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

			const stringMethods = new Set([
				'replace', 'split', 'trim', 'toLowerCase', 'toUpperCase',
				'includes', 'slice', 'startsWith', 'endsWith', 'match', 'length',
			]);

			const recordUsage = (kind: 'ts' | 'tsx', rawSegs: readonly string[], node: ts.Node, inFn: boolean) => {
				const segs: string[] = [];
				for (const s of rawSegs) {
					if (s === '*') break;
					segs.push(s);
				}
				while (segs.length > 1) {
					const tail = segs[segs.length - 1];
					if (tail !== undefined && stringMethods.has(tail)) {
						segs.pop();
					} else {
						break;
					}
				}
				if (segs.length === 0) return;

				const fullPath = segs.join('.');
				const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
				if (!inFn) {
					topLevelEvals.push(`${rel}:${line} -> ${kind}.${fullPath}`);
				}
				if (kind === 'ts') {
					for (const [locName, locObj] of [['ja-JP', ja], ['zh-CN', zh], ['en-US', en]] as const) {
						const val = getLocalePath(locObj, fullPath);
						if (val === undefined) missingLocale.push(`${locName}:${rel}:${line} ts.${fullPath}`);
						else if (typeof val === 'string' && /\{[a-zA-Z0-9_]+\}/.test(val)) {
							paramInTsCall.push(`${rel}:${line} ts.${fullPath}`);
						}
					}
				} else {
					for (const [locName, locObj] of [['ja-JP', ja], ['zh-CN', zh], ['en-US', en]] as const) {
						const val = getLocalePath(locObj, fullPath);
						if (val === undefined) {
							missingLocale.push(`${locName}:${rel}:${line} tsx.${fullPath}`);
						}
					}
					const enVal = getLocalePath(en, fullPath);
					if (enVal != null && typeof enVal === 'object' && !Array.isArray(enVal)) {
						expect(collectParameterizedLeaves(enVal, fullPath).length).toBeGreaterThan(0);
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
	});
});
