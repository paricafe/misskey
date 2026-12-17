/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../core/runtime.js';
import { useOptionalPakkiSettingsBridge } from '../../core/settings-context.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiCode } from '../../mfm/PakkiMfmLeafNodes.js';
import { parseMfmCached, resolveMfmLocalUrl, usePakkiMfmContext } from '../../mfm/mfm-context.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { PakkiUrlPreview } from '../../note/PakkiUrlPreview.js';
import { openExternalLinkMenu } from '../../overlays/PakkiExternalLink.js';
import { PakkiModalWindow } from '../../overlays/PakkiModalWindow.js';
import { pakkiAlert, pakkiSelectDialog, pakkiToast } from '../../overlays/PakkiOverlayHost.js';
import { resolveExternalLink } from '../../runtime/external-link.js';
import { sanitizeSameOriginPath } from '../../runtime/safe-url.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiStickyContainer } from '../../ui/PakkiStickyContainer.js';
import { PakkiTabs } from '../../ui/PakkiTabs.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { PakkiUserCard } from '../shared/PakkiUserCard.js';
import { extractUrlFromMfm, isRemoteHandleCandidate, isSafeHttpUrl } from './tools-helpers.js';
import styles from './pakki-tools.module.scss';
import type { PakkiApShowResponse } from './tools-helpers.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiQrScannerHandle } from '../../core/settings-context.js';
import type { ChangeEvent, MouseEvent as ReactMouseEvent } from 'react';

const LIST_RERENDER_INTERVAL_MS = 1500;
const MAX_TRACKED_URIS = 30;

type QrReadResultTab = 'users' | 'notes' | 'all';

type PakkiQrReadRawItemProps = {
	data: string;
	onInspect: (data: string) => void;
};

function PakkiQrReadRawItem({ data, onInspect }: PakkiQrReadRawItemProps) {
	const [viewTab, setViewTab] = useState<'mfm' | 'raw'>('mfm');
	const urls = useMemo(() => extractUrlFromMfm(parseMfmCached(data)), [data]);
	const previewTitle = data.split('\n')[0] || data;

	const itemTabs = useMemo<readonly PakkiTab<'mfm' | 'raw'>[]>(() => [
		{ key: 'mfm', title: pakkiI18n.ts._qr.mfm, icon: 'ti ti-align-left' },
		{ key: 'raw', title: pakkiI18n.ts._qr.raw, icon: 'ti ti-code' },
	], []);

	return h('div', { className: styles.qrRawItemCard, 'data-pakki-qr-raw-item': 'true' },
		h('div', { className: styles.qrRawItemHeader },
			h('button', {
				type: 'button',
				className: cx('_button', styles.qrRawTrigger),
				'data-testid': 'qr-raw-inspect',
				onClick: () => onInspect(data),
			},
			h('i', { className: 'ti ti-qrcode', 'aria-hidden': true }),
			h('span', { className: styles.qrRawPreviewLine }, previewTitle),
			),
			h(PakkiButton, {
				small: true,
				rounded: true,
				ariaLabel: pakkiI18n.ts.details,
				dataTestId: 'qr-raw-inspect-btn',
				onClick: () => onInspect(data),
			}, h('i', { className: 'ti ti-zoom-in', 'aria-hidden': true })),
		),
		h(PakkiFolder, {
			defaultOpen: true,
			withSpacer: false,
			label: previewTitle,
			header: h(PakkiTabs<'mfm' | 'raw'>, {
				tabs: itemTabs,
				tab: viewTab,
				onTabChange: (next) => setViewTab(next),
			}),
		},
		viewTab === 'mfm'
			? h('div', { className: styles.stackSm },
				h(PakkiMfm, { text: data, nyaize: false }),
				urls.map((url) => h(PakkiUrlPreview, {
					key: url,
					url,
					compact: true,
					detail: false,
				})),
			)
			: h('div', null,
				h(PakkiCode, { code: data, lang: 'text' }),
			),
		),
	);
}

export type PakkiQrReadPanelProps = {
	onNavigate?: (path: string) => void;
};

