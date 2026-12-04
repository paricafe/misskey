/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { locales } from 'i18n';
import { load as loadYaml } from 'js-yaml';
import { Features } from 'lightningcss';
import { defineConfig, type UserConfig } from 'vite';

const __dirname = import.meta.dirname;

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
				'@/': path.resolve(__dirname, 'src') + '/',
				'@@/': path.resolve(__dirname, '../frontend-shared') + '/',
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
