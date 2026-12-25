/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	captureVirtualSubAnchor,
	captureVisibleDomAnchor,
	computeAnchorScrollDelta,
	computeVirtualSubAnchorDelta,
	isPinnedAtAxisOrigin,
} from '@@/js/dom-scroll-anchor.js';

const cleanupNodes: HTMLElement[] = [];

afterEach(() => {
	while (cleanupNodes.length > 0) {
		cleanupNodes.pop()?.remove();
	}
	vi.restoreAllMocks();
});

function mockRect(el: HTMLElement, getRect: () => { top: number; height: number; width?: number }) {
	vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
		const { top, height, width = 360 } = getRect();
		return {
			x: 0,
			y: top,
			top,
			bottom: top + height,
			left: 0,
			right: width,
			width,
			height,
			toJSON: () => ({}),
		} as DOMRect;
	});
}

describe('dom-scroll-anchor', () => {
	test('skips 0x0 hidden nodes and sticky-header-occluded tops to lock the first visible reading row', () => {
		const container = window.document.createElement('div');
		Object.defineProperty(container, 'clientTop', { value: 0 });
		Object.defineProperty(container, 'clientHeight', { value: 600 });
		container.scrollTop = 400;
		mockRect(container, () => ({ top: 20, height: 600 }));

		const root = window.document.createElement('div');
		container.appendChild(root);
		window.document.body.appendChild(container);
		cleanupNodes.push(container);

		const heights = new Map<string, number>([
			['occluded', 140],
			['reading', 180],
			['hidden-tile', 0],
		]);

		const occluded = window.document.createElement('div');
		occluded.setAttribute('data-scroll-anchor', 'occluded');
		const reading = window.document.createElement('div');
		reading.setAttribute('data-scroll-anchor', 'reading');
		const hiddenTile = window.document.createElement('div');
		hiddenTile.setAttribute('data-scroll-anchor', 'hidden-tile');
		root.append(occluded, reading, hiddenTile);

		mockRect(occluded, () => ({ top: 440 - container.scrollTop, height: heights.get('occluded')! }));
		mockRect(reading, () => ({ top: 440 + heights.get('occluded')! - container.scrollTop, height: heights.get('reading')! }));
		mockRect(hiddenTile, () => ({ top: 0, height: 0, width: 0 }));

		const opts = { container, root, stickyInsetStart: 56 };
		const captured = captureVisibleDomAnchor(opts);
		expect(captured).toEqual({ id: 'reading', visualOffset: 104 });

		heights.set('occluded', 250);
		const delta = computeAnchorScrollDelta(opts, captured);
		expect(delta).toBe(110);

		container.scrollTop += delta;
		expect(computeAnchorScrollDelta(opts, captured)).toBe(0);
	});

	test('prefers leaf sub-note anchors inside an outer thread card row when ancestors expand above', () => {
		const container = window.document.createElement('div');
		Object.defineProperty(container, 'clientTop', { value: 0 });
		Object.defineProperty(container, 'clientHeight', { value: 500 });
		container.scrollTop = 300;
		mockRect(container, () => ({ top: 0, height: 500 }));

		const root = window.document.createElement('div');
		const outerThreadRow = window.document.createElement('div');
		outerThreadRow.setAttribute('data-scroll-anchor', 'head-note');

		const headSubNote = window.document.createElement('article');
		headSubNote.setAttribute('data-scroll-anchor', 'head-note');
		const replySubNote = window.document.createElement('article');
		replySubNote.setAttribute('data-scroll-anchor', 'reply-3');

		outerThreadRow.append(headSubNote, replySubNote);
		root.appendChild(outerThreadRow);
		container.appendChild(root);
		window.document.body.appendChild(container);
		cleanupNodes.push(container);

		let insertedAncestorHeight = 0;
		mockRect(outerThreadRow, () => ({
			top: 100 - container.scrollTop,
			height: 240 + insertedAncestorHeight + 200,
		}));
		mockRect(headSubNote, () => ({
			top: 100 - container.scrollTop,
			height: 240,
		}));
		mockRect(replySubNote, () => ({
			top: 340 + insertedAncestorHeight - container.scrollTop,
			height: 200,
		}));

		const opts = { container, root, stickyInsetStart: 0 };
		const anchor = captureVisibleDomAnchor(opts);
		expect(anchor).toEqual({ id: 'reply-3', visualOffset: 40 });

		insertedAncestorHeight = 165;
		const delta = computeAnchorScrollDelta(opts, anchor);
		expect(delta).toBe(165);
		container.scrollTop += delta;
		expect(computeAnchorScrollDelta(opts, anchor)).toBe(0);
	});

	test('computes negative scrollTop compensation for column-reverse chat history when new message arrives', () => {
		const container = window.document.createElement('div');
		Object.defineProperty(container, 'clientTop', { value: 0 });
		Object.defineProperty(container, 'clientHeight', { value: 500 });
		container.scrollTop = -800;
		mockRect(container, () => ({ top: 0, height: 500 }));

		const root = window.document.createElement('div');
		const historyMsg = window.document.createElement('div');
		historyMsg.setAttribute('data-scroll-anchor', 'msg-old');
		root.appendChild(historyMsg);
		container.appendChild(root);
		window.document.body.appendChild(container);
		cleanupNodes.push(container);

		expect(isPinnedAtAxisOrigin(container, 'column-reverse')).toBe(false);

		let bottomAddedHeight = 0;
		mockRect(historyMsg, () => {
			const distanceAboveBottom = 1000 + bottomAddedHeight;
			const contentBottomOnScreen = 500 - container.scrollTop;
			const msgBottom = contentBottomOnScreen - distanceAboveBottom;
			return { top: msgBottom - 60, height: 60 };
		});

		const opts = { container, root, axis: 'column-reverse' as const };
		const anchor = captureVisibleDomAnchor(opts);
		expect(anchor).toEqual({ id: 'msg-old', visualOffset: 240 });

		bottomAddedHeight = 80;
		const delta = computeAnchorScrollDelta(opts, anchor);
		expect(delta).toBe(-80);
		container.scrollTop += delta;
		expect(container.scrollTop).toBe(-880);
		expect(computeAnchorScrollDelta(opts, anchor)).toBe(0);
	});

	test('scopes virtual sub-anchors to their owning virtual item and ignores user scroll or cross-row duplicate anchor IDs', () => {
		const container = window.document.createElement('div');
		Object.defineProperty(container, 'clientTop', { value: 0 });
		Object.defineProperty(container, 'clientHeight', { value: 500 });
		container.scrollTop = 8;
		mockRect(container, () => ({ top: 0, height: 500 }));

		const root = window.document.createElement('div');
		container.appendChild(root);
		window.document.body.appendChild(container);
		cleanupNodes.push(container);

		const topReplyRow = window.document.createElement('div');
		topReplyRow.setAttribute('data-virtual-item', 'row-0');
		topReplyRow.setAttribute('data-scroll-anchor', 'row-0');
		const topParentPreview = window.document.createElement('div');
		topParentPreview.setAttribute('data-scroll-anchor', 'shared-parent');
		topReplyRow.appendChild(topParentPreview);

		const bottomParentRow = window.document.createElement('div');
		bottomParentRow.setAttribute('data-virtual-item', 'shared-parent');
		bottomParentRow.setAttribute('data-scroll-anchor', 'shared-parent');
		let bottomInternalShift = 0;
		const bottomInnerAnchor = window.document.createElement('article');
		bottomInnerAnchor.setAttribute('data-scroll-anchor', 'shared-parent');
		bottomParentRow.appendChild(bottomInnerAnchor);

		root.append(topReplyRow, bottomParentRow);

		mockRect(topReplyRow, () => ({ top: 0 - container.scrollTop, height: 220 }));
		mockRect(topParentPreview, () => ({ top: 16 - container.scrollTop, height: 80 }));
		mockRect(bottomParentRow, () => ({ top: 15000 - container.scrollTop, height: 200 + bottomInternalShift }));
		mockRect(bottomInnerAnchor, () => ({ top: 15040 + bottomInternalShift - container.scrollTop, height: 160 }));

		const opts = { container, root, stickyInsetStart: 0 };
		const topCaptured = captureVirtualSubAnchor(opts);
		expect(topCaptured).toEqual({
			itemId: 'row-0',
			anchorId: 'shared-parent',
			withinItemOffset: 16,
		});

		container.scrollTop = 14200;
		expect(computeVirtualSubAnchorDelta(opts, topCaptured)).toBe(0);

		container.scrollTop = 15020;
		const bottomCaptured = captureVirtualSubAnchor(opts);
		expect(bottomCaptured).toEqual({
			itemId: 'shared-parent',
			anchorId: 'shared-parent',
			withinItemOffset: 40,
		});

		bottomInternalShift = 120;
		expect(computeVirtualSubAnchorDelta(opts, bottomCaptured)).toBe(120);

		bottomParentRow.remove();
		expect(computeVirtualSubAnchorDelta(opts, bottomCaptured)).toBe(0);
	});

	test('keeps leaf matching and virtual-item scoping symmetric between captureVisibleDomAnchor and computeAnchorScrollDelta', () => {
		const container = window.document.createElement('div');
		Object.defineProperty(container, 'clientTop', { value: 0 });
		Object.defineProperty(container, 'clientHeight', { value: 600 });
		container.scrollTop = 1200;
		mockRect(container, () => ({ top: 0, height: 600 }));

		const root = window.document.createElement('div');
		container.appendChild(root);
		window.document.body.appendChild(container);
		cleanupNodes.push(container);

		let prependedOffset = 0;

		const headRow = window.document.createElement('div');
		headRow.setAttribute('data-virtual-item', 'head-note');
		headRow.setAttribute('data-scroll-anchor', 'head-note');
		const headInner = window.document.createElement('article');
		headInner.setAttribute('data-scroll-anchor', 'head-note');
		headRow.appendChild(headInner);

		const quotingRow = window.document.createElement('div');
		quotingRow.setAttribute('data-virtual-item', 'row-0');
		quotingRow.setAttribute('data-scroll-anchor', 'row-0');
		const quotePreview = window.document.createElement('div');
		quotePreview.setAttribute('data-scroll-anchor', 'note-51');
		quotingRow.appendChild(quotePreview);

		const targetRow = window.document.createElement('div');
		targetRow.setAttribute('data-virtual-item', 'note-51');
		targetRow.setAttribute('data-scroll-anchor', 'note-51');

		root.append(headRow, quotingRow, targetRow);

		mockRect(headRow, () => ({ top: 1200 + prependedOffset - container.scrollTop, height: 320 }));
		mockRect(headInner, () => ({ top: 1409 + prependedOffset - container.scrollTop, height: 111 }));
		mockRect(quotingRow, () => ({ top: 2000 + prependedOffset - container.scrollTop, height: 220 }));
		mockRect(quotePreview, () => ({ top: 2040 + prependedOffset - container.scrollTop, height: 90 }));
		mockRect(targetRow, () => ({ top: 4500 + prependedOffset - container.scrollTop, height: 180 }));

		const opts = { container, root, stickyInsetStart: 52 };
		const headAnchor = captureVisibleDomAnchor(opts);
		expect(headAnchor).toEqual({ id: 'head-note', visualOffset: 157 });

		prependedOffset = 212;
		expect(computeAnchorScrollDelta(opts, headAnchor)).toBe(212);

		container.scrollTop = 2000 + prependedOffset;
		const quoteAnchor = captureVisibleDomAnchor(opts);
		expect(quoteAnchor).toEqual({ id: 'note-51', visualOffset: -12, itemId: 'row-0' });
		prependedOffset = 292;
		expect(computeAnchorScrollDelta(opts, quoteAnchor)).toBe(80);
	});

	test('reuses containerMetrics and measured parent item rects without redundant DOM reads', () => {
		const container = window.document.createElement('div');
		Object.defineProperty(container, 'clientTop', { value: 0 });
		Object.defineProperty(container, 'clientHeight', { value: 600 });
		const containerRectSpy = vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 360, 600));

		const root = window.document.createElement('div');
		const row = window.document.createElement('div');
		row.setAttribute('data-virtual-item', 'row-1');
		row.setAttribute('data-scroll-anchor', 'row-1');
		const child = window.document.createElement('div');
		child.setAttribute('data-scroll-anchor', 'media-1');
		row.appendChild(child);
		root.appendChild(row);
		container.appendChild(root);
		window.document.body.appendChild(container);
		cleanupNodes.push(container);

		let childTop = 140;
		const rowRectSpy = vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100, 360, 240));
		vi.spyOn(child, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, childTop, 360, 120));

		const captured = captureVirtualSubAnchor({
			container,
			root,
			stickyInsetStart: 0,
			containerMetrics: { rawStart: 0, height: 600 },
		});
		expect(captured).toEqual({ itemId: 'row-1', anchorId: 'media-1', withinItemOffset: 40 });
		expect(containerRectSpy).not.toHaveBeenCalled();
		expect(rowRectSpy).toHaveBeenCalledTimes(1);

		childTop = 165;
		const rootQuerySpy = vi.spyOn(root, 'querySelectorAll');
		const delta = computeVirtualSubAnchorDelta({
			container,
			root,
			stickyInsetStart: 0,
			containerMetrics: { rawStart: 0, height: 600 },
			itemElement: row,
		}, captured);
		expect(delta).toBe(25);
		expect(rootQuerySpy).not.toHaveBeenCalled();
		expect(containerRectSpy).not.toHaveBeenCalled();
	});
});
