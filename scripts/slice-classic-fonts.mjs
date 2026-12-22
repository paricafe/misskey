/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SPDX_HEADER = `/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

`;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fontsRoot = path.join(repoRoot, 'packages/backend/assets/fonts');
const stylesFontRoot = path.join(repoRoot, 'packages/frontend/src/styles-font');
const pakkiCjkCssPath = path.join(repoRoot, 'packages/pakki/src/styles/pakki-cjk-font.css');

function parseArgs(argv) {
	let upstreamDir = process.env.CLASSIC_FONTS_UPSTREAM_DIR ?? null;
	let cnFontSplitPath = process.env.CN_FONT_SPLIT_PATH ?? null;
	let deleteMonoliths = false;
	let verifyOnly = false;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--upstream-dir' && argv[i + 1]) {
			upstreamDir = path.resolve(argv[++i]);
		} else if (arg === '--cn-font-split' && argv[i + 1]) {
			cnFontSplitPath = path.resolve(argv[++i]);
		} else if (arg === '--delete-monoliths') {
			deleteMonoliths = true;
		} else if (arg === '--verify') {
			verifyOnly = true;
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	return { upstreamDir, cnFontSplitPath, deleteMonoliths, verifyOnly };
}

export function parseUnicodeRange(rangeText) {
	const cps = [];
	for (const rawToken of rangeText.split(',')) {
		const token = rawToken.trim();
		if (!token) continue;
		const clean = token.replace(/^U\+/i, '');
		const parts = clean.split('-');
		const start = Number.parseInt(parts[0], 16);
		const end = parts.length > 1 ? Number.parseInt(parts[1], 16) : start;
		if (Number.isNaN(start) || Number.isNaN(end) || end < start) {
			throw new Error(`Invalid unicode-range token: ${token}`);
		}
		for (let cp = start; cp <= end; cp++) {
			cps.push(cp);
		}
	}
	return cps;
}

export function formatUnicodeRange(codepoints) {
	const sorted = [...new Set(codepoints)].sort((a, b) => a - b);
	if (sorted.length === 0) return '';
	const ranges = [];
	let start = sorted[0];
	let prev = sorted[0];
	for (let i = 1; i < sorted.length; i++) {
		const cur = sorted[i];
		if (cur === prev + 1) {
			prev = cur;
		} else {
			ranges.push(start === prev ? `U+${start.toString(16).toUpperCase()}` : `U+${start.toString(16).toUpperCase()}-${prev.toString(16).toUpperCase()}`);
			start = cur;
			prev = cur;
		}
	}
	ranges.push(start === prev ? `U+${start.toString(16).toUpperCase()}` : `U+${start.toString(16).toUpperCase()}-${prev.toString(16).toUpperCase()}`);
	return ranges.join(',');
}

function escapeCssString(val) {
	return val.replaceAll('\\', '\\\\').replaceAll('\'', '\\\'');
}

function buildFontFaceRule({ fontFamily, fontWeight = '400', fontStyle = 'normal', localFamilies = [], url, unicodeRange }) {
	const locals = localFamilies.map((name) => `local('${escapeCssString(name)}')`);
	const srcParts = [...locals, `url('${url}') format('woff2')`];
	return `@font-face{font-family:'${escapeCssString(fontFamily)}';font-style:${fontStyle};font-weight:${fontWeight};font-display:swap;src:${srcParts.join(',')};unicode-range:${unicodeRange};}`;
}

function partitionSubsets(sortedCodepoints, bucketSize = 120) {
	const buckets = [];
	for (let i = 0; i < sortedCodepoints.length; i += bucketSize) {
		buckets.push(sortedCodepoints.slice(i, i + bucketSize));
	}
	return buckets;
}

async function loadFontSplit(cnFontSplitPath) {
	if (cnFontSplitPath) {
		const mod = await import(pathToFileURL(cnFontSplitPath).href);
		return mod.fontSplit;
	}
	const mod = await import('cn-font-split');
	return mod.fontSplit;
}

