/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as mfm from 'mfm-js';
import {
	applyPopoverDomBox,
	computeMorphFrameGeometry,
	computeEffectiveBottom,
	measurePopoverSafeArea,
	resetPopoverDom,
	resolveMorphPortalHost,
} from '../src/mfm/morph-popover-portal.js';
import {
	clearMfmParseCacheForTest,
	clearRemoteInstanceCacheForTest,
	collectConsecutiveMentionGroup,
	computeClockwiseAvatarFanTransform,
	computeSharedLeftAlignedTransform,
	computeSharedSlotTransform,
	fetchRemoteInstanceCached,
	getCachedRemoteInstance,
	getInstanceTextStyle,
	getRelativeLuminance,
	normalizeMentionGroupMembers,
	parseCssColorRgb,
	parseMfmCached,
	resolveInstanceSummary,
	safeParseFloat,
	toRelativeSlot,
	toUnicodeHost,
	validMfmColor,
	validMfmTime,
} from '../src/mfm/index.js';
import type * as Misskey from 'misskey-js';

describe('Batch 1.3 MFM & Morph Popover pure logic', () => {
	afterEach(() => {
		clearRemoteInstanceCacheForTest();
		clearMfmParseCacheForTest();
		vi.restoreAllMocks();
	});

	it('decodes punycode hosts and preserves ports cleanly', () => {
		expect(toUnicodeHost('misskey.io')).toBe('misskey.io');
		expect(toUnicodeHost('xn--r8jz45g.jp')).toBe('例え.jp');
		expect(toUnicodeHost('xn--r8jz45g.jp:8443')).toBe('例え.jp:8443');
		expect(toUnicodeHost('invalid host with spaces')).toBe('invalid host with spaces');
	});

	it('parses instance colors and leaves absent or invalid colors to the theme', () => {
		expect(parseCssColorRgb('#f0a')).toEqual([255, 0, 170]);
		expect(parseCssColorRgb('#11223344')).toEqual([17, 34, 51]);
		expect(parseCssColorRgb('rgba(12, 34, 56, 0.7)')).toEqual([12, 34, 56]);
		expect(parseCssColorRgb('rgb(300, 0, 0)')).toBeNull();
		expect(parseCssColorRgb('not-a-color')).toBeNull();

		expect(getRelativeLuminance([0, 0, 0])).toBeCloseTo(0, 6);
		expect(getRelativeLuminance([255, 255, 255])).toBeCloseTo(1, 6);

		expect(getInstanceTextStyle(null)).toBeNull();
		expect(getInstanceTextStyle(undefined)).toBeNull();
		expect(getInstanceTextStyle('#0g0g0g')).toBeNull();
		expect(getInstanceTextStyle('rgb(0, 0, 0) junk')).toBeNull();
	});

	it('reflects only neutral extremes on matching backgrounds', () => {
		expect(getInstanceTextStyle('#000')).toEqual({ color: 'light-dark(rgb(0, 0, 0), rgb(255, 255, 255))' });
		expect(getInstanceTextStyle('#fff')).toEqual(getInstanceTextStyle('#000'));
		expect(getInstanceTextStyle('#191b22')?.color).toBe('light-dark(rgb(25, 27, 34), rgb(221, 223, 230))');
		expect(getInstanceTextStyle('#dddfe6')).toEqual(getInstanceTextStyle('#191b22'));
		expect(getInstanceTextStyle('#242424')).toEqual(getInstanceTextStyle('#dbdbdb'));
	});

	it('caches and deduplicates remote instance fetches and resolves local/remote summaries', async () => {
		const remoteFixture = {
			host: 'remote.example',
			name: 'Remote Example',
			softwareName: 'misskey',
			softwareVersion: '2026.11.0',
			iconUrl: 'https://remote.example/icon.png',
			themeColor: '#3b82f6',
		} as unknown as Misskey.entities.FederationInstance;

		let resolver!: (val: Misskey.entities.FederationInstance | null) => void;
		const fetcher = vi.fn(
			() => new Promise<Misskey.entities.FederationInstance | null>((resolve) => {
				resolver = resolve;
			}),
		);

		const p1 = fetchRemoteInstanceCached('Remote.Example', fetcher);
		const p2 = fetchRemoteInstanceCached('remote.example', fetcher);
		expect(fetcher).toHaveBeenCalledTimes(1);

		resolver(remoteFixture);
		const [r1, r2] = await Promise.all([p1, p2]);
		expect(r1).toBe(remoteFixture);
		expect(r2).toBe(remoteFixture);
		expect(getCachedRemoteInstance('REMOTE.EXAMPLE')).toBe(remoteFixture);

		const cachedHit = await fetchRemoteInstanceCached('remote.example', fetcher);
		expect(cachedHit).toBe(remoteFixture);
		expect(fetcher).toHaveBeenCalledTimes(1);

		const localSummary = resolveInstanceSummary({
			host: 'local.example',
			isLocal: true,
			localInstance: {
				name: 'Local Café',
				version: '2026.11.1-pari.40',
				iconUrl: '/favicon.ico',
				themeColor: '#111113',
			},
		});
		expect(localSummary).toEqual({
			unicodeHost: 'local.example',
			name: 'Local Café',
			softwareText: 'Misskey 2026.11.1-pari.40',
			iconUrl: '/favicon.ico',
			themeColor: '#111113',
			instanceHref: '/',
			serverInfoRoute: '/about',
		});

		const remoteSummary = resolveInstanceSummary({ host: 'remote.example' });
		expect(remoteSummary).toEqual({
			unicodeHost: 'remote.example',
			name: 'Remote Example',
			softwareText: 'misskey 2026.11.0',
			iconUrl: 'https://remote.example/icon.png',
			themeColor: '#3b82f6',
			instanceHref: 'https://remote.example',
			serverInfoRoute: '/instance-info/remote.example',
		});

		const failedFetch = await fetchRemoteInstanceCached('down.example', async () => {
			throw new Error('network down');
		});
		expect(failedFetch).toBeNull();
	});

	it('hands off rounded corners to the static surface in the same frame as removing the mask', () => {
		const layer = () => window.document.createElement('div');
		const popEl = layer();
		const surfaceEl = layer();
		const clipEl = layer();
		const targetBox = { left: 40, top: 160, width: 230, height: 110 };
		const frame = {
			popEl, surfaceEl, clipEl, targetBox, curRadiusPx: 24, targetRadiusPx: 24,
			cbOrigin: { x: 0, y: 0 }, pointerEvents: 'none' as const,
		};
		applyPopoverDomBox({ ...frame, curBox: { ...targetBox, width: 120, height: 26 } });
		for (const el of [surfaceEl, clipEl]) {
			expect(el.style.clipPath).toContain('round');
			expect(el.style.borderRadius).toBe('0px');
		}
		applyPopoverDomBox({ ...frame, curBox: targetBox, clearClip: true });
		for (const el of [surfaceEl, clipEl]) {
			expect(el.style.clipPath).toBe('');
			expect(el.style.borderRadius).toBe('');
		}
	});

	it('computes shared slot, left-aligned, and clockwise fan morph transforms accurately', () => {
		const anchorBox = { left: 100, top: 200, width: 80, height: 24 };
		const targetBox = { left: 120, top: 180, width: 280, height: 120 };
		const curBoxEnd = targetBox;

		const startSlot = toRelativeSlot({ left: 100, top: 200, width: 20, height: 20 }, anchorBox);
		const endSlot = toRelativeSlot({ left: 132, top: 192, width: 64, height: 64 }, targetBox);
		expect(startSlot).toEqual({ x: 0, y: 0, width: 20, height: 20 });
		expect(endSlot).toEqual({ x: 12, y: 12, width: 64, height: 64 });

		const sharedEnd = computeSharedSlotTransform({
			startSlot,
			endSlot,
			anchorBox,
			curBox: curBoxEnd,
			targetBox,
			progress: 1,
		});
		expect(sharedEnd.tx).toBeCloseTo(0, 6);
		expect(sharedEnd.ty).toBeCloseTo(0, 6);
		expect(sharedEnd.scale).toBeCloseTo(1, 6);

		const leftEnd = computeSharedLeftAlignedTransform({
			startSlot: { x: 10, y: 2, width: 60, height: 16 },
			endSlot: { x: 88, y: 14, width: 140, height: 20 },
			anchorBox,
			curBox: curBoxEnd,
			targetBox,
			progress: 1,
		});
		expect(leftEnd.tx).toBeCloseTo(0, 6);
		expect(leftEnd.ty).toBeCloseTo(0, 6);
		expect(leftEnd.scale).toBeCloseTo(1, 6);

		const pivotStart = { x: 16, y: 2, width: 20, height: 20 };
		const pivotEnd = { x: 24, y: 10, width: 22, height: 22 };
		const fanMidPivot = computeClockwiseAvatarFanTransform({
			index: 0,
			pivotStartSlot: pivotStart,
			pivotEndSlot: pivotEnd,
			startSlot: pivotStart,
			endSlot: pivotEnd,
			anchorBox,
			curBox: { left: 110, top: 190, width: 180, height: 72 },
			targetBox,
			progress: 0.5,
		});
		expect(fanMidPivot.rotateDeg).toBe(0);

		const fanMidSecond = computeClockwiseAvatarFanTransform({
			index: 1,
			pivotStartSlot: pivotStart,
			pivotEndSlot: pivotEnd,
			startSlot: { x: 30, y: 2, width: 20, height: 20 },
			endSlot: { x: 24, y: 40, width: 22, height: 22 },
			anchorBox,
			curBox: { left: 110, top: 190, width: 180, height: 72 },
			targetBox,
			progress: 0.5,
		});
		expect(fanMidSecond.rotateDeg).toBeCloseTo(5, 4);
		expect(fanMidSecond.ty - fanMidPivot.ty).toBeCloseTo(-15, 4);
		expect(fanMidSecond.tx - fanMidPivot.tx).toBeLessThan(14);

		const fanEndOverflow = computeClockwiseAvatarFanTransform({
			index: 6,
			pivotStartSlot: pivotStart,
			pivotEndSlot: pivotEnd,
			startSlot: { x: 70, y: 2, width: 16, height: 16 },
			endSlot: { x: 24, y: 160, width: 22, height: 22 },
			anchorBox,
			curBox: curBoxEnd,
			targetBox,
			progress: 1,
			isOverflow: true,
		});
		expect(fanEndOverflow.tx).toBeCloseTo(0, 6);
		expect(fanEndOverflow.ty).toBeCloseTo(0, 6);
		expect(fanEndOverflow.scale).toBeCloseTo(1, 6);
		expect(fanEndOverflow.rotateDeg).toBeCloseTo(0, 6);
	});

	it('normalizes mention group members, coalesces adjacent mentions, and parses MFM safely', () => {
		const normalized = normalizeMentionGroupMembers(
			[
				{ username: ' alice ', host: '' },
				{ username: 'ALICE', host: 'local.test' },
				{ username: 'bob', host: 'xn--r8jz45g.jp' },
				{ username: '   ', host: 'local.test' },
			],
			'local.test',
			true,
			(raw) => `/proxy/static.webp?url=${encodeURIComponent(raw)}&static=1`,
		);
		expect(normalized).toHaveLength(2);
		expect(normalized[0]).toMatchObject({
			username: 'alice',
			host: 'local.test',
			canonical: '@alice',
			url: '/@alice',
			handleText: 'alice',
		});
		expect(normalized[0]?.avatarUrl).toContain('static=1');
		expect(normalized[1]).toMatchObject({
			username: 'bob',
			host: 'xn--r8jz45g.jp',
			canonical: '@bob@例え.jp',
			url: '/@bob@例え.jp',
			handleText: 'bob@例え.jp',
		});

		const ast = mfm.parse('@a @b\t@c\n@d hello');
		const firstGroup = collectConsecutiveMentionGroup(
			ast,
			0,
			(node) => node.props.host ?? 'local.test',
		);
		expect(firstGroup.members.map((m) => m.username)).toEqual(['a', 'b', 'c']);
		expect(firstGroup.endIndex).toBe(4);

		expect(safeParseFloat('1.25')).toBe(1.25);
		expect(safeParseFloat('')).toBeNull();
		expect(safeParseFloat('abc')).toBeNull();
		expect(validMfmTime('-1.5s')).toBe('-1.5s');
		expect(validMfmTime('1s;color:red')).toBeNull();
		expect(validMfmColor('0af')).toBe('0af');
		expect(validMfmColor('ff00gg')).toBeNull();

		const cachedA = parseMfmCached('hello **world**', false);
		const cachedB = parseMfmCached('hello **world**', false);
		expect(cachedA).toBe(cachedB);
	});

	it.each([
		'#1e3a8a', ' #fef08a ', '#111827', '#0000ff', '#ff0000', '#747474', '#6364ff', '#86b300',
		'#252525', '#dadada', '#001111', '#ffeeff', '#12345678', 'rgba(12, 34, 56, 0.7)',
	])('preserves the original instance color %s in both themes', (input) => {
		expect(getInstanceTextStyle(input)?.color).toBe(input.trim());
	});

	it('resolves intermediate shell portal hosts, FAB clearance bottom, and zero-shift clip geometry', () => {
		const origUi = window.document.body.dataset.ui;
		window.document.body.dataset.ui = 'pakki';
		const stage = window.document.createElement('div');
		stage.setAttribute('data-pakki-stage', 'true');
		const anchorInStage = window.document.createElement('button');
		stage.appendChild(anchorInStage);
		window.document.body.appendChild(stage);

		const pageSlot = window.document.createElement('div');
		pageSlot.setAttribute('data-pakki-react-route', 'test');
		const pageScrollable = window.document.createElement('div');
		pageScrollable.className = '_pageScrollable';
		const anchorInPage = window.document.createElement('button');
		pageScrollable.appendChild(anchorInPage);
		pageSlot.appendChild(pageScrollable);
		stage.appendChild(pageSlot);

		const modalBg = window.document.createElement('div');
		modalBg.className = '_modalBg';
		const anchorInModal = window.document.createElement('button');
		modalBg.appendChild(anchorInModal);
		window.document.body.appendChild(modalBg);

		try {
			const stageRes = resolveMorphPortalHost(anchorInStage, () => 999);
			expect(stageRes.host).toBe(stage);
			expect(stageRes.zIndex).toBe(22);

			const pageRes = resolveMorphPortalHost(anchorInPage, () => 999);
			expect(pageRes.host).toBe(pageScrollable);
			expect(pageRes.zIndex).toBe(1);

			const modalRes = resolveMorphPortalHost(anchorInModal, () => 12345);
			expect(modalRes.host).toBe(window.document.body);
			expect(modalRes.zIndex).toBe(12345);

			const safeWithFab = {
				top: 64,
				bottom: 770,
				left: 8,
				right: 382,
				isInsideModal: false,
				fabRect: { left: 324, top: 706, right: 376, bottom: 758 },
			};
			expect(computeEffectiveBottom(safeWithFab, 80, 260)).toBe(696);
			expect(computeEffectiveBottom(safeWithFab, 12, 200)).toBe(770);

			const geom = computeMorphFrameGeometry(
				{ left: 120, top: 204, width: 64, height: 22 },
				{ left: 100, top: 200, width: 280, height: 140 },
				{ x: 10, y: 20 },
			);
			expect(geom.popLeft).toBe(100);
			expect(geom.popTop).toBe(200);
			expect(geom.translateX).toBe(90);
			expect(geom.translateY).toBe(180);
			expect(geom.inL).toBe(20);
			expect(geom.inT).toBe(4);
			expect(geom.inR).toBe(196);
			expect(geom.inB).toBe(114);
		} finally {
			stage.remove();
			modalBg.remove();
			if (origUi !== undefined) window.document.body.dataset.ui = origUi;
			else delete window.document.body.dataset.ui;
		}
	});

	it('skips caching MFM text over 8192 characters in Pakki parseMfmCached', async () => {
		const { hasPakkiMfmCached } = await import('../src/mfm/mfm-context.js');
		const longText = 'a'.repeat(8193);
		parseMfmCached(longText);
		expect(hasPakkiMfmCached(longText)).toBe(false);

		const shortText = 'hello **world**';
		parseMfmCached(shortText);
		expect(hasPakkiMfmCached(shortText)).toBe(true);
	});

	it('reads visible safe-area element rects once and clears --morph-surface on resetPopoverDom', () => {
		const origUi = window.document.body.dataset.ui;
		const origHeight = window.innerHeight;
		window.document.body.dataset.ui = 'pakki';
		vi.stubGlobal('innerHeight', 844);
		const topbar = window.document.createElement('div');
		topbar.dataset.pakkiTopbar = 'true';
		const dock = window.document.createElement('div');
		dock.dataset.pakkiMobileDock = 'true';
		const fab = window.document.createElement('div');
		fab.dataset.pakkiMobileFab = 'true';
		window.document.body.append(topbar, dock, fab);

		const topSpy = vi.spyOn(topbar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 56));
		const dockSpy = vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 776, 390, 68));
		const fabSpy = vi.spyOn(fab, 'getBoundingClientRect').mockReturnValue(new DOMRect(324, 706, 52, 52));
		const borderEl = window.document.createElement('div');
		borderEl.style.setProperty('--morph-surface', '0.5');

		try {
			const safe = measurePopoverSafeArea(null);
			expect(topSpy).toHaveBeenCalledTimes(1);
			expect(dockSpy).toHaveBeenCalledTimes(1);
			expect(fabSpy).toHaveBeenCalledTimes(1);
			expect(safe.top).toBe(64);
			expect(safe.bottom).toBe(766);
			expect(safe.fabRect).toEqual({ left: 324, top: 706, right: 376, bottom: 758 });

			resetPopoverDom(null, null, null, null, borderEl);
			expect(borderEl.style.getPropertyValue('--morph-surface')).toBe('');
		} finally {
			topbar.remove();
			dock.remove();
			fab.remove();
			vi.stubGlobal('innerHeight', origHeight);
			if (origUi !== undefined) window.document.body.dataset.ui = origUi;
			else delete window.document.body.dataset.ui;
		}
	});
});
