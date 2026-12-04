/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang } from '@@/js/config.js';
import { pakkiStorage } from '@/core/storage.js';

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
	expandThread: {
		zh: '展开线程',
		zhTw: '展開執行緒',
		ja: 'スレッドを展開',
		en: 'Expand thread',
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
	pakkiFontSetting: {
		zh: '字体设置',
		zhTw: '字體設定',
		ja: 'フォント設定',
		en: 'Font',
	},
	pakkiFontSerif: {
		zh: 'Pakki Serif',
		zhTw: 'Pakki Serif',
		ja: 'Pakki Serif',
		en: 'Pakki Serif',
	},
	pakkiFontSans: {
		zh: 'Pakki Sans',
		zhTw: 'Pakki Sans',
		ja: 'Pakki Sans',
		en: 'Pakki Sans',
	},
	pakkiFontSystem: {
		zh: '系统默认',
		zhTw: '系統預設',
		ja: 'システム標準',
		en: 'System',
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
	defaultUi: {
		zh: '默认界面',
		zhTw: '預設介面',
		ja: 'デフォルトUI',
		en: 'Default UI',
	},
	deckUi: {
		zh: '多栏界面',
		zhTw: '多欄介面',
		ja: 'デッキUI',
		en: 'Deck UI',
	},
	persistStorageHint: {
		zh: '开启浏览器持久化存储，防止本地偏好与缓存被清理。',
		zhTw: '開啟瀏覽器持久化儲存，防止本機偏好與快取被清除。',
		ja: 'ローカル設定とキャッシュを保護するため、ブラウザの永続ストレージを有効にします。',
		en: 'Enable persistent browser storage to protect local preferences and cache.',
	},
	persistStorageAction: {
		zh: '开启持久化存储',
		zhTw: '開啟持久化儲存',
		ja: '永続ストレージを有効化',
		en: 'Persist storage',
	},
	persistStorageGranted: {
		zh: '已启用持久化存储',
		zhTw: '已啟用持久化儲存',
		ja: '永続ストレージが許可されました',
		en: 'Persistent storage granted',
	},
	persistStorageDeclined: {
		zh: '浏览器未授予持久化存储权限',
		zhTw: '瀏覽器未授予持久化儲存權限',
		ja: 'ブラウザが永続ストレージを拒否しました',
		en: 'Browser declined persistent storage',
	},
	cloudBackupHint: {
		zh: '为你的 Pakki 偏好设置创建云端备份。',
		zhTw: '為你的 Pakki 偏好設定建立雲端備份。',
		ja: 'Pakki の設定プロファイルをクラウドにバックアップします。',
		en: 'Save a cloud backup of your Pakki preferences profile.',
	},
	cloudBackupAction: {
		zh: '备份管理',
		zhTw: '備份管理',
		ja: 'バックアップ',
		en: 'Backups',
	},
	dismiss: {
		zh: '忽略',
		zhTw: '忽略',
		ja: '閉じる',
		en: 'Dismiss',
	},
	moveUp: {
		zh: '上移',
		zhTw: '上移',
		ja: '上へ移動',
		en: 'Move up',
	},
	moveDown: {
		zh: '下移',
		zhTw: '下移',
		ja: '下へ移動',
		en: 'Move down',
	},
	searchEmptyHint: {
		zh: '输入关键词以搜索帖子或用户',
		zhTw: '輸入關鍵字以搜尋貼文或使用者',
		ja: 'キーワードを入力してノートやユーザーを検索',
		en: 'Enter a keyword to search notes or users',
	},
	newerNoteByUser: {
		zh: '查看该用户较新的帖子',
		zhTw: '查看該使用者較新的貼文',
		ja: 'このユーザーの新しいノートを見る',
		en: 'Load newer note by this user',
	},
	olderNoteByUser: {
		zh: '查看该用户更早的帖子',
		zhTw: '查看該使用者更早的貼文',
		ja: 'このユーザーの前のノートを見る',
		en: 'Load older note by this user',
	},
	driveStream: {
		zh: '文件流',
		zhTw: '檔案流',
		ja: 'ストリーム',
		en: 'Stream',
	},
	driveGridView: {
		zh: '网格',
		zhTw: '網格',
		ja: 'グリッド',
		en: 'Grid',
	},
	driveListView: {
		zh: '列表',
		zhTw: '列表',
		ja: 'リスト',
		en: 'List',
	},
	driveMoveToRoot: {
		zh: '移至根目录',
		zhTw: '移至根目錄',
		ja: 'ルートに移動',
		en: 'Move to root',
	},
	driveMoveToParent: {
		zh: '移至上级文件夹',
		zhTw: '移至上層資料夾',
		ja: '親フォルダに移動',
		en: 'Move to parent folder',
	},
	driveMoveTargetTitle: {
		zh: '选择目标文件夹',
		zhTw: '選擇目標資料夾',
		ja: '移動先フォルダを選択',
		en: 'Select destination folder',
	},
	driveRootFolder: {
		zh: '根目录',
		zhTw: '根目錄',
		ja: 'ルート',
		en: 'Root',
	},
	driveFilterType: {
		zh: '文件类型',
		zhTw: '檔案類型',
		ja: '種類',
		en: 'Type',
	},
	driveFilterSafety: {
		zh: '敏感度',
		zhTw: '敏感度',
		ja: 'センシティブ',
		en: 'Safety',
	},
	driveSortOrder: {
		zh: '排序',
		zhTw: '排序',
		ja: '並び順',
		en: 'Sort',
	},
	driveFilterSfw: {
		zh: '非敏感',
		zhTw: '非敏感',
		ja: '一般',
		en: 'Safe',
	},
	previousItem: {
		zh: '上一项',
		zhTw: '上一項',
		ja: '前へ',
		en: 'Previous',
	},
	nextItem: {
		zh: '下一项',
		zhTw: '下一項',
		ja: '次へ',
		en: 'Next',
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
		zh: '收起回复',
		zhTw: '收起回覆',
		ja: '返信を閉じる',
		en: 'Hide replies',
	},
	expandMoreBranches: {
		zh: '展开其他 {n} 条回复分支',
		zhTw: '展開其他 {n} 條回覆分支',
		ja: 'ほか {n} 件の返信スレッドを展開',
		en: 'Show {n} more branches',
		enOne: 'Show 1 more branch',
	},
	collapseMoreBranches: {
		zh: '收起其他 {n} 条回复分支',
		zhTw: '收起其他 {n} 條回覆分支',
		ja: 'ほか {n} 件の返信スレッドを閉じる',
		en: 'Hide {n} branches',
		enOne: 'Hide 1 branch',
	},
	viewFullDiscussion: {
		zh: '查看完整讨论（共 {n} 条）',
		zhTw: '檢視完整討論（共 {n} 則）',
		ja: 'すべての議論を見る（全 {n} 件）',
		en: 'View full thread ({n} notes)',
		enOne: 'View full thread (1 note)',
	},
} satisfies Record<string, CountCopyEntry>;

export type PakkiCopyKey = keyof typeof COPY_TABLE;
export type PakkiCountCopyKey = keyof typeof COUNT_COPY_TABLE;

function resolveLangBucket(): PakkiLangBucket {
	const raw = pakkiStorage.getItem('lang') ?? lang ?? 'en-US';
	const code = raw.toLowerCase();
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

export function pk(zh: string, en: string, ja?: string, zhTw?: string): string {
	const bucket = resolveLangBucket();
	if (bucket === 'zhTw') return zhTw ?? zh;
	if (bucket === 'zh') return zh;
	if (bucket === 'ja') return ja ?? en;
	return en;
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

export function copyToClipboard(text: string): void {
	if (typeof window === 'undefined') return;
	if (window.navigator?.clipboard?.writeText) {
		void window.navigator.clipboard.writeText(text).catch(() => {});
		return;
	}
	try {
		const el = window.document.createElement('textarea');
		el.value = text;
		el.setAttribute('readonly', 'true');
		el.style.position = 'fixed';
		el.style.opacity = '0';
		window.document.body.appendChild(el);
		el.select();
		window.document.execCommand('copy');
		el.remove();
	} catch {
	}
}