export function PakkiQrReadPanel({ onNavigate }: PakkiQrReadPanelProps) {
	const bridge = useOptionalPakkiBridge();
	const settings = useOptionalPakkiSettingsBridge();
	const mfmCtx = usePakkiMfmContext();
	const localUrl = resolveMfmLocalUrl(mfmCtx);
	const qrScanner = settings?.qrScanner;

	const videoRef = useRef<HTMLVideoElement | null>(null);
	const overlayRef = useRef<HTMLDivElement | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const scannerRef = useRef<PakkiQrScannerHandle | null>(null);

	const mountedRef = useRef(true);
	const initializeIdRef = useRef(0);
	const currentCameraIdRef = useRef<string | null>(null);
	const alertLockRef = useRef(false);
	const throttleTimerRef = useRef<number | null>(null);
	const updateRequiredRef = useRef(false);

	const rawSetRef = useRef<Set<string>>(new Set());
	const urisRef = useRef<string[]>([]);
	const sourcesRef = useRef<Map<string, PakkiApShowResponse | null>>(new Map());

	const [tab, setTab] = useState<QrReadResultTab>('users');
	const [rawList, setRawList] = useState<string[]>([]);
	const [users, setUsers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [notes, setNotes] = useState<Misskey.entities.Note[]>([]);
	const [qrStarted, setQrStarted] = useState(false);
	const [flashCanToggle, setFlashCanToggle] = useState(false);
	const [flash, setFlash] = useState(false);
	const [inspectedRaw, setInspectedRaw] = useState<string | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (throttleTimerRef.current != null && typeof window !== 'undefined') {
				window.clearTimeout(throttleTimerRef.current);
				throttleTimerRef.current = null;
			}
		};
	}, []);

	const updateLists = useCallback(() => {
		if (!mountedRef.current) return;
		const nextUsers: Misskey.entities.UserDetailed[] = [];
		const nextNotes: Misskey.entities.Note[] = [];
		const seenUserIds = new Set<string>();
		const seenNoteIds = new Set<string>();

		for (const uri of urisRef.current) {
			const entry = sourcesRef.current.get(uri);
			if (!entry) continue;
			if (entry.type === 'User' && entry.object && !seenUserIds.has(entry.object.id)) {
				seenUserIds.add(entry.object.id);
				nextUsers.push(entry.object as Misskey.entities.UserDetailed);
			} else if (entry.type === 'Note' && entry.object && !seenNoteIds.has(entry.object.id)) {
				seenNoteIds.add(entry.object.id);
				nextNotes.push(entry.object);
			}
		}

		setUsers(nextUsers);
		setNotes(nextNotes);
		updateRequiredRef.current = false;
	}, []);

	const scheduleListUpdate = useCallback(() => {
		if (throttleTimerRef.current != null) {
			updateRequiredRef.current = true;
			return;
		}
		updateLists();
		if (typeof window === 'undefined') return;
		throttleTimerRef.current = window.setTimeout(() => {
			throttleTimerRef.current = null;
			if (updateRequiredRef.current) {
				updateLists();
			}
		}, LIST_RERENDER_INTERVAL_MS);
	}, [updateLists]);

	useEffect(() => {
		if (throttleTimerRef.current != null && typeof window !== 'undefined') {
			window.clearTimeout(throttleTimerRef.current);
			throttleTimerRef.current = null;
		}
		updateLists();
	}, [tab, updateLists]);

	const processResult = useCallback(async (raw: string) => {
		const trimmed = raw.trim();
		if (!trimmed) return;

		const alreadySeen = rawSetRef.current.has(trimmed);
		if (!alreadySeen) {
			rawSetRef.current.add(trimmed);
			setRawList(Array.from(rawSetRef.current).reverse());
		}

		let isUrl = false;
		try {
			new URL(trimmed);
			isUrl = true;
		} catch {
			isUrl = false;
		}

		const isAcctHandle = !isUrl && isRemoteHandleCandidate(trimmed);
		if (!isUrl && !isAcctHandle) {
			if (!alreadySeen) {
				setTab('all');
			}
			return;
		}

		if (urisRef.current[0] !== trimmed) {
			urisRef.current = [
				trimmed,
				...urisRef.current.slice(0, MAX_TRACKED_URIS - 1).filter((item) => item !== trimmed),
			];
			scheduleListUpdate();
		}

		if (sourcesRef.current.has(trimmed)) return;
		sourcesRef.current.set(trimmed, null);

		try {
			if (isUrl) {
				const data = await pakkiApi<PakkiApShowResponse>('ap/show', { uri: trimmed });
				if (!mountedRef.current) return;
				if (data?.type === 'User') {
					sourcesRef.current.set(trimmed, data);
					setTab('users');
					updateLists();
				} else if (data?.type === 'Note') {
					sourcesRef.current.set(trimmed, data);
					setTab('notes');
					updateLists();
				} else {
					setTab('all');
				}
			} else {
				const parsed = Misskey.acct.parse(trimmed);
				const user = await pakkiApi<Misskey.entities.UserDetailed>('users/show', parsed);
				if (!mountedRef.current) return;
				sourcesRef.current.set(trimmed, { type: 'User', object: user });
				setTab('users');
				updateLists();
			}
		} catch {
			if (!mountedRef.current) return;
			setTab('all');
		}
	}, [scheduleListUpdate, updateLists]);

	const syncFlashState = useCallback(async (scanner: PakkiQrScannerHandle, initId: number) => {
		try {
			const hasFlash = scanner.hasFlash ? await scanner.hasFlash() : false;
			if (!mountedRef.current || initId !== initializeIdRef.current) return;
			setFlashCanToggle(Boolean(hasFlash));
			setFlash(Boolean(scanner.isFlashOn?.()));
		} catch {
			if (!mountedRef.current || initId !== initializeIdRef.current) return;
			setFlashCanToggle(false);
			setFlash(false);
		}
	}, []);

	const startQr = useCallback(async () => {
		const scanner = scannerRef.current;
		if (!scanner) return;
		const currentId = ++initializeIdRef.current;
		setQrStarted(false);
		try {
			await scanner.start();
			if (!mountedRef.current || currentId !== initializeIdRef.current) return;
			setQrStarted(true);
			await syncFlashState(scanner, currentId);
		} catch (err) {
			if (!mountedRef.current || currentId !== initializeIdRef.current) return;
			setQrStarted(false);
			void pakkiAlert({
				type: 'error',
				text: err instanceof Error ? err.message : String(err),
			});
		}
	}, [syncFlashState]);

	const stopQr = useCallback(() => {
		initializeIdRef.current += 1;
		scannerRef.current?.stop();
		setQrStarted(false);
	}, []);

	useEffect(() => {
		if (!qrScanner || !videoRef.current) return undefined;
		let cancelled = false;
		const currentId = ++initializeIdRef.current;

		const init = async () => {
			try {
				const handle = await qrScanner.create(
					videoRef.current!,
					(decoded) => {
						void processResult(decoded);
					},
					{
						overlay: overlayRef.current,
						onDecodeError: (err) => {
							const text = String(err);
							if (text.includes('No QR code found')) return;
							if (alertLockRef.current) return;
							alertLockRef.current = true;
							void pakkiAlert({
								type: 'error',
								text,
							}).finally(() => {
								alertLockRef.current = false;
							});
						},
					},
				);

				if (cancelled || !mountedRef.current || currentId !== initializeIdRef.current) {
					handle.destroy();
					return;
				}
				scannerRef.current = handle;
				await handle.start();
				if (cancelled || !mountedRef.current || currentId !== initializeIdRef.current) return;
				setQrStarted(true);
				await syncFlashState(handle, currentId);
			} catch (err) {
				if (cancelled || !mountedRef.current) return;
				setQrStarted(false);
				void pakkiAlert({
					type: 'error',
					text: err instanceof Error ? err.message : String(err),
				});
			}
		};

		void init();

		return () => {
			cancelled = true;
			initializeIdRef.current += 1;
			if (scannerRef.current) {
				scannerRef.current.destroy();
				scannerRef.current = null;
			}
		};
	}, [processResult, qrScanner, syncFlashState]);

	useEffect(() => {
		if (typeof window === 'undefined' || !qrScanner) return undefined;
		const onVisibilityChange = () => {
			if (!scannerRef.current) return;
			if (window.document.visibilityState === 'hidden') {
				stopQr();
			} else if (window.document.visibilityState === 'visible') {
				void startQr();
			}
		};
		window.document.addEventListener('visibilitychange', onVisibilityChange);
		return () => {
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
		};
	}, [qrScanner, startQr, stopQr]);

	const handleUploadClick = useCallback(() => {
		if (!qrScanner) return;
		if (fileInputRef.current) {
			fileInputRef.current.value = '';
			fileInputRef.current.click();
		}
	}, [qrScanner]);

	const handleFileChange = useCallback(async (ev: ChangeEvent<HTMLInputElement>) => {
		const files = Array.from(ev.target.files ?? []);
		ev.target.value = '';
		if (!qrScanner || files.length === 0) return;

		for (const file of files) {
			try {
				const decoded = await qrScanner.scanImage(file);
				await processResult(decoded);
			} catch (err) {
				const text = String(err);
				if (text.includes('No QR code found')) {
					void pakkiAlert({
						type: 'info',
						text: pakkiI18n.ts._qr.noQrCodeFound,
					});
				} else {
					void pakkiAlert({
						type: 'error',
						text,
					});
				}
			}
		}
	}, [processResult, qrScanner]);

	const handleChooseCamera = useCallback(async () => {
		if (!qrScanner || !scannerRef.current) return;
		const cameras = await qrScanner.listCameras(true);
		if (cameras.length === 0) {
			void pakkiAlert({
				type: 'error',
				text: pakkiI18n.ts.somethingHappened,
			});
			return;
		}
		const selected = await pakkiSelectDialog<string>({
			title: pakkiI18n.ts._qr.chooseCamera,
			default: currentCameraIdRef.current ?? cameras[0]?.id ?? null,
			items: cameras.map((cam) => ({
				label: cam.label || cam.id,
				value: cam.id,
			})),
		});
		if (selected.canceled || selected.result == null) return;
		currentCameraIdRef.current = selected.result;
		const currentId = ++initializeIdRef.current;
		await scannerRef.current.setCamera(selected.result);
		await syncFlashState(scannerRef.current, currentId);
	}, [qrScanner, syncFlashState]);

	const handleToggleFlash = useCallback(async (nextFlash: boolean) => {
		const scanner = scannerRef.current;
		if (!scanner || !flashCanToggle) return;
		setFlash(nextFlash);
		try {
			if (nextFlash) {
				await scanner.turnFlashOn?.();
			} else {
				await scanner.turnFlashOff?.();
			}
		} catch {
			setFlash(Boolean(scanner.isFlashOn?.()));
		}
	}, [flashCanToggle]);

	const resultTabs = useMemo<readonly PakkiTab<QrReadResultTab>[]>(() => [
		{ key: 'users', title: pakkiI18n.ts.users },
		{ key: 'notes', title: pakkiI18n.ts.notes },
		{ key: 'all', title: pakkiI18n.ts.all },
	], []);

	const inspectedSafeLink = useMemo(() => {
		if (!inspectedRaw) return null;
		const trimmed = inspectedRaw.trim();
		const candidate = !/\s/u.test(trimmed) && isSafeHttpUrl(trimmed)
			? trimmed
			: extractUrlFromMfm(parseMfmCached(inspectedRaw)).find(isSafeHttpUrl);
		if (!candidate) return null;
		const localPath = sanitizeSameOriginPath(candidate, localUrl);
		const url = localPath ? new URL(candidate) : resolveExternalLink(candidate, localUrl);
		return url ? { url, localPath } : null;
	}, [inspectedRaw, localUrl]);

	const handleOpenInspectedLink = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		if (!inspectedSafeLink) return;
		const { url, localPath } = inspectedSafeLink;
		if (localPath) {
			setInspectedRaw(null);
			if (onNavigate) {
				onNavigate(localPath);
			} else {
				bridge?.actions.navigate(localPath);
			}
			return;
		}
		openExternalLinkMenu(url.href, ev.currentTarget);
	}, [bridge, inspectedSafeLink, onNavigate]);

	return h('div', { className: styles.qrReadRoot, 'data-pakki-qr-read': 'true' },
		qrScanner
			? h('div', { className: styles.qrReadViewport },
				h('video', {
					ref: videoRef,
					className: styles.qrReadVideo,
					autoPlay: true,
					muted: true,
					playsInline: true,
				}),
				h('div', { ref: overlayRef, className: styles.qrReadOverlay }),
				h('input', {
					ref: fileInputRef,
					type: 'file',
					accept: 'image/*',
					multiple: true,
					className: styles.qrHiddenFileInput,
					onChange: (ev: ChangeEvent<HTMLInputElement>) => {
						void handleFileChange(ev);
					},
				}),
				h('div', { className: styles.qrReadControls },
					h(PakkiButton, {
						iconOnly: true,
						title: pakkiI18n.ts._qr.scanFile,
						ariaLabel: pakkiI18n.ts._qr.scanFile,
						dataTestId: 'qr-read-upload',
						onClick: handleUploadClick,
					}, h('i', { className: 'ti ti-photo-plus', 'aria-hidden': true })),
					qrStarted
						? h(PakkiButton, {
							iconOnly: true,
							title: pakkiI18n.ts._qr.stopQr,
							ariaLabel: pakkiI18n.ts._qr.stopQr,
							dataTestId: 'qr-read-stop',
							onClick: stopQr,
						}, h('i', { className: 'ti ti-player-pause', 'aria-hidden': true }))
						: h(PakkiButton, {
							iconOnly: true,
							danger: true,
							title: pakkiI18n.ts._qr.startQr,
							ariaLabel: pakkiI18n.ts._qr.startQr,
							dataTestId: 'qr-read-start',
							onClick: () => {
								void startQr();
							},
						}, h('i', { className: 'ti ti-player-play', 'aria-hidden': true })),
					h(PakkiButton, {
						iconOnly: true,
						title: pakkiI18n.ts._qr.chooseCamera,
						ariaLabel: pakkiI18n.ts._qr.chooseCamera,
						dataTestId: 'qr-read-camera',
						onClick: () => {
							void handleChooseCamera();
						},
					}, h('i', { className: 'ti ti-camera-rotate', 'aria-hidden': true })),
					!flashCanToggle
						? h(PakkiButton, {
							iconOnly: true,
							disabled: true,
							title: pakkiI18n.ts._qr.cannotToggleFlash,
							ariaLabel: pakkiI18n.ts._qr.cannotToggleFlash,
							dataTestId: 'qr-read-flash-disabled',
						}, h('i', { className: 'ti ti-bolt', 'aria-hidden': true }))
						: h(PakkiButton, {
							iconOnly: true,
							title: flash ? pakkiI18n.ts._qr.turnOffFlash : pakkiI18n.ts._qr.turnOnFlash,
							ariaLabel: flash ? pakkiI18n.ts._qr.turnOffFlash : pakkiI18n.ts._qr.turnOnFlash,
							dataTestId: 'qr-read-flash-toggle',
							onClick: () => {
								void handleToggleFlash(!flash);
							},
						}, h('i', { className: flash ? 'ti ti-bolt-filled' : 'ti ti-bolt-off', 'aria-hidden': true })),
				),
			)
			: h('div', { 'data-pakki-qr-scanner-unavailable': 'true' },
				h(PakkiInfo, null, pakkiI18n.ts._qr.cannotToggleFlash),
			),

		h(PakkiStickyContainer, {
			header: h(PakkiTabs<QrReadResultTab>, {
				tabs: resultTabs,
				tab,
				onTabChange: setTab,
			}),
		},
		h('div', { className: styles.qrResultsPanel },
			tab === 'users' && (users.length > 0
				? h('div', { className: styles.qrUsersGrid },
					users.map((user) => h(PakkiUserCard, {
						key: user.id,
						user,
						onNavigate,
					})),
				)
				: h(PakkiResult, { type: 'empty', emptyIcon: 'people', text: pakkiI18n.ts.noUsers })),

			tab === 'notes' && (notes.length > 0
				? h('div', { className: styles.stackMd },
					notes.map((note) => h('div', { key: note.id, className: styles.noteWrap },
						h(PakkiNote, { note }),
					)),
				)
				: h(PakkiResult, { type: 'empty', emptyIcon: 'notes', text: pakkiI18n.ts.noNotes })),

			tab === 'all' && (rawList.length > 0
				? h('div', { className: styles.stackSm },
					rawList.map((raw) => h(PakkiQrReadRawItem, {
						key: raw,
						data: raw,
						onInspect: setInspectedRaw,
					})),
				)
				: h(PakkiResult, { type: 'empty' })),
		),
		),

		inspectedRaw != null && h(PakkiModalWindow, {
			width: 520,
			height: 460,
			header: pakkiI18n.ts._qr.raw,
			onClose: () => setInspectedRaw(null),
			onEsc: () => setInspectedRaw(null),
			onClick: () => setInspectedRaw(null),
		},
		h('div', { className: styles.qrModalBody, 'data-pakki-qr-raw-modal': 'true' },
			h('pre', { className: cx('_selectable', styles.qrModalPre) },
				h('code', null, inspectedRaw),
			),
			h('div', { className: styles.inlineActions },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					dataTestId: 'qr-raw-copy',
					onClick: () => {
						copyPakkiClipboardText(inspectedRaw);
						pakkiToast(pakkiI18n.ts.copiedToClipboard);
					},
				}, h('i', { className: 'ti ti-copy', 'aria-hidden': true }), ' ', pakkiI18n.ts.copy),
				inspectedSafeLink && h(PakkiButton, {
					rounded: true,
					dataTestId: 'qr-raw-open-link',
					onClick: handleOpenInspectedLink,
				}, h('i', { className: inspectedSafeLink.localPath ? 'ti ti-link' : 'ti ti-external-link', 'aria-hidden': true }), ' ', inspectedSafeLink.url.host),
			),
		),
		),
	);
}
