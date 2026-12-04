/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { buildRoleCreatePayload, buildRoleUpdatePayload, type RoleEntity } from './admin-role-helpers.js';
import s from './admin.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { pk } from '@/core/pakki-copy.js';
import { useSession } from '@/core/session.js';
import { Avatar } from '@/note/Primitives.js';
import { Button, Input, Modal, SectionCard, Select, Spinner, Switch, Textarea } from '@/ui/index.js';

type AdminUserSummary = Misskey.entities.UserDetailed & {
	isSuspended?: boolean;
	isSilenced?: boolean;
	isAdmin?: boolean;
	isModerator?: boolean;
	approved?: boolean;
};

export function UsersTab(): ReactElement {
	const [users, setUsers] = useState<AdminUserSummary[]>([]);
	const [roles, setRoles] = useState<RoleEntity[]>([]);
	const [searchUsername, setSearchUsername] = useState('');
	const [searchHost, setSearchHost] = useState('');
	const [stateFilter, setStateFilter] = useState<'all' | 'available' | 'admin' | 'moderator' | 'silenced' | 'suspended'>('all');
	const [originFilter, setOriginFilter] = useState<'combined' | 'local' | 'remote'>('local');
	const [loading, setLoading] = useState(true);
	const [selectedUser, setSelectedUser] = useState<AdminUserSummary | null>(null);
	const [userModNote, setUserModNote] = useState('');
	const [assignRoleId, setAssignRoleId] = useState('');
	const [createOpen, setCreateOpen] = useState(false);
	const [newUsername, setNewUsername] = useState('');
	const [newPassword, setNewPassword] = useState('');

	async function loadUsers(): Promise<void> {
		setLoading(true);
		try {
			const params: Record<string, unknown> = {
				limit: 40,
				sort: '+createdAt',
				state: stateFilter,
				origin: originFilter,
			};
			if (searchUsername.trim()) params.username = searchUsername.trim();
			if (searchHost.trim()) params.hostname = searchHost.trim();
			const [userRows, roleRows] = await Promise.all([
				pakkiApi<AdminUserSummary[]>('admin/show-users', params),
				pakkiApi<RoleEntity[]>('admin/roles/list', {}).catch(() => []),
			]);
			setUsers(userRows);
			setRoles(roleRows);
			if (roleRows[0] && !assignRoleId) setAssignRoleId(roleRows[0].id);
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('加载用户列表失败。', 'Failed to load users.', 'ユーザーの読み込みに失敗しました。'), 'error');
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadUsers();
	}, [stateFilter, originFilter]);

	async function inspectUser(userId: string, baseUser?: AdminUserSummary): Promise<void> {
		try {
			const detail = await pakkiApi<Partial<AdminUserSummary> & { moderationNote?: string }>('admin/show-user', { userId });
			setSelectedUser((prev) => {
				const fallback = baseUser ?? prev ?? ({ id: userId } as AdminUserSummary);
				return {
					...fallback,
					...detail,
					id: userId,
					username: detail.username ?? fallback.username,
					host: detail.host !== undefined ? detail.host : fallback.host,
					name: detail.name !== undefined ? detail.name : fallback.name,
					avatarUrl: detail.avatarUrl ?? fallback.avatarUrl,
				};
			});
			setUserModNote(detail.moderationNote ?? '');
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('加载用户信息失败。', 'Failed to load user.', 'ユーザー情報の読み込みに失敗しました。'), 'error');
		}
	}

	async function toggleSuspend(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const ep = u.isSuspended ? 'admin/unsuspend-user' : 'admin/suspend-user';
		const ok = await confirmDialog(
			u.isSuspended
				? pk(`确定要解除冻结 @${u.username} 吗？`, `Unsuspend @${u.username}?`, `@${u.username} の凍結を解除しますか？`)
				: pk(`确定要冻结 @${u.username} 吗？`, `Suspend @${u.username}?`, `@${u.username} を凍結しますか？`),
		);
		if (!ok) return;
		await pakkiApi(ep, { userId });
		showToast(
			u.isSuspended
				? pk('已解除冻结该用户。', 'User unsuspended.', 'ユーザーの凍結を解除しました。')
				: pk('已冻结该用户。', 'User suspended.', 'ユーザーを凍結しました。'),
			'success',
		);
		await inspectUser(userId, u);
		await loadUsers();
	}

	async function toggleSilenceRole(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const silenceRole = roles.find((r) => r.policies?.canPublicNote?.value === false && !r.policies?.canPublicNote?.useDefault);
		if (!silenceRole) {
			showToast(
				pk(
					'未找到禁用“公开发帖（canPublicNote）”策略的角色，请先在角色页创建。',
					'No role with "canPublicNote: false" policy found. Create one in Roles tab first.',
					'「公開ノート作成（canPublicNote）」が無効のロールが見つかりません。先にロールタブで作成してください。',
				),
				'info',
			);
			return;
		}
		if (u.isSilenced) {
			await pakkiApi('admin/roles/unassign', { roleId: silenceRole.id, userId });
			showToast(pk('已解除该用户的禁言。', 'Unsilenced user.', 'ユーザーのサイレンスを解除しました。'), 'success');
		} else {
			await pakkiApi('admin/roles/assign', { roleId: silenceRole.id, userId, expiresAt: null });
			showToast(
				pk(`已分配禁言角色“${silenceRole.name}”。`, `Assigned silence role "${silenceRole.name}".`, `サイレンス用ロール「${silenceRole.name}」を割り当てました。`),
				'success',
			);
		}
		await inspectUser(userId, u);
		await loadUsers();
	}

	async function resetPassword(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const ok = await confirmDialog(
			pk(`确定要为 @${u.username} 生成临时重置密码吗？`, `Generate a temporary password reset for @${u.username}?`, `@${u.username} の仮パスワードを発行してリセットしますか？`),
		);
		if (!ok) return;
		const res = await pakkiApi<{ password?: string }>('admin/reset-password', { userId });
		showToast(
			res.password
				? i18n.tsx.newPasswordIs({ password: res.password })
				: pk('密码已重置。', 'Password reset complete.', 'パスワードをリセットしました。'),
			'info',
		);
	}

	async function deleteAllFiles(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const ok = await confirmDialog(
			pk(`确定要永久删除 @${u.username} 的所有网盘文件吗？`, `Permanently delete ALL Drive files of @${u.username}?`, `@${u.username} のドライブファイルをすべて完全に削除しますか？`),
		);
		if (!ok) return;
		await pakkiApi('admin/delete-all-files-of-a-user', { userId });
		showToast(pk('已安排删除该用户的全部文件。', 'User files scheduled for deletion.', 'ユーザーのファイル削除を予約しました。'), 'success');
	}

	async function assignRoleToUser(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		await pakkiApi('admin/roles/assign', {
			roleId: assignRoleId,
			userId,
			expiresAt: null,
		});
		showToast(pk('角色已分配。', 'Role assigned.', 'ロールを割り当てました。'), 'success');
		await inspectUser(userId, u);
	}

	async function saveModNote(userId: string): Promise<void> {
		await pakkiApi('admin/update-user-note', {
			userId,
			text: userModNote,
		});
		showToast(pk('管理笔记已保存。', 'Note saved.', 'モデレーションノートを保存しました。'), 'success');
	}

	async function createLocalAccount(): Promise<void> {
		if (!newUsername.trim() || !newPassword) return;
		try {
			await pakkiApi('admin/accounts/create', {
				username: newUsername.trim(),
				password: newPassword,
			});
			setCreateOpen(false);
			setNewUsername('');
			setNewPassword('');
			showToast(pk('账号已创建。', 'Account created.', 'アカウントを作成しました。'), 'success');
			await loadUsers();
		} catch (err) {
			showToast(err instanceof Error ? err.message : pk('创建失败。', 'Creation failed.', '作成に失敗しました。'), 'error');
		}
	}

	return (
		<div className={s.stack}>
			<div className={s.row}>
				<div className={s.grow}>
					<Input
						value={searchUsername}
						onChange={setSearchUsername}
						onEnter={() => { void loadUsers(); }}
						placeholder={i18n.ts.username}
						icon="search"
					/>
				</div>
				<Input
					value={searchHost}
					onChange={setSearchHost}
					onEnter={() => { void loadUsers(); }}
					placeholder={pk('主机名（可选）', 'Host (optional)', 'ホスト（任意）')}
				/>
				<Select<'combined' | 'local' | 'remote'>
					value={originFilter}
					onChange={setOriginFilter}
					options={[
						{ value: 'local', label: i18n.ts.local },
						{ value: 'remote', label: i18n.ts.remote },
						{ value: 'combined', label: i18n.ts.all },
					]}
				/>
				<Select<'all' | 'available' | 'admin' | 'moderator' | 'silenced' | 'suspended'>
					value={stateFilter}
					onChange={setStateFilter}
					options={[
						{ value: 'all', label: i18n.ts.all },
						{ value: 'available', label: pk('正常', 'Available', '有効') },
						{ value: 'admin', label: i18n.ts.administrator },
						{ value: 'moderator', label: i18n.ts.moderator },
						{ value: 'silenced', label: pk('已禁言', 'Silenced', 'サイレンス中') },
						{ value: 'suspended', label: pk('已冻结', 'Suspended', '凍結中') },
					]}
				/>
				<Button variant="tonal" pill icon="search" onClick={() => { void loadUsers(); }}>
					{i18n.ts.search}
				</Button>
				<Button variant="primary" pill icon="user-plus" onClick={() => setCreateOpen(true)}>
					{i18n.ts.addUser}
				</Button>
			</div>

			{loading ? (
				<Spinner />
			) : (
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>{i18n.ts.user}</th>
								<th>{i18n.ts.state}</th>
								<th>{i18n.ts.notes}</th>
								<th>{i18n.ts.registeredDate}</th>
								<th>{i18n.ts.manage}</th>
							</tr>
						</thead>
						<tbody>
							{users.map((u) => (
								<tr key={u.id}>
									<td>
										<div className={s.row}>
											<Avatar user={u} className={s.miniAvatar} />
											<div>
												<div><strong>{u.name || u.username}</strong></div>
												<div className={s.muted}>@{u.username}{u.host ? `@${u.host}` : ''}</div>
											</div>
										</div>
									</td>
									<td>
										<div className={s.row}>
											{u.isAdmin ? <span className={s.badge}>{i18n.ts.administrator}</span> : null}
											{u.isModerator ? <span className={s.badge}>{i18n.ts.moderator}</span> : null}
											{u.isSilenced ? <span className={`${s.badge} ${s.badgeWarn}`}>{pk('已禁言', 'Silenced', 'サイレンス')}</span> : null}
											{u.isSuspended ? <span className={`${s.badge} ${s.badgeDanger}`}>{pk('已冻结', 'Suspended', '凍結')}</span> : null}
										</div>
									</td>
									<td>{u.notesCount}</td>
									<td>{new Date(u.createdAt).toLocaleDateString()}</td>
									<td>
										<Button size="sm" variant="tonal" pill onClick={() => { void inspectUser(u.id, u); }}>
											{i18n.ts.details}
										</Button>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}

			<Modal
				open={Boolean(selectedUser)}
				onClose={() => setSelectedUser(null)}
				title={selectedUser ? `@${selectedUser.username}${selectedUser.host ? `@${selectedUser.host}` : ''}` : i18n.ts.user}
				icon="user"
			>
				{selectedUser ? (
					<div className={s.stack}>
						<div className={s.row}>
							<Button
								size="sm"
								variant={selectedUser.isSuspended ? 'primary' : 'danger'}
								pill
								onClick={() => { void toggleSuspend(selectedUser); }}
							>
								{selectedUser.isSuspended ? i18n.ts.unsuspend : i18n.ts.suspend}
							</Button>
							<Button size="sm" variant="tonal" pill onClick={() => { void toggleSilenceRole(selectedUser); }}>
								{selectedUser.isSilenced ? i18n.ts.unsilence : i18n.ts.silence}
							</Button>
							{!selectedUser.host ? (
								<Button size="sm" variant="default" pill onClick={() => { void resetPassword(selectedUser); }}>
									{i18n.ts.resetPassword}
								</Button>
							) : null}
							<Button size="sm" variant="danger" pill onClick={() => { void deleteAllFiles(selectedUser); }}>
								{pk('删除网盘文件', 'Delete Drive Files', 'ドライブファイルを削除')}
							</Button>
						</div>

						{roles.length > 0 ? (
							<div className={s.row}>
								<Select<string>
									label={i18n.ts._role.chooseRoleToAssign}
									value={assignRoleId}
									onChange={setAssignRoleId}
									options={roles.map((r) => ({ value: r.id, label: r.name }))}
								/>
								<Button
									size="sm"
									variant="primary"
									pill
									onClick={() => { void assignRoleToUser(selectedUser); }}
								>
									{i18n.ts.assign}
								</Button>
							</div>
						) : null}

						<Textarea
							label={i18n.ts.moderationNote}
							value={userModNote}
							onChange={setUserModNote}
							manualSave
							onSave={() => { void saveModNote(selectedUser.id); }}
						/>
					</div>
				) : null}
			</Modal>

			<Modal open={createOpen} onClose={() => setCreateOpen(false)} title={pk('创建本地用户', 'Create Local User', 'ローカルユーザーを作成')} icon="user-plus">
				<div className={s.stack}>
					<Input label={i18n.ts.username} value={newUsername} onChange={setNewUsername} />
					<Input label={i18n.ts.password} type="password" value={newPassword} onChange={setNewPassword} />
					<Button variant="primary" pill icon="check" onClick={() => { void createLocalAccount(); }}>
						{pk('创建账号', 'Create Account', 'アカウントを作成')}
					</Button>
				</div>
			</Modal>
		</div>
	);
}

export function RolesTab(): ReactElement {
	const { account } = useSession();
	const canManageRoles = Boolean(account?.isAdmin);
	const [roles, setRoles] = useState<RoleEntity[]>([]);
	const [loading, setLoading] = useState(true);
	const [modalOpen, setModalOpen] = useState(false);
	const [editing, setEditing] = useState<RoleEntity | null>(null);
	const [name, setName] = useState('');
	const [description, setDescription] = useState('');
	const [isPublic, setIsPublic] = useState(true);
	const [isModerator, setIsModerator] = useState(false);
	const [isAdmin, setIsAdmin] = useState(false);
	const [asBadge, setAsBadge] = useState(false);
	const [isExplorable, setIsExplorable] = useState(true);

	async function loadRoles(): Promise<void> {
		setLoading(true);
		try {
			const rows = await pakkiApi<RoleEntity[]>('admin/roles/list', {});
			setRoles(rows);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		void loadRoles();
	}, []);

	function openForm(role?: RoleEntity): void {
		if (!canManageRoles) return;
		setEditing(role ?? null);
		setName(role?.name ?? '');
		setDescription(role?.description ?? '');
		setIsPublic(role ? role.isPublic : true);
		setIsModerator(role?.isModerator ?? false);
		setIsAdmin(role?.isAdministrator ?? false);
		setAsBadge(role?.asBadge ?? false);
		setIsExplorable(role ? role.isExplorable : true);
		setModalOpen(true);
	}

	async function saveRole(): Promise<void> {
		if (!canManageRoles || !name.trim()) return;
		const form = {
			name,
			description,
			isPublic,
			isModerator,
			isAdministrator: isAdmin,
			isExplorable,
			asBadge,
		};
		if (editing) {
			await pakkiApi('admin/roles/update', buildRoleUpdatePayload(editing, form));
			showToast(pk('角色已更新。', 'Role updated.', 'ロールを更新しました。'), 'success');
		} else {
			await pakkiApi('admin/roles/create', buildRoleCreatePayload(form));
			showToast(pk('角色已创建。', 'Role created.', 'ロールを作成しました。'), 'success');
		}
		setModalOpen(false);
		await loadRoles();
	}

	async function deleteRole(role: RoleEntity): Promise<void> {
		if (!canManageRoles) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: role.name }));
		if (!ok) return;
		await pakkiApi('admin/roles/delete', { roleId: role.id });
		showToast(pk('角色已删除。', 'Role deleted.', 'ロールを削除しました。'), 'success');
		await loadRoles();
	}

	return (
		<div className={s.stack}>
			{canManageRoles ? (
				<div className={s.row}>
					<Button variant="primary" pill icon="plus" onClick={() => openForm()}>
						{i18n.ts._role.new}
					</Button>
				</div>
			) : null}

			{loading ? (
				<Spinner />
			) : (
				<div className={s.grid2}>
					{roles.map((r) => (
						<SectionCard key={r.id} title={r.name} icon="shield">
							<div className={s.stack}>
								<div className={s.muted}>{r.description || i18n.ts.noDescription}</div>
								<div className={s.row}>
									<span className={s.badge}>{i18n.ts.members}: {r.usersCount}</span>
									{r.isAdministrator ? <span className={s.badge}>{i18n.ts.administrator}</span> : null}
									{r.isModerator ? <span className={s.badge}>{i18n.ts.moderator}</span> : null}
									{r.asBadge ? <span className={s.badge}>{pk('徽章', 'Badge', 'バッジ')}</span> : null}
								</div>
								{canManageRoles ? (
									<div className={s.row}>
										<Button size="sm" variant="tonal" pill icon="edit" onClick={() => openForm(r)}>
											{i18n.ts.edit}
										</Button>
										<Button size="sm" variant="danger" pill icon="trash" onClick={() => { void deleteRole(r); }}>
											{i18n.ts.delete}
										</Button>
									</div>
								) : null}
							</div>
						</SectionCard>
					))}
				</div>
			)}

			<Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `${i18n.ts._role.edit}: ${editing.name}` : i18n.ts._role.new} icon="shield">
				<div className={s.stack}>
					<Input label={i18n.ts._role.name} value={name} onChange={setName} />
					<Textarea label={i18n.ts._role.description} value={description} onChange={setDescription} />
					<Switch checked={isPublic} onChange={setIsPublic} label={i18n.ts._role.isPublic} />
					<Switch checked={isExplorable} onChange={setIsExplorable} label={i18n.ts._role.isExplorable} />
					<Switch checked={asBadge} onChange={setAsBadge} label={i18n.ts._role.asBadge} />
					<Switch checked={isModerator} onChange={setIsModerator} label={pk('监察员权限', 'Moderator privileges', 'モデレーター権限')} />
					<Switch checked={isAdmin} onChange={setIsAdmin} label={i18n.ts.adminPermission} />
					<Button variant="primary" pill icon="check" onClick={() => { void saveRole(); }}>
						{i18n.ts.save}
					</Button>
				</div>
			</Modal>
		</div>
	);
}
