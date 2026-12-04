/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { DropAndFusionGame } from 'misskey-bubble-game';

const LEVEL_COLORS = [
	'#f43f5e',
	'#fb923c',
	'#facc15',
	'#84cc16',
	'#22c55e',
	'#06b6d4',
	'#3b82f6',
	'#6366f1',
	'#a855f7',
	'#ec4899',
	'#f97316',
];

const LEVEL_LABELS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '★'];

type BodyLike = {
	label?: string;
	isStatic?: boolean;
	angle?: number;
	circleRadius?: number;
	position: { x: number; y: number };
	vertices?: Array<{ x: number; y: number }>;
};

export function renderBubbleWorld(
	ctx: CanvasRenderingContext2D,
	game: DropAndFusionGame,
	isGameOver: boolean,
	pointerX: number,
	width: number,
	height: number,
): void {
	ctx.clearRect(0, 0, width, height);

	ctx.fillStyle = '#181c24';
	ctx.fillRect(0, 0, width, height);

	const deadY = Math.round(height * 0.16);
	ctx.save();
	ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
	ctx.setLineDash([6, 6]);
	ctx.lineWidth = 1.5;
	ctx.beginPath();
	ctx.moveTo(16, deadY);
	ctx.lineTo(width - 16, deadY);
	ctx.stroke();
	ctx.restore();

	if (!isGameOver) {
		ctx.save();
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
		ctx.setLineDash([4, 4]);
		ctx.beginPath();
		ctx.moveTo(pointerX, 32);
		ctx.lineTo(pointerX, height - 20);
		ctx.stroke();
		ctx.restore();
	}

	const world = (game as unknown as { engine?: { world?: { bodies?: BodyLike[] } } }).engine?.world;
	const bodies = world?.bodies ?? [];

	for (const body of bodies) {
		if (body.isStatic) {
			if (body.vertices && body.vertices.length >= 3) {
				ctx.fillStyle = '#2d3442';
				ctx.beginPath();
				ctx.moveTo(body.vertices[0].x, body.vertices[0].y);
				for (let i = 1; i < body.vertices.length; i += 1) {
					ctx.lineTo(body.vertices[i].x, body.vertices[i].y);
				}
				ctx.closePath();
				ctx.fill();
			}
			continue;
		}

		const lvlMatch = body.label?.match(/(\d+)/);
		const lvl = lvlMatch ? Number.parseInt(lvlMatch[1], 10) : 0;
		const color = LEVEL_COLORS[lvl % LEVEL_COLORS.length];
		const radius = body.circleRadius ?? 18;

		ctx.save();
		ctx.translate(body.position.x, body.position.y);
		ctx.rotate(body.angle ?? 0);

		const grad = ctx.createRadialGradient(-radius * 0.3, -radius * 0.3, radius * 0.1, 0, 0, radius);
		grad.addColorStop(0, '#ffffff');
		grad.addColorStop(0.28, color);
		grad.addColorStop(1, color);

		ctx.fillStyle = grad;
		ctx.beginPath();
		ctx.arc(0, 0, radius, 0, Math.PI * 2);
		ctx.fill();

		ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
		ctx.lineWidth = 2;
		ctx.stroke();

		ctx.fillStyle = '#111827';
		ctx.font = `bold ${Math.max(11, Math.round(radius * 0.65))}px sans-serif`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(LEVEL_LABELS[lvl % LEVEL_LABELS.length], 0, 1);

		ctx.restore();
	}
}
