/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import fs, { promises as fsp } from 'node:fs';
import path from 'node:path';
import { locales } from 'i18n';
import { load as loadYaml } from 'js-yaml';
import { Features } from 'lightningcss';
import { defineConfig, type Plugin, type UserConfig } from 'vite';

const __dirname = import.meta.dirname;
const VIRTUAL_ICONS_ID = 'virtual:pakki-icons';
const RESOLVED_VIRTUAL_ICONS_ID = `\0${VIRTUAL_ICONS_ID}`;

type TablerNode = readonly [tag: string, attrs: Record<string, string>];

const CORE_ICON_NAMES = [
	'activity', 'adjustments', 'ad', 'alert-circle', 'alert-triangle', 'antenna', 'apps', 'archive',
	'arrow-back-up', 'arrow-down', 'arrow-forward-up', 'arrow-left', 'arrow-right', 'arrow-up',
	'arrow-up-right', 'arrows-exchange', 'arrows-maximize', 'arrows-minimize', 'at', 'award', 'ban',
	'bell', 'bell-off', 'bell-ringing', 'bold', 'bookmark', 'bookmarks', 'box', 'brand-github',
	'brush', 'cake', 'camera', 'cat', 'chart-bar', 'chart-line', 'check', 'checks', 'chevron-down',
	'chevron-left', 'chevron-right', 'chevron-up', 'chevrons-down', 'chevrons-up',
	'circle-arrow-up', 'circle-check', 'circle-x',
	'clipboard', 'clock', 'cloud', 'cloud-upload', 'code', 'color-picker', 'command', 'compass',
	'cookie', 'copy', 'corner-down-right', 'cpu', 'crop', 'crown', 'database', 'device-desktop',
	'device-gamepad-2', 'device-mobile', 'dots', 'dots-vertical', 'download', 'drag-drop', 'edit',
	'exclamation-circle', 'external-link', 'eye', 'eye-exclamation', 'eye-off', 'file', 'file-code',
	'file-export', 'file-import', 'file-text', 'filter', 'flame', 'flower', 'folder', 'folder-plus',
	'forms', 'git-branch', 'globe', 'grid-dots', 'hash', 'heart', 'help', 'home', 'icons', 'id', 'info-circle',
	'italic', 'key', 'keyboard', 'language', 'layout-grid', 'layout-list', 'link', 'list',
	'list-check', 'loader-2', 'location', 'lock', 'lock-open', 'login', 'logout', 'mail', 'map-pin',
	'menu-2', 'message', 'message-circle', 'messages', 'microphone', 'mood-happy', 'mood-plus', 'moon', 'music',
	'network', 'note', 'notification', 'package', 'palette', 'paperclip', 'pencil', 'photo', 'pin',
	'pinned', 'planet', 'player-pause', 'player-play', 'plus', 'plug', 'pointer', 'power', 'puzzle',
	'qrcode', 'question-mark', 'quote', 'refresh', 'repeat', 'reply', 'robot', 'rocket', 'rotate',
	'rotate-clockwise', 'route', 'scan', 'search', 'send', 'server', 'settings', 'settings-2',
	'share', 'share-2', 'shield', 'shield-check', 'shield-lock', 'sparkles', 'speakerphone', 'star',
	'strikethrough', 'sun', 'switch-horizontal', 'tag', 'tags', 'terminal', 'terminal-2', 'trash',
	'trending-up', 'trophy', 'upload', 'user', 'user-check', 'user-minus', 'user-plus', 'user-search',
	'user-shield', 'users', 'users-group', 'video', 'volume', 'volume-off', 'wand', 'webhook',
	'world', 'x', 'zoom-in', 'zoom-out',
];

function findTablerIconsDir(): string {
	const direct = path.resolve(__dirname, '../../node_modules/.pnpm/@tabler+icons@3.35.0/node_modules/@tabler/icons');
	if (fs.existsSync(direct)) return direct;
	const pnpmDir = path.resolve(__dirname, '../../node_modules/.pnpm');
	const match = fs.readdirSync(pnpmDir).find((entry) => entry.startsWith('@tabler+icons@'));
	if (match) {
		const candidate = path.join(pnpmDir, match, 'node_modules/@tabler/icons');
		if (fs.existsSync(candidate)) return candidate;
	}
	throw new Error('Cannot locate @tabler/icons node package in workspace');
}

