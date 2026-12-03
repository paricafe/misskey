/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
	usePakkiCopy,
	usePakkiOverlay,
	usePakkiPreferences,
	usePakkiRouter,
	usePakkiSession,
} from '../../core/context.js';
import shellStyles from '../../styles/pakki-shell.module.scss';
import { PRIMARY_NAV_ITEMS, SECONDARY_NAV_ITEMS } from './nav-config.js';
import extras from './shell-extras.module.scss';

type PaletteCommand = {
	id: string;
	label: string;
	icon: string;
	hint?: string;
	run: () => void;
};

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function CommandPalette() {
	const { store: router } = usePakkiRouter();
	const { state: sessionState } = usePakkiSession();
	const { store: prefsStore } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t, format } = usePakkiCopy();

	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState('');
	const [selectedIdx, setSelectedIdx] = useState(0);

	useEffect(() => {
		if (typeof window === 'undefined') return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
				ev.preventDefault();
				setOpen((prev) => {
					if (!prev) {
						setQuery('');
						setSelectedIdx(0);
					}
					return !prev;
				});
				return;
			}
			if (open && ev.key === 'Escape') {
				ev.preventDefault();
				setOpen(false);
				return;
			}
			if (open || isEditableElement(ev.target) || ev.metaKey || ev.ctrlKey || ev.altKey) return;

			if (ev.key === '/') {
				ev.preventDefault();
				const railInput = window.document.querySelector<HTMLInputElement>('[data-pakki-search-input="true"]');
				if (railInput && railInput.offsetParent !== null) {
					railInput.focus();
				} else {
					setQuery('');
					setSelectedIdx(0);
					setOpen(true);
				}
				return;
			}

			if (ev.key === 'n' && sessionState.account) {
				ev.preventDefault();
				overlay.openComposer();
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [open, overlay, sessionState.account]);

	const commands = useMemo<PaletteCommand[]>(() => {
		const list: PaletteCommand[] = [];
		const q = query.trim();

		if (q.startsWith('@') && q.length > 1) {
			const clean = q.slice(1);
			list.push({
				id: `jump-user:${clean}`,
				label: format('paletteOpenUser', { name: clean }),
				icon: 'ti-user',
				run: () => router.navigate(`/@${clean}`, 'push'),
			});
		}
		if (q.startsWith('#') && q.length > 1) {
			const clean = q.slice(1);
			list.push({
				id: `jump-tag:${clean}`,
				label: format('paletteOpenTag', { tag: clean }),
				icon: 'ti-hash',
				run: () => router.navigate(`/tags/${encodeURIComponent(clean)}`, 'push'),
			});
		}
		if (sessionState.account) {
			list.push({
				id: 'action-compose',
				label: t('paletteActionNewNote'),
				icon: 'ti-pencil',
				hint: 'n',
				run: () => overlay.openComposer(),
			});
		}
		list.push({
			id: 'action-theme',
			label: t('paletteActionToggleTheme'),
			icon: 'ti-moon',
			run: () => prefsStore.toggleDarkMode(),
		});

		for (const item of [...PRIMARY_NAV_ITEMS, ...SECONDARY_NAV_ITEMS]) {
			if (item.requiresAuth && !sessionState.account) continue;
			list.push({
				id: `route:${item.id}`,
				label: t(item.labelKey),
				icon: item.icon,
				hint: item.path,
				run: () => router.navigate(item.path, 'peer'),
			});
		}

		if (!q) return list;
		const needle = q.toLowerCase();
		return list.filter((cmd) => (
			cmd.id.startsWith('jump-')
			|| cmd.label.toLowerCase().includes(needle)
			|| (cmd.hint?.toLowerCase().includes(needle) ?? false)
		));
	}, [format, overlay, prefsStore, query, router, sessionState.account, t]);

	if (!open || typeof window === 'undefined' || !window.document.body) {
		return null;
	}

	const execute = (cmd: PaletteCommand | undefined) => {
		if (!cmd) return;
		setOpen(false);
		cmd.run();
	};

	return createPortal(
		<div
			className={shellStyles.portalBackdrop}
			data-pakki-command-palette="true"
			role="presentation"
			onClick={(ev) => {
				if (ev.target === ev.currentTarget) setOpen(false);
			}}
		>
			<div className={extras.paletteCard} role="dialog" aria-modal="true" aria-label={t('paletteTitle')}>
				<input
					type="search"
					autoFocus
					className={extras.paletteInput}
					placeholder={t('palettePlaceholder')}
					value={query}
					data-pakki-palette-input="true"
					onChange={(ev) => {
						setQuery(ev.target.value);
						setSelectedIdx(0);
					}}
					onKeyDown={(ev) => {
						if (ev.key === 'ArrowDown') {
							ev.preventDefault();
							setSelectedIdx((i) => Math.min(Math.max(0, commands.length - 1), i + 1));
						} else if (ev.key === 'ArrowUp') {
							ev.preventDefault();
							setSelectedIdx((i) => Math.max(0, i - 1));
						} else if (ev.key === 'Enter') {
							ev.preventDefault();
							execute(commands[selectedIdx]);
						}
					}}
				/>

				<div className={extras.paletteList}>
					{commands.length === 0 ? (
						<span className={shellStyles.brandSub}>{t('paletteNoMatch')}</span>
					) : (
						commands.map((cmd, idx) => (
							<button
								key={cmd.id}
								type="button"
								className={`${extras.paletteRow} ${idx === selectedIdx ? extras.paletteRowSelected : ''}`}
								data-pakki-palette-item={cmd.id}
								onClick={() => execute(cmd)}
							>
								<span className={extras.paletteRowMain}>
									<i className={`ti ${cmd.icon}`} aria-hidden="true" />
									<span>{cmd.label}</span>
								</span>
								{cmd.hint ? <span className={extras.kbdHint}>{cmd.hint}</span> : null}
							</button>
						))
					)}
				</div>
			</div>
		</div>,
		window.document.body,
	);
}
