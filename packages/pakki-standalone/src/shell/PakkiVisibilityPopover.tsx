/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import type { PakkiNoteVisibility } from '@/core/types.js';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { cx } from '@/shell/h.js';
import composerStyles from '@/shell/pakki-composer.module.scss';
import { getLastInputModality } from '@/ui/focus-trap.js';
import { Icon } from '@/ui/index.js';

export type PakkiVisibilityPopoverProps = {
	open: boolean;
	anchorEl: HTMLElement | null;
	visibility: PakkiNoteVisibility;
	localOnly: boolean;
	disablePublic?: boolean;
	lockSpecified?: boolean;
	onSelectVisibility: (next: PakkiNoteVisibility) => void;
	onToggleLocalOnly: () => void;
	onClose: () => void;
};

type VisibilityOption = {
	value: PakkiNoteVisibility;
	icon: string;
	title: string;
	description: string;
	disabled: boolean;
};

export const PakkiVisibilityPopover = memo<PakkiVisibilityPopoverProps>(({
	open,
	anchorEl,
	visibility,
	localOnly,
	disablePublic = false,
	lockSpecified = false,
	onSelectVisibility,
	onToggleLocalOnly,
	onClose,
}) => {
	const popoverRef = useRef<HTMLDivElement | null>(null);
	const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const prevOpenRef = useRef(false);
	const zIndexRef = useRef(1_000_000);
	if (open && !prevOpenRef.current) {
		zIndexRef.current = claimZIndex('popover', anchorEl);
	}
	prevOpenRef.current = open;
	const zIndex = zIndexRef.current;

	const [coords, setCoords] = useState({ left: 8, top: 8, width: 312, maxHeight: 380, origin: 'top left' });

	const options = useMemo<VisibilityOption[]>(() => [
		{
			value: 'public',
			icon: 'world',
			title: i18n.ts._visibility.public,
			description: i18n.ts._visibility.publicDescription,
			disabled: Boolean(disablePublic || lockSpecified),
		},
		{
			value: 'home',
			icon: 'home',
			title: i18n.ts._visibility.home,
			description: i18n.ts._visibility.homeDescription,
			disabled: Boolean(lockSpecified),
		},
		{
			value: 'followers',
			icon: 'lock',
			title: i18n.ts._visibility.followers,
			description: i18n.ts._visibility.followersDescription,
			disabled: Boolean(lockSpecified),
		},
		{
			value: 'specified',
			icon: 'mail',
			title: i18n.ts._visibility.specified,
			description: i18n.ts._visibility.specifiedDescription,
			disabled: false,
		},
	], [
		disablePublic,
		lockSpecified,
		i18n.ts._visibility.public,
		i18n.ts._visibility.home,
		i18n.ts._visibility.followers,
		i18n.ts._visibility.specified,
	]);

	const localOnlyDisabled = visibility === 'specified';
	const effectiveLocalOnly = localOnlyDisabled ? false : localOnly;

	const closeAndRestoreFocus = useCallback(() => {
		onCloseRef.current();
		if (getLastInputModality() === 'keyboard' && anchorEl && anchorEl.isConnected) {
			anchorEl.focus();
		}
	}, [anchorEl]);

	const reposition = useCallback(() => {
		if (!anchorEl || !anchorEl.isConnected) return;
		const r = anchorEl.getBoundingClientRect();
		const bounds = measureSafeContentBounds(anchorEl, 8);
		const availW = Math.max(200, bounds.right - bounds.left);
		const width = Math.min(312, availW);
		const availH = Math.max(160, bounds.bottom - bounds.top);
		const measuredH = popoverRef.current?.offsetHeight;
		const estH = Math.min(availH, measuredH && measuredH > 0 ? measuredH : 332);
		const spaceBelow = bounds.bottom - r.bottom;
		const spaceAbove = r.top - bounds.top;
		const flipUp = spaceBelow < estH + 8 && spaceAbove > spaceBelow;
		const rawTop = flipUp ? r.top - estH - 6 : r.bottom + 6;
		const top = Math.max(bounds.top, Math.min(bounds.bottom - estH, rawTop));
		const left = Math.max(bounds.left, Math.min(r.left, bounds.right - width));
		const alignRight = left + width <= r.right + 4 && left < r.left;
		setCoords({
			left,
			top,
			width,
			maxHeight: availH,
			origin: `${flipUp ? 'bottom' : 'top'} ${alignRight ? 'right' : 'left'}`,
		});
	}, [anchorEl]);

	useLayoutEffect(() => {
		if (!open) return;
		reposition();
		return registerDismissableLayer(zIndex, closeAndRestoreFocus);
	}, [closeAndRestoreFocus, open, reposition, zIndex]);

	useEffect(() => {
		if (!open) return;
		const raf = window.requestAnimationFrame(() => {
			reposition();
			if (getLastInputModality() === 'keyboard') {
				const selectedIdx = options.findIndex((o) => o.value === visibility && !o.disabled);
				const firstEnabledIdx = options.findIndex((o) => !o.disabled);
				const targetIdx = selectedIdx >= 0 ? selectedIdx : firstEnabledIdx;
				if (targetIdx >= 0) {
					itemRefs.current[targetIdx]?.focus();
				} else {
					popoverRef.current?.focus({ preventScroll: true });
				}
			}
		});
		const onOutsideDown = (ev: PointerEvent) => {
			const target = ev.target as Node | null;
			if (popoverRef.current?.contains(target) || anchorEl?.contains(target)) return;
			onCloseRef.current();
		};
		window.document.addEventListener('pointerdown', onOutsideDown, true);
		window.addEventListener('resize', reposition);
		window.addEventListener('scroll', reposition, true);
		return () => {
			window.cancelAnimationFrame(raf);
			window.document.removeEventListener('pointerdown', onOutsideDown, true);
			window.removeEventListener('resize', reposition);
			window.removeEventListener('scroll', reposition, true);
		};
	}, [anchorEl, open, options, reposition, visibility]);

	const moveFocus = (target: 1 | -1 | 'first' | 'last') => {
		const enabled = itemRefs.current.filter((btn): btn is HTMLButtonElement => Boolean(btn && !btn.disabled));
		if (enabled.length === 0) return;
		if (target === 'first') {
			enabled[0].focus();
			return;
		}
		if (target === 'last') {
			enabled[enabled.length - 1].focus();
			return;
		}
		const cur = window.document.activeElement;
		const idx = enabled.findIndex((btn) => btn === cur);
		const nextIdx = idx === -1
			? (target === 1 ? 0 : enabled.length - 1)
			: (idx + target + enabled.length) % enabled.length;
		enabled[nextIdx].focus();
	};

	const handleKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
		if (ev.key === 'ArrowDown') {
			ev.preventDefault();
			moveFocus(1);
		} else if (ev.key === 'ArrowUp') {
			ev.preventDefault();
			moveFocus(-1);
		} else if (ev.key === 'Home') {
			ev.preventDefault();
			moveFocus('first');
		} else if (ev.key === 'End') {
			ev.preventDefault();
			moveFocus('last');
		} else if (ev.key === 'Tab') {
			ev.preventDefault();
			closeAndRestoreFocus();
		}
	};

	if (typeof window === 'undefined') return null;

	return (
		<Presence present={open} exitDurationMs={160}>
			{(stage) => createPortal(
				<div
					ref={popoverRef}
					role="menu"
					aria-label={i18n.ts.visibility}
					tabIndex={-1}
					data-pakki-layer-z={zIndex}
					data-pakki-visibility-popover="true"
					className={cx(composerStyles.visPopover, stage === 'entered' && composerStyles.visPopoverEntered)}
					style={{
						left: `${coords.left}px`,
						top: `${coords.top}px`,
						width: `${coords.width}px`,
						maxHeight: `${coords.maxHeight}px`,
						zIndex,
						['--pakki-origin' as string]: coords.origin,
					}}
					onKeyDown={handleKeyDown}
				>
					<div className={composerStyles.visPopoverHeader}>{i18n.ts.visibility}</div>
					<div className={composerStyles.visPopoverList}>
						{options.map((opt, idx) => {
							const isSelected = visibility === opt.value;
							return (
								<button
									key={opt.value}
									ref={(el) => { itemRefs.current[idx] = el; }}
									type="button"
									role="menuitemradio"
									aria-checked={isSelected}
									disabled={opt.disabled}
									data-pakki-visibility-option={opt.value}
									className={cx(
										composerStyles.visPopoverOption,
										isSelected && composerStyles.visPopoverOptionActive,
									)}
									onClick={() => {
										if (opt.disabled) return;
										onSelectVisibility(opt.value);
										closeAndRestoreFocus();
									}}
								>
									<span className={composerStyles.visOptionIcon}>
										<Icon name={opt.icon} size={17} />
									</span>
									<span className={composerStyles.visOptionCopy}>
										<span className={composerStyles.visOptionTitle}>{opt.title}</span>
										<span className={composerStyles.visOptionDesc}>{opt.description}</span>
									</span>
									<span className={composerStyles.visOptionCheck} aria-hidden="true">
										{isSelected && <Icon name="check" size={16} />}
									</span>
								</button>
							);
						})}
					</div>

					<div className={composerStyles.visPopoverDivider} role="separator" />

					<button
						ref={(el) => { itemRefs.current[options.length] = el; }}
						type="button"
						role="menuitemcheckbox"
						aria-checked={effectiveLocalOnly}
						disabled={localOnlyDisabled}
						data-pakki-local-only-toggle="true"
						className={cx(
							composerStyles.visPopoverOption,
							composerStyles.visLocalOnlyRow,
							effectiveLocalOnly && composerStyles.visPopoverOptionActive,
						)}
						onClick={() => {
							if (localOnlyDisabled) return;
							onToggleLocalOnly();
						}}
					>
						<span className={composerStyles.visOptionIcon}>
							<Icon name={effectiveLocalOnly ? 'rocket-off' : 'rocket'} size={17} />
						</span>
						<span className={composerStyles.visOptionCopy}>
							<span className={composerStyles.visOptionTitle}>{i18n.ts._visibility.disableFederation}</span>
							<span className={composerStyles.visOptionDesc}>{i18n.ts._visibility.disableFederationDescription}</span>
						</span>
						<span
							aria-hidden="true"
							className={cx(
								composerStyles.visSwitchTrack,
								effectiveLocalOnly && composerStyles.visSwitchTrackOn,
							)}
						>
							<span className={composerStyles.visSwitchThumb} />
						</span>
					</button>
				</div>,
				window.document.body,
			)}
		</Presence>
	);
});
