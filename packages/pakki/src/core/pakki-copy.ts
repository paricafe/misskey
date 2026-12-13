/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang } from '@@/js/config.js';

type CopyEntry = {
	zh: string;
	zhTw?: string;
	ja: string;
	en: string;
};

type CountCopyEntry = CopyEntry & {
	enOne?: string;
};

type PakkiLangBucket = 'zh' | 'zhTw' | 'ja' | 'en';

const COPY_TABLE = {
	fullscreenEditor: {
		zh: '全屏编辑',
		zhTw: '全螢幕編輯',
		ja: '全画面で編集',
		en: 'Edit in full screen',
	},
	exitFullscreenEditor: {
		zh: '退出全屏',
		zhTw: '離開全螢幕',
		ja: '全画面を終了',
		en: 'Exit full screen',
	},
	openSandbox: {
		zh: '沙箱打开',
		zhTw: '在沙箱中開啟',
		ja: 'サンドボックスで開く',
		en: 'Open in sandbox',
	},
	directOpen: {
		zh: '直接打开',
		zhTw: '直接開啟',
		ja: '直接開く',
		en: 'Open directly',
	},
	sandboxDetails: {
		zh: '禁用脚本，网站仍可看到你的 IP',
		zhTw: '停用指令碼，網站仍可看到你的 IP',
		ja: 'スクリプトは無効です。IP アドレスはサイトに伝わります',
		en: 'Scripts are off. The site can still see your IP.',
	},
	sandboxLabel: {
		zh: '在 {instance} 内隔离浏览',
		zhTw: '在 {instance} 內隔離瀏覽',
		ja: '{instance} 内で隔離して閲覧中',
		en: 'Isolated browsing in {instance}',
	},
	sandboxUnavailable: {
		zh: '此网页无法在沙箱内显示',
		zhTw: '此網頁無法在沙箱內顯示',
		ja: 'このページはサンドボックスで表示できません',
		en: 'This page can’t be shown in the sandbox.',
	},
	copyLinkFailed: {
		zh: '复制失败，请手动复制链接',
		zhTw: '複製失敗，請手動複製連結',
		ja: 'コピーできませんでした。リンクを手動でコピーしてください。',
		en: 'Couldn’t copy the link. Select the address to copy it.',
	},
	preferenceSyncToggleFailed: {
		zh: '未能更改同步设置，请重试',
		zhTw: '無法變更同步設定，請重試',
		ja: '同期設定を変更できませんでした。もう一度お試しください。',
		en: 'Could not change the sync setting. Try again.',
	},
	preferenceSyncSaveFailed: {
		zh: '已保存在本机，暂未同步到其他设备',
		zhTw: '已儲存在本機，尚未同步至其他裝置',
		ja: 'この端末に保存しました。他の端末にはまだ同期されていません。',
		en: 'Saved on this device. Changes haven’t synced yet.',
	},
	expandThread: {
		zh: '加载上文',
		zhTw: '載入上文',
		ja: '前の投稿を読み込む',
		en: 'Load earlier posts',
	},
	cancelThreadLoad: {
		zh: '加载中，点此取消',
		zhTw: '載入中，點此取消',
		ja: '読み込みを中止',
		en: 'Cancel loading',
	},
	retryThreadLoad: {
		zh: '重新加载上文',
		zhTw: '重新載入上文',
		ja: '前の投稿を再読み込み',
		en: 'Retry loading posts',
	},
	collapseThread: {
		zh: '收起线程',
		zhTw: '收起執行緒',
		ja: 'スレッドを閉じる',
		en: 'Collapse thread',
	},
	startConversation: {
		zh: '发起私信',
		zhTw: '發起私訊',
		ja: '会話を作成',
		en: 'Start conversation',
	},
	selectParticipantsHint: {
		zh: '搜索并选择 1 位或多位成员（支持跨站组合）',
		zhTw: '搜尋並選擇 1 位或多位成員（支援跨站組合）',
		ja: '1人以上のユーザーを選択（リモート連携対応）',
		en: 'Select one or more users (local or federated)',
	},
	groupNameOptional: {
		zh: '群聊名称（纯本站多人时生效）',
		zhTw: '群組名稱（純本站多人時生效）',
		ja: 'グループ名（ローカル複数人の場合）',
		en: 'Group name (for local rooms)',
	},
	createGroupConfirmRemote: {
		zh: '远端用户无法加入纯本站聊天室，也无法查看此前的站内历史。是否改为用当前成员与对方新建跨站多人私信？',
		zhTw: '遠端使用者無法加入純本站聊天室，也無法查看此前的站內歷史。是否改為用目前成員與對方建立跨站多人私訊？',
		ja: '外部サーバーのユーザーをローカルグループに招待することはできないため、現在のメンバーと新しい複数人メッセージを作成しますか？（過去の履歴は引き継がれません）',
		en: 'Remote users cannot join local rooms or view past room history. Create a new cross-instance group DM with the current members instead?',
	},
	groupMembers: {
		zh: '对话成员',
		zhTw: '對話成員',
		ja: '参加メンバー',
		en: 'Members',
	},
	pendingInvitations: {
		zh: '待处理群聊邀请',
		zhTw: '待處理群組邀請',
		ja: '保留中の招待',
		en: 'Pending room invitations',
	},
	mentionListLabel: {
		zh: '提及用户',
		zhTw: '提及使用者',
		ja: 'メンション先',
		en: 'Mentioned users',
	},
	hapticFeedback: {
		zh: '触感反馈',
		zhTw: '觸覺回饋',
		ja: '触覚フィードバック',
		en: 'Haptic feedback',
	},
	hapticFeedbackHint: {
		zh: '在支持的设备上，切换底栏、长按、拖动换位、点赞或选择表情时会轻微震动。iPhone 上轻点底栏切换页面可获得反馈，长按帖文时不震动。',
		zhTw: '在支援的裝置上，切換底欄、長按、拖曳換位、按讚或選擇表情符號時會輕微震動。iPhone 上輕點底欄切換頁面可獲得回饋，長按貼文時不震動。',
		ja: '対応端末で下部タブの切り替え、長押し、並べ替え、いいね、絵文字の選択時に軽く振動します。iPhone では下部タブをタップして切り替えると振動します。ノートの長押しでは振動しません。',
		en: 'Feel a light tap when switching bottom tabs, pressing and holding, reordering, liking a post or picking an emoji. On iPhone, tapping a different bottom tab can give feedback. Holding a post opens the menu without vibration.',
	},
	pakkiFontSetting: {
		zh: '字体设置',
		zhTw: '字體設定',
		ja: 'フォント設定',
		en: 'Font',
	},
	pakkiFontRcmd: {
		zh: 'Pakki RCMD 组合',
		zhTw: 'Pakki RCMD 組合',
		ja: 'Pakki RCMD セット',
		en: 'Pakki RCMD',
	},
	pakkiFontReading: {
		zh: '正文',
		zhTw: '內文',
		ja: '本文',
		en: 'Text',
	},
	pakkiFontInterface: {
		zh: '界面',
		zhTw: '介面',
		ja: '操作',
		en: 'UI',
	},
	pakkiFontSystemStack: {
		zh: '系统西文字体 + 系统中文字体',
		zhTw: '系統西文字體 + 系統中文字體',
		ja: 'システムの欧文フォント + 和文フォント',
		en: 'System UI + system language fonts',
	},
	pakkiFontFallback: {
		zh: '设备缺少指定字体时，会自动使用替代字体。',
		zhTw: '裝置缺少指定字體時，會自動使用替代字體。',
		ja: '指定のフォントがない場合は代替フォントを使用します。',
		en: 'Missing fonts are replaced with available alternatives.',
	},
	pakkiFontSample: {
		zh: '窗外下着小雨，唱片刚好转到 Blue in Green。',
		zhTw: '窗外下著小雨，唱片剛好轉到 Blue in Green。',
		ja: '窓の外は小雨。レコードからは Blue in Green が流れている。',
		en: 'A little rain outside, and Blue in Green on the turntable.',
	},
	pakkiFontSerif: {
		zh: 'Pakki Serif 组合',
		zhTw: 'Pakki Serif 組合',
		ja: 'Pakki Serif セット',
		en: 'Pakki Serif',
	},
	pakkiFontSans: {
		zh: 'Pakki Sans 组合',
		zhTw: 'Pakki Sans 組合',
		ja: 'Pakki Sans セット',
		en: 'Pakki Sans',
	},
	pakkiFontSystem: {
		zh: '跟随系统默认',
		zhTw: '跟隨系統預設',
		ja: 'システム標準',
		en: 'System default',
	},
	pakkiContrastSetting: {
		zh: 'Pakki 对比度',
		zhTw: 'Pakki 對比度',
		ja: 'Pakki コントラスト',
		en: 'Pakki contrast',
	},
	pakkiContrastHigh: {
		zh: '高',
		zhTw: '高',
		ja: '高',
		en: 'High',
	},
	pakkiContrastMedium: {
		zh: '中',
		zhTw: '中',
		ja: '中',
		en: 'Medium',
	},
	pakkiContrastLow: {
		zh: '低',
		zhTw: '低',
		ja: '低',
		en: 'Low',
	},
} satisfies Record<string, CopyEntry>;

