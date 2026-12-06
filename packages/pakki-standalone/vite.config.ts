/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { promises as fsp } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { locales } from 'i18n';
import { load as loadYaml } from 'js-yaml';
import { Features } from 'lightningcss';
import { defineConfig, type Alias, type Plugin, type UserConfig } from 'vite';

const require = createRequire(import.meta.url);
const JSON5 = require('../frontend/node_modules/json5/dist/index.js') as {
	parse(text: string): unknown;
};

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
				throw new Error(`Vue dependency is forbidden in pakki-standalone: ${source}`);
			}
			return null;
		},
		load(id) {
			if (isForbiddenVueSpecifier(id)) {
				throw new Error(`Vue module is forbidden in pakki-standalone: ${id}`);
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

export function getPakkiOfflineAliases(): Alias[] {
	return [
		{ find: '@/', replacement: `${path.resolve(__dirname, 'src')}/` },
		{ find: '@@/', replacement: `${path.resolve(__dirname, '../frontend-shared')}/` },
		{ find: '@pakki/', replacement: `${path.resolve(__dirname, '../pakki/src')}/` },
		{ find: '@simplewebauthn/browser', replacement: path.resolve(__dirname, '../frontend/node_modules/@simplewebauthn/browser/esm/index.js') },
		{ find: '@syuilo/aiscript-0-19-0/', replacement: `${path.resolve(__dirname, '../frontend/node_modules/@syuilo/aiscript-0-19-0/built/esm')}/` },
		{ find: /^@syuilo\/aiscript-0-19-0$/, replacement: path.resolve(__dirname, '../frontend/node_modules/@syuilo/aiscript-0-19-0/built/esm/index.js') },
		{ find: '@syuilo/aiscript/', replacement: `${path.resolve(__dirname, '../frontend/node_modules/@syuilo/aiscript/built/esm')}/` },
		{ find: /^@syuilo\/aiscript$/, replacement: path.resolve(__dirname, '../frontend/node_modules/@syuilo/aiscript/built/esm/index.js') },
		{ find: '@misskey-dev/emoji-data/', replacement: `${path.resolve(__dirname, '../frontend/node_modules/@misskey-dev/emoji-data/built')}/` },
		{ find: /^@misskey-dev\/emoji-data$/, replacement: path.resolve(__dirname, '../frontend/node_modules/@misskey-dev/emoji-data/built/index.mjs') },
		{ find: '@mcaptcha/core-glue', replacement: path.resolve(__dirname, '../frontend/node_modules/@mcaptcha/core-glue/dist/index.js') },
		{ find: 'canvas-confetti', replacement: path.resolve(__dirname, '../frontend/node_modules/canvas-confetti/dist/confetti.module.mjs') },
		{ find: 'compare-versions', replacement: path.resolve(__dirname, '../frontend/node_modules/compare-versions/lib/esm/index.js') },
		{ find: 'cropperjs', replacement: path.resolve(__dirname, '../frontend/node_modules/cropperjs/dist/cropper.esm.js') },
		{ find: 'etiket/qr', replacement: path.resolve(__dirname, '../frontend/node_modules/etiket/dist/qr.mjs') },
		{ find: 'etiket', replacement: path.resolve(__dirname, '../frontend/node_modules/etiket/dist/index.mjs') },
		{ find: 'ios-haptics', replacement: path.resolve(__dirname, '../frontend/node_modules/ios-haptics/dist/index.js') },
		{ find: 'json5', replacement: path.resolve(__dirname, '../frontend/node_modules/json5/dist/index.mjs') },
		{ find: 'matter-js', replacement: path.resolve(__dirname, '../frontend/node_modules/matter-js/build/matter.js') },
		{ find: 'punycode.js', replacement: path.resolve(__dirname, '../frontend/node_modules/punycode.js/punycode.es6.js') },
		{ find: 'qr-scanner', replacement: path.resolve(__dirname, '../frontend/node_modules/qr-scanner/qr-scanner.min.js') },
		{ find: 'misskey-reversi', replacement: path.resolve(__dirname, '../misskey-reversi/built/index.js') },
		{ find: 'misskey-bubble-game', replacement: path.resolve(__dirname, '../misskey-bubble-game/built/index.js') },
	];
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
		plugins: [
			forbidVuePlugin(),
			json5Plugin(),
			pakkiLocalesDevPlugin(meta.version),
			...(isProduction ? [pakkiLocalesBuildPlugin(meta.version)] : []),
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
				...getPakkiOfflineAliases(),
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
