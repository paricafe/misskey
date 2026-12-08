/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// @ts-check

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, extname, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

const TEXT_EXTENSIONS = new Set([
	'.cjs', '.cfg', '.css', '.html', '.js', '.json', '.md', '.mjs', '.mmd',
	'.sh', '.sql', '.tla', '.ts', '.tsv', '.txt', '.vue', '.yaml', '.yml',
]);

const SKIP_BINARY_EXTENSIONS = new Set([
	'.avif', '.gif', '.ico', '.jar', '.jpg', '.jpeg', '.png', '.svg', '.webp', '.woff2',
]);

const SAFE_COMMON_IDENTIFIERS = new Set([
	'admin', 'backend', 'baseline', 'darwin', 'linux', 'misskey', 'node',
	'pari', 'postgres', 'redis', 'root', 'test', 'user', 'users', 'worker',
]);

function gitPaths(args) {
	const out = execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	return out.split('\0').filter(Boolean);
}

function listChangedFiles(baseRef) {
	return [...new Set([
		...gitPaths(['diff', '--name-only', '-z', `${baseRef}...HEAD`]),
		...gitPaths(['diff', '--name-only', '-z', 'HEAD']),
		...gitPaths(['ls-files', '--others', '--exclude-standard', '-z']),
	])].sort();
}

function isTextFile(relPath) {
	const abs = resolve(REPO_ROOT, relPath);
	if (!existsSync(abs)) return false;
	try {
		const st = statSync(abs);
		if (!st.isFile() || st.size > 5 * 1024 * 1024) return false;
	} catch {
		return false;
	}
	const ext = extname(relPath).toLowerCase();
	if (SKIP_BINARY_EXTENSIONS.has(ext)) return false;
	if (TEXT_EXTENSIONS.has(ext) || ext === '') return true;
	return true;
}

function buildRules() {
	const userPrefix = '/' + 'Users' + '/';
	const homePrefix = '/' + 'home' + '/';
	const brewPrefix = '/' + 'opt' + '/' + 'homebrew' + '/';
	const varFolders = '/' + 'var' + '/' + 'folders' + '/';
	const privateVarFolders = '/' + 'private' + varFolders;
	const privateTmpToken = '/' + 'private' + '<' + 'TMPDIR' + '>';
	const winUsers = 'C:\\' + 'Users' + '\\';
	const beginHeader = '-----' + 'BEGIN ';

	const rules = [
		{ id: 'abs-macos-user-path', regex: new RegExp(`${userPrefix}[A-Za-z0-9._-]+`) },
		{ id: 'abs-linux-home-path', regex: new RegExp(`${homePrefix}[A-Za-z0-9._-]+`) },
		{ id: 'abs-homebrew-path', regex: new RegExp(`${brewPrefix}`) },
		{ id: 'abs-macos-temp-path', regex: new RegExp(`${varFolders}[A-Za-z0-9._/-]+`) },
		{ id: 'abs-macos-private-temp-path', regex: new RegExp(`${privateVarFolders}[A-Za-z0-9._/-]+`) },
		{ id: 'scrubbed-private-tmp-residual', regex: new RegExp(`${privateTmpToken}/[A-Za-z0-9._/-]+`) },
		{ id: 'abs-windows-user-path', regex: new RegExp(`C:\\\\Users\\\\[A-Za-z0-9._-]+`) },
		{ id: 'private-key-material', regex: new RegExp(`${beginHeader}(?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----`) },
		{ id: 'github-pat-token', regex: /\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}\b/ },
		{ id: 'aws-access-key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
	];

	const username = os.userInfo().username;
	if (username && username.length >= 4 && !SAFE_COMMON_IDENTIFIERS.has(username.toLowerCase())) {
		const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		rules.push({ id: 'host-os-username', regex: new RegExp(`\\b${escaped}\\b`) });
	}

	const hostname = os.hostname();
	if (hostname && hostname.length >= 4 && !SAFE_COMMON_IDENTIFIERS.has(hostname.toLowerCase()) && hostname !== 'localhost') {
		const escaped = hostname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		rules.push({ id: 'host-machine-name', regex: new RegExp(`\\b${escaped}\\b`) });
	}

	// Keep literal winUsers referenced cleanly
	void winUsers;
	return rules;
}

function scanFile(relPath, rules) {
	if (relPath === 'scripts/lib/privacy-guard.mjs') return [];
	const abs = resolve(REPO_ROOT, relPath);
	const content = readFileSync(abs, 'utf8');
	const lines = content.split('\n');
	const findings = [];

	for (let idx = 0; idx < lines.length; idx++) {
		const line = lines[idx];
		for (const rule of rules) {
			const match = rule.regex.exec(line);
			if (match) {
				findings.push({
					file: relPath,
					line: idx + 1,
					rule: rule.id,
					length: match[0].length,
				});
			}
		}
	}
	return findings;
}

function parseArgs(argv) {
	let base = 'pari';
	let explicitPaths = null;
	let jsonOut = null;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--base' && argv[i + 1]) {
			base = argv[++i];
		} else if (arg === '--paths' && argv[i + 1]) {
			explicitPaths = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
		} else if (arg === '--json' && argv[i + 1]) {
			jsonOut = argv[++i];
		} else {
			console.error(`Unknown argument: ${arg}`);
			process.exit(2);
		}
	}
	return { base, explicitPaths, jsonOut };
}

function main() {
	const { base, explicitPaths, jsonOut } = parseArgs(process.argv.slice(2));
	const candidates = explicitPaths ?? listChangedFiles(base);
	const targets = candidates.filter(isTextFile);
	const rules = buildRules();

	const findings = [];
	for (const relPath of targets) {
		findings.push(...scanFile(relPath, rules));
	}

	const report = {
		base,
		scannedFiles: targets.length,
		findingCount: findings.length,
		passed: findings.length === 0,
		findings,
	};

	if (jsonOut) {
		const absOut = resolve(REPO_ROOT, jsonOut);
		mkdirSync(dirname(absOut), { recursive: true });
		writeFileSync(absOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
	}

	if (findings.length > 0) {
		console.error(`Privacy guard FAILED: ${findings.length} finding(s) across ${targets.length} scanned files.`);
		for (const item of findings.slice(0, 30)) {
			console.error(`- ${item.file}:${item.line} [${item.rule}]`);
		}
		process.exit(1);
	}

	console.log(`Privacy guard PASS: 0 findings across ${targets.length} scanned files.`);
}

main();