function computePythonDiffs(payload) {
	const pyScript = `
import json, sys
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import RecordingPen

req = json.loads(sys.stdin.read())
out = {}

def glyph_sigs(font_path):
    f = TTFont(font_path)
    cmap = f.getBestCmap()
    gs = f.getGlyphSet()
    hmtx = f["hmtx"].metrics
    sigs = {}
    for cp, gname in cmap.items():
        pen = RecordingPen()
        gs[gname].draw(pen)
        sigs[cp] = (hmtx[gname], tuple(pen.value))
    f.close()
    return sigs

if req.get("genryuPath"):
    f = TTFont(req["genryuPath"])
    out["genryuAll"] = sorted(f.getBestCmap().keys())
    f.close()

if req.get("fusionSizes"):
    fusion_out = {}
    for item in req["fusionSizes"]:
        size = str(item["size"])
        base_sigs = glyph_sigs(item["base"])
        size_diffs = {}
        for lang, lpath in item["variants"].items():
            vsigs = glyph_sigs(lpath)
            size_diffs[lang] = sorted(cp for cp, s in vsigs.items() if cp not in base_sigs or base_sigs[cp] != s)
        fusion_out[size] = size_diffs
    out["fusion"] = fusion_out

if req.get("wenkaiSc") and req.get("wenkaiTc"):
    sc_sigs = glyph_sigs(req["wenkaiSc"])
    tc_sigs = glyph_sigs(req["wenkaiTc"])
    out["wenkaiTcDelta"] = sorted(cp for cp, s in tc_sigs.items() if cp not in sc_sigs or sc_sigs[cp] != s)

sys.stdout.write(json.dumps(out))
`;

	const candidates = [
		['/opt/homebrew/bin/uv', ['run', '--with', 'fonttools', '--with', 'brotli', 'python3', '-c', pyScript]],
		['uv', ['run', '--with', 'fonttools', '--with', 'brotli', 'python3', '-c', pyScript]],
		['python3', ['-c', pyScript]],
	];

	let lastErr = null;
	for (const [cmd, args] of candidates) {
		try {
			const stdout = execFileSync(cmd, args, {
				input: JSON.stringify(payload),
				encoding: 'utf8',
				maxBuffer: 64 * 1024 * 1024,
				stdio: ['pipe', 'pipe', 'pipe'],
			});
			return JSON.parse(stdout);
		} catch (err) {
			lastErr = err;
		}
	}
	throw lastErr ?? new Error('Unable to run python3 with fontTools');
}

async function sliceFontToChunks({
	fontSplit,
	inputPath,
	chunkDirName,
	fontFamily,
	localFamilies = [],
	allowedCodepoints = null,
	resetDir = false,
}) {
	const chunksFsDir = path.join(fontsRoot, chunkDirName, 'chunks');
	if (resetDir) {
		fs.rmSync(chunksFsDir, { recursive: true, force: true });
	}
	fs.mkdirSync(chunksFsDir, { recursive: true });

	const memoryFiles = new Map();
	const splitOptions = {
		input: inputPath,
		outDir: '/virtual-font-out',
		reporter: false,
		testHtml: false,
		silent: true,
		css: {
			fontFamily,
			fontWeight: '400',
			fontStyle: 'normal',
			fontDisplay: 'swap',
			localFamily: [],
			commentBase: false,
			commentNameTable: false,
			commentUnicodes: false,
			compress: true,
		},
		outputFile: async (file, data) => {
			const base = path.basename(file);
			memoryFiles.set(base, typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data));
		},
	};

	if (allowedCodepoints !== null) {
		const sortedAllowed = [...allowedCodepoints].sort((a, b) => a - b);
		if (sortedAllowed.length === 0) {
			return { rules: [], writtenFiles: [] };
		}
		splitOptions.subsets = partitionSubsets(sortedAllowed, 120);
		splitOptions.autoSubset = false;
		splitOptions.subsetRemainChars = false;
		splitOptions.languageAreas = false;
	}

	await fontSplit(splitOptions);

	const cssBuf = memoryFiles.get('result.css');
	if (!cssBuf) {
		throw new Error(`cn-font-split produced no result.css for ${inputPath}`);
	}
	const cssText = cssBuf.toString('utf8');
	const allowedSet = allowedCodepoints !== null ? new Set(allowedCodepoints) : null;
	const seenInFace = new Set();
	const rules = [];
	const writtenFiles = [];

	for (const match of cssText.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
		const body = match[1];
		const urlMatch = body.match(/url\(["']?(?:\.\/)?([^"')]+)["']?\)/);
		const rangeMatch = body.match(/unicode-range:\s*([^;]+);?/i);
		if (!urlMatch || !rangeMatch) {
			throw new Error(`Malformed @font-face rule in ${inputPath}: ${body}`);
		}
		const origFile = path.basename(urlMatch[1]);
		const woffBuf = memoryFiles.get(origFile);
		if (!woffBuf) {
			throw new Error(`Missing chunk buffer ${origFile} for ${inputPath}`);
		}

		let cps = parseUnicodeRange(rangeMatch[1]);
		if (allowedSet !== null) {
			cps = cps.filter((cp) => allowedSet.has(cp) && !seenInFace.has(cp));
		}
		if (cps.length === 0) {
			continue;
		}
		for (const cp of cps) {
			seenInFace.add(cp);
		}

		const hashName = `${createHash('sha256').update(woffBuf).digest('hex')}.woff2`;
		const destPath = path.join(chunksFsDir, hashName);
		if (!fs.existsSync(destPath)) {
			fs.writeFileSync(destPath, woffBuf);
		}
		writtenFiles.push(hashName);

		rules.push(buildFontFaceRule({
			fontFamily,
			localFamilies,
			url: `/static-assets/fonts/${chunkDirName}/chunks/${hashName}`,
			unicodeRange: formatUnicodeRange(cps),
		}));
	}

	if (allowedSet !== null && seenInFace.size !== allowedSet.size) {
		throw new Error(`Coverage mismatch for ${fontFamily}: expected ${allowedSet.size} codepoints, emitted ${seenInFace.size}`);
	}

	return { rules, writtenFiles };
}

