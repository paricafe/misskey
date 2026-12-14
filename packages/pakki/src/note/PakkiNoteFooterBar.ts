/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Component, createRef } from 'react';
import { PAKKI_EASING, shouldAnimatePakki } from '../core/pakki-motion.js';
import { h } from '../shell/h.js';
import styles from './pakki-note.module.scss';
import type { ReactNode } from 'react';

type Props = {
	noteId: string;
	animate: boolean;
	merged: boolean;
	children?: ReactNode;
};

const ease = PAKKI_EASING.move;
const pose = (dx: number, scale: number) => `translateX(${dx}px) scale(${scale})`;

function measure(bar: HTMLElement) {
	const left = bar.getBoundingClientRect().left;
	const buttons = new Map<HTMLButtonElement, number>();
	const reactions = new Map<HTMLButtonElement, number>();
	for (const button of bar.querySelectorAll<HTMLButtonElement>(':scope > button')) {
		const rect = button.getBoundingClientRect();
		const isReaction = button.dataset.pakkiReactButton || button.dataset.pakkiReactionPickerButton;
		(isReaction ? reactions : buttons).set(button, rect.left - left + rect.width / 2);
	}
	const row = bar.previousElementSibling;
	const viewer = row instanceof HTMLElement && row.hasAttribute('data-pakki-reactions') ? row : null;
	return {
		left, buttons, reactions, viewer,
		height: viewer?.offsetHeight ?? 0,
		marginTop: viewer ? window.getComputedStyle(viewer).marginTop : '0px',
	};
}

function sample(el: HTMLElement, left: number) {
	const rect = el.getBoundingClientRect();
	return {
		x: rect.left - left + rect.width / 2,
		opacity: Number(window.getComputedStyle(el).opacity),
		scale: rect.width / (el.offsetWidth || 1),
	};
}

function capture(bar: HTMLElement, flights: HTMLElement[]) {
	const before = measure(bar);
	const outgoing = Array.from(before.reactions, ([button, x]) => {
		const glyph = window.document.createElement('span');
		glyph.setAttribute('aria-hidden', 'true');
		glyph.className = styles.pakkiReactionFlight;
		glyph.style.left = `${x}px`;
		for (const child of button.children) glyph.append(child.cloneNode(true));
		const start = flights.length ? sample(button, before.left) : { x, opacity: 1, scale: 1 };
		return { glyph, ...start };
	});
	return { ...before, outgoing, returning: flights.map(glyph => sample(glyph, before.left)) };
}

type Snapshot = {
	before: ReturnType<typeof capture> | null;
	restoreFocus: boolean;
};

// React changes the pill row and footer together. Capture both before either DOM subtree changes.
export class PakkiNoteFooterBar extends Component<Props, unknown, Snapshot> {
	private readonly bar = createRef<HTMLElement>();
	private animations: Animation[] = [];
	private glyphs: HTMLElement[] = [];

	getSnapshotBeforeUpdate(prev: Props): Snapshot | null {
		const bar = this.bar.current;
		if (!bar || prev.noteId !== this.props.noteId || prev.merged === this.props.merged) return null;
		const picker = bar.querySelector('[data-pakki-reaction-picker-button]');
		const animate = prev.animate && this.props.animate && shouldAnimatePakki() && typeof bar.animate === 'function' && bar.offsetWidth;
		return {
			restoreFocus: picker != null && picker === window.document.activeElement,
			before: animate ? capture(bar, this.glyphs) : null,
		};
	}

	componentDidUpdate(prev: Props, _state: unknown, snapshot?: Snapshot) {
		if (!snapshot && prev.noteId === this.props.noteId && this.props.animate) return;
		this.clear();
		const bar = this.bar.current;
		if (!snapshot || !bar) return;
		if (snapshot.restoreFocus) bar.querySelector<HTMLElement>('[data-pakki-react-button]')?.focus({ preventScroll: true });
		const before = snapshot.before;
		if (!before) return;
		const after = measure(bar);
		const merge = this.props.merged;
		const pair = merge ? before.reactions : after.reactions;
		if (pair.size !== 2) return;
		const [a, b] = pair.values();
		const middle = (a + b) / 2;
		const duration = merge ? 410 : 330;
		this.glyphs = before.outgoing.map(item => item.glyph);
		bar.append(...this.glyphs);

		for (const [button, x] of after.buttons) {
			const from = before.buttons.get(button);
			if (from == null) continue;
			this.animations.push(button.animate([
				{ transform: pose(from - x, 1) },
				{ transform: pose(0, 1) },
			], { duration, easing: 'cubic-bezier(.34,0,.16,1)' }));
		}

		for (const { glyph, x, scale, opacity } of before.outgoing) {
			this.animations.push(glyph.animate([
				{ transform: pose(0, scale), opacity, easing: 'cubic-bezier(.38,0,.3,1)' },
				{ opacity, offset: .2 },
				{ transform: pose(middle - x, .4), opacity: 0, offset: .4 },
				{ transform: pose(middle - x, .4), opacity: 0 },
			], { duration, fill: 'forwards' }));
		}
		let i = 0;
		for (const [button, x] of after.reactions) {
			const from = before.returning[i++];
			const resume = from && from.opacity > 0;
			const dx = (resume ? from.x : middle) - x;
			const start = { transform: pose(dx, resume ? from.scale : .4), opacity: resume ? from.opacity : 0 };
			this.animations.push(button.animate([
				start,
				...resume ? [] : [
					{ ...start, offset: .24 },
					{ transform: pose(dx, .84), opacity: 1, offset: .38, easing: ease },
				],
				{ transform: pose(dx * .1, merge ? 1.14 : 1.04), opacity: 1, offset: .68, easing: ease },
				{ transform: pose(0, 1), opacity: 1 },
			], { duration }));
		}
		if (after.viewer && after.viewer === before.viewer && before.height !== after.height) {
			this.animations.push(after.viewer.animate([
				{ height: `${before.height}px`, marginTop: before.marginTop, overflow: 'clip' },
				{ height: `${after.height}px`, marginTop: after.marginTop, overflow: 'clip' },
			], { duration: 280, easing: ease }));
		}
		this.animations[0].onfinish = () => this.clear();
	}

	private clear() {
		for (const animation of this.animations) {
			animation.onfinish = null;
			animation.cancel();
		}
		for (const glyph of this.glyphs) glyph.remove();
		this.animations = [];
		this.glyphs = [];
	}

	componentWillUnmount() {
		this.clear();
	}

	render() {
		return h('footer', { className: styles.footer, ref: this.bar }, this.props.children);
	}
}
