/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { getCachedRemoteInstance, getInstanceDomainStyle, punycodeToUnicode } from '../../core/caches.js';
import { usePakkiSession } from '../../core/context.js';
import { InstanceMorphPopover } from './InstanceMorphPopover.js';
import styles from './motion.module.scss';
import type { entities } from 'misskey-js';
import type { CSSProperties } from 'react';

function resolveLocalHost(uri: string): string {
	try {
		return new URL(uri).host;
	} catch {
		return typeof window !== 'undefined' ? window.location.host : 'localhost';
	}
}

export function Acct(props: {
	user: Pick<entities.UserLite, 'username' | 'host'> & { instance?: entities.UserLite['instance'] };
	detail?: boolean;
	interactiveHost?: boolean;
}) {
	const { state: sessionState } = usePakkiSession();
	const localHost = resolveLocalHost(sessionState.meta.uri);
	const rawHost = props.user.host ?? localHost;
	const isLocal = props.user.host == null;
	const interactive = props.interactiveHost !== false;

	const themeColor: string | null | undefined = isLocal
		? sessionState.meta.themeColor
		: (props.user.instance?.themeColor ?? getCachedRemoteInstance(rawHost)?.themeColor);

	const triggerStyle: CSSProperties | undefined = getInstanceDomainStyle(themeColor);
	const showHost = !isLocal || Boolean(props.detail);

	return (
		<span className={styles.acctRoot}>
			<span className={isLocal && !props.detail ? undefined : undefined}>
				@{props.user.username}
			</span>
			{showHost ? (
				interactive ? (
					<InstanceMorphPopover
						host={rawHost}
						initialInstance={props.user.instance}
						isLocal={isLocal}
						triggerStyle={triggerStyle}
						muted={triggerStyle == null}
					/>
				) : (
					<span className={styles.acctHost} style={triggerStyle}>
						@{punycodeToUnicode(rawHost)}
					</span>
				)
			) : null}
		</span>
	);
}
