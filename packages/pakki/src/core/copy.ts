/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { CHAT_PAGES_COPY_TABLE } from './copy-chat-pages.js';
import { COLLECTIONS_SETTINGS_COPY_TABLE } from './copy-collections-settings.js';
import { SHELL_COPY_TABLE } from './copy-shell.js';
import { SOCIAL_COPY_TABLE } from './copy-social.js';
import { VIEWS_COPY_TABLE } from './copy-views.js';
import { readString } from './storage.js';
import type { CopyEntry } from './copy-social.js';

type LangBucket = 'zh' | 'zhTw' | 'ja' | 'en';

const BASE_COPY_TABLE = {
	standaloneBadge: {
		zh: '纯 React 运行时',
		zhTw: '純 React 執行階段',
		ja: 'Pure React ランタイム',
		en: 'Pure React Runtime',
	},
	navTimeline: { zh: '时间线', zhTw: '時間軸', ja: 'タイムライン', en: 'Timeline' },
	navExplore: { zh: '发现', zhTw: '探索', ja: '見つける', en: 'Explore' },
	navSearch: { zh: '搜索', zhTw: '搜尋', ja: '検索', en: 'Search' },
	navNotifications: { zh: '通知', zhTw: '通知', ja: '通知', en: 'Notifications' },
	navChat: { zh: '私信', zhTw: '私訊', ja: 'チャット', en: 'Chat' },
	navPages: { zh: 'Pages', zhTw: 'Pages', ja: 'Pages', en: 'Pages' },
	navSettings: { zh: '设置', zhTw: '設定', ja: '設定', en: 'Settings' },
	navTags: { zh: '标签', zhTw: '標籤', ja: 'タグ', en: 'Tag' },
	goBack: { zh: '返回', zhTw: '返回', ja: '戻る', en: 'Back' },
	menuOpen: { zh: '打开导航栏', zhTw: '開啟導覽列', ja: 'メニューを開く', en: 'Open menu' },
	menuClose: { zh: '关闭导航栏', zhTw: '關閉導覽列', ja: 'メニューを閉じる', en: 'Close menu' },
	accountSection: { zh: '账号状态', zhTw: '帳號狀態', ja: 'アカウント', en: 'Account' },
	notSignedIn: { zh: '未登录（访客）', zhTw: '未登入（訪客）', ja: '未ログイン（ゲスト）', en: 'Not signed in' },
	signIn: { zh: '登录', zhTw: '登入', ja: 'ログイン', en: 'Sign in' },
	signOut: { zh: '退出登录', zhTw: '登出', ja: 'ログアウト', en: 'Sign out' },
	signInTitle: { zh: '登录到 Misskey', zhTw: '登入 Misskey', ja: 'Misskey にログイン', en: 'Sign in to Misskey' },
	usernameLabel: { zh: '用户名', zhTw: '使用者名稱', ja: 'ユーザー名', en: 'Username' },
	passwordLabel: { zh: '密码', zhTw: '密碼', ja: 'パスワード', en: 'Password' },
	totpLabel: { zh: '两步验证码（可选）', zhTw: '兩步驟驗證碼（選填）', ja: '二段階認証コード（任意）', en: '2FA token (optional)' },
	submitSignIn: { zh: '确认登录', zhTw: '確認登入', ja: 'ログインする', en: 'Sign in' },
	signingIn: { zh: '正在登录…', zhTw: '正在登入…', ja: 'ログイン中…', en: 'Signing in…' },
	signInSucceeded: { zh: '已登录为 @{name}', zhTw: '已登入為 @{name}', ja: '@{name} としてログインしました', en: 'Signed in as @{name}' },
	signOutConfirm: { zh: '确认退出当前账号吗？', zhTw: '確定要登出目前帳號嗎？', ja: '現在のアカウントからログアウトしますか？', en: 'Sign out of the current account?' },
	signedOutToast: { zh: '已退出当前账号', zhTw: '已登出目前帳號', ja: 'ログアウトしました', en: 'Signed out' },
	cancel: { zh: '取消', zhTw: '取消', ja: 'キャンセル', en: 'Cancel' },
	confirm: { zh: '确定', zhTw: '確定', ja: 'OK', en: 'Confirm' },
	themeDark: { zh: '深色模式', zhTw: '深色模式', ja: 'ダークモード', en: 'Dark mode' },
	themeLight: { zh: '浅色模式', zhTw: '淺色模式', ja: 'ライトモード', en: 'Light mode' },
	contrastLabel: { zh: '对比度', zhTw: '對比度', ja: 'コントラスト', en: 'Contrast' },
	contrastHigh: { zh: '高', zhTw: '高', ja: '高', en: 'High' },
	contrastMedium: { zh: '中', zhTw: '中', ja: '中', en: 'Medium' },
	contrastLow: { zh: '低', zhTw: '低', ja: '低', en: 'Low' },
	fontLabel: { zh: '字体预设', zhTw: '字體預設', ja: 'フォント', en: 'Font' },
	fontSerif: { zh: 'Serif', zhTw: 'Serif', ja: 'Serif', en: 'Serif' },
	fontSans: { zh: 'Sans', zhTw: 'Sans', ja: 'Sans', en: 'Sans' },
	fontSystem: { zh: '系统', zhTw: '系統', ja: 'システム', en: 'System' },
	runtimeSwitchers: { zh: '运行时切换', zhTw: '執行環境切換', ja: 'ランタイム切替', en: 'Runtime' },
	switchToLegacyPakki: { zh: '切回混合版 Pakki', zhTw: '切回混合版 Pakki', ja: 'ハイブリッド Pakki へ切替', en: 'Legacy Pakki' },
	switchToUniversal: { zh: '切回原版 UI', zhTw: '切回原版 UI', ja: '通常 UI へ切替', en: 'Original UI' },
	stageZeroReady: {
		zh: '纯 React 运行时已就绪，未加载 Vue 运行时或原版界面样式。',
		zhTw: '純 React 執行階段已就緒，未載入 Vue 執行階段或原版介面樣式。',
		ja: 'Pure React ランタイムが起動しました。Vue ランタイムと従来 UI スタイルは読み込まれていません。',
		en: 'Pure React runtime active with zero Vue runtime or legacy UI stylesheets loaded.',
	},
	routeOwnershipNative: { zh: 'Pakki 原生路由', zhTw: 'Pakki 原生路由', ja: 'Pakki ネイティブルート', en: 'Native Pakki route' },
	pagesNativeNotice: {
		zh: 'Misskey Pages 由纯 React 版 Pakki 原生接管，不会回退到原版 Vue。',
		zhTw: 'Misskey Pages 由純 React 版 Pakki 原生接管，不會退回原版 Vue。',
		ja: 'Misskey Pages は Pure React Pakki 側で完結し、従来 UI にフォールバックしません。',
		en: 'Misskey Pages stays inside pure-React Pakki and never falls back to legacy UI.',
	},
	openSamplePage: { zh: '预览 Pages 子页面', zhTw: '預覽 Pages 子頁面', ja: 'Pages サブページを開く', en: 'Open sample Page view' },
	openPageEditor: { zh: '新建 Page 路由测试', zhTw: '新增 Page 路由測試', ja: '新規 Page ルートを開く', en: 'Open Page editor route' },
	openFallbackAdmin: { zh: '测试长尾回退（/admin）', zhTw: '測試長尾回退（/admin）', ja: 'フォールバック確認（/admin）', en: 'Open fallback (/admin)' },
	routeDepthLabel: { zh: '历史栈深度', zhTw: '歷史堆疊深度', ja: '履歴深度', en: 'History depth' },
	fallbackSectionTitle: { zh: '长尾页自动回退策略', zhTw: '長尾頁自動回退策略', ja: '長尾ページフォールバック方針', en: 'Long-tail route fallback' },
	fallbackSectionDesc: {
		zh: '管理后台、小游戏、插件等未迁移长尾路由通过 ?ui=default 在原版打开，同时保留您的 Pakki 默认偏好；Pages 全系列保持 Pakki 原生承接。',
		zhTw: '管理後台、小遊戲、外掛等長尾路由會以 ?ui=default 在原版開啟並保留您的 Pakki 偏好；Pages 全系列由 Pakki 原生承接。',
		ja: '管理画面・ゲーム・プラグイン等は ?ui=default で従来 UI を開き、Pakki 設定は保持されます。Pages は常に Pakki 側で表示します。',
		en: 'Admin, games, plugins, and theme editor open in original Misskey via ?ui=default while preserving your Pakki preference; Pages stays native.',
	},
} satisfies Record<string, CopyEntry>;