const COUNT_COPY_TABLE = {
	expandCollapsedNotes: {
		zh: '展开 {n} 条回复',
		zhTw: '展開 {n} 則回覆',
		ja: '{n} 件の返信を展開',
		en: 'Show {n} replies',
		enOne: 'Show 1 reply',
	},
	collapseCollapsedNotes: {
		zh: '收起 {n} 条回复',
		zhTw: '收起 {n} 則回覆',
		ja: '{n} 件の返信を閉じる',
		en: 'Hide {n} replies',
		enOne: 'Hide 1 reply',
	},
	expandMoreBranches: {
		zh: '另有 {n} 个分支',
		zhTw: '另有 {n} 個分支',
		ja: 'ほか {n} 件のスレッド',
		en: '{n} more branches',
		enOne: '1 more branch',
	},
	collapseMoreBranches: {
		zh: '收起 {n} 个分支',
		zhTw: '收起 {n} 個分支',
		ja: '{n} 件を閉じる',
		en: 'Hide {n} branches',
		enOne: 'Hide 1 branch',
	},
	viewBranchReplies: {
		zh: '此分支的 {n} 条回复',
		zhTw: '此分支的 {n} 則回覆',
		ja: 'このスレッドの返信 {n} 件',
		en: 'View {n} replies in this branch',
		enOne: 'View 1 reply in this branch',
	},
} satisfies Record<string, CountCopyEntry>;

