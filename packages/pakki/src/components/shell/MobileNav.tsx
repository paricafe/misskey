/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import extras from './shell-extras.module.scss';
import type { PakkiNativeRouteId } from '../../core/route-registry.js';
import type { PakkiNavItemSpec } from './nav-config.js';
import type { PointerEvent as ReactPointerEvent } from 'react';

export function MobileNav(props: {
	items: readonly PakkiNavItemSpec[];
	activeRouteId: PakkiNativeRouteId | null;
	onNavigate: (path: string) => void;
}) {
	const { state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const dockItems = props.items.filter((i) => i.inMobileDock).slice(0, 5);
	const dockRef = useRef<HTMLDivElement | null>(null);
	const tabRefs = useRef(new Map<string, HTMLButtonElement>());
	const scrubbingRef = useRef(false);
	const rafPendingRef = useRef(false);
	const [indicator, setIndicator] = useState({ left: 4, width: 0 });

	const activeItemId = dockItems.find((i) => i.id === props.activeRouteId)?.id
		?? (props.activeRouteId === 'page-view' || props.activeRouteId === 'page-editor' ? 'pages-list' : null);

	const measureIndicator = useCallback(() => {
		if (!activeItemId) {
			setIndicator({ left: 4, width: 0 });
			return;
		}
		const btn = tabRefs.current.get(activeItemId);
		if (!btn) {
			setIndicator({ left: 4, width: 0 });
			return;
		}
		setIndicator({ left: btn.offsetLeft, width: btn.offsetWidth });
	}, [activeItemId]);

	useLayoutEffect(() => {
		measureIndicator();
		const dock = dockRef.current;
		if (!dock || typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(measureIndicator);
		ro.observe(dock);
		return () => ro.disconnect();
	}, [measureIndicator, dockItems.length]);

	const handlePointerMove = (ev: ReactPointerEvent<HTMLDivElement>) => {
		if (!scrubbingRef.current || rafPendingRef.current || typeof window === 'undefined') return;
		const clientX = ev.clientX;
		const clientY = ev.clientY;
		rafPendingRef.current = true;
		window.requestAnimationFrame(() => {
			rafPendingRef.current = false;
			const targetBtn = window.document.elementFromPoint(clientX, clientY)?.closest<HTMLButtonElement>('[data-pakki-mobile-nav]');
			const path = targetBtn?.dataset.mobilePath;
			if (path) {
				props.onNavigate(path);
			}
		});
	};

	return (
		<div className={extras.mobileDockWrap} data-pakki-mobile-nav-wrap="true">
			<nav
				ref={dockRef}
				className={extras.mobilePillDock}
				aria-label="Mobile Navigation"
				onPointerDown={() => {
					scrubbingRef.current = true;
				}}
				onPointerMove={handlePointerMove}
				onPointerUp={() => {
					scrubbingRef.current = false;
				}}
				onPointerCancel={() => {
					scrubbingRef.current = false;
				}}
			>
				<div
					className={extras.mobilePillIndicator}
					aria-hidden="true"
					style={{
						width: `${indicator.width}px`,
						transform: `translate3d(${indicator.left}px, 0, 0)`,
						opacity: indicator.width > 0 ? 1 : 0,
					}}
				/>
				{dockItems.map((item) => {
					const active = activeItemId === item.id;
					return (
						<button
							key={item.id}
							ref={(el) => {
								if (el) tabRefs.current.set(item.id, el);
								else tabRefs.current.delete(item.id);
							}}
							type="button"
							data-pakki-mobile-nav={item.id}
							data-mobile-path={item.path}
							aria-label={t(item.labelKey)}
							aria-current={active ? 'page' : undefined}
							className={`${extras.mobileDockTab} ${active ? extras.mobileDockTabActive : ''}`}
							onClick={() => props.onNavigate(item.path)}
						>
							<i className={`ti ${item.icon}`} aria-hidden="true" />
						</button>
					);
				})}
			</nav>

			{sessionState.account ? (
				<button
					type="button"
					className={extras.mobileComposeFab}
					aria-label={t('composeBtn')}
					data-pakki-mobile-fab="true"
					onClick={() => overlay.openComposer()}
				>
					<i className="ti ti-pencil" aria-hidden="true" />
				</button>
			) : null}
		</div>
	);
}
