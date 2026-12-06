/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as mfm from 'mfm-js';

function removeHash(x: string): string {
	const idx = x.lastIndexOf('#');
	return idx === -1 ? x : x.slice(0, idx);
}

export function extractUrlFromMfm(nodes: mfm.MfmNode[], respectSilentFlag = true): string[] {
	const res: string[] = [];
	const seen = new Set<string>();

	const walk = (list: mfm.MfmNode[]) => {
		for (let i = 0; i < list.length; i++) {
			const node = list[i];
			if (node.type === 'url' || (node.type === 'link' && (!respectSilentFlag || !node.props.silent))) {
				const url = (node as mfm.MfmUrl | mfm.MfmLink).props.url;
				const normalized = removeHash(url);
				if (!seen.has(normalized)) {
					seen.add(normalized);
					res.push(url);
				}
			}
			if (node.children != null && node.children.length > 0) {
				walk(node.children);
			}
		}
	};

	walk(nodes);
	return res;
}