export type PakkiCopyKey = keyof typeof COPY_TABLE;
export type PakkiCountCopyKey = keyof typeof COUNT_COPY_TABLE;

function resolveLangBucket(): PakkiLangBucket {
	const code = (lang ?? 'en-US').toLowerCase();
	if (code.startsWith('zh-tw') || code.startsWith('zh-hk') || code.startsWith('zh-hant')) {
		return 'zhTw';
	}
	if (code.startsWith('zh')) {
		return 'zh';
	}
	if (code.startsWith('ja')) {
		return 'ja';
	}
	return 'en';
}

export function getPakkiCopy(key: PakkiCopyKey): string {
	const entry = COPY_TABLE[key];
	const bucket = resolveLangBucket();
	if (bucket === 'zhTw') return entry.zhTw ?? entry.zh;
	return entry[bucket];
}

export function formatPakkiCopy(key: PakkiCountCopyKey, count: number): string {
	const normalized = Math.max(0, Math.floor(count));
	const entry: CountCopyEntry = COUNT_COPY_TABLE[key];
	const bucket = resolveLangBucket();
	let template: string;
	if (bucket === 'zhTw') {
		template = entry.zhTw ?? entry.zh;
	} else if (bucket === 'en' && normalized === 1 && entry.enOne) {
		template = entry.enOne;
	} else {
		template = entry[bucket];
	}
	return template.replaceAll('{n}', String(normalized));
}
