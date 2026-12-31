/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { locales } from 'i18n';
import JSON5 from 'json5';
import { load as loadYaml } from 'js-yaml';
import { Features } from 'lightningcss';
import { defineConfig, type Alias, type Plugin, type UserConfig } from 'vite';

export const fallbackLocaleJson = JSON.stringify(JSON.stringify(locales['en-US']));

export const emergencyLocaleJson = JSON.stringify(JSON.stringify({
	login: locales['en-US'].login,
	reload: locales['en-US'].reload,
	somethingHappened: locales['en-US'].somethingHappened,
	_ago: locales['en-US']._ago,
	_bootErrors: locales['en-US']._bootErrors,
	_pakki: locales['en-US']._pakki,
}));

const FALLBACK_LOCALE_VIRTUAL_ID = 'virtual:pakki-fallback-locale';
const FALLBACK_LOCALE_RESOLVED_ID = '\0pakki-fallback-locale';

export function pakkiFallbackLocalePlugin(): Plugin {
	return {
		name: 'pakki-fallback-locale',
		resolveId(source) {
			return source === FALLBACK_LOCALE_VIRTUAL_ID ? FALLBACK_LOCALE_RESOLVED_ID : null;
		},
		load(id) {
			if (id !== FALLBACK_LOCALE_RESOLVED_ID) return null;
			return `export default JSON.parse(${fallbackLocaleJson});`;
		},
	};
}

const __dirname = import.meta.dirname;

function isForbiddenVueSpecifier(specifier: string): boolean {
	const clean = specifier.split('?')[0] ?? '';
	return clean === 'vue'
		|| clean.startsWith('vue/')
		|| clean.startsWith('@vue/')
		|| clean.endsWith('.vue');
}

export function forbidVuePlugin(): Plugin {
	return {
		name: 'pakki-forbid-vue',
		resolveId(source) {
			if (isForbiddenVueSpecifier(source)) {
				throw new Error(`Vue dependency is forbidden in pakki: ${source}`);
			}
			return null;
		},
		load(id) {
			if (isForbiddenVueSpecifier(id)) {
				throw new Error(`Vue module is forbidden in pakki: ${id}`);
			}
			return null;
		},
	};
}

export function json5Plugin(): Plugin {
	return {
		name: 'pakki-json5',
		transform(code, id) {
			const cleanId = id.split('?')[0] ?? '';
			if (!cleanId.endsWith('.json5')) return null;
			const parsed = JSON5.parse(code) as unknown;
			return {
				code: `export default ${JSON.stringify(parsed)};`,
				map: null,
			};
		},
	};
}

function pakkiLocalesDevPlugin(version: string): Plugin {
	const prefix = '/assets/locales/';
	const suffix = `.${version}.json`;
	return {
		name: 'pakki-locales-dev',
		apply: 'serve',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const rawUrl = req.url?.split('?')[0];
				if (!rawUrl || !rawUrl.startsWith(prefix) || !rawUrl.endsWith(suffix)) {
					next();
					return;
				}
				const code = rawUrl.slice(prefix.length, -suffix.length);
				const localeData = (locales as Record<string, unknown>)[code];
				if (!localeData) {
					res.statusCode = 404;
					res.end('Locale not found');
					return;
				}
				res.statusCode = 200;
				res.setHeader('Content-Type', 'application/json; charset=utf-8');
				res.end(JSON.stringify(localeData));
			});
		},
	};
}

export function getPakkiAliases(): Alias[] {
	return [
		{ find: '@/', replacement: `${path.resolve(__dirname, 'src')}/` },
		{ find: '@@/', replacement: `${path.resolve(__dirname, '../frontend-shared')}/` },
		{ find: '@misskey-dev/emoji-data/', replacement: `${path.resolve(__dirname, 'node_modules/@misskey-dev/emoji-data/built')}/` },
		{ find: /^@misskey-dev\/emoji-data$/, replacement: path.resolve(__dirname, 'node_modules/@misskey-dev/emoji-data/built/index.mjs') },
		{ find: 'misskey-reversi', replacement: path.resolve(__dirname, '../misskey-reversi/built/index.js') },
		{ find: 'misskey-bubble-game', replacement: path.resolve(__dirname, '../misskey-bubble-game/built/index.js') },
	];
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
		plugins: [
			forbidVuePlugin(),
			json5Plugin(),
			pakkiFallbackLocalePlugin(),
			pakkiLocalesDevPlugin(meta.version),
		],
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
			dedupe: ['react', 'react-dom'],
			alias: [
				...getPakkiAliases(),
				{
					find: '@pakki-icons',
					replacement: !isProduction
						? '@tabler/icons-webfont/dist/tabler-icons.scss'
						: path.resolve(__dirname, '../icons-subsetter/built/tabler-icons-pakki.css'),
				},
			],
		},
		css: {
			lightningcss: {
				exclude: Features.LightDark,
			},
		},
		worker: {
			format: 'es',
			plugins: () => [
				forbidVuePlugin(),
				json5Plugin(),
			],
		},
		define: {
			_PAKKI_EMERGENCY_LOCALE_: emergencyLocaleJson,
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
								priority: 20,
								test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
							},
							{
								name: 'vendor-misskey',
								priority: 15,
								test: /(?:misskey-js|mfm-js)/,
							},
							{
								name: 'pakki-core',
								priority: 10,
								tags: ['$initial'],
							},
							{
								name: 'charts',
								priority: 5,
								test: /src[\\/]pages[\\/](?:shared[\\/](?:PakkiCharts\.ts|pakki-charts\.module\.scss)|community[\\/]about[\\/]chart-builders\.ts)/,
							},
							{
								name: 'about-shared',
								priority: 5,
								test: /src[\\/]pages[\\/](?:community[\\/](?:community-utils\.ts|pakki-community\.module\.scss)|shared[\\/]PakkiInstanceCardMini\.ts)/,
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