function writeScssFile(fileName, lines) {
	fs.writeFileSync(path.join(stylesFontRoot, fileName), `${SPDX_HEADER}${lines.join('\n')}\n`, 'utf8');
}

function parsePakkiGenRyuMinChunks() {
	const pakkiCss = fs.readFileSync(pakkiCjkCssPath, 'utf8');
	const coveredCps = new Set();
	const pakkiFiles = new Set();
	const reusedRules = [];

	for (const match of pakkiCss.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
		const body = match[1];
		const urlMatch = body.match(/url\('\/static-assets\/fonts\/GenRyuMin\/chunks\/([^']+)'\)/);
		const rangeMatch = body.match(/unicode-range:([^;]+);/);
		if (!urlMatch || !rangeMatch) {
			throw new Error(`Unexpected rule in pakki-cjk-font.css: ${body}`);
		}
		const fileName = urlMatch[1];
		const rangeText = rangeMatch[1].trim();
		pakkiFiles.add(fileName);
		for (const cp of parseUnicodeRange(rangeText)) {
			coveredCps.add(cp);
		}
		reusedRules.push(buildFontFaceRule({
			fontFamily: 'GenRyuMin2 TC R',
			localFamilies: ['GenRyuMin2 TC R'],
			url: `/static-assets/fonts/GenRyuMin/chunks/${fileName}`,
			unicodeRange: rangeText,
		}));
	}

	return { coveredCps, pakkiFiles, reusedRules };
}

function importPreSlicedCssChunks({ srcDir, chunkDirName, fontFamily, localFamilies }) {
	const chunksFsDir = path.join(fontsRoot, chunkDirName, 'chunks');
	fs.rmSync(chunksFsDir, { recursive: true, force: true });
	fs.mkdirSync(chunksFsDir, { recursive: true });

	const cssText = fs.readFileSync(path.join(srcDir, 'result.css'), 'utf8');
	const rules = [];
	for (const match of cssText.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
		const body = match[1];
		const urlMatch = body.match(/url\(["']?(?:\.\/)?([^"')]+)["']?\)/);
		const rangeMatch = body.match(/unicode-range:\s*([^;]+);?/i);
		if (!urlMatch || !rangeMatch) {
			throw new Error(`Malformed @font-face rule in ${srcDir}/result.css`);
		}
		const origFile = path.basename(urlMatch[1]);
		const woffBuf = fs.readFileSync(path.join(srcDir, origFile));
		const hashName = `${createHash('sha256').update(woffBuf).digest('hex')}.woff2`;
		const destPath = path.join(chunksFsDir, hashName);
		if (!fs.existsSync(destPath)) {
			fs.writeFileSync(destPath, woffBuf);
		}
		rules.push(buildFontFaceRule({
			fontFamily,
			localFamilies,
			url: `/static-assets/fonts/${chunkDirName}/chunks/${hashName}`,
			unicodeRange: rangeMatch[1].trim(),
		}));
	}
	return rules;
}

