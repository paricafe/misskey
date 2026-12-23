/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { pakkiI18n } from '../core/runtime.js';
import { pakkiStorage } from '../core/storage.js';
import { isPakkiMobile } from '../core/viewport.js';
import { PakkiModal } from '../overlays/PakkiModal.js';
import { pakkiActions } from '../overlays/PakkiOverlayHost.js';
import { cx, h } from '../shell/h.js';
import { PakkiSwitch } from '../ui/PakkiSwitch.js';
import styles from './pakki-visibility-picker.module.scss';
import type { PakkiModalHandle } from '../overlays/PakkiModal.js';
import type { PakkiNoteVisibility } from '../core/types.js';

const NEVER_SHOW_LOCAL_ONLY_KEY = 'neverShowLocalOnlyInfo';

export async function confirmEnableLocalOnly(): Promise<boolean> {
	const neverShowInfo = pakkiStorage.getItem(NEVER_SHOW_LOCAL_ONLY_KEY);
	if (neverShowInfo === 'true') {
		return true;
	}

	const confirm = await pakkiActions<'yes' | 'neverShow' | 'no'>({
		type: 'question',
		title: pakkiI18n.ts.disableFederationConfirm,
		text: pakkiI18n.ts.disableFederationConfirmWarn,
		actions: [
			{
				value: 'yes',
				text: pakkiI18n.ts.disableFederationOk,
				primary: true,
			},
			{
				value: 'neverShow',
				text: `${pakkiI18n.ts.disableFederationOk} (${pakkiI18n.ts.neverShow})`,
				danger: true,
			},
			{
				value: 'no',
				text: pakkiI18n.ts.cancel,
			},
		],
	});

	if (confirm.canceled || confirm.result === 'no') {
		return false;
	}
	if (confirm.result === 'neverShow') {
		pakkiStorage.setItem(NEVER_SHOW_LOCAL_ONLY_KEY, 'true');
	}
	return true;
}

export type PakkiVisibilityPickerProps = {
	currentVisibility: PakkiNoteVisibility;
	localOnly?: boolean;
	showLocalOnly?: boolean;
	isSilenced?: boolean;
	isReplyVisibilitySpecified?: boolean;
	disablePublic?: boolean;
	hidePublic?: boolean;
	channelLocked?: boolean;
	channelOnly?: boolean;
	disableLocalOnly?: boolean;
	allowedVisibilities?: readonly PakkiNoteVisibility[];
	anchorElement?: HTMLElement | null;
	inline?: boolean;
	onChangeVisibility: (v: PakkiNoteVisibility) => void;
	onChangeLocalOnly?: (localOnly: boolean) => void;
	onClosed?: () => void;
};

type VisibilityOption = {
	value: PakkiNoteVisibility;
	icon: string;
	title: string;
	description: string;
	disabled: boolean;
	index: number;
};

