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
} satisfies Record<string, CopyEntry>;

export type PakkiCopyKey = keyof typeof COPY_TABLE;

export function getPakkiCopy(key: PakkiCopyKey): string {
	const entry = COPY_TABLE[key];
	const code = (lang ?? 'en-US').toLowerCase();
	if (code.startsWith('zh-tw') || code.startsWith('zh-hk') || code.startsWith('zh-hant')) {
		return entry.zhTw ?? entry.zh;
	}
	if (code.startsWith('zh')) {
		return entry.zh;
	}
	if (code.startsWith('ja')) {
		return entry.ja;
	}
	return entry.en;
}