function walkSourceFiles(dir: string, out: string[]): void {
	if (!fs.existsSync(dir)) return;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkSourceFiles(full, out);
		} else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)) {
			out.push(full);
		}
	}
}

export function normalizeIconKey(raw: string): string {
	let s = raw.trim();
	for (const part of s.split(/\s+/)) {
		if (part.startsWith('ti-') && part !== 'ti-fw' && part !== 'ti-lg' && part !== 'ti-spin') {
			s = part.slice(3);
			break;
		}
	}
	if (s.startsWith('ti-')) s = s.slice(3);
	return s;
}

export function pakkiIconsPlugin(): Plugin {
	const iconsDir = findTablerIconsDir();
	const outlineJson = JSON.parse(fs.readFileSync(path.join(iconsDir, 'tabler-nodes-outline.json'), 'utf-8')) as Record<string, TablerNode[]>;
	const filledJson = JSON.parse(fs.readFileSync(path.join(iconsDir, 'tabler-nodes-filled.json'), 'utf-8')) as Record<string, TablerNode[]>;

	const collectUsedIconNames = (): Set<string> => {
		const used = new Set<string>(CORE_ICON_NAMES);
		const files: string[] = [];
		walkSourceFiles(path.resolve(__dirname, 'src'), files);

		const addIfKnown = (rawName: string) => {
			const normalized = normalizeIconKey(rawName);
			if (!normalized) return;
			const base = normalized.endsWith('-filled') ? normalized.slice(0, -'-filled'.length) : normalized;
			if (outlineJson[base] || filledJson[base]) {
				used.add(base);
			}
			if (outlineJson[normalized] || filledJson[normalized]) {
				used.add(normalized);
			}
		};

		for (const file of files) {
			const content = fs.readFileSync(file, 'utf-8');
			for (const m of content.matchAll(/\bti-([a-z0-9-]+)\b/g)) {
				addIfKnown(m[1]);
			}
			for (const m of content.matchAll(/<Icon\b[^>]*?\bname=\s*\{?\s*['"]([a-z0-9-]+)['"]/g)) {
				addIfKnown(m[1]);
			}
			for (const m of content.matchAll(/['"]([a-z][a-z0-9-]{1,36})['"]/g)) {
				addIfKnown(m[1]);
			}
		}
		return used;
	};

	const generateModuleSource = (): string => {
		const names = Array.from(collectUsedIconNames()).sort();
		const dict: Record<string, [TablerNode[]] | [TablerNode[], TablerNode[]]> = {};
		for (const name of names) {
			const base = name.endsWith('-filled') ? name.slice(0, -'-filled'.length) : name;
			const outline = outlineJson[name] ?? outlineJson[base];
			const filled = filledJson[name] ?? filledJson[base];
			if (outline) {
				dict[name] = filled ? [outline, filled] : [outline];
			} else if (filled) {
				dict[name] = [filled, filled];
			}
		}
		return `export const pakkiIcons = ${JSON.stringify(dict)};\n`;
	};

	return {
		name: 'pakki-icons-compiler',
		resolveId(id) {
			if (id === VIRTUAL_ICONS_ID) return RESOLVED_VIRTUAL_ICONS_ID;
			return null;
		},
		load(id) {
			if (id === RESOLVED_VIRTUAL_ICONS_ID) {
				return generateModuleSource();
			}
			return null;
		},
		handleHotUpdate(ctx) {
			if (ctx.file.endsWith('.ts') || ctx.file.endsWith('.tsx')) {
				const mod = ctx.server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ICONS_ID);
				if (mod) {
					ctx.server.moduleGraph.invalidateModule(mod);
				}
			}
		},
	};
}

export function getPakkiOfflineAliases(): Record<string, string> {
	return {
		'@/': path.resolve(__dirname, 'src') + '/',
		'@@/': path.resolve(__dirname, '../frontend-shared') + '/',
		'@simplewebauthn/browser': path.resolve(__dirname, '../frontend/node_modules/@simplewebauthn/browser/esm/index.js'),
		'@syuilo/aiscript': path.resolve(__dirname, '../frontend/node_modules/@syuilo/aiscript/built/esm/index.js'),
		'etiket/qr': path.resolve(__dirname, '../frontend/node_modules/etiket/dist/qr.mjs'),
		'etiket': path.resolve(__dirname, '../frontend/node_modules/etiket/dist/index.mjs'),
		'ios-haptics': path.resolve(__dirname, '../frontend/node_modules/ios-haptics/dist/index.js'),
		'json5': path.resolve(__dirname, '../frontend/node_modules/json5/dist/index.mjs'),
		'qr-scanner': path.resolve(__dirname, '../frontend/node_modules/qr-scanner/qr-scanner.min.js'),
		'misskey-reversi': path.resolve(__dirname, '../misskey-reversi/built/index.js'),
		'misskey-bubble-game': path.resolve(__dirname, '../misskey-bubble-game/built/index.js'),
	};
}

function pakkiLocalesBuildPlugin(version: string): Plugin {
	return {
		name: 'pakki-locales-build',
		apply: 'build',
		async closeBundle() {
			const localesOutDir = path.resolve(__dirname, '../../built/_frontend_dist_/locales');
			await fsp.mkdir(localesOutDir, { recursive: true });
			await Promise.all(
				Object.entries(locales).map(([code, localeData]) => fsp.writeFile(
					path.resolve(localesOutDir, `${code}.${version}.json`),
					JSON.stringify(localeData),
					'utf-8',
				)),
			);
		},
	};
}

export async function getPakkiViteConfig(isProduction = process.env.NODE_ENV === 'production'): Promise<UserConfig> {
	const metaRaw = await fsp.readFile(path.resolve(__dirname, '../../package.json'), 'utf-8');
	const meta = JSON.parse(metaRaw) as { version: string };

	let host: string | undefined;
	if (!isProduction) {
		try {
			const yamlRaw = await fsp.readFile(path.resolve(__dirname, '../../.config/default.yml'), 'utf-8');
			const parsed = loadYaml(yamlRaw) as { url?: unknown } | null;
			if (parsed && typeof parsed.url === 'string') {
				host = new URL(parsed.url).hostname;
			}
		} catch {
			host = undefined;
		}
	}

	return {
		base: '/pakki_vite/',
		clearScreen: false,
		plugins: [pakkiIconsPlugin(), ...(isProduction ? [pakkiLocalesBuildPlugin(meta.version)] : [])],
		server: {
			host: '0.0.0.0',
			allowedHosts: host ? [host] : undefined,
			port: 5175,
			strictPort: true,
			hmr: {
				clientPort: 5175,
			},
			headers: {
				'X-Frame-Options': 'DENY',
			},
		},
		resolve: {
			alias: {
				...getPakkiOfflineAliases(),
				'@pakki-icons': !isProduction
					? '@tabler/icons-webfont/dist/tabler-icons.scss'
					: path.resolve(__dirname, '../icons-subsetter/built/tabler-icons-pakki.css'),
			},
		},
		css: {
			lightningcss: {
				exclude: Features.LightDark,
			},
		},
		define: {
			_VERSION_: JSON.stringify(meta.version),
			_LANGS_: JSON.stringify(Object.entries(locales).map(([k, v]) => [k, v._lang_])),
			_DEV_: !isProduction,
		},
		build: {
			target: [
				'chrome130',
				'firefox132',
				'safari18.2',
			],
			manifest: 'manifest.json',
			outDir: path.resolve(__dirname, '../../built/_pakki_vite_'),
			assetsDir: '.',
			emptyOutDir: true,
			cssCodeSplit: true,
			sourcemap: process.env.NODE_ENV === 'development',
			reportCompressedSize: false,
			rolldownOptions: {
				input: {
					entry: './src/boot.tsx',
				},
				output: {
					codeSplitting: {
						groups: [
							{
								name: 'vendor-react',
								test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
							},
							{
								name: 'vendor-misskey',
								test: /(?:misskey-js|mfm-js)/,
							},
						],
					},
					entryFileNames: 'scripts/[name]-[hash:8].js',
					chunkFileNames: 'scripts/[name]-[hash:8].js',
					assetFileNames: 'assets/[name]-[hash:8][extname]',
				},
			},
			commonjsOptions: {
				include: [/misskey-js/, /node_modules/],
			},
		},
	};
}

export default defineConfig(({ command, mode }) => getPakkiViteConfig(
	command === 'build' || mode === 'production' || process.env.NODE_ENV === 'production',
));
