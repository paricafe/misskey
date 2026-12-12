/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { calibratePakkiSnapshotStickyOffsets, preparePakkiNoteCardSnapshot } from '../../note/pakki-note-drawer-utils.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';

const rowSelector = '[data-virtual-list] > [data-virtual-item]';
const replySelector = 'article[data-pakki-reaction-origin][data-pakki-profile-note]';
const timing = { duration: 320, easing: 'cubic-bezier(.28, .06, .2, 1)' };

type Departure = {
	snapshot: ReturnType<typeof preparePakkiNoteCardSnapshot>;
	rect: DOMRect;
	opacity: string;
};

export type TimelineRemoval = {
	tops: Map<string, number>;
	replyTops: Map<string, number>;
	exits: Map<string, Departure>;
	rootTop: number;
	top: number;
	bottom: number;
};

function noteInRow(row: HTMLElement) {
	const child = row.firstElementChild;
	return child?.firstElementChild?.hasAttribute('data-pakki-date-separator') ? child.lastElementChild! : child ?? row;
}

export function captureTimelineRemoval(root: HTMLElement, id: string, previous: TimelineRemoval | null, items: readonly { id: string }[]): TimelineRemoval | null {
	if (previous?.exits.has(id)) return previous;
	const rows = Array.from(root.querySelectorAll<HTMLElement>(rowSelector));
	const reply = Array.from(root.querySelectorAll<HTMLElement>(`${rowSelector} ${replySelector}`))
		.find(el => el.dataset.pakkiProfileNote === id);
	const row = reply?.closest<HTMLElement>('[data-virtual-item]') ?? rows.find(el => el.dataset.virtualItem === id);
	if (!row) return previous;
	const members = reply ? Array.from(row.querySelectorAll<HTMLElement>('[data-pakki-thread-node]')) : [];
	const remaining = members.filter(node => node.dataset.pakkiThreadNode !== id &&
		items.some(item => item.id === node.dataset.pakkiThreadNode));
	const card = remaining.length ? reply?.parentElement : row.firstElementChild;
	if (!(card instanceof HTMLElement) || !card.animate) return previous;
	const rect = card.getBoundingClientRect();
	const bounds = getPakkiScrollContainer(root)?.getBoundingClientRect();
	const top = Math.max(0, bounds?.top ?? 0);
	const bottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight);
	if (!rect.height || !rect.width || rect.top >= bottom || rect.bottom <= top || rect.left >= window.innerWidth || rect.right <= 0) return previous;

	const batch = previous ?? {
		tops: new Map(rows.map(el => [el.dataset.virtualItem!, noteInRow(el).getBoundingClientRect().top])),
		replyTops: new Map<string, number>(),
		exits: new Map<string, Departure>(),
		rootTop: root.getBoundingClientRect().top,
		top, bottom,
	};
	// A different reply can become the virtual row key while the thread stays visible.
	if (remaining.length) {
		const rowTop = batch.tops.get(row.dataset.virtualItem!)!;
		for (const node of remaining) {
			const key = node.dataset.pakkiThreadNode!;
			batch.tops.set(key, rowTop);
			const article = node.querySelector<HTMLElement>(`:scope > div > ${replySelector}`);
			if (article) batch.replyTops.set(key, article.getBoundingClientRect().top - rowTop);
		}
	}
	const snapshot = preparePakkiNoteCardSnapshot(card);
	snapshot.clone.querySelectorAll('iframe, object, embed').forEach(el => el.remove());
	batch.exits.set(id, { snapshot, rect, opacity: window.getComputedStyle(card).opacity });
	return batch;
}

export function playTimelineRemoval(root: HTMLElement, batch: TimelineRemoval, running: Map<Element, Animation>) {
	const bounds = root.getBoundingClientRect();
	const moves: { card: Element; dy: number }[] = [];
	for (const row of root.querySelectorAll<HTMLElement>(rowSelector)) {
		const card = row.firstElementChild;
		const before = batch.tops.get(row.dataset.virtualItem!);
		if (!card?.animate || before == null) continue;
		const rect = row.getBoundingClientRect();
		if (Math.min(before, rect.top) >= batch.bottom || Math.max(before, rect.top) + rect.height <= batch.top) continue;
		const note = noteInRow(row);
		const inset = note === card ? 0 : note.getBoundingClientRect().top - card.getBoundingClientRect().top;
		const dy = before - rect.top - inset;
		if (Math.abs(dy) >= .5) moves.push({ card, dy });
		if (!batch.replyTops.size) continue;
		for (const article of row.querySelectorAll<HTMLElement>(replySelector)) {
			const offset = batch.replyTops.get(article.dataset.pakkiProfileNote!);
			if (offset == null) continue;
			const shift = offset - (article.parentElement!.getBoundingClientRect().top - note.getBoundingClientRect().top);
			if (Math.abs(shift) >= .5) moves.push({ card: article, dy: shift });
		}
	}

	// At the end of the feed the browser can anchor the lower card and move the upper ones down.
	for (const { snapshot, rect, opacity } of batch.exits.values()) {
		const { clone, stickyNodes } = snapshot;
		const anchor = Math.max(0, Math.min(100, (bounds.top - batch.rootTop) / rect.height * 100));
		clone.removeAttribute('data-pakki-drawer-snapshot-root');
		clone.dataset.pakkiTimelineExit = 'true';
		Object.assign(clone.style, {
			position: 'absolute', left: `${rect.left - bounds.left}px`, top: `${rect.top - bounds.top}px`,
			height: `${rect.height}px`, transformOrigin: `center ${anchor}%`, overflowAnchor: 'none',
		});
		root.appendChild(clone);
		for (const { el, deltaY } of calibratePakkiSnapshotStickyOffsets(clone, stickyNodes)) {
			el.style.translate = `0 ${deltaY}px`;
		}
		const exit = clone.animate([
			{ opacity: opacity || 1, scale: '1', clipPath: 'inset(0 round var(--pakki-radius-lg))' },
			{ opacity: 0, scale: '.94', clipPath: `inset(${anchor}% 0 ${100 - anchor}% 0 round var(--pakki-radius-lg))` },
		], timing);
		running.set(clone, exit);
		exit.onfinish = exit.oncancel = () => {
			running.delete(clone);
			clone.remove();
		};
	}

	for (const { card, dy } of moves) {
		running.get(card)?.cancel();
		const move = card.animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], timing);
		running.set(card, move);
		move.onfinish = move.oncancel = () => {
			if (running.get(card) === move) running.delete(card);
		};
	}
}
