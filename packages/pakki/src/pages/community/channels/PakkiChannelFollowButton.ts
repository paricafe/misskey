/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import styles from '../pakki-channels.module.scss';
import type * as Misskey from 'misskey-js';

export type PakkiChannelFollowButtonProps = {
	channel: Misskey.entities.Channel;
	full?: boolean;
	className?: string;
	onChange?: (isFollowing: boolean) => void;
};

export function PakkiChannelFollowButton({
	channel,
	full = false,
	className,
	onChange,
}: PakkiChannelFollowButtonProps) {
	const bridge = useOptionalPakkiBridge();
	const [isFollowing, setIsFollowing] = useState(Boolean(channel.isFollowing));
	const [wait, setWait] = useState(false);

	useEffect(() => {
		setIsFollowing(Boolean(channel.isFollowing));
	}, [channel.id, channel.isFollowing]);

	const handleClick = useCallback(async () => {
		if (wait) return;
		setWait(true);
		try {
			if (isFollowing) {
				await pakkiApi('channels/unfollow', { channelId: channel.id });
				setIsFollowing(false);
				bridge?.actions.invalidateCache?.('followedChannels');
				onChange?.(false);
			} else {
				await pakkiApi('channels/follow', { channelId: channel.id });
				setIsFollowing(true);
				bridge?.actions.invalidateCache?.('followedChannels');
				onChange?.(true);
			}
		} catch (err) {
			console.error(err);
		} finally {
			setWait(false);
		}
	}, [bridge, channel.id, isFollowing, onChange, wait]);

	return h('button', {
		type: 'button',
		disabled: wait,
		'aria-pressed': isFollowing,
		'data-pakki-channel-follow': channel.id,
		className: cx(
			'_button',
			styles.channelFollowBtn,
			wait && styles.channelFollowBtnWait,
			isFollowing && styles.channelFollowBtnActive,
			full && styles.channelFollowBtnFull,
			className,
		),
		onClick: () => {
			void handleClick();
		},
	},
	wait
		? [
			full && h('span', { key: 'txt', className: styles.channelFollowText }, pakkiI18n.ts.processing),
			h(PakkiLoading, { key: 'spin', em: true, inline: true }),
		]
		: isFollowing
			? [
				full && h('span', { key: 'txt', className: styles.channelFollowText }, pakkiI18n.ts.unfollow),
				h('i', { key: 'ico', className: 'ti ti-minus', 'aria-hidden': true }),
			]
			: [
				full && h('span', { key: 'txt', className: styles.channelFollowText }, pakkiI18n.ts.follow),
				h('i', { key: 'ico', className: 'ti ti-plus', 'aria-hidden': true }),
			],
	);
}
