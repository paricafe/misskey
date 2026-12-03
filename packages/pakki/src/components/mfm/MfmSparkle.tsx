/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { shouldAnimatePakki } from '../../core/motion.js';
import styles from './mfm.module.scss';
import type { ReactNode } from 'react';

type SparkleParticle = {
	id: number;
	x: number;
	y: number;
	size: number;
	dur: number;
	color: string;
};

const SPARKLE_COLORS = ['#FF1493', '#00FFFF', '#FFE202', '#FFE202', '#FFE202'] as const;
const SPARKLE_PATH = 'M29.427,2.011C29.721,0.83 30.782,0 32,0C33.218,0 34.279,0.83 34.573,2.011L39.455,21.646C39.629,22.347 39.991,22.987 40.502,23.498C41.013,24.009 41.653,24.371 42.354,24.545L61.989,29.427C63.17,29.721 64,30.782 64,32C64,33.218 63.17,34.279 61.989,34.573L42.354,39.455C41.653,39.629 41.013,39.991 40.502,40.502C39.991,41.013 39.629,41.653 39.455,42.354L34.573,61.989C34.279,63.17 33.218,64 32,64C30.782,64 29.721,63.17 29.427,61.989L24.545,42.354C24.371,41.653 24.009,41.013 23.498,40.502C22.987,39.991 22.347,39.629 21.646,39.455L2.011,34.573C0.83,34.279 0,33.218 0,32C0,30.782 0.83,29.721 2.011,29.427L21.646,24.545C22.347,24.371 22.987,24.009 23.498,23.498C24.009,22.987 24.371,22.347 24.545,21.646L29.427,2.011Z';

export function MfmSparkle(props: { children: ReactNode }) {
	const slotRef = useRef<HTMLSpanElement | null>(null);
	const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });
	const [particles, setParticles] = useState<SparkleParticle[]>([]);
	const nextIdRef = useRef(1);
	const sizeRef = useRef({ width: 0, height: 0 });
	const timersRef = useRef(new Set<number>());
	const animationsRef = useRef(new Set<Animation>());
	const animatedElsRef = useRef(new WeakSet<SVGPathElement>());
	const runningRef = useRef(false);

	const stopLoop = useCallback(() => {
		runningRef.current = false;
		if (typeof window !== 'undefined') {
			for (const timer of timersRef.current) {
				window.clearTimeout(timer);
			}
		}
		timersRef.current.clear();
		for (const animation of animationsRef.current) {
			animation.cancel();
		}
		animationsRef.current.clear();
		setParticles([]);
	}, []);

	useEffect(() => {
		const host = slotRef.current;
		if (!host || typeof window === 'undefined' || !shouldAnimatePakki()) return;

		let isVisible = false;

		const scheduleNext = () => {
			if (!runningRef.current) return;
			const sizeFactor = Math.random();
			const particle: SparkleParticle = {
				id: nextIdRef.current++,
				x: Math.random() * Math.max(0, sizeRef.current.width - 64),
				y: Math.random() * Math.max(0, sizeRef.current.height - 64),
				size: 0.2 + (sizeFactor / 10) * 3,
				dur: 1000 + sizeFactor * 1000,
				color: SPARKLE_COLORS[Math.floor(Math.random() * SPARKLE_COLORS.length)],
			};
			setParticles((prev) => [...prev.slice(-14), particle]);
			const timer = window.setTimeout(() => {
				timersRef.current.delete(timer);
				scheduleNext();
			}, 500 + Math.random() * 500);
			timersRef.current.add(timer);
		};

		const syncVisibility = () => {
			const shouldRun = isVisible && window.document.visibilityState === 'visible' && shouldAnimatePakki();
			if (shouldRun && !runningRef.current) {
				runningRef.current = true;
				scheduleNext();
			} else if (!shouldRun && runningRef.current) {
				stopLoop();
			}
		};

		const ro = new ResizeObserver(() => {
			if (!slotRef.current) return;
			const next = {
				width: slotRef.current.offsetWidth + 64,
				height: slotRef.current.offsetHeight + 64,
			};
			sizeRef.current = next;
			setBoxSize(next);
		});
		const io = new IntersectionObserver((entries) => {
			isVisible = entries.some((entry) => entry.isIntersecting);
			syncVisibility();
		});

		ro.observe(host);
		io.observe(host);
		window.document.addEventListener('visibilitychange', syncVisibility);

		return () => {
			stopLoop();
			ro.disconnect();
			io.disconnect();
			window.document.removeEventListener('visibilitychange', syncVisibility);
		};
	}, [stopLoop]);

	const bindParticleRef = useCallback((el: SVGPathElement | null, particle: SparkleParticle) => {
		if (!el || animatedElsRef.current.has(el) || typeof el.animate !== 'function') return;
		animatedElsRef.current.add(el);
		const animation = el.animate({
			rotate: ['0deg', '360deg'],
			scale: ['0', particle.size.toString(), '0'],
		}, {
			duration: particle.dur,
			easing: 'linear',
		});
		animationsRef.current.add(animation);
		const finish = () => {
			if (!animationsRef.current.delete(animation)) return;
			setParticles((prev) => prev.filter((item) => item.id !== particle.id));
		};
		void animation.finished.then(finish, finish);
	}, []);

	return (
		<span className={styles.sparkleRoot}>
			<span ref={slotRef} className={styles.fnInlineBlock}>{props.children}</span>
			{particles.map((particle) => (
				<svg
					key={particle.id}
					width={boxSize.width}
					height={boxSize.height}
					viewBox={`0 0 ${Math.max(1, boxSize.width)} ${Math.max(1, boxSize.height)}`}
					xmlns="http://www.w3.org/2000/svg"
					aria-hidden="true"
					style={{ position: 'absolute', top: '-32px', left: '-32px', pointerEvents: 'none' }}
				>
					<path
						ref={(node) => bindParticleRef(node, particle)}
						style={{ translate: `${particle.x}px ${particle.y}px` }}
						className={styles.sparkleParticle}
						fill={particle.color}
						d={SPARKLE_PATH}
					/>
				</svg>
			))}
		</span>
	);
}
