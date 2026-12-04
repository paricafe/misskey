/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { qrcode } from 'etiket/qr';
import QrScanner from 'qr-scanner';
import s from './tools.module.scss';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { navigateTo, updateDocumentTitle } from '@/core/router.js';
import { useSession } from '@/core/session.js';
import { Button, Icon, Input, SectionCard, Select, Tabs, Textarea } from '@/ui/index.js';
import { PageWithHeader } from '@/views/PageWithHeader.js';

type QrTab = 'generate' | 'scan';

export function QrView({ initialText }: { initialText?: string }): ReactElement {
	const { account } = useSession();
	const defaultUrl = initialText || (account ? `${window.location.origin}/@${account.username}` : window.location.origin);
	const [tab, setTab] = useState<QrTab>('generate');
	const [text, setText] = useState(defaultUrl);
	const [fgColor, setFgColor] = useState('#111111');
	const [bgColor, setBgColor] = useState('#ffffff');

	const videoRef = useRef<HTMLVideoElement | null>(null);
	const scannerRef = useRef<QrScanner | null>(null);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const [cameraActive, setCameraActive] = useState(false);
	const [cameras, setCameras] = useState<QrScanner.Camera[]>([]);
	const [selectedCamera, setSelectedCamera] = useState('');
	const [hasFlash, setHasFlash] = useState(false);
	const [scannedResult, setScannedResult] = useState<string | null>(null);
	const [scanError, setScanError] = useState<string | null>(null);

	useEffect(() => {
		updateDocumentTitle(i18n.ts.qr);
	}, []);

	const svgString = useMemo(() => {
		try {
			return qrcode(text || window.location.origin, {
				color: fgColor,
				background: bgColor,
				size: 240,
			} as unknown as Parameters<typeof qrcode>[1]);
		} catch {
			return '';
		}
	}, [text, fgColor, bgColor]);

	const svgDataUri = useMemo(
		() => (svgString ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}` : ''),
		[svgString],
	);

	function stopScanner(): void {
		if (scannerRef.current) {
			scannerRef.current.destroy();
			scannerRef.current = null;
		}
		setCameraActive(false);
		setHasFlash(false);
	}

	useEffect(() => {
		if (tab !== 'scan') {
			stopScanner();
		}
		return () => {
			stopScanner();
		};
	}, [tab]);

	async function startCamera(): Promise<void> {
		if (!videoRef.current) return;
		stopScanner();
		setScanError(null);
		try {
			const scanner = new QrScanner(
				videoRef.current,
				(res) => {
					setScannedResult(res.data);
				},
				{
					returnDetailedScanResult: true,
					highlightScanRegion: true,
					highlightCodeOutline: true,
				},
			);
			scannerRef.current = scanner;
			await scanner.start();
			setCameraActive(true);
			const list = await QrScanner.listCameras(true).catch(() => []);
			setCameras(list);
			if (list[0]) setSelectedCamera(list[0].id);
			setHasFlash(await scanner.hasFlash().catch(() => false));
		} catch (err) {
			setScanError(err instanceof Error ? err.message : pk('无法访问摄像头。', 'Unable to access camera.', 'カメラにアクセスできません。'));
			stopScanner();
		}
	}

	async function switchCamera(camId: string): Promise<void> {
		setSelectedCamera(camId);
		if (scannerRef.current) {
			await scannerRef.current.setCamera(camId);
		}
	}

	async function scanUploadedFile(file: File): Promise<void> {
		setScanError(null);
		try {
			const res = await QrScanner.scanImage(file, { returnDetailedScanResult: true });
			setScannedResult(res.data);
			showToast(pk('已识别二维码！', 'QR code decoded!', 'QR コードを読み取りました！'), 'success');
		} catch (err) {
			setScanError(err instanceof Error ? err.message : i18n.ts._qr.noQrCodeFound);
		}
	}

	function openScannedTarget(raw: string): void {
		try {
			const url = new URL(raw, window.location.origin);
			if (url.origin === window.location.origin) {
				navigateTo(`${url.pathname}${url.search}${url.hash}`);
				return;
			}
			if (url.protocol === 'http:' || url.protocol === 'https:') {
				navigateTo(`/lookup?uri=${encodeURIComponent(raw)}`);
			}
		} catch {
			if (raw.startsWith('@')) {
				navigateTo(`/lookup?uri=${encodeURIComponent(raw)}`);
			}
		}
	}

	function downloadSvg(): void {
		if (!svgDataUri) return;
		const a = window.document.createElement('a');
		a.href = svgDataUri;
		a.download = 'misskey-qr.svg';
		a.click();
	}

	return (
		<PageWithHeader title={i18n.ts.qr}>
			<div className={s.page}>
				<Tabs<QrTab>
					value={tab}
					onChange={setTab}
					items={[
						{ key: 'generate', label: i18n.ts._qr.showTabTitle, icon: 'qrcode' },
						{ key: 'scan', label: i18n.ts._qr.readTabTitle, icon: 'camera' },
					]}
				/>

				{tab === 'generate' ? (
					<div className={s.split}>
						<SectionCard title={pk('二维码内容与预设', 'QR Content & Presets', 'QR コードの内容とプリセット')} icon="qrcode">
							<div className={s.stack}>
								<Textarea label={pk('文本或链接', 'Text or URL', 'テキストまたは URL')} value={text} onChange={setText} />
								<div className={s.row}>
									{account ? (
										<button
											type="button"
											className={s.chipBtn}
											onClick={() => setText(`${window.location.origin}/@${account.username}`)}
										>
											{pk('我的个人主页', 'My Profile', '自分のプロフィール')}
										</button>
									) : null}
									<button
										type="button"
										className={s.chipBtn}
										onClick={() => setText(window.location.origin)}
									>
										{pk('服务器地址', 'Server URL', 'サーバー URL')}
									</button>
								</div>
								<div className={s.colorGrid}>
									<label className={s.colorField}>
										<input
											className={s.colorPicker}
											type="color"
											value={fgColor}
											onChange={(ev) => setFgColor(ev.target.value)}
										/>
										<span>{pk('前景色', 'Foreground', '前景色')}</span>
									</label>
									<label className={s.colorField}>
										<input
											className={s.colorPicker}
											type="color"
											value={bgColor}
											onChange={(ev) => setBgColor(ev.target.value)}
										/>
										<span>{pk('背景色', 'Background', '背景色')}</span>
									</label>
								</div>
							</div>
						</SectionCard>

						<SectionCard title={pk('预览与导出', 'Preview & Export', 'プレビューとエクスポート')} icon="download">
							<div className={s.stack}>
								<div className={s.qrFrame} style={{ background: bgColor }}>
									{svgDataUri ? <img className={s.qrImg} src={svgDataUri} alt={i18n.ts.qr} /> : null}
								</div>
								<div className={s.row}>
									<Button variant="primary" pill icon="download" disabled={!svgDataUri} onClick={downloadSvg}>
										{pk('下载 SVG', 'Download SVG', 'SVG をダウンロード')}
									</Button>
									<Button
										variant="tonal"
										pill
										icon="copy"
										disabled={!svgString}
										onClick={() => {
											void window.navigator.clipboard?.writeText(svgString);
											showToast(i18n.ts.copiedToClipboard, 'success');
										}}
									>
										{pk('复制 SVG', 'Copy SVG', 'SVG をコピー')}
									</Button>
								</div>
							</div>
						</SectionCard>
					</div>
				) : (
					<div className={s.stack}>
						<SectionCard title={pk('通过摄像头或图片扫描', 'Scan via Camera or Image File', 'カメラまたは画像ファイルからスキャン')} icon="camera">
							<div className={s.row}>
								{!cameraActive ? (
									<Button variant="primary" pill icon="camera" onClick={() => { void startCamera(); }}>
										{pk('开启摄像头', 'Start Camera', 'カメラを開始')}
									</Button>
								) : (
									<Button variant="danger" pill icon="player-stop" onClick={stopScanner}>
										{pk('关闭摄像头', 'Stop Camera', 'カメラを停止')}
									</Button>
								)}
								<Button variant="tonal" pill icon="upload" onClick={() => fileInputRef.current?.click()}>
									{i18n.ts._qr.scanFile}
								</Button>
								{cameraActive && hasFlash ? (
									<Button variant="default" pill icon="bolt" onClick={() => { void scannerRef.current?.toggleFlash(); }}>
										{pk('闪光灯', 'Flash', 'ライト')}
									</Button>
								) : null}
								<input
									ref={fileInputRef}
									type="file"
									accept="image/*"
									style={{ display: 'none' }}
									onChange={(ev) => {
										const f = ev.target.files?.[0];
										if (f) void scanUploadedFile(f);
									}}
								/>
							</div>

							{cameraActive && cameras.length > 1 ? (
								<Select<string>
									label={i18n.ts._qr.chooseCamera}
									value={selectedCamera}
									onChange={(id) => { void switchCamera(id); }}
									options={cameras.map((c) => ({ value: c.id, label: c.label || c.id }))}
								/>
							) : null}

							<div className={s.scannerVideoWrap}>
								<video ref={videoRef} className={s.scannerVideo} muted playsInline />
							</div>

							{scanError ? (
								<div className={s.muted} style={{ color: 'var(--MI_THEME-error, #ff6b6b)' }}>
									<Icon name="alert-circle" size={16} /> {scanError}
								</div>
							) : null}
						</SectionCard>

						{scannedResult !== null ? (
							<SectionCard title={pk('识别结果', 'Decoded Result', '読み取り結果')} icon="check">
								<Input value={scannedResult} onChange={() => {}} />
								<div className={s.row}>
									<Button variant="primary" pill icon="external-link" onClick={() => openScannedTarget(scannedResult)}>
										{pk('在 Pakki 中打开', 'Open in Pakki', 'Pakki で開く')}
									</Button>
									<Button
										variant="tonal"
										pill
										icon="copy"
										onClick={() => {
											void window.navigator.clipboard?.writeText(scannedResult);
											showToast(i18n.ts.copiedToClipboard, 'success');
										}}
									>
										{i18n.ts.copy}
									</Button>
								</div>
							</SectionCard>
						) : null}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
}
