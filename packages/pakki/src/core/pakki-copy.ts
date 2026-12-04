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
