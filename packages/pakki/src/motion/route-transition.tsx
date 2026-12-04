/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { PakkiNavigationMode } from '@/core/types.js';
import styles from '@/motion/motion.module.scss';
import { Spring1D, SPRING_PRESETS, motionEnabled } from '@/motion/spring.js';

export type RouteTransitionDirection = PakkiNavigationMode | 'pop';

function RouteLoadingIndicator() {
	return (
		<div className={styles.routeProgressBar} aria-hidden="true">
			<div className={styles.routeProgressRunner} />
		</div>
	);
}

export function RouteTransitionStage({
	routeKey,
	direction,
	navSeq,
	children,
}: {
	routeKey: string;
	direction: RouteTransitionDirection;
	navSeq: number;
	children: ReactNode;
}) {
	const innerRef = useRef<HTMLDivElement | null>(null);
	const prevSeqRef = useRef(navSeq);
	const springRef = useRef<Spring1D | null>(null);

	useLayoutEffect(() => {
		if (prevSeqRef.current === navSeq) return;
		prevSeqRef.current = navSeq;
		const el = innerRef.current;
		const clearStyle = () => {
			if (!el) return;
			el.style.transform = '';
			el.style.opacity = '';
			el.style.willChange = '';
		};
		if (!el || !motionEnabled() || direction === 'replace') {
			springRef.current?.stop();
			clearStyle();
			return;
		}

		if (!springRef.current) springRef.current = new Spring1D(0);
		const spring = springRef.current;
		spring.stop();
		el.style.willChange = 'transform, opacity';

		if (direction === 'push') {
			spring.setImmediate(20);
			el.style.opacity = '0.72';
			el.style.transform = 'translate3d(20px, 0, 0)';
			spring.animateTo({
				to: 0,
				config: SPRING_PRESETS.page,
				onWrite: (x) => {
					const p = Math.max(0, Math.min(1, 1 - Math.abs(x) / 20));
					el.style.transform = x === 0 ? '' : `translate3d(${x.toFixed(2)}px, 0, 0)`;
					el.style.opacity = x === 0 ? '' : (0.72 + p * 0.28).toFixed(3);
				},
				onComplete: clearStyle,
			});
		} else if (direction === 'pop') {
			spring.setImmediate(-16);
			el.style.opacity = '0.78';
			el.style.transform = 'translate3d(-16px, 0, 0)';
			spring.animateTo({
				to: 0,
				config: SPRING_PRESETS.page,
				onWrite: (x) => {
					const p = Math.max(0, Math.min(1, 1 - Math.abs(x) / 16));
					el.style.transform = x === 0 ? '' : `translate3d(${x.toFixed(2)}px, 0, 0)`;
					el.style.opacity = x === 0 ? '' : (0.78 + p * 0.22).toFixed(3);
				},
				onComplete: clearStyle,
			});
		} else {
			spring.setImmediate(8);
			el.style.opacity = '0.84';
			el.style.transform = 'translate3d(0, 8px, 0)';
			spring.animateTo({
				to: 0,
				config: SPRING_PRESETS.pill,
				onWrite: (y) => {
					const p = Math.max(0, Math.min(1, 1 - Math.abs(y) / 8));
					el.style.transform = y === 0 ? '' : `translate3d(0, ${y.toFixed(2)}px, 0)`;
					el.style.opacity = y === 0 ? '' : (0.84 + p * 0.16).toFixed(3);
				},
				onComplete: clearStyle,
			});
		}

		return () => {
			spring.stop();
			clearStyle();
		};
	}, [direction, navSeq, routeKey]);

	return (
		<div className={styles.routeStage} data-pakki-route-key={routeKey}>
			<Suspense fallback={<RouteLoadingIndicator />}>
				<div ref={innerRef} className={styles.routeInner}>
					{children}
				</div>
			</Suspense>
		</div>
	);
}