export function verifyClassicFonts() {
	const scssFiles = fs.readdirSync(stylesFontRoot).filter((f) => f.endsWith('.scss')).sort();
	if (scssFiles.length === 0) {
		throw new Error('No .scss files found in styles-font');
	}

	const referencedAssets = new Set();
	let totalRules = 0;

	for (const file of scssFiles) {
		const fullPath = path.join(stylesFontRoot, file);
		const text = fs.readFileSync(fullPath, 'utf8');
		if (!text.includes('SPDX-License-Identifier: AGPL-3.0-only')) {
			throw new Error(`Missing SPDX header in ${file}`);
		}
		if (/https?:\/\//i.test(text)) {
			throw new Error(`External URL found in ${file}`);
		}
		if (/@import\s+url\(/i.test(text)) {
			throw new Error(`External @import url() found in ${file}`);
		}

		for (const match of text.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
			totalRules += 1;
			const body = match[1];
			if (!/font-display:\s*swap\b/i.test(body)) {
				throw new Error(`Missing font-display: swap in ${file}`);
			}
			if (!/unicode-range:\s*U\+/i.test(body)) {
				throw new Error(`Missing unicode-range in ${file}`);
			}
			const urlMatch = body.match(/url\(['"](\/static-assets\/fonts\/([^'"]+\.woff2))['"]\)/);
			if (!urlMatch) {
				throw new Error(`Non-woff2 or invalid font URL in ${file}: ${body}`);
			}
			const relFontPath = urlMatch[2];
			const diskPath = path.join(fontsRoot, relFontPath);
			if (!fs.existsSync(diskPath)) {
				throw new Error(`Missing font chunk on disk referenced by ${file}: ${diskPath}`);
			}
			referencedAssets.add(path.resolve(diskPath));
		}
	}

	const { pakkiFiles } = parsePakkiGenRyuMinChunks();
	for (const pakkiFile of pakkiFiles) {
		const diskPath = path.resolve(fontsRoot, 'GenRyuMin/chunks', pakkiFile);
		if (!fs.existsSync(diskPath)) {
			throw new Error(`Pakki GenRyuMin chunk missing: ${diskPath}`);
		}
		referencedAssets.add(diskPath);
	}

	for (const entry of fs.readdirSync(fontsRoot, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const familyDir = path.join(fontsRoot, entry.name);
		const chunksDir = path.join(familyDir, 'chunks');
		if (!fs.existsSync(chunksDir)) continue;
		const hasLicense = fs.existsSync(path.join(familyDir, 'OFL.txt'))
			|| fs.existsSync(path.join(familyDir, 'LICENSE.txt'));
		if (!hasLicense) {
			throw new Error(`Missing OFL.txt or LICENSE.txt in font directory: ${familyDir}`);
		}
		for (const chunkFile of fs.readdirSync(chunksDir)) {
			if (!chunkFile.endsWith('.woff2')) continue;
			const absChunk = path.resolve(chunksDir, chunkFile);
			if (!referencedAssets.has(absChunk)) {
				throw new Error(`Unreferenced orphan font chunk on disk: ${absChunk}`);
			}
		}
	}

	return { scssCount: scssFiles.length, totalRules, uniqueChunks: referencedAssets.size };
}

async function runBuild(options) {
	const fontSplit = await loadFontSplit(options.cnFontSplitPath);
	const monolithsToDelete = [];

	const genryuMonolith = path.join(fontsRoot, 'GenRyuMin/GenRyuMin2TC-R.woff2');
	const fusionSizes = [8, 10, 12];
	const fusionInputs = fusionSizes.map((size) => ({
		size,
		base: path.join(fontsRoot, `fusion-pixel/fusion-pixel-${size}px-proportional-zh_hans.woff2`),
		variants: {
			latin: path.join(fontsRoot, `fusion-pixel/fusion-pixel-${size}px-proportional-latin.woff2`),
			zh_hant: path.join(fontsRoot, `fusion-pixel/fusion-pixel-${size}px-proportional-zh_hant.woff2`),
			ja: path.join(fontsRoot, `fusion-pixel/fusion-pixel-${size}px-proportional-ja.woff2`),
			ko: path.join(fontsRoot, `fusion-pixel/fusion-pixel-${size}px-proportional-ko.woff2`),
		},
	}));

	const wenkaiScPath = options.upstreamDir ? path.join(options.upstreamDir, 'wenkai/LXGWWenKai-Regular.ttf') : null;
	const wenkaiTcPath = options.upstreamDir ? path.join(options.upstreamDir, 'wenkai/LXGWWenKaiTC-Regular.ttf') : null;

	const pyReq = {
		genryuPath: fs.existsSync(genryuMonolith) ? genryuMonolith : null,
		fusionSizes: fusionInputs.every((item) => fs.existsSync(item.base)) ? fusionInputs : null,
		wenkaiSc: wenkaiScPath && fs.existsSync(wenkaiScPath) ? wenkaiScPath : null,
		wenkaiTc: wenkaiTcPath && fs.existsSync(wenkaiTcPath) ? wenkaiTcPath : null,
	};
	const diffs = computePythonDiffs(pyReq);

	if (fs.existsSync(genryuMonolith)) {
		const { coveredCps, pakkiFiles, reusedRules } = parsePakkiGenRyuMinChunks();
		const genryuChunksDir = path.join(fontsRoot, 'GenRyuMin/chunks');
		for (const existing of fs.readdirSync(genryuChunksDir)) {
			if (existing.endsWith('.woff2') && !pakkiFiles.has(existing)) {
				fs.rmSync(path.join(genryuChunksDir, existing));
			}
		}
		const missingCps = diffs.genryuAll.filter((cp) => !coveredCps.has(cp));
		const { rules: extraRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: genryuMonolith,
			chunkDirName: 'GenRyuMin',
			fontFamily: 'GenRyuMin2 TC R',
			localFamilies: ['GenRyuMin2 TC R'],
			allowedCodepoints: missingCps,
			resetDir: false,
		});
		writeScssFile('genryomin2.scss', [
			...reusedRules,
			...extraRules,
			'',
			'html.default-font-genryomin2 {',
			'\tfont-family: "GenRyuMin2 TC R", "Times New Roman", Times, serif;',
			'}',
		]);
		monolithsToDelete.push(genryuMonolith);
	}

	const clearHanMonolith = path.join(fontsRoot, 'clearhanserif.original.v1.07.woff2');
	if (fs.existsSync(clearHanMonolith)) {
		const { rules } = await sliceFontToChunks({
			fontSplit,
			inputPath: clearHanMonolith,
			chunkDirName: 'ClearHanSerif',
			fontFamily: 'Clear Han Serif',
			localFamilies: ['Clear Han Serif'],
			resetDir: true,
		});
		writeScssFile('clearsans.scss', [
			...rules,
			'',
			'html.default-font-clearsans {',
			'\tfont-family: "Clear Han Serif", "Times New Roman", Times, serif;',
			'}',
		]);
		monolithsToDelete.push(clearHanMonolith);
	}

	const maokenMonolith = path.join(fontsRoot, 'MaoKenTangYuan0.12.woff2');
	const huninnMonolith = path.join(fontsRoot, 'jf-openhuninn-2.1.woff2');
	if (fs.existsSync(maokenMonolith) && fs.existsSync(huninnMonolith)) {
		const { rules: maokenRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: maokenMonolith,
			chunkDirName: 'MaoKenTangYuan',
			fontFamily: 'MaoKenTangYuan',
			localFamilies: ['MaoKenTangYuan'],
			resetDir: true,
		});
		const { rules: huninnRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: huninnMonolith,
			chunkDirName: 'OpenHuninn',
			fontFamily: 'jf-openhuninn',
			localFamilies: ['jf-openhuninn', 'jf-openhuninn-2.1'],
			resetDir: true,
		});
		writeScssFile('maokentangyuan.scss', [
			...maokenRules,
			...huninnRules,
			'',
			'html.default-font-maokentangyuan {',
			'\tfont-family: \'Lexend\', \'MaoKenTangYuan\', \'jf-openhuninn\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif;',
			'\t&:is(:lang(zh-WY), :lang(zh-TW), :lang(zh-HK), :lang(zh-MO), :lang(zh-Hant)) {',
			'\t\tfont-family: \'Lexend\', \'jf-openhuninn\', \'MaoKenTangYuan\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif;',
			'\t}',
			'}',
		]);
		monolithsToDelete.push(maokenMonolith, huninnMonolith);
	}

	const chongxiMonolith = path.join(fontsRoot, 'chongxi_seal.woff2');
	const yishanMonolith = path.join(fontsRoot, 'YiShanBeiZhuanTi.ttf');
	if (fs.existsSync(chongxiMonolith) && fs.existsSync(yishanMonolith)) {
		const { rules: yishanRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: yishanMonolith,
			chunkDirName: 'YiShanBeiZhuan',
			fontFamily: 'YiShanBeiZhuanTi',
			localFamilies: ['YiShanBeiZhuanTi'],
			resetDir: true,
		});
		const { rules: chongxiRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: chongxiMonolith,
			chunkDirName: 'ChongXiSeal',
			fontFamily: 'Chong Xi Small Seal',
			localFamilies: ['Chong Xi Small Seal'],
			resetDir: true,
		});
		writeScssFile('_seal-fonts.scss', [
			...yishanRules,
			...chongxiRules,
		]);
		writeScssFile('chongxiseal.scss', [
			'@use \'./seal-fonts\';',
			'',
			'html.default-font-chongxiseal {',
			'\tfont-family: \'sharkey-theme-font-face\', "Chong Xi Small Seal", \'YiShanBeiZhuanTi\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif;',
			'}',
		]);
		writeScssFile('yishanbeizhuan.scss', [
			'@use \'./seal-fonts\';',
			'',
			'html.default-font-yishanbeizhuan {',
			'\tfont-family: \'sharkey-theme-font-face\', \'YiShanBeiZhuanTi\', "Chong Xi Small Seal", \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif;',
			'}',
		]);
		monolithsToDelete.push(chongxiMonolith, yishanMonolith);
	}

	const chillWeights = [
		{ id: 'EL', file: 'ChillRoundGothic_ExtraLight.woff2', fullName: 'ChillRoundGothic ExtraLight', stack: '\'ChillRoundGothic EL\', \'Lexend\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif' },
		{ id: 'L', file: 'ChillRoundGothic_Light.woff2', fullName: 'ChillRoundGothic Light', stack: '\'ChillRoundGothic L\', \'Lexend\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif' },
		{ id: 'N', file: 'ChillRoundGothic_Normal.woff2', fullName: 'ChillRoundGothic Normal', stack: '\'Lexend\', \'ChillRoundGothic N\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif' },
		{ id: 'R', file: 'ChillRoundGothic_Regular.woff2', fullName: 'ChillRoundGothic Regular', stack: '\'Lexend\', \'ChillRoundGothic R\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif' },
		{ id: 'M', file: 'ChillRoundGothic_Medium.woff2', fullName: 'ChillRoundGothic Medium', stack: '\'Lexend\', \'ChillRoundGothic M\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif' },
		{ id: 'B', file: 'ChillRoundGothic_Bold.woff2', fullName: 'ChillRoundGothic Bold', stack: '\'Lexend\', \'ChillRoundGothic B\', \'Hiragino Maru Gothic Pro\', "BIZ UDGothic", Roboto, HelveticaNeue, Arial, sans-serif' },
	];
	if (chillWeights.every((w) => fs.existsSync(path.join(fontsRoot, 'ChillRoundGothic', w.file)))) {
		fs.rmSync(path.join(fontsRoot, 'ChillRoundGothic/chunks'), { recursive: true, force: true });
		for (const weight of chillWeights) {
			const srcPath = path.join(fontsRoot, 'ChillRoundGothic', weight.file);
			const family = `ChillRoundGothic ${weight.id}`;
			const { rules } = await sliceFontToChunks({
				fontSplit,
				inputPath: srcPath,
				chunkDirName: 'ChillRoundGothic',
				fontFamily: family,
				localFamilies: [weight.fullName, family],
				resetDir: false,
			});
			writeScssFile(`chillroundgothic_${weight.id}.scss`, [
				...rules,
				'',
				`html.default-font-chillroundgothic_${weight.id} {`,
				`\tfont-family: ${weight.stack};`,
				'}',
			]);
			monolithsToDelete.push(srcPath);
		}
		fs.rmSync(path.join(stylesFontRoot, 'chillroundgothic.scss'), { force: true });
	}

	if (diffs.fusion) {
		fs.rmSync(path.join(fontsRoot, 'fusion-pixel/chunks'), { recursive: true, force: true });
		for (const item of fusionInputs) {
			const { size, base, variants } = item;
			const sizeDiff = diffs.fusion[String(size)];
			const { rules: baseRules } = await sliceFontToChunks({
				fontSplit,
				inputPath: base,
				chunkDirName: 'fusion-pixel',
				fontFamily: `fusion-pixel-${size}-zh_hans`,
				localFamilies: [],
				resetDir: false,
			});
			const variantRules = [];
			for (const lang of ['latin', 'zh_hant', 'ja', 'ko']) {
				const { rules } = await sliceFontToChunks({
					fontSplit,
					inputPath: variants[lang],
					chunkDirName: 'fusion-pixel',
					fontFamily: `fusion-pixel-${size}-${lang}`,
					localFamilies: [],
					allowedCodepoints: sizeDiff[lang],
					resetDir: false,
				});
				variantRules.push(...rules);
				monolithsToDelete.push(variants[lang]);
			}
			monolithsToDelete.push(base);

			writeScssFile(`fusion-pixel_${size}.scss`, [
				...baseRules,
				...variantRules,
				'',
				`html.default-font-fusion-pixel_${size} {`,
				`\tfont-family: "fusion-pixel-${size}-latin", "fusion-pixel-${size}-zh_hans", Arial, sans-serif;`,
				'\t&:lang(zh) {',
				`\t\tfont-family: "fusion-pixel-${size}-zh_hans", Arial, sans-serif;`,
				'\t}',
				'\t&:is(:lang(zh-TW), :lang(zh-HK), :lang(zh-MO), :lang(zh-Hant), :lang(zh-WY)) {',
				`\t\tfont-family: "fusion-pixel-${size}-zh_hant", "fusion-pixel-${size}-zh_hans", Arial, sans-serif;`,
				'\t}',
				'\t&:lang(ja) {',
				`\t\tfont-family: "fusion-pixel-${size}-ja", "fusion-pixel-${size}-zh_hans", Arial, sans-serif;`,
				'\t}',
				'\t&:lang(ko) {',
				`\t\tfont-family: "fusion-pixel-${size}-ko", "fusion-pixel-${size}-zh_hans", Arial, sans-serif;`,
				'\t}',
				'}',
			]);
		}
		fs.rmSync(path.join(stylesFontRoot, 'fusion-pixel.scss'), { force: true });
	}

	if (options.upstreamDir) {
		const genwanOtf = path.join(options.upstreamDir, 'genwan/GenWanMin2TC-R.otf');
		const genwanLicense = path.join(options.upstreamDir, 'genwan/SIL_Open_Font_License_1.1.txt');
		if (!fs.existsSync(genwanOtf)) {
			throw new Error(`Missing upstream GenWanMin2 OTF: ${genwanOtf}`);
		}
		const { rules: genwanRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: genwanOtf,
			chunkDirName: 'GenWanMin2',
			fontFamily: 'GenWanMin2 TC R',
			localFamilies: ['GenWanMin2 TC R', 'GenWanMin2 TC'],
			resetDir: true,
		});
		if (fs.existsSync(genwanLicense)) {
			fs.copyFileSync(genwanLicense, path.join(fontsRoot, 'GenWanMin2/OFL.txt'));
		}
		writeScssFile('genwanmin2.scss', [
			...genwanRules,
			'',
			'html.default-font-genwanmin2 {',
			'\tfont-family: "GenWanMin2 TC R", "Times New Roman", Times, serif;',
			'}',
		]);

		const jhlstDir = path.join(options.upstreamDir, 'jhlst/package/dist/京華老宋体v2_002');
		const jhlstLicense = path.join(options.upstreamDir, 'jhlst/package/LICENSE');
		if (!fs.existsSync(jhlstDir)) {
			throw new Error(`Missing upstream KingHwa_OldSong directory: ${jhlstDir}`);
		}
		const jhlstRules = importPreSlicedCssChunks({
			srcDir: jhlstDir,
			chunkDirName: 'KingHwaOldSong',
			fontFamily: 'KingHwa_OldSong',
			localFamilies: ['KingHwa_OldSong', '京華老宋体'],
		});
		if (fs.existsSync(jhlstLicense)) {
			const wrapperMit = fs.readFileSync(jhlstLicense, 'utf8').trim();
			const combinedNotice = [
				'1. Typeface Copyright & Redistribution Terms',
				'--------------------------------------------',
				'KingHwa_OldSong (京華老宋体) Version 2.002 (April 13, 2024)',
				'Font © Copyright 2022-2024 TerryWang (王廷瑞). All rights reserved.',
				'KingHwa_OldSong / 京華老宋体 is a trademark of TerryWang.',
				'',
				'Author\'s Official Usage & Redistribution Terms:',
				'- Free for personal and commercial use across graphic design, web design, software/application embedding, and multimedia.',
				'- Free copying, sharing, and redistribution are permitted; standalone resale of the font files for direct profit is strictly prohibited.',
				'- Unauthorized modification of glyph designs or distribution of modified derivative typefaces is prohibited. The WOFF2 unicode-range files in chunks/ preserve the original v2.002 glyph outlines unmodified for incremental web delivery.',
				'',
				'',
				'2. Pre-Sliced WebFont Package Wrapper License (@chinese-fonts/jhlst v3.0.0)',
				'---------------------------------------------------------------------------',
				wrapperMit,
				'',
			].join('\n');
			fs.writeFileSync(path.join(fontsRoot, 'KingHwaOldSong/LICENSE.txt'), combinedNotice, 'utf8');
		}
		writeScssFile('jinghualaosong.scss', [
			...jhlstRules,
			'',
			'html.default-font-jinghualaosong {',
			'\tfont-family: "KingHwa_OldSong", "Times New Roman", Times, serif;',
			'}',
		]);

		const markerTtf = path.join(options.upstreamDir, 'marker/LxgwMarkerGothic-v1.016/fonts/ttf/LXGWMarkerGothic-Regular.ttf');
		const markerLicense = path.join(options.upstreamDir, 'marker/LxgwMarkerGothic-v1.016/OFL.txt');
		if (!fs.existsSync(markerTtf)) {
			throw new Error(`Missing upstream LXGW Marker Gothic TTF: ${markerTtf}`);
		}
		const { rules: markerRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: markerTtf,
			chunkDirName: 'LXGWMarkerGothic',
			fontFamily: 'LXGW Marker Gothic',
			localFamilies: ['LXGW Marker Gothic'],
			resetDir: true,
		});
		if (fs.existsSync(markerLicense)) {
			fs.copyFileSync(markerLicense, path.join(fontsRoot, 'LXGWMarkerGothic/OFL.txt'));
		}
		writeScssFile('lxgw-marker-gothic.scss', [
			...markerRules,
			'',
			'html.default-font-lxgw-marker-gothic {',
			'\tfont-family: "LXGW Marker Gothic", \'Lexend\', Roboto, HelveticaNeue, Arial, sans-serif;',
			'}',
		]);

		if (!wenkaiScPath || !wenkaiTcPath || !fs.existsSync(wenkaiScPath) || !fs.existsSync(wenkaiTcPath)) {
			throw new Error('Missing upstream LXGW WenKai or LXGW WenKai TC TTF');
		}
		const { rules: wenkaiScRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: wenkaiScPath,
			chunkDirName: 'LXGWWenKai',
			fontFamily: 'LXGW WenKai',
			localFamilies: ['LXGW WenKai'],
			resetDir: true,
		});
		const { rules: wenkaiTcRules } = await sliceFontToChunks({
			fontSplit,
			inputPath: wenkaiTcPath,
			chunkDirName: 'LXGWWenKaiTC',
			fontFamily: 'LXGW WenKai TC',
			localFamilies: ['LXGW WenKai TC'],
			allowedCodepoints: diffs.wenkaiTcDelta,
			resetDir: true,
		});
		const wenkaiScOfl = path.join(options.upstreamDir, 'wenkai/OFL-WenKai.txt');
		const wenkaiTcOfl = path.join(options.upstreamDir, 'wenkai/OFL-WenKaiTC.txt');
		if (fs.existsSync(wenkaiScOfl)) {
			fs.copyFileSync(wenkaiScOfl, path.join(fontsRoot, 'LXGWWenKai/OFL.txt'));
		}
		if (fs.existsSync(wenkaiTcOfl)) {
			fs.copyFileSync(wenkaiTcOfl, path.join(fontsRoot, 'LXGWWenKaiTC/OFL.txt'));
		}
		writeScssFile('lxgw-wenkai.scss', [
			...wenkaiScRules,
			...wenkaiTcRules,
			'',
			'html.default-font-lxgw-wenkai {',
			'\tfont-family: "LXGW WenKai", "Times New Roman", Times, serif;',
			'\t&:is(:lang(zh-WY), :lang(zh-TW), :lang(zh-HK), :lang(zh-MO), :lang(zh-Hant)) {',
			'\t\tfont-family: "LXGW WenKai TC", "LXGW WenKai", \'Times New Roman\', Times, serif;',
			'\t}',
			'}',
		]);
	}

	const summary = verifyClassicFonts();

	if (options.deleteMonoliths) {
		for (const file of monolithsToDelete) {
			if (fs.existsSync(file)) {
				fs.rmSync(file);
			}
		}
	}

	console.log(`Verified ${summary.scssCount} SCSS files, ${summary.totalRules} @font-face rules, ${summary.uniqueChunks} unique .woff2 chunks.`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
	const options = parseArgs(process.argv.slice(2));
	if (options.verifyOnly) {
		const summary = verifyClassicFonts();
		console.log(`Verified ${summary.scssCount} SCSS files, ${summary.totalRules} @font-face rules, ${summary.uniqueChunks} unique .woff2 chunks.`);
	} else {
		await runBuild(options);
	}
}
