/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import type { PakkiAvatarUser } from '../ui/PakkiAvatar.js';

export type PakkiMenuAction = (ev: ReactMouseEvent<HTMLElement>) => void;
export type PakkiMenuRadioValue = string | number | null;

export type PakkiMenuDividerItem = {
	type: 'divider';
};

export type PakkiMenuLabelItem = {
	type: 'label';
	text: string;
	caption?: string | null;
};

export type PakkiMenuPendingItem = {
	type: 'pending';
};

export type PakkiMenuLinkItem = {
	type: 'link';
	text: string;
	caption?: string | null;
	icon?: string;
	to: string;
	indicate?: boolean;
	avatar?: PakkiAvatarUser;
};

export type PakkiMenuAnchorItem = {
	type: 'a';
	text: string;
	caption?: string | null;
	icon?: string;
	href: string;
	target?: string;
	download?: string | boolean;
	indicate?: boolean;
};

export type PakkiMenuUserItem = {
	type: 'user';
	user: PakkiAvatarUser & { name?: string | null; username: string };
	active?: boolean;
	indicate?: boolean;
	action: PakkiMenuAction;
};

export type PakkiMenuSwitchItem = {
	type: 'switch';
	closeOnChange?: boolean;
	text: string;
	caption?: string | null;
	icon?: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (next: boolean) => void;
};

export type PakkiMenuRadioItem = {
	type: 'radio';
	text: string;
	caption?: string | null;
	icon?: string;
	value: PakkiMenuRadioValue;
	disabled?: boolean;
	options: readonly {
		label: string;
		value: PakkiMenuRadioValue;
		caption?: string | null;
	}[];
	onChange: (next: PakkiMenuRadioValue) => void;
};

export type PakkiMenuRadioOptionItem = {
	type: 'radioOption';
	text: string;
	caption?: string | null;
	active?: boolean;
	action: PakkiMenuAction;
};

export type PakkiMenuComponentItem = {
	type: 'component';
	render: () => ReactNode;
};

export type PakkiMenuParentItem = {
	type: 'parent';
	text: string;
	caption?: string | null;
	icon?: string;
	children: readonly PakkiMenuItemInput[] | (() => readonly PakkiMenuItemInput[] | Promise<readonly PakkiMenuItemInput[]>);
};

export type PakkiMenuButtonItem = {
	type?: 'button';
	text: string;
	caption?: string | null;
	icon?: string;
	indicate?: boolean;
	danger?: boolean;
	active?: boolean;
	avatar?: PakkiAvatarUser;
	action: PakkiMenuAction;
};

export type PakkiMenuItem =
	| PakkiMenuDividerItem
	| PakkiMenuPendingItem
	| PakkiMenuLabelItem
	| PakkiMenuLinkItem
	| PakkiMenuAnchorItem
	| PakkiMenuUserItem
	| PakkiMenuSwitchItem
	| PakkiMenuRadioItem
	| PakkiMenuRadioOptionItem
	| PakkiMenuComponentItem
	| PakkiMenuParentItem
	| PakkiMenuButtonItem;

export type PakkiMenuItemInput = PakkiMenuItem | Promise<PakkiMenuItem | null | undefined> | null | undefined;
