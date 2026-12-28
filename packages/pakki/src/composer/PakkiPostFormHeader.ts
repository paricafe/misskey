/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pakkiI18n } from '../core/runtime.js';
import { PakkiEllipsis } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import { usePakkiAvatarSrc } from '../ui/PakkiAvatar.js';
import styles from './pakki-post-form.module.scss';
import type { PakkiPostFormChannel, PakkiPostFormUser } from './composer-context.js';
import type { PakkiNoteVisibility } from '../core/types.js';
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';

export type PakkiPostFormHeaderProps = {
	canCollapse?: boolean;
	fixed: boolean;
	updateMode: boolean;
	posting: boolean;
	posted: boolean;
	canPost: boolean;
	activeUser: PakkiPostFormUser | null;
	targetChannel: PakkiPostFormChannel | null;
	visibility: PakkiNoteVisibility;
	canChangeVisibility?: boolean;
	localOnly: boolean;
	submitText: string;
	submitIcon: string;
	accountMenuElRef: RefObject<HTMLButtonElement | null>;
	visibilityButtonRef: RefObject<HTMLButtonElement | null>;
	otherSettingsButtonRef: RefObject<HTMLButtonElement | null>;
	submitButtonElRef: RefObject<HTMLButtonElement | null>;
	onCancel?: () => void;
	onOpenAccountMenu: () => void;
	onOpenVisibilityMenu: () => void;
	onShowOtherSettings: () => void;
	onSubmit: (ev: ReactMouseEvent<HTMLButtonElement>) => void;
};

export function PakkiPostFormHeader(props: PakkiPostFormHeaderProps) {
	const {
		canCollapse,
		fixed,
		updateMode,
		posting,
		posted,
		canPost,
		activeUser,
		targetChannel,
		visibility,
		canChangeVisibility = !updateMode,
		localOnly,
		submitText,
		submitIcon,
		accountMenuElRef,
		visibilityButtonRef,
		otherSettingsButtonRef,
		submitButtonElRef,
		onCancel,
		onOpenAccountMenu,
		onOpenVisibilityMenu,
		onShowOtherSettings,
		onSubmit,
	} = props;

	const local = localOnly && visibility !== 'specified';
	const activeAvatarSrc = usePakkiAvatarSrc(activeUser?.avatarUrl) ?? '';
	const visibilityLabel = local ? `${pakkiI18n.ts.visibility} · ${pakkiI18n.ts._visibility.disableFederation}` : pakkiI18n.ts.visibility;

	return h('header', { className: styles.header },
		h('div', { className: styles.headerLeft },
			!fixed && h('button', {
				type: 'button',
				className: cx('_button', styles.cancel),
				'aria-label': canCollapse ? pakkiI18n.ts.goBack : pakkiI18n.ts.close,
				title: canCollapse ? pakkiI18n.ts.goBack : pakkiI18n.ts.close,
				onClick: () => onCancel?.(),
			}, h('i', { className: canCollapse ? 'ti ti-arrow-left' : 'ti ti-x' })),
			h('button', {
				ref: accountMenuElRef,
				type: 'button',
				className: '_button',
				title: pakkiI18n.ts.account,
				'aria-label': pakkiI18n.ts.account,
				disabled: updateMode,
				onClick: onOpenAccountMenu,
			}, h('img', {
				className: styles.avatar,
				src: activeAvatarSrc,
				alt: activeUser?.username ?? '',
			})),
		),
		h('div', { className: styles.headerRight },
			!(targetChannel != null && fixed) && targetChannel != null && h('span', {
				className: cx(styles.headerRightItem, styles.visibility),
				style: { cursor: 'default' },
			},
			h('span', { style: { color: targetChannel.color } }, h('i', { className: 'ti ti-device-tv' })),
			h('span', { className: styles.headerRightButtonText }, targetChannel.name),
			),
			h('button', {
				ref: visibilityButtonRef,
				type: 'button',
				className: cx('_button', styles.headerRightItem, styles.visibility, local && styles.local),
				title: visibilityLabel,
				'aria-label': visibilityLabel,
				disabled: !canChangeVisibility,
				'data-testid': 'post-form-visibility',
				onClick: onOpenVisibilityMenu,
			},
			h('span', null, h('i', {
				className: visibility === 'public'
					? 'ti ti-world'
					: visibility === 'home'
						? 'ti ti-home'
						: visibility === 'followers'
							? 'ti ti-lock'
							: 'ti ti-mail',
			})),
			h('span', { className: styles.headerRightButtonText }, pakkiI18n.ts._visibility[visibility]),
			local && h('span', { className: styles.localLabel }, pakkiI18n.ts._visibility.disableFederation),
			),
			h('button', {
				ref: otherSettingsButtonRef,
				type: 'button',
				className: cx('_button', styles.headerRightItem),
				title: pakkiI18n.ts.other,
				'aria-label': pakkiI18n.ts.other,
				'data-testid': 'post-form-more',
				onClick: onShowOtherSettings,
			}, h('i', { className: 'ti ti-dots' })),
			h('button', {
				ref: submitButtonElRef,
				type: 'button',
				className: cx('_button', styles.submit, posting && styles.posting, posted && styles.posted),
				disabled: !canPost,
				'aria-label': submitText,
				'aria-busy': posting,
				'data-testid': 'post-form-submit',
				onClick: onSubmit,
			},
			h('div', { className: styles.submitInner },
				posted
					? null
					: posting
						? h(PakkiEllipsis)
						: submitText,
				h('i', { className: submitIcon, 'aria-hidden': true }),
			),
			),
		),
	);
}