export function PakkiVisibilityPicker({
	currentVisibility,
	localOnly = false,
	showLocalOnly,
	isSilenced = false,
	isReplyVisibilitySpecified = false,
	disablePublic = false,
	hidePublic = false,
	channelLocked = false,
	channelOnly = false,
	disableLocalOnly = false,
	allowedVisibilities,
	anchorElement = null,
	inline = false,
	onChangeVisibility,
	onChangeLocalOnly,
	onClosed,
}: PakkiVisibilityPickerProps) {
	const modalRef = useRef<PakkiModalHandle | null>(null);
	const mobile = isPakkiMobile(useOptionalPakkiSnapshot()?.viewport);
	const [selected, setSelected] = useState<PakkiNoteVisibility>(currentVisibility);
	const [localOnlyState, setLocalOnlyState] = useState<boolean>(localOnly);

	useEffect(() => {
		setSelected(currentVisibility);
	}, [currentVisibility]);

	useEffect(() => {
		setLocalOnlyState(localOnly);
	}, [localOnly]);

	const choose = useCallback((visibility: PakkiNoteVisibility) => {
		setSelected(visibility);
		onChangeVisibility(visibility);
		if (!inline) {
			window.setTimeout(() => {
				modalRef.current?.close();
			}, 0);
		}
	}, [inline, onChangeVisibility]);

	const isLocalOnlyDisabled = channelLocked || disableLocalOnly;

	const handleToggleLocalOnly = useCallback(async (next: boolean) => {
		if (isLocalOnlyDisabled || selected === 'specified') return;
		if (next) {
			const confirmed = await confirmEnableLocalOnly();
			if (!confirmed) return;
		}
		setLocalOnlyState(next);
		onChangeLocalOnly?.(next);
	}, [isLocalOnlyDisabled, onChangeLocalOnly, selected]);

	const isAllowed = (candidate: PakkiNoteVisibility) => allowedVisibilities == null || allowedVisibilities.includes(candidate);
	const options: VisibilityOption[] = [];
	if (!hidePublic) {
		options.push({
			value: 'public',
			icon: 'ti ti-world',
			title: pakkiI18n.ts._visibility.public,
			description: pakkiI18n.ts._visibility.publicDescription,
			disabled: isSilenced || isReplyVisibilitySpecified || disablePublic || channelLocked || !isAllowed('public'),
			index: 1,
		});
	}
	options.push(
		{
			value: 'home',
			icon: 'ti ti-home',
			title: pakkiI18n.ts._visibility.home,
			description: pakkiI18n.ts._visibility.homeDescription,
			disabled: isReplyVisibilitySpecified || channelLocked || !isAllowed('home'),
			index: 2,
		},
		{
			value: 'followers',
			icon: 'ti ti-lock',
			title: pakkiI18n.ts._visibility.followers,
			description: pakkiI18n.ts._visibility.followersDescription,
			disabled: isReplyVisibilitySpecified || channelLocked || channelOnly || !isAllowed('followers'),
			index: 3,
		},
		{
			value: 'specified',
			icon: 'ti ti-mail',
			title: pakkiI18n.ts._visibility.specified,
			description: pakkiI18n.ts._visibility.specifiedDescription,
			disabled: channelLocked || channelOnly || !isAllowed('specified'),
			index: 4,
		},
	);

	const shouldShowLocalOnly = showLocalOnly ?? (onChangeLocalOnly != null);

	const renderBody = (asDrawer: boolean, maxHeight?: number) => h('div', {
		className: cx('_popup', styles.root, asDrawer && styles.asDrawer, mobile && !inline && !asDrawer && styles.mobilePopup),
		style: maxHeight == null ? undefined : { maxHeight },
	},
	h('div', { className: cx(styles.label, styles.item) }, pakkiI18n.ts.visibility),
	h('div', { role: 'radiogroup', 'aria-label': pakkiI18n.ts.visibility },
		options.map((opt) => h('button', {
			key: opt.value,
			type: 'button',
			role: 'radio',
			'aria-checked': selected === opt.value,
			disabled: opt.disabled,
			'data-index': String(opt.index),
			'data-visibility': opt.value,
			className: cx('_button', styles.item, selected === opt.value && styles.active),
			onClick: () => choose(opt.value),
		},
		h('div', { className: styles.icon }, h('i', { className: opt.icon })),
		h('div', { className: styles.body },
			h('span', { className: styles.itemTitle }, opt.title),
			h('span', { className: styles.itemDescription }, opt.description),
		),
		)),
	),
	shouldShowLocalOnly && selected !== 'specified' && h('div', { className: styles.localOnlyRow },
		h(PakkiSwitch, {
			checked: localOnlyState,
			disabled: isLocalOnlyDisabled,
			label: pakkiI18n.ts._visibility.disableFederation,
			ariaLabel: pakkiI18n.ts._visibility.disableFederation,
			onChange: (next) => void handleToggleLocalOnly(next),
		}),
	),
	);

	if (inline) {
		return renderBody(false);
	}

	return h(PakkiModal, {
		ref: modalRef,
		zPriority: 'high',
		transparentBg: true,
		anchorElement,
		onClick: () => modalRef.current?.close(),
		onEsc: () => modalRef.current?.close(),
		onClosed,
		renderContent: ({ type, maxHeight }) => renderBody(type === 'drawer', maxHeight),
	});
}
