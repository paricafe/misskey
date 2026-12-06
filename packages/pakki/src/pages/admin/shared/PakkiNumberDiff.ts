/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { h } from '../../../shell/h.js';
import styles from './pakki-admin-shared.module.scss';

export type PakkiNumberDiffProps = {
	value: number;
	title?: string;
};

export function PakkiNumberDiff({ value, title }: PakkiNumberDiffProps) {
	const cls = value > 0
		? styles.numberDiffPositive
		: value < 0
			? styles.numberDiffNegative
			: styles.numberDiffNeutral;
	const text = value > 0 ? `+${value}` : String(value);

	return h('span', { className: cls, title }, text);
}
