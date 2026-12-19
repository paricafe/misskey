/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type InstallPwaCopy = {
	title: string;
	step1Phone: string;
	step1Ipad: string;
	step1Android: string;
	step2Ios: string;
	step2Android: string;
	step3: string;
	back: string;
	shareHintPhone: string;
	shareHintIpad: string;
	menuHintAndroid: string;
};

const COPY_MAP: Record<'zh-CN' | 'zh-TW' | 'ja-JP' | 'en-US', InstallPwaCopy> = {
	'zh-CN': {
		title: '安装 Web App',
		step1Phone: '点击底部工具栏中间的「分享」图标',
		step1Ipad: '点击顶部地址栏右侧的「分享」图标',
		step1Android: '点击浏览器右上角的菜单图标（⋮）',
		step2Ios: '向下滚动菜单，选择「添加到主屏幕」',
		step2Android: '在菜单中选择「安装应用」或「添加到主屏幕」',
		step3: '确认添加后，从主屏幕打开图标即可',
		back: '返回',
		shareHintPhone: '点这里打开分享菜单',
		shareHintIpad: '点击右上角分享图标',
		menuHintAndroid: '点击右上角菜单图标',
	},
	'zh-TW': {
		title: '安裝 Web App',
		step1Phone: '點擊底部工具列中間的「分享」圖示',
		step1Ipad: '點擊頂部網址列右側的「分享」圖示',
		step1Android: '點擊瀏覽器右上角的選單圖示（⋮）',
		step2Ios: '向下滑動選單，選擇「加入主畫面」',
		step2Android: '在選單中選擇「安裝應用程式」或「加入主畫面」',
		step3: '確認加入後，從主畫面開啟圖示即可',
		back: '返回',
		shareHintPhone: '點這裡開啟分享選單',
		shareHintIpad: '點擊右上角分享圖示',
		menuHintAndroid: '點擊右上角選單圖示',
	},
	'ja-JP': {
		title: 'Web App をインストール',
		step1Phone: '画面下部の中央にある「共有」ボタンをタップ',
		step1Ipad: '画面上部アドレスバー右側の「共有」ボタンをタップ',
		step1Android: 'ブラウザ右上のメニュー（⋮）をタップ',
		step2Ios: 'メニューを下にスクロールし「ホーム画面に追加」を選択',
		step2Android: '「アプリをインストール」または「ホーム画面に追加」を選択',
		step3: '追加後、ホーム画面のアイコンから起動',
		back: '戻る',
		shareHintPhone: 'ここから共有メニューを開く',
		shareHintIpad: '右上の共有アイコンをタップ',
		menuHintAndroid: '右上のメニューをタップ',
	},
	'en-US': {
		title: 'Install Web App',
		step1Phone: 'Tap the Share icon at the bottom of Safari',
		step1Ipad: 'Tap the Share icon in the top toolbar',
		step1Android: 'Tap the menu icon (⋮) in the top-right corner',
		step2Ios: 'Scroll down and tap "Add to Home Screen"',
		step2Android: 'Select "Install app" or "Add to Home screen"',
		step3: 'Confirm, then open the new icon from your Home Screen',
		back: 'Back',
		shareHintPhone: 'Tap Share below',
		shareHintIpad: 'Tap Share at the top right',
		menuHintAndroid: 'Tap the menu at the top right',
	},
};

function resolveCopy(rawLang?: string | null): { lang: string; copy: InstallPwaCopy } {
	const normalized = (rawLang ?? '').toLowerCase();
	if (normalized.startsWith('zh-tw') || normalized.startsWith('zh-hk') || normalized.startsWith('zh-hant')) {
		return { lang: 'zh-TW', copy: COPY_MAP['zh-TW'] };
	}
	if (normalized.startsWith('zh')) {
		return { lang: 'zh-CN', copy: COPY_MAP['zh-CN'] };
	}
	if (normalized.startsWith('ja')) {
		return { lang: 'ja-JP', copy: COPY_MAP['ja-JP'] };
	}
	return { lang: 'en-US', copy: COPY_MAP['en-US'] };
}

