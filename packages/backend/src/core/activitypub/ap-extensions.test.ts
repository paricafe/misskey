/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';

const apTypePath = resolve(import.meta.dirname, './type.ts');
const apContextsPath = resolve(import.meta.dirname, './misc/contexts.ts');

function parseSource(filePath: string): ts.SourceFile {
	return ts.createSourceFile(filePath, fs.readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
}

describe('ActivityPub _misskey_* extension invariants', () => {
	test('all _misskey_* fields in type.ts are optional and mapped in contexts.ts', () => {
		const typeSource = parseSource(apTypePath);
		const extensionProps: Array<{ iface: string; name: string; optional: boolean }> = [];

		const visitType = (node: ts.Node): void => {
			if (ts.isInterfaceDeclaration(node)) {
				for (const member of node.members) {
					if (ts.isPropertySignature(member) && member.name) {
						const propName = ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)
							? member.name.text
							: member.name.getText(typeSource);
						if (propName.startsWith('_misskey_')) {
							extensionProps.push({
								iface: node.name.text,
								name: propName,
								optional: member.questionToken != null,
							});
						}
					}
				}
			}
			ts.forEachChild(node, visitType);
		};
		visitType(typeSource);

		expect(extensionProps.length).toBeGreaterThan(0);
		for (const prop of extensionProps) {
			expect(prop.optional, `${prop.iface}.${prop.name} must be optional`).toBe(true);
		}

		const contextsSource = parseSource(apContextsPath);
		const contextMappings = new Map<string, string>();
		const visitCtx = (node: ts.Node): void => {
			if (
				ts.isVariableDeclaration(node)
				&& ts.isIdentifier(node.name)
				&& node.name.text === 'extension_context_definition'
				&& node.initializer
			) {
				let obj: ts.Expression = node.initializer;
				while (ts.isSatisfiesExpression(obj) || ts.isAsExpression(obj)) {
					obj = obj.expression;
				}
				if (ts.isObjectLiteralExpression(obj)) {
					for (const prop of obj.properties) {
						if (!ts.isPropertyAssignment(prop)) continue;
						const key = ts.isStringLiteral(prop.name) || ts.isIdentifier(prop.name)
							? prop.name.text
							: prop.name.getText(contextsSource);
						if (!key.startsWith('_misskey_')) continue;
						if (ts.isStringLiteral(prop.initializer)) {
							contextMappings.set(key, prop.initializer.text);
						} else if (ts.isObjectLiteralExpression(prop.initializer)) {
							for (const inner of prop.initializer.properties) {
								if (
									ts.isPropertyAssignment(inner)
									&& (ts.isStringLiteral(inner.name) || ts.isIdentifier(inner.name))
									&& inner.name.text === '@id'
									&& ts.isStringLiteral(inner.initializer)
								) {
									contextMappings.set(key, inner.initializer.text);
								}
							}
						}
					}
				}
			}
			ts.forEachChild(node, visitCtx);
		};
		visitCtx(contextsSource);

		const uniqueNames = [...new Set(extensionProps.map((p) => p.name))];
		for (const name of uniqueNames) {
			expect(contextMappings.get(name), `contexts.ts must map ${name} -> misskey:${name}`).toBe(`misskey:${name}`);
		}
	});
});
