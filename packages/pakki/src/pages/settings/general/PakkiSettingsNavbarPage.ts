/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo } from 'react';
import { cx, h } from '../../../shell/h.js';
import { pakkiI18n } from '../../../core/runtime.js';
import {
	useOptionalPakkiSettingsBridge,
	usePakkiPref,
	usePakkiStoreValue,
} from '../../../core/settings-context.js';
import { pakkiConfirm, pakkiToast } from '../../../overlays/PakkiOverlayHost.js';
import {
	PakkiButton,
	PakkiDraggableList,
	PakkiFormSection,
	PakkiInfo,
	PakkiSelect,
	PakkiSwitch,
} from '../../../ui/index.js';
import type { PakkiSelectItem } from '../../../ui/index.js';
import { PakkiSearchMarker } from '../shell/PakkiSearchMarker.js';
import styles from './pakki-settings-general.module.scss';

const DEFAULT_MENU: readonly string[] = [
	'notifications',
	'clips',
	'drive',
	'followRequests',
	'chat',
	'-',
	'explore',
	'announcements',
	'channels',
	'search',
	'-',
	'ui',
];

type NavbarEntry = {
	id: string;
	itemType: string;
	title: string;
	icon: string;
	isDivider: boolean;
};

export function PakkiSettingsNavbarPage() {
	const bridge = useOptionalPakkiSettingsBridge();
	const [menu, setMenu] = usePakkiPref<string[]>('menu', [...DEFAULT_MENU]);
	const [rawMenuDisplay, setMenuDisplay] = usePakkiStoreValue<'sideFull' | 'sideIcon'>(
		'menuDisplay',
		'sideFull',
	);
	const [rawShowSubButtons, setShowSubButtons] = usePakkiPref<boolean>(
		'showNavbarSubButtons',
		true,
	);
	const menuDisplay = rawMenuDisplay ?? 'sideFull';
	const showSubButtons = rawShowSubButtons === undefined ? true : Boolean(rawShowSubButtons);

	const availableNavbarEntries = useMemo(() => {
		const raw = bridge?.navbarItems ?? {};
		return Object.entries(raw).map(([id, meta]) => ({
			id,
			title: meta.title,
			icon: meta.icon || 'ti ti-apps',
		}));
	}, [bridge?.navbarItems]);

	const itemMetaMap = useMemo(() => {
		const map = new Map<string, { title: string; icon: string }>();
		for (const item of availableNavbarEntries) {
			map.set(item.id, { title: item.title, icon: item.icon });
		}
		return map;
	}, [availableNavbarEntries]);

	const activeMenu = useMemo(
		() => (Array.isArray(menu) ? menu : [...DEFAULT_MENU]),
		[menu],
	);

	const visibleEntries: NavbarEntry[] = useMemo(() => {
		let dividerCount = 0;
		return activeMenu.map((itemType, index) => {
			if (itemType === '-') {
				dividerCount += 1;
				return {
					id: `divider-${dividerCount}-${index}`,
					itemType: '-',
					title: pakkiI18n.ts.divider,
					icon: 'ti ti-separator-horizontal',
					isDivider: true,
				};
			}
			const meta = itemMetaMap.get(itemType);
			return {
				id: `item-${itemType}-${index}`,
				itemType,
				title: meta?.title ?? itemType,
				icon: meta?.icon ?? 'ti ti-apps',
				isDivider: false,
			};
		});
	}, [activeMenu, itemMetaMap]);

	const handleReorder = useCallback(
		(nextEntries: NavbarEntry[]) => {
			setMenu(nextEntries.map((entry) => entry.itemType));
		},
		[setMenu],
	);

	const handleRemoveAt = useCallback(
		(removeIndex: number) => {
			setMenu(activeMenu.filter((_, index) => index !== removeIndex));
		},
		[activeMenu, setMenu],
	);

	const handleAddDivider = useCallback(() => {
		setMenu([...activeMenu, '-']);
	}, [activeMenu, setMenu]);

	const handleToggleItem = useCallback(
		(itemId: string) => {
			if (activeMenu.includes(itemId)) {
				setMenu(activeMenu.filter((entry) => entry !== itemId));
			} else {
				setMenu([...activeMenu, itemId]);
			}
		},
		[activeMenu, setMenu],
	);

	const handleReset = useCallback(async () => {
		const confirmed = await pakkiConfirm({
			type: 'question',
			text: pakkiI18n.ts.resetAreYouSure,
		});
		if (confirmed.canceled) return;
		setMenu([...DEFAULT_MENU]);
		pakkiToast(pakkiI18n.ts.saved);
	}, [setMenu]);

	const displayItems: PakkiSelectItem<'sideFull' | 'sideIcon'>[] = [
		{ label: pakkiI18n.ts._menuDisplay.sideFull, value: 'sideFull' },
		{ label: pakkiI18n.ts._menuDisplay.sideIcon, value: 'sideIcon' },
	];

	const selectableItems = useMemo(() => {
		if (availableNavbarEntries.length > 0) {
			return availableNavbarEntries;
		}
		return activeMenu
			.filter((id) => id !== '-')
			.map((id) => ({ id, title: id, icon: 'ti ti-apps' }));
	}, [activeMenu, availableNavbarEntries]);

	return h(
		'div',
		{ className: styles.pageStack, 'data-pakki-page': 'navbar' },
		h(
			PakkiSearchMarker,
			{ keywords: ['navbar', 'menu', 'menuDisplay', 'sidebar'] },
			h(
				PakkiFormSection,
				{ label: pakkiI18n.ts.navbar },
				h(
					'div',
					{ className: styles.sectionContent },
					h(PakkiSelect<'sideFull' | 'sideIcon'>, {
						label: pakkiI18n.ts.display,
						value: menuDisplay,
						items: displayItems,
						onChange: (next) => {
							void setMenuDisplay(next);
						},
					}),
					h(
						PakkiSwitch,
						{
							checked: Boolean(showSubButtons),
							onChange: setShowSubButtons,
						},
						pakkiI18n.ts._settings.showNavbarSubButtons,
					),
				),
			),
		),
		h(
			PakkiFormSection,
			{ label: pakkiI18n.ts.navbar },
			h(
				'div',
				{ className: styles.sectionContent },
				h(
					'div',
					{ className: styles.rowActions },
					h(
						PakkiButton,
						{
							onClick: handleAddDivider,
						},
						h('i', { className: 'ti ti-minus', 'aria-hidden': 'true' }),
						' ',
						pakkiI18n.ts.divider,
					),
					h(
						PakkiButton,
						{
							onClick: () => {
								void handleReset();
							},
						},
						h('i', { className: 'ti ti-reload', 'aria-hidden': 'true' }),
						' ',
						pakkiI18n.ts.default,
					),
				),
				visibleEntries.length === 0
					? h(PakkiInfo, null, pakkiI18n.ts.none)
					: h(PakkiDraggableList<NavbarEntry>, {
							items: visibleEntries,
							direction: 'vertical',
							className: styles.navbarListStack,
							onChange: handleReorder,
							renderItem: (item, { index }) =>
								h(
									'div',
									{
										className: cx(
											styles.navbarRow,
											item.isDivider && styles.navbarRowDivider,
										),
										'data-pakki-navbar-item': item.itemType,
									},
									h(
										'div',
										{ className: styles.navbarRowMain },
										h('i', {
											className: cx('ti ti-grip-vertical', styles.navbarHandle),
											'aria-hidden': 'true',
										}),
										h('i', {
											className: item.icon,
											'aria-hidden': 'true',
										}),
										h('span', null, item.title),
									),
									h(
										PakkiButton,
										{
											danger: true,
											ariaLabel: `${pakkiI18n.ts.remove} ${item.title}`,
											onClick: () => handleRemoveAt(index),
										},
										h('i', { className: 'ti ti-x', 'aria-hidden': 'true' }),
									),
								),
						}),
			),
		),
		h(
			PakkiFormSection,
			{ label: pakkiI18n.ts.addItem },
			h(
				'div',
				{ className: styles.navbarAvailableGrid },
				selectableItems.map((item) => {
					const active = activeMenu.includes(item.id);
					return h(
						PakkiButton,
						{
							key: item.id,
							primary: active,
							onClick: () => handleToggleItem(item.id),
						},
						h('i', { className: item.icon, 'aria-hidden': 'true' }),
						' ',
						item.title,
					);
				}),
			),
		),
	);
}