export function InstallPwaPage(props: {
	instanceName: string;
	icon: string;
	appleTouchIcon: string;
	themeColor: string;
	ticket: string | null;
	theme: 'dark' | 'light' | null;
	lang: string | null;
}) {
	const { lang, copy } = resolveCopy(props.lang);
	const manifestHref = props.ticket
		? `/manifest.json?pwa_handoff=${encodeURIComponent(props.ticket)}`
		: '/manifest.json';

	const inlineScript = [
		'(function(){',
		'var isStandalone=window.navigator.standalone===true||(window.matchMedia&&window.matchMedia("(display-mode: standalone)").matches);',
		'var params=new URLSearchParams(window.location.search);',
		'var ticket=params.get("pwa_handoff");',
		'if(isStandalone){window.location.replace(ticket?"/?pwa_handoff="+encodeURIComponent(ticket):"/");return;}',
		'var ua=navigator.userAgent||"";',
		'var isIpad=/iPad/i.test(ua)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);',
		'var isIos=isIpad||/iPhone|iPod/i.test(ua);',
		'if(isIpad){document.documentElement.dataset.platform="ipad";}',
		'else if(!isIos){document.documentElement.dataset.platform="android";}',
		'var backBtn=document.getElementById("back-btn");',
		'if(backBtn){backBtn.addEventListener("click",function(){if(window.history.length>1){window.history.back();}else{window.location.replace("/");}});}',
		'})();',
	].join('');

	const css = `
:root {
	color-scheme: ${props.theme ?? 'light dark'};
	--bg: #f4f5f7;
	--panel: #ffffff;
	--fg: #1d2026;
	--fg-sub: rgba(29, 32, 38, 0.72);
	--border: rgba(29, 32, 38, 0.1);
	--step-bg: rgba(29, 32, 38, 0.045);
	--accent: ${props.themeColor};
}
@media (prefers-color-scheme: dark) {
	:root:not([data-theme="light"]) {
		--bg: #14161b;
		--panel: #1f2229;
		--fg: #eff1f5;
		--fg-sub: rgba(239, 241, 245, 0.75);
		--border: rgba(255, 255, 255, 0.1);
		--step-bg: rgba(255, 255, 255, 0.06);
	}
}
:root[data-theme="dark"] {
	--bg: #14161b;
	--panel: #1f2229;
	--fg: #eff1f5;
	--fg-sub: rgba(239, 241, 245, 0.75);
	--border: rgba(255, 255, 255, 0.1);
	--step-bg: rgba(255, 255, 255, 0.06);
}
* { box-sizing: border-box; }
html, body {
	margin: 0;
	padding: 0;
	min-height: 100dvh;
	background: var(--bg);
	color: var(--fg);
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
body {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	padding: calc(20px + env(safe-area-inset-top, 0px)) 16px calc(76px + env(safe-area-inset-bottom, 0px));
}
.card {
	width: min(420px, 100%);
	background: var(--panel);
	border: 1px solid var(--border);
	border-radius: 18px;
	padding: 26px 22px 22px;
	box-shadow: 0 18px 48px rgba(0, 0, 0, 0.18);
	text-align: center;
}
.app-icon {
	width: 60px;
	height: 60px;
	border-radius: 14px;
	object-fit: cover;
	margin-bottom: 12px;
	box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
}
h1 {
	margin: 0;
	font-size: 20px;
	line-height: 1.3;
}
.steps {
	list-style: none;
	margin: 18px 0 20px;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 10px;
	text-align: left;
}
.steps li {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 11px 12px;
	border-radius: 12px;
	background: var(--step-bg);
	font-size: 13.5px;
	line-height: 1.45;
}
.num {
	flex: none;
	width: 24px;
	height: 24px;
	border-radius: 999px;
	background: var(--accent);
	color: #ffffff;
	font-size: 12.5px;
	font-weight: 700;
	display: inline-flex;
	align-items: center;
	justify-content: center;
}
.back {
	width: 100%;
	border: 1px solid var(--border);
	background: var(--step-bg);
	color: var(--fg);
	border-radius: 999px;
	padding: 11px 16px;
	font-size: 14px;
	font-weight: 600;
	cursor: pointer;
}
.ipad-only, .android-only { display: none; }
:root[data-platform="ipad"] .phone-only { display: none; }
:root[data-platform="ipad"] .ipad-only { display: inline; }
:root[data-platform="android"] .phone-only { display: none; }
:root[data-platform="android"] .ios-only { display: none; }
:root[data-platform="android"] .android-only { display: inline; }
.pointer-bottom {
	position: fixed;
	bottom: calc(12px + env(safe-area-inset-bottom, 0px));
	left: 50%;
	transform: translateX(-50%);
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 2px;
	font-size: 12.5px;
	font-weight: 600;
	color: var(--fg-sub);
	animation: bounceDown 1.4s infinite ease-in-out;
}
.pointer-top {
	display: none;
	position: fixed;
	top: calc(10px + env(safe-area-inset-top, 0px));
	right: 20px;
	align-items: center;
	gap: 6px;
	font-size: 12.5px;
	font-weight: 600;
	color: var(--fg-sub);
	animation: bounceUp 1.4s infinite ease-in-out;
}
:root[data-platform="ipad"] .pointer-bottom,
:root[data-platform="android"] .pointer-bottom { display: none; }
:root[data-platform="ipad"] .pointer-top,
:root[data-platform="android"] .pointer-top { display: flex; }
@keyframes bounceDown {
	0%, 100% { transform: translate(-50%, 0); }
	50% { transform: translate(-50%, 5px); }
}
@keyframes bounceUp {
	0%, 100% { transform: translateY(0); }
	50% { transform: translateY(-4px); }
}
`;

	return (
		<>
			{'<!DOCTYPE html>'}
			<html lang={lang} data-theme={props.theme ?? undefined}>
				<head>
					<meta charset="UTF-8" />
					<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
					<meta name="referrer" content="no-referrer" />
					<meta name="robots" content="noindex, nofollow" />
					<meta name="theme-color" content={props.themeColor} />
					<meta name="apple-mobile-web-app-capable" content="yes" />
					<meta name="apple-mobile-web-app-title" content={props.instanceName} />
					<link rel="icon" href={props.icon} />
					<link rel="apple-touch-icon" href={props.appleTouchIcon} />
					<link rel="manifest" href={manifestHref} />
					<title safe>{`${copy.title} - ${props.instanceName}`}</title>
					<style>{css}</style>
				</head>
				<body>
					<div class="pointer-top" aria-hidden="true">
						<span class="ipad-only" safe>{copy.shareHintIpad}</span>
						<span class="android-only" safe>{copy.menuHintAndroid}</span>
						<span>↗</span>
					</div>
					<main class="card">
						<img class="app-icon" src={props.appleTouchIcon} alt="" />
						<h1 safe>{copy.title}</h1>
						<ol class="steps">
							<li>
								<span class="num">1</span>
								<span>
									<span class="phone-only" safe>{copy.step1Phone}</span>
									<span class="ipad-only" safe>{copy.step1Ipad}</span>
									<span class="android-only" safe>{copy.step1Android}</span>
								</span>
							</li>
							<li>
								<span class="num">2</span>
								<span>
									<span class="ios-only" safe>{copy.step2Ios}</span>
									<span class="android-only" safe>{copy.step2Android}</span>
								</span>
							</li>
							<li>
								<span class="num">3</span>
								<span safe>{copy.step3}</span>
							</li>
						</ol>
						<button id="back-btn" class="back" type="button" safe>{copy.back}</button>
					</main>
					<div class="pointer-bottom" aria-hidden="true">
						<span safe>{copy.shareHintPhone}</span>
						<span>↓</span>
					</div>
					<script>{inlineScript}</script>
				</body>
			</html>
		</>
	);
}