const COPY_TABLE = {
	...BASE_COPY_TABLE,
	...SOCIAL_COPY_TABLE,
	...SHELL_COPY_TABLE,
	...VIEWS_COPY_TABLE,
	...CHAT_PAGES_COPY_TABLE,
	...COLLECTIONS_SETTINGS_COPY_TABLE,
} as const;

export type PakkiCopyKey = keyof typeof COPY_TABLE;

const copyListeners = new Set<() => void>();

export function subscribeCopy(listener: () => void): () => void {
	copyListeners.add(listener);
	return () => {
		copyListeners.delete(listener);
	};
}

export function notifyCopyChanged(): void {
	for (const listener of copyListeners) {
		listener();
	}
}

export function resolveLangBucket(): LangBucket {
	const raw = (readString('lang') ?? (typeof navigator !== 'undefined' ? navigator.language : 'en-US')).toLowerCase();
	if (raw.startsWith('zh-tw') || raw.startsWith('zh-hk') || raw.startsWith('zh-hant')) {
		return 'zhTw';
	}
	if (raw.startsWith('zh')) {
		return 'zh';
	}
	if (raw.startsWith('ja')) {
		return 'ja';
	}
	return 'en';
}

export function getCopy(key: PakkiCopyKey): string {
	const entry = COPY_TABLE[key] as CopyEntry;
	const bucket = resolveLangBucket();
	if (bucket === 'zhTw') return entry.zhTw ?? entry.zh;
	return entry[bucket];
}

export function formatCopy(key: PakkiCopyKey, vars: Record<string, string | number>): string {
	let text = getCopy(key);
	for (const [name, value] of Object.entries(vars)) {
		text = text.replaceAll(`{${name}}`, String(value));
	}
	return text;
}
