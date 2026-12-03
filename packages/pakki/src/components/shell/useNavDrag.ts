/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

const LONG_PRESS_MS = 280;

export function useNavDrag<T extends string>(opts: {
	orderedIds: readonly T[];
	onReorder: (nextIds: T[]) => void;
}) {
	const [draggingId, setDraggingId] = useState<T | null>(null);
	const pressTimerRef = useRef<number | null>(null);
	const activeDragRef = useRef<{ id: T; pointerId: number } | null>(null);
	const suppressClickRef = useRef(false);
	const startPointRef = useRef<{ x: number; y: number } | null>(null);
	const latestIdsRef = useRef(opts.orderedIds);
	latestIdsRef.current = opts.orderedIds;

	const clearTimer = useCallback(() => {
		if (pressTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(pressTimerRef.current);
			pressTimerRef.current = null;
		}
	}, []);

	useEffect(() => clearTimer, [clearTimer]);

	const onPointerDown = (id: T, ev: ReactPointerEvent<HTMLElement>) => {
		if (ev.button !== 0 || typeof window === 'undefined') return;
		clearTimer();
		suppressClickRef.current = false;
		startPointRef.current = { x: ev.clientX, y: ev.clientY };
		const pointerId = ev.pointerId;
		pressTimerRef.current = window.setTimeout(() => {
			pressTimerRef.current = null;
			activeDragRef.current = { id, pointerId };
			suppressClickRef.current = true;
			setDraggingId(id);
		}, LONG_PRESS_MS);
	};

	const onPointerMove = (ev: ReactPointerEvent<HTMLElement>) => {
		const active = activeDragRef.current;
		if (!active) {
			if (startPointRef.current && pressTimerRef.current != null) {
				const dist = Math.hypot(ev.clientX - startPointRef.current.x, ev.clientY - startPointRef.current.y);
				if (dist > 8) clearTimer();
			}
			return;
		}
		if (ev.pointerId !== active.pointerId || typeof window === 'undefined') return;
		const hit = window.document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-nav-drag-id]');
		const targetId = hit?.dataset.navDragId as T | undefined;
		if (!targetId || targetId === active.id) return;

		const list = [...latestIdsRef.current];
		const fromIdx = list.indexOf(active.id);
		const toIdx = list.indexOf(targetId);
		if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

		const [moved] = list.splice(fromIdx, 1);
		list.splice(toIdx, 0, moved);
		opts.onReorder(list);
	};

	const finishDrag = useCallback(() => {
		clearTimer();
		startPointRef.current = null;
		activeDragRef.current = null;
		setDraggingId(null);
	}, [clearTimer]);

	const consumeClickSuppression = useCallback((): boolean => {
		if (!suppressClickRef.current) return false;
		suppressClickRef.current = false;
		return true;
	}, []);

	return {
		draggingId,
		onPointerDown,
		onPointerMove,
		onPointerUp: finishDrag,
		onPointerCancel: finishDrag,
		consumeClickSuppression,
	};
}
