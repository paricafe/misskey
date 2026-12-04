/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motionEnabled } from '@/motion/spring.js';

export type PresenceStage = 'exited' | 'entering' | 'entered' | 'exiting';

export function usePresence(present: boolean, exitDurationMs = 200): {
	mounted: boolean;
	stage: PresenceStage;
} {
	const [rendered, setRendered] = useState(present);
	const [stage, setStage] = useState<PresenceStage>(present ? 'entered' : 'exited');
	const renderedRef = useRef(rendered);
	const mounted = present || rendered;
	renderedRef.current = mounted;

	useEffect(() => {
		if (present) {
			setRendered(true);
			if (!motionEnabled()) {
				setStage('entered');
				return;
			}
			setStage('entering');
			let raf2: number | null = null;
			const raf1 = window.requestAnimationFrame(() => {
				raf2 = window.requestAnimationFrame(() => {
					setStage('entered');
				});
			});
			return () => {
				window.cancelAnimationFrame(raf1);
				if (raf2 != null) window.cancelAnimationFrame(raf2);
			};
		}

		if (!renderedRef.current) {
			setStage('exited');
			return;
		}
		if (!motionEnabled() || exitDurationMs <= 0) {
			setStage('exited');
			setRendered(false);
			return;
		}
		setStage('exiting');
		const timer = window.setTimeout(() => {
			setStage('exited');
			setRendered(false);
		}, exitDurationMs);
		return () => window.clearTimeout(timer);
	}, [exitDurationMs, present]);

	return { mounted, stage: present && !rendered ? 'entering' : stage };
}

export function Presence({
	present,
	exitDurationMs = 200,
	children,
}: {
	present: boolean;
	exitDurationMs?: number;
	children: (stage: PresenceStage) => ReactNode;
}) {
	const { mounted, stage } = usePresence(present, exitDurationMs);
	if (!mounted) return null;
	return <>{children(stage)}</>;
}
