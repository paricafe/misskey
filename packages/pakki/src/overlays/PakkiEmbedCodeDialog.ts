/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { url as configUrl } from '@@/js/config.js';
import { defaultEmbedParams, embedRouteWithScrollbar } from '@@/js/embed-page.js';
import { copyPakkiClipboardText, pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiButton } from '../ui/PakkiButton.js';
import { PakkiInfo } from '../ui/PakkiInfo.js';
import { PakkiInput } from '../ui/PakkiInput.js';
import { PakkiLoading } from '../ui/PakkiLoading.js';
import { PakkiSelect } from '../ui/PakkiSelect.js';
import { PakkiSwitch } from '../ui/PakkiSwitch.js';
import { PakkiModalWindow } from './PakkiModalWindow.js';
import { mountPakkiOverlay, pakkiToast } from './PakkiOverlayHost.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalWindowHandle } from './PakkiModalWindow.js';
import type { EmbedParams, EmbeddableEntity } from '@@/js/embed-page.js';

const MOBILE_THRESHOLD = 500;

function getBaseUrl(): string {
	if (typeof window !== 'undefined' && window.location?.origin) {
		return window.location.origin;
	}
	return configUrl;
}

function genIframeId(): string {
	return `v1_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizePakkiEmbedParams(params: EmbedParams): Record<string, string> {
	const out: Record<string, string> = {};
	for (const key of Object.keys(params) as Array<keyof EmbedParams>) {
		const val = params[key];
		if (val == null || val === defaultEmbedParams[key]) continue;
		out[key] = typeof val === 'boolean' ? (val ? 'true' : 'false') : String(val);
	}
	return out;
}

export function getPakkiEmbedCode(path: string, params?: EmbedParams): string {
	const baseUrl = getBaseUrl();
	const iframeId = genIframeId();
	const qs = params ? new URLSearchParams(normalizePakkiEmbedParams(params)).toString() : '';
	const src = `${baseUrl}${path}${qs ? `?${qs}` : ''}`;
	return [
		`<iframe src="${src}" data-misskey-embed-id="${iframeId}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" style="border: none; width: 100%; max-width: 500px; height: 300px; color-scheme: light dark;"></iframe>`,
		`<script defer src="${baseUrl}/embed.js"></script>`,
	].join('\n');
}

export type PakkiEmbedCodeDialogProps = {
	entity: EmbeddableEntity;
	id: string;
	params?: EmbedParams;
	onClosed?: () => void;
};

export function PakkiEmbedCodeDialog({
	entity,
	id,
	params,
	onClosed,
}: PakkiEmbedCodeDialogProps) {
	const modalRef = useRef<PakkiModalWindowHandle | null>(null);
	const resizerRootRef = useRef<HTMLDivElement | null>(null);
	const iframeRef = useRef<HTMLIFrameElement | null>(null);

	const [phase, setPhase] = useState<'input' | 'result'>('input');
	const isEmbedWithScrollbar = embedRouteWithScrollbar.includes(entity);
	const [header, setHeader] = useState(params?.header ?? true);
	const [maxHeight, setMaxHeight] = useState<number>(
		params?.maxHeight != null && params.maxHeight !== 0 ? params.maxHeight : (isEmbedWithScrollbar ? 700 : 500),
	);
	const [colorMode, setColorMode] = useState<'auto' | 'light' | 'dark'>(params?.colorMode ?? 'auto');
	const [rounded, setRounded] = useState(params?.rounded ?? true);
	const [border, setBorder] = useState(params?.border ?? true);
	const [previewParams, setPreviewParams] = useState<EmbedParams>(params ?? {});
	const [iframeLoading, setIframeLoading] = useState(true);
	const [iframeHeight, setIframeHeight] = useState(300);
	const [iframeScale, setIframeScale] = useState(1);
	const [resultCode, setResultCode] = useState('');

	const paramsForUrl = useMemo<EmbedParams>(() => ({
		header,
		maxHeight: isEmbedWithScrollbar && Number.isFinite(maxHeight) ? Math.max(0, maxHeight) : undefined,
		colorMode: colorMode === 'auto' ? undefined : colorMode,
		rounded,
		border,
	}), [border, colorMode, header, isEmbedWithScrollbar, maxHeight, rounded]);

	const embedPreviewUrl = useMemo(() => {
		const search = new URLSearchParams(normalizePakkiEmbedParams(previewParams));
		if (search.has('maxHeight')) {
			const parsed = Number.parseInt(search.get('maxHeight') ?? '0', 10);
			search.set('maxHeight', parsed === 0 ? '500' : String(Math.min(parsed, 700)));
		}
		const qs = search.toString();
		return `${getBaseUrl()}/embed/${entity}/${id}${qs ? `?${qs}` : ''}`;
	}, [entity, id, previewParams]);

	const recalcScale = useCallback((heightPx: number) => {
		const root = resizerRootRef.current;
		if (!root || heightPx <= 0) return;
		const previewWidth = Math.max(120, root.clientWidth - 40);
		const previewHeight = Math.max(120, root.clientHeight - 40);
		const scale = Math.min(previewWidth / 500, previewHeight / heightPx, 1);
		setIframeScale(Number.isFinite(scale) && scale > 0 ? scale : 1);
	}, []);

	useEffect(() => {
		const onMessage = (event: MessageEvent) => {
			const win = iframeRef.current?.contentWindow;
			if (!win || event.source !== win) return;
			const msg = event.data as { type?: string; payload?: { height?: number } } | null;
			if (msg?.type === 'misskey:embed:ready') {
				win.postMessage({
					type: 'misskey:embedParent:registerIframeId',
					payload: { iframeId: 'embedCodeGen' },
				}, '*');
			} else if (msg?.type === 'misskey:embed:changeHeight' && typeof msg.payload?.height === 'number') {
				setIframeHeight(msg.payload.height);
				recalcScale(msg.payload.height);
				setIframeLoading(false);
			}
		};
		window.addEventListener('message', onMessage);
		return () => window.removeEventListener('message', onMessage);
	}, [recalcScale]);

	useEffect(() => {
		const el = resizerRootRef.current;
		if (!el || typeof ResizeObserver !== 'function') return undefined;
		const obs = new ResizeObserver(() => recalcScale(iframeHeight));
		obs.observe(el);
		return () => obs.disconnect();
	}, [iframeHeight, recalcScale]);

	const handleClose = useCallback(() => {
		modalRef.current?.close();
	}, []);

	const handleApplyPreview = useCallback(() => {
		setIframeLoading(true);
		setPreviewParams(paramsForUrl);
	}, [paramsForUrl]);

	const handleGenerate = useCallback(() => {
		setResultCode(getPakkiEmbedCode(`/embed/${entity}/${id}`, paramsForUrl));
		setPhase('result');
	}, [entity, id, paramsForUrl]);

	const handleCopy = useCallback(() => {
		copyPakkiClipboardText(resultCode);
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [resultCode]);

	return h(PakkiModalWindow, {
		ref: modalRef,
		width: 1000,
		height: 600,
		header: h('span', null, h('i', { className: 'ti ti-code', style: { marginRight: '0.5em' } }), pakkiI18n.ts._embedCodeGen.title),
		onClick: handleClose,
		onClose: handleClose,
		onEsc: handleClose,
		onClosed,
	},
	phase === 'input'
		? h('div', { className: styles.previewWithControlsGrid, 'data-pakki-embed-dialog': id },
			h('div', { className: styles.previewStage },
				h('div', { className: cx('_acrylic', styles.previewBadge) }, pakkiI18n.ts.preview),
				iframeLoading && h('div', { className: styles.previewLoadingMask }, h(PakkiLoading)),
				h('div', { ref: resizerRootRef, className: styles.embedPreviewResizerRoot },
					h('div', {
						className: styles.embedPreviewResizer,
						style: { transform: `translate(-50%, -50%) scale(${iframeScale})` },
					},
					h('iframe', {
						ref: iframeRef,
						src: embedPreviewUrl,
						className: styles.embedPreviewIframe,
						style: { height: `${iframeHeight}px` },
						onLoad: () => {
							window.setTimeout(() => setIframeLoading(false), 600);
						},
					}),
					),
				),
			),
			h('div', { className: styles.previewControlsPane },
				h('div', { className: '_gaps' },
					isEmbedWithScrollbar && h(PakkiInput, {
						value: maxHeight,
						type: 'number',
						min: 0,
						label: pakkiI18n.ts._embedCodeGen.maxHeight,
						suffix: 'px',
						caption: pakkiI18n.ts._embedCodeGen.maxHeightDescription,
						onChange: (next) => setMaxHeight(Math.max(0, Number(next) || 0)),
					}),
					h(PakkiSelect, {
						items: [
							{ value: 'auto', label: pakkiI18n.ts.syncDeviceDarkMode },
							{ value: 'light', label: pakkiI18n.ts.light },
							{ value: 'dark', label: pakkiI18n.ts.dark },
						],
						value: colorMode,
						label: pakkiI18n.ts.theme,
						onChange: (next) => setColorMode(next as 'auto' | 'light' | 'dark'),
					}),
					isEmbedWithScrollbar && h(PakkiSwitch, {
						checked: header,
						onChange: setHeader,
					}, pakkiI18n.ts._embedCodeGen.header),
					h(PakkiSwitch, {
						checked: rounded,
						onChange: setRounded,
					}, pakkiI18n.ts._embedCodeGen.rounded),
					h(PakkiSwitch, {
						checked: border,
						onChange: setBorder,
					}, pakkiI18n.ts._embedCodeGen.border),
					isEmbedWithScrollbar && (!maxHeight || maxHeight <= 0) && h(PakkiInfo, { warn: true }, pakkiI18n.ts._embedCodeGen.maxHeightWarn),
					isEmbedWithScrollbar && (maxHeight <= 0 || maxHeight > 700) && h(PakkiInfo, null, pakkiI18n.ts._embedCodeGen.previewIsNotActual),
					h('div', { className: '_buttons' },
						h(PakkiButton, {
							disabled: iframeLoading,
							onClick: handleApplyPreview,
						}, pakkiI18n.ts._embedCodeGen.applyToPreview),
						h(PakkiButton, {
							primary: true,
							disabled: iframeLoading,
							onClick: handleGenerate,
						}, pakkiI18n.ts._embedCodeGen.generateCode, ' ', h('i', { className: 'ti ti-arrow-right' })),
					),
				),
			),
		)
		: h('div', { className: styles.embedResultRoot },
			h('div', { className: '_gaps', style: { width: '100%' } },
				h('div', { className: styles.embedResultIcon }, h('i', { className: 'ti ti-check' })),
				h('div', { className: styles.embedResultHeading }, pakkiI18n.ts._embedCodeGen.codeGenerated),
				h('div', { className: styles.embedResultDesc }, pakkiI18n.ts._embedCodeGen.codeGeneratedDescription),
				h('pre', {
					className: '_code _selectableAtomic',
					style: {
						margin: 0,
						padding: '12px',
						borderRadius: 'var(--pakki-radius-md)',
						cornerShape: 'var(--pakki-corner)',
						background: 'var(--MI_THEME-panel)',
						overflowX: 'auto',
						whiteSpace: 'pre-wrap',
						wordBreak: 'break-all',
					},
				}, h('code', null, resultCode)),
				h('div', { className: '_buttonsCenter' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						onClick: handleCopy,
					}, h('i', { className: 'ti ti-copy' }), ' ', pakkiI18n.ts.copy),
					h(PakkiButton, {
						rounded: true,
						transparent: true,
						onClick: handleClose,
					}, pakkiI18n.ts.close),
				),
			),
		),
	);
}

export function pakkiOpenEmbedCodeDialog(
	entity: EmbeddableEntity,
	id: string,
	params?: EmbedParams,
): Promise<void> {
	const resolvedParams = { ...params };
	if (embedRouteWithScrollbar.includes(entity) && resolvedParams.maxHeight == null) {
		resolvedParams.maxHeight = 700;
	}
	if (typeof window !== 'undefined' && window.innerWidth < MOBILE_THRESHOLD) {
		copyPakkiClipboardText(getPakkiEmbedCode(`/embed/${entity}/${id}`, resolvedParams));
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		mountPakkiOverlay((dispose) => h(PakkiEmbedCodeDialog, {
			entity,
			id,
			params: resolvedParams,
			onClosed: () => {
				dispose();
				resolve();
			},
		}));
	});
}
