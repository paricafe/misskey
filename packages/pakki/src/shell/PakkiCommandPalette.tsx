/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiCommandItem, PakkiSnapshot } from '@/core/types.js';
import { claimZIndex, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { cx } from '@/shell/h.js';
import { filterCommandItems, resolveSearchTarget } from '@/shell/layout-rules.js';
import componentStyles from '@/shell/pakki-components.module.scss';
import styles from '@/shell/pakki-discovery.module.scss';
import { Icon, useDialogFocusTrap } from '@/ui/index.js';

type PakkiCommandPaletteProps = {
	isOpen: boolean;
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	wideOverride: boolean;
	onToggleWide: () => void;
	onDismiss: () => void;
};

export const PakkiCommandPalette = memo<PakkiCommandPaletteProps>(({
	isOpen,
	snapshot,
	actions,
	wideOverride,
	onToggleWide,
	onDismiss,
}) => {
	const [query, setQuery] = useState('');
	const [activeIndex, setActiveIndex] = useState(0);
	const panelRef = useRef<HTMLDivElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);
	const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
	const activeZ = useMemo(() => (isOpen ? claimZIndex('dialog') : 0), [isOpen]);
	const zRef = useRef(activeZ);
	if (activeZ > 0) zRef.current = activeZ;
	const zIndex = isOpen ? activeZ : zRef.current;

	useEffect(() => {
		if (!isOpen) return;
		return registerDismissableLayer(zIndex, onDismiss);
	}, [isOpen, onDismiss, zIndex]);

	useDialogFocusTrap({
		active: isOpen,
		containerRef: panelRef,
		zIndex,
		initialFocusRef: inputRef,
	});

	useEffect(() => {
		if (!isOpen) {
			setQuery('');
			setActiveIndex(0);
		}
	}, [isOpen]);

	const baseItems = useMemo<PakkiCommandItem[]>(() => {
		const navItems = [...snapshot.navPrimary, ...snapshot.navSecondary]
			.flatMap((item): PakkiCommandItem[] => {
				if (!item.to) return [];
				const to = item.to;
				return [{
					id: `nav-${item.id}`,
					label: item.label,
					subtitle: to,
					icon: item.icon,
					keywords: [item.id, to, item.label],
					group: 'navigation',
					run: () => actions.navigate(to),
				}];
			});

		const actionItems: PakkiCommandItem[] = [
			...(snapshot.user ? [{
				id: 'act-note',
				label: i18n.ts.note,
				icon: 'ti ti-feather',
				keywords: ['compose', 'post', 'note'],
				group: 'action' as const,
				run: () => void actions.openCompose(),
			}] : []),
			{
				id: 'act-theme',
				label: `${i18n.ts._pakki.toggleTheme} (${snapshot.darkMode ? i18n.ts.light : i18n.ts.dark})`,
				icon: snapshot.darkMode ? 'ti ti-sun' : 'ti ti-moon',
				keywords: ['theme', 'dark', 'light', 'color'],
				group: 'action',
				run: () => void actions.toggleDarkMode(),
			},
			{
				id: 'act-wide',
				label: `${i18n.ts._pakki.wideView} (${wideOverride ? 'ON' : 'OFF'})`,
				icon: 'ti ti-arrows-horizontal',
				keywords: ['wide', 'layout', 'width'],
				group: 'action',
				run: onToggleWide,
			},
			{
				id: 'ui-default',
				label: `${i18n.ts.switchUi}: ${i18n.ts.default}`,
				icon: 'ti ti-devices',
				keywords: ['ui', 'default', 'universal'],
				group: 'ui',
				run: () => actions.switchUi('default'),
			},
			{
				id: 'ui-deck',
				label: `${i18n.ts.switchUi}: ${i18n.ts.deck}`,
				icon: 'ti ti-columns',
				keywords: ['ui', 'deck'],
				group: 'ui',
				run: () => actions.switchUi('deck'),
			},
			{
				id: 'ui-pakki-standalone',
				label: `${i18n.ts.switchUi}: ${i18n.ts.pakkiStandalone}`,
				icon: 'ti ti-sparkles',
				keywords: ['ui', 'pakki', 'standalone', 'react'],
				group: 'ui',
				run: () => actions.switchUi('pakki-standalone'),
			},
		];

		return [...actionItems, ...navItems];
	}, [actions, onToggleWide, snapshot.darkMode, snapshot.navPrimary, snapshot.navSecondary, snapshot.user, wideOverride]);

	const results = useMemo(() => {
		const filtered = filterCommandItems(baseItems, query);
		const trimmed = query.trim();
		if (trimmed.length === 0) return filtered;
		const resolved = resolveSearchTarget(trimmed);
		return [
			...filtered,
			{
				id: 'search-query',
				label: `${i18n.ts.search}: ${trimmed}`,
				icon: 'ti ti-search',
				keywords: [trimmed],
				group: 'action' as const,
				run: () => actions.navigate(resolved.path),
			},
		];
	}, [actions, baseItems, query]);

	useEffect(() => {
		setActiveIndex(0);
	}, [results.length]);

	useEffect(() => {
		if (!isOpen) return;
		const activeBtn = itemRefs.current[activeIndex];
		if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
			activeBtn.scrollIntoView({ block: 'nearest' });
		}
	}, [activeIndex, isOpen]);

	const runItem = (item: PakkiCommandItem) => {
		if (!isOpen) return;
		onDismiss();
		item.run();
	};

	const renderPalette = (entered: boolean) => (
		<div
			className={cx(styles.paletteBackdrop, entered && styles.paletteBackdropEntered)}
			data-pakki-layer-z={zIndex}
			style={{ zIndex, pointerEvents: isOpen ? undefined : 'none' }}
			role="presentation"
			onMouseDown={(ev) => {
				if (ev.target === ev.currentTarget) onDismiss();
			}}
		>
			<div
				ref={panelRef}
				tabIndex={-1}
				className={cx(styles.palettePanel, entered && styles.palettePanelEntered)}
				role="dialog"
				aria-modal={true}
				aria-label={i18n.ts._pakki.quickJump}
			>
				<div className={styles.paletteInputRow}>
					<Icon name="terminal-2" />
					<input
						ref={inputRef}
						type="text"
						value={query}
						className={styles.paletteInput}
						placeholder={i18n.ts._pakki.commandPalettePlaceholder}
						aria-label={i18n.ts._pakki.commandPalettePlaceholder}
						onChange={(ev) => setQuery(ev.target.value)}
						onKeyDown={(ev) => {
							if (ev.key === 'ArrowDown') {
								ev.preventDefault();
								setActiveIndex((idx) => results.length === 0 ? 0 : (idx + 1) % results.length);
							} else if (ev.key === 'ArrowUp') {
								ev.preventDefault();
								setActiveIndex((idx) => results.length === 0 ? 0 : (idx - 1 + results.length) % results.length);
							} else if (ev.key === 'Enter') {
								const item = results.at(activeIndex);
								if (item) {
									ev.preventDefault();
									runItem(item);
								}
							}
						}}
					/>
					<button
						type="button"
						className={componentStyles.iconBtn}
						aria-label={i18n.ts.close}
						onClick={onDismiss}
					>
						<Icon name="x" />
					</button>
				</div>

				<div className={styles.paletteList} role="listbox">
					{results.length === 0
						? <div className={styles.paletteEmpty}>{i18n.ts._pakki.noResults}</div>
						: results.map((item, idx) => (
							<button
								key={item.id}
								ref={(node) => { itemRefs.current[idx] = node; }}
								type="button"
								role="option"
								aria-selected={idx === activeIndex}
								className={cx(styles.paletteItem, idx === activeIndex && styles.paletteItemActive)}
								onMouseEnter={() => setActiveIndex(idx)}
								onClick={() => runItem(item)}
							>
								<Icon name={item.icon} />
								<span>{item.label}</span>
								{item.subtitle && (
									<span className={styles.kbdHint} style={{ marginLeft: 'auto' }}>
										{item.subtitle}
									</span>
								)}
							</button>
						))}
				</div>
			</div>
		</div>
	);

	return (
		<Presence present={isOpen} exitDurationMs={160}>
			{(stage) => renderPalette(stage === 'entered')}
		</Presence>
	);
});
