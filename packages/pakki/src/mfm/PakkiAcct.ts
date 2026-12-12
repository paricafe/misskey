/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { h } from '../shell/h.js';
import { PakkiInstanceMorphPopover } from './PakkiInstanceMorphPopover.js';
import { getInstanceDomainStyle, toUnicodeHost } from './instance-info.js';
import { resolveMfmLocalHost, usePakkiMfmContext } from './mfm-context.js';
import styles from './pakki-mfm.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiAcctProps = {
	user: Pick<Misskey.entities.UserLite, 'username' | 'host' | 'instance'>;
	detail?: boolean;
	interactiveHost?: boolean;
};

export function PakkiAcct({
	user,
	detail = false,
	interactiveHost = false,
}: PakkiAcctProps) {
	const mfmCtx = usePakkiMfmContext();
	const hostRaw = resolveMfmLocalHost(mfmCtx);
	const localUnicodeHost = toUnicodeHost(hostRaw);
	const unicodeHost = user.host ? toUnicodeHost(user.host) : '';
	const hostStyle = user.host ? getInstanceDomainStyle(user.instance?.themeColor) : null;

	return h('span', { 'data-pakki-profile-part': 'acct' },
		h('span', null, `@${user.username}`),
		interactiveHost && user.host
			? h(PakkiInstanceMorphPopover, {
				host: user.host,
				initialInstance: user.instance,
				triggerStyle: hostStyle,
				muted: hostStyle == null,
			})
			: user.host
				? h('span', {
					className: hostStyle == null ? styles.acctMutedHost : undefined,
					style: hostStyle ?? undefined,
				}, `@${unicodeHost}`)
				: interactiveHost && detail
					? h(PakkiInstanceMorphPopover, {
						host: hostRaw,
						isLocal: true,
						muted: true,
					})
					: detail
						? h('span', { className: styles.acctMutedHost }, `@${localUnicodeHost}`)
						: null,
	);
}
