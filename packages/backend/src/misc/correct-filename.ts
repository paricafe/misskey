/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const SKIP_EXTS = new Set(['.gz', '.tar', '.tgz', '.bz2', '.xz', '.zip', '.7z']);
const EXT_RE = /\.[0-9a-zA-Z]+$/i;

export function correctFilename(filename: string, ext: string | null) {
	const dotExt = ext ? (ext[0] === '.' ? ext : `.${ext}`) : '';
	const match = EXT_RE.exec(filename);
	if (!match?.[0]) return `${filename}${dotExt}`;
	const cur = match[0].toLowerCase();
	if (ext === null || cur === dotExt || (dotExt === '.jpg' && cur === '.jpeg') || (dotExt === '.tif' && cur === '.tiff') || (dotExt === '.exe' && cur === '.dll') || SKIP_EXTS.has(dotExt)) {
		return filename;
	}
	return `${filename}${dotExt}`;
}
