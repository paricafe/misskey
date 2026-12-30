/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type LineDiffRow =
	| { kind: 'same'; left: number; right: number; text: string }
	| { kind: 'del'; left: number; text: string }
	| { kind: 'add'; right: number; text: string };

export type ContextDiffRow =
	| LineDiffRow
	| { kind: 'hunk'; key: string; skipped: number };

const MAX_MYERS_EDIT_DISTANCE = 2048;

function splitLines(text: string): string[] {
	return text.length === 0 ? [] : text.split('\n');
}

export function diffLines(oldText: string, newText: string): LineDiffRow[] {
	const a = splitLines(oldText);
	const b = splitLines(newText);
	const aLen = a.length;
	const bLen = b.length;

	let prefix = 0;
	while (prefix < aLen && prefix < bLen && a[prefix] === b[prefix]) {
		prefix += 1;
	}

	let suffix = 0;
	const maxSuffix = Math.min(aLen - prefix, bLen - prefix);
	while (suffix < maxSuffix && a[aLen - 1 - suffix] === b[bLen - 1 - suffix]) {
		suffix += 1;
	}

	const m = aLen - prefix - suffix;
	const n = bLen - prefix - suffix;

	const out: LineDiffRow[] = [];
	for (let i = 0; i < prefix; i++) {
		out.push({ kind: 'same', left: i + 1, right: i + 1, text: a[i]! });
	}

	if (m === 0 && n > 0) {
		for (let j = 0; j < n; j++) {
			out.push({ kind: 'add', right: prefix + j + 1, text: b[prefix + j]! });
		}
	} else if (n === 0 && m > 0) {
		for (let i = 0; i < m; i++) {
			out.push({ kind: 'del', left: prefix + i + 1, text: a[prefix + i]! });
		}
	} else if (m > 0 && n > 0) {
		const limitD = Math.min(m + n, MAX_MYERS_EDIT_DISTANCE);
		const v = new Int32Array(2 * limitD + 3);
		const vOffset = limitD + 1;
		v[vOffset + 1] = 0;

		const initialCap = Math.min(4096, ((limitD + 1) * (limitD + 2)) >> 1);
		let trace = new Int32Array(Math.max(1, initialCap));
		const ensureTrace = (needed: number): void => {
			if (needed <= trace.length) return;
			let nextCap = trace.length;
			while (nextCap < needed) nextCap *= 2;
			const grown = new Int32Array(nextCap);
			grown.set(trace);
			trace = grown;
		};

		let reachedD = -1;
		for (let d = 0; d <= limitD; d++) {
			const base = (d * (d + 1)) >> 1;
			ensureTrace(base + d + 1);
			for (let k = -d; k <= d; k += 2) {
				let x: number;
				if (k === -d || (k !== d && v[vOffset + k - 1]! < v[vOffset + k + 1]!)) {
					x = v[vOffset + k + 1]!;
				} else {
					x = v[vOffset + k - 1]! + 1;
				}
				let y = x - k;
				while (x < m && y < n && a[prefix + x] === b[prefix + y]) {
					x += 1;
					y += 1;
				}
				v[vOffset + k] = x;
				trace[base + ((k + d) >> 1)] = x;
				if (x >= m && y >= n) {
					reachedD = d;
					break;
				}
			}
			if (reachedD >= 0) break;
		}

		if (reachedD < 0) {
			for (let i = 0; i < m; i++) {
				out.push({ kind: 'del', left: prefix + i + 1, text: a[prefix + i]! });
			}
			for (let j = 0; j < n; j++) {
				out.push({ kind: 'add', right: prefix + j + 1, text: b[prefix + j]! });
			}
		} else {
			const midRev: LineDiffRow[] = [];
			let x = m;
			let y = n;
			for (let d = reachedD; d > 0; d--) {
				const k = x - y;
				const prevBase = ((d - 1) * d) >> 1;
				const down = k === -d || (k !== d && trace[prevBase + ((k - 1 + d - 1) >> 1)]! < trace[prevBase + ((k + 1 + d - 1) >> 1)]!);
				const prevK = down ? k + 1 : k - 1;
				const prevX = trace[prevBase + ((prevK + d - 1) >> 1)]!;
				const prevY = prevX - prevK;

				while (x > prevX && y > prevY) {
					x -= 1;
					y -= 1;
					midRev.push({
						kind: 'same',
						left: prefix + x + 1,
						right: prefix + y + 1,
						text: a[prefix + x]!,
					});
				}

				if (down) {
					y -= 1;
					midRev.push({ kind: 'add', right: prefix + y + 1, text: b[prefix + y]! });
				} else {
					x -= 1;
					midRev.push({ kind: 'del', left: prefix + x + 1, text: a[prefix + x]! });
				}
			}

			while (x > 0 && y > 0) {
				x -= 1;
				y -= 1;
				midRev.push({
					kind: 'same',
					left: prefix + x + 1,
					right: prefix + y + 1,
					text: a[prefix + x]!,
				});
			}

			for (let i = midRev.length - 1; i >= 0; i--) {
				out.push(midRev[i]!);
			}
		}
	}

	const aSuffixStart = aLen - suffix;
	const bSuffixStart = bLen - suffix;
	for (let i = 0; i < suffix; i++) {
		out.push({
			kind: 'same',
			left: aSuffixStart + i + 1,
			right: bSuffixStart + i + 1,
			text: a[aSuffixStart + i]!,
		});
	}

	return out;
}

export function diffLinesWithContext(
	oldText: string,
	newText: string,
	context = 5,
): ContextDiffRow[] {
	const rows = diffLines(oldText, newText);
	if (rows.length === 0 || !Number.isFinite(context) || context < 0) {
		return rows;
	}

	const ctx = Math.floor(context);
	const keep = new Uint8Array(rows.length);
	let hasChange = false;
	let markedUpTo = 0;

	for (let i = 0; i < rows.length; i++) {
		if (rows[i]!.kind !== 'same') {
			hasChange = true;
			const start = Math.max(markedUpTo, i - ctx);
			const end = Math.min(rows.length - 1, i + ctx);
			for (let k = start; k <= end; k++) {
				keep[k] = 1;
			}
			markedUpTo = Math.max(markedUpTo, end + 1);
		}
	}

	if (!hasChange) {
		return rows;
	}

	const result: ContextDiffRow[] = [];
	let i = 0;
	while (i < rows.length) {
		if (keep[i] === 1) {
			result.push(rows[i]!);
			i += 1;
		} else {
			const runStart = i;
			while (i < rows.length && keep[i] === 0) {
				i += 1;
			}
			result.push({
				kind: 'hunk',
				key: `h_${runStart}`,
				skipped: i - runStart,
			});
		}
	}

	return result;
}
