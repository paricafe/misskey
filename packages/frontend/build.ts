import * as fs from 'fs/promises';
import url from 'node:url';
import path from 'node:path';
import { execa } from 'execa';
import { minify } from 'vite';
import { transform as transformCss } from 'lightningcss';
import locales from 'i18n';
import { LocaleInliner } from '../frontend-builder/locale-inliner.js'
import { createLogger } from '../frontend-builder/logger';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const outputDir = __dirname + '/../../built/_frontend_vite_';

async function viteBuild() {
	await execa('vite', ['build'], {
		cwd: __dirname,
		stdout: process.stdout,
		stderr: process.stderr,
	});
}


async function buildAllLocale() {
	const logger = createLogger()
	const inliner = await LocaleInliner.create({
		outputDir,
		logger,
		scriptsDir: 'scripts',
		i18nFile: 'src/i18n.ts',
	})

	await inliner.loadFiles();

	inliner.collectsModifications();

	await inliner.saveAllLocales(locales);

	if (logger.errorCount > 0) {
		throw new Error(`Build failed with ${logger.errorCount} errors and ${logger.warningCount} warnings.`);
	}
}

async function minifyBootloaderAssets() {
	const loaderDir = path.join(outputDir, 'loader');
	const bootJsPath = path.join(loaderDir, 'boot.js');
	const themeJsPath = path.join(loaderDir, 'theme.js');
	const bootCssPath = path.join(loaderDir, 'style.css');
	const [rawBootJs, rawThemeJs, rawBootCss] = await Promise.all([
		fs.readFile(bootJsPath, 'utf8'),
		fs.readFile(themeJsPath, 'utf8'),
		fs.readFile(bootCssPath, 'utf8'),
	]);
	const [minifiedJs, minifiedThemeJs] = await Promise.all([
		minify('boot.js', rawBootJs, {
			compress: true,
			mangle: true,
		}),
		minify('theme.js', rawThemeJs, {
			compress: true,
			mangle: true,
		}),
	]);
	if (minifiedJs.errors.length > 0) {
		throw new Error(`Failed to minify loader/boot.js: ${minifiedJs.errors.map(err => err.message).join('; ')}`);
	}
	if (minifiedThemeJs.errors.length > 0) {
		throw new Error(`Failed to minify loader/theme.js: ${minifiedThemeJs.errors.map(err => err.message).join('; ')}`);
	}
	const minifiedCss = transformCss({
		filename: 'style.css',
		code: Buffer.from(rawBootCss, 'utf8'),
		minify: true,
	});
	await Promise.all([
		fs.writeFile(bootJsPath, minifiedJs.code, 'utf8'),
		fs.writeFile(themeJsPath, minifiedThemeJs.code, 'utf8'),
		fs.writeFile(bootCssPath, minifiedCss.code.toString('utf8'), 'utf8'),
	]);
}

async function build() {
	await fs.rm(outputDir, { recursive: true, force: true });
	await viteBuild();
	await minifyBootloaderAssets();
	await buildAllLocale();
}

await build();
