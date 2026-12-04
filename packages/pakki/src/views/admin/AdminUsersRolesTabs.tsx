/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState, type ReactElement } from 'react';
import { buildRoleCreatePayload, buildRoleUpdatePayload, type RoleEntity } from './admin-role-helpers.js';
import s from './admin.module.scss';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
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
			showToast(err instanceof Error ? err.message : 'Failed to load users.', 'error');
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
			showToast(err instanceof Error ? err.message : 'Failed to load user.', 'error');
		}
	}

	async function toggleSuspend(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const ep = u.isSuspended ? 'admin/unsuspend-user' : 'admin/suspend-user';
		const ok = await confirmDialog(`${u.isSuspended ? 'Unsuspend' : 'Suspend'} @${u.username}?`);
		if (!ok) return;
		await pakkiApi(ep, { userId });
		showToast(u.isSuspended ? 'User unsuspended.' : 'User suspended.', 'success');
		await inspectUser(userId, u);
		await loadUsers();
	}

	async function toggleSilenceRole(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const silenceRole = roles.find((r) => r.policies?.canPublicNote?.value === false && !r.policies?.canPublicNote?.useDefault);
		if (!silenceRole) {
			showToast('No role with "canPublicNote: false" policy found. Create one in Roles tab first.', 'info');
			return;
		}
		if (u.isSilenced) {
			await pakkiApi('admin/roles/unassign', { roleId: silenceRole.id, userId });
			showToast('Unsilenced user.', 'success');
		} else {
			await pakkiApi('admin/roles/assign', { roleId: silenceRole.id, userId, expiresAt: null });
			showToast(`Assigned silence role "${silenceRole.name}".`, 'success');
		}
		await inspectUser(userId, u);
		await loadUsers();
	}

	async function resetPassword(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const ok = await confirmDialog(`Generate a temporary password reset for @${u.username}?`);
		if (!ok) return;
		const res = await pakkiApi<{ password?: string }>('admin/reset-password', { userId });
		showToast(res.password ? `Temporary password: ${res.password}` : 'Password reset complete.', 'info');
	}

	async function deleteAllFiles(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		const ok = await confirmDialog(`Permanently delete ALL Drive files of @${u.username}?`);
		if (!ok) return;
		await pakkiApi('admin/delete-all-files-of-a-user', { userId });
		showToast('User files scheduled for deletion.', 'success');
	}

	async function assignRoleToUser(u: AdminUserSummary): Promise<void> {
		const userId = u.id;
		await pakkiApi('admin/roles/assign', {
			roleId: assignRoleId,
			userId,
			expiresAt: null,
		});
		showToast('Role assigned.', 'success');
		await inspectUser(userId, u);
	}

	async function saveModNote(userId: string): Promise<void> {
		await pakkiApi('admin/update-user-note', {
			userId,
			text: userModNote,
		});
		showToast('Note saved.', 'success');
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
			showToast('Account created.', 'success');
			await loadUsers();
		} catch (err) {
			showToast(err instanceof Error ? err.message : 'Creation failed.', 'error');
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
						placeholder="Username..."
						icon="search"
					/>
				</div>
				<Input
					value={searchHost}
					onChange={setSearchHost}
					onEnter={() => { void loadUsers(); }}
					placeholder="Host (optional)"
				/>
				<Select<'combined' | 'local' | 'remote'>
					value={originFilter}
					onChange={setOriginFilter}
					options={[
						{ value: 'local', label: 'Local' },
						{ value: 'remote', label: 'Remote' },
						{ value: 'combined', label: 'Combined' },
					]}
				/>
				<Select<'all' | 'available' | 'admin' | 'moderator' | 'silenced' | 'suspended'>
					value={stateFilter}
					onChange={setStateFilter}
					options={[
						{ value: 'all', label: 'All' },
						{ value: 'available', label: 'Available' },
						{ value: 'admin', label: 'Admins' },
						{ value: 'moderator', label: 'Moderators' },
						{ value: 'silenced', label: 'Silenced' },
						{ value: 'suspended', label: 'Suspended' },
					]}
				/>
				<Button variant="tonal" pill icon="search" onClick={() => { void loadUsers(); }}>
					Search
				</Button>
				<Button variant="primary" pill icon="user-plus" onClick={() => setCreateOpen(true)}>
					Create User
				</Button>
			</div>

			{loading ? (
				<Spinner />
			) : (
				<div className={s.tableWrap}>
					<table className={s.table}>
						<thead>
							<tr>
								<th>User</th>
								<th>Status</th>
								<th>Notes</th>
								<th>Joined</th>
								<th>Manage</th>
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
											{u.isAdmin ? <span className={s.badge}>Admin</span> : null}
											{u.isModerator ? <span className={s.badge}>Mod</span> : null}
											{u.isSilenced ? <span className={`${s.badge} ${s.badgeWarn}`}>Silenced</span> : null}
											{u.isSuspended ? <span className={`${s.badge} ${s.badgeDanger}`}>Suspended</span> : null}
										</div>
									</td>
									<td>{u.notesCount}</td>
									<td>{new Date(u.createdAt).toLocaleDateString()}</td>
									<td>
										<Button size="sm" variant="tonal" pill onClick={() => { void inspectUser(u.id, u); }}>
											Inspect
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
				title={selectedUser ? `@${selectedUser.username}${selectedUser.host ? `@${selectedUser.host}` : ''}` : 'User'}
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
								{selectedUser.isSuspended ? 'Unsuspend' : 'Suspend'}
							</Button>
							<Button size="sm" variant="tonal" pill onClick={() => { void toggleSilenceRole(selectedUser); }}>
								{selectedUser.isSilenced ? 'Unsilence' : 'Silence'}
							</Button>
							{!selectedUser.host ? (
								<Button size="sm" variant="default" pill onClick={() => { void resetPassword(selectedUser); }}>
									Reset Password
								</Button>
							) : null}
							<Button size="sm" variant="danger" pill onClick={() => { void deleteAllFiles(selectedUser); }}>
								Delete Drive Files
							</Button>
						</div>

						{roles.length > 0 ? (
							<div className={s.row}>
								<Select<string>
									label="Assign Role"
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
									Assign
								</Button>
							</div>
						) : null}

						<Textarea
							label="Moderation Note"
							value={userModNote}
							onChange={setUserModNote}
							manualSave
							onSave={() => { void saveModNote(selectedUser.id); }}
						/>
					</div>
				) : null}
			</Modal>

			<Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Local User" icon="user-plus">
				<div className={s.stack}>
					<Input label="Username" value={newUsername} onChange={setNewUsername} />
					<Input label="Password" type="password" value={newPassword} onChange={setNewPassword} />
					<Button variant="primary" pill icon="check" onClick={() => { void createLocalAccount(); }}>
						Create Account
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
			showToast('Role updated.', 'success');
		} else {
			await pakkiApi('admin/roles/create', buildRoleCreatePayload(form));
			showToast('Role created.', 'success');
		}
		setModalOpen(false);
		await loadRoles();
	}

	async function deleteRole(role: RoleEntity): Promise<void> {
		if (!canManageRoles) return;
		const ok = await confirmDialog(`Delete role "${role.name}"?`);
		if (!ok) return;
		await pakkiApi('admin/roles/delete', { roleId: role.id });
		showToast('Role deleted.', 'success');
		await loadRoles();
	}

	return (
		<div className={s.stack}>
			{canManageRoles ? (
				<div className={s.row}>
					<Button variant="primary" pill icon="plus" onClick={() => openForm()}>
						Create Role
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
								<div className={s.muted}>{r.description || 'No description'}</div>
								<div className={s.row}>
									<span className={s.badge}>Members: {r.usersCount}</span>
									{r.isAdministrator ? <span className={s.badge}>Admin</span> : null}
									{r.isModerator ? <span className={s.badge}>Mod</span> : null}
									{r.asBadge ? <span className={s.badge}>Badge</span> : null}
								</div>
								{canManageRoles ? (
									<div className={s.row}>
										<Button size="sm" variant="tonal" pill icon="edit" onClick={() => openForm(r)}>
											Edit
										</Button>
										<Button size="sm" variant="danger" pill icon="trash" onClick={() => { void deleteRole(r); }}>
											Delete
										</Button>
									</div>
								) : null}
							</div>
						</SectionCard>
					))}
				</div>
			)}

			<Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit Role: ${editing.name}` : 'Create Role'} icon="shield">
				<div className={s.stack}>
					<Input label="Role Name" value={name} onChange={setName} />
					<Textarea label="Description" value={description} onChange={setDescription} />
					<Switch checked={isPublic} onChange={setIsPublic} label="Publicly visible" />
					<Switch checked={isExplorable} onChange={setIsExplorable} label="Show in Explore Roles" />
					<Switch checked={asBadge} onChange={setAsBadge} label="Display as profile badge" />
					<Switch checked={isModerator} onChange={setIsModerator} label="Moderator privileges" />
					<Switch checked={isAdmin} onChange={setIsAdmin} label="Administrator privileges" />
					<Button variant="primary" pill icon="check" onClick={() => { void saveRole(); }}>
						Save Role
					</Button>
				</div>
			</Modal>
		</div>
	);
}
