/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import { bool, boolN, colId, colIdN, fkMany, fkOne, jsonb, pkId, ts, tsN, vc, vcArr, vcN } from './util/columns.js';
import { MiNote } from './Note.js';
import { MiRole } from './Role.js';
import { MiUser } from './User.js';

@Entity('user_ip')
@Index(['userId', 'ip'], { unique: true })
export class MiUserIp {
	@PrimaryGeneratedColumn() public id: string;
	@ts() public createdAt: Date;
	@colId({ idx: true }) public userId: MiUser['id'];
	@vc(128) public ip: string;
}

@Entity('user_keypair')
export class MiUserKeypair {
	@pkId() public userId: MiUser['id'];
	@fkOne(() => MiUser) public user: MiUser | null;
	@vc(4096) public publicKey: string;
	@vc(4096) public privateKey: string;
	constructor(data: Partial<MiUserKeypair>) { if (data) Object.assign(this, data); }
}

@Entity('user_publickey')
export class MiUserPublickey {
	@pkId() public userId: MiUser['id'];
	@fkOne(() => MiUser) public user: MiUser | null;
	@vc(256, { idx: { unique: true } }) public keyId: string;
	@vc(4096) public keyPem: string;
	constructor(data: Partial<MiUserPublickey>) { if (data) Object.assign(this, data); }
}

@Entity('user_security_key')
export class MiUserSecurityKey {
	@PrimaryColumn('varchar', { comment: 'Variable-length id given to navigator.credentials.get()' }) public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(30, { comment: 'User-defined name for this key' }) public name: string;
	@vc(undefined, { idx: true, comment: 'The public key of the UserSecurityKey, hex-encoded.' }) public publicKey: string;
	@Column('bigint', { comment: 'The number of times the UserSecurityKey was validated.', default: 0 }) public counter: number;
	@ts({ comment: 'Timestamp of the last time the UserSecurityKey was used.', default: () => 'now()' }) public lastUsed: Date;
	@vcN(32, { comment: 'The type of Backup Eligibility in authenticator data' }) public credentialDeviceType: string | null;
	@boolN({ comment: 'Whether or not the credential has been backed up' }) public credentialBackedUp: boolean | null;
	@vc(32, { comment: 'The type of the credential returned by the browser', array: true, nullable: true }) public transports: string[] | null;
	constructor(data: Partial<MiUserSecurityKey>) { if (data) Object.assign(this, data); }
}

@Entity('user_pending')
export class MiUserPending {
	@pkId() public id: string;
	@vc(128, { idx: { unique: true } }) public code: string;
	@vc(128) public username: string;
	@vc(128) public email: string;
	@vc(128) public password: string;
	@vcN(1000) public reason: string | null;
}

@Entity('user_memo')
@Index(['userId', 'targetUserId'], { unique: true })
export class MiUserMemo {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The ID of author.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true, comment: 'The ID of target user.' }) public targetUserId: MiUser['id'];
	@fkMany(() => MiUser) public targetUser: MiUser | null;
	@vc(2048, { comment: 'Memo.' }) public memo: string;
}

@Entity('user_note_pining')
@Index(['userId', 'noteId'], { unique: true })
export class MiUserNotePining {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public noteId: MiNote['id'];
	@fkMany(() => MiNote) public note: MiNote | null;
}

@Entity('used_username')
export class MiUsedUsername {
	@PrimaryColumn('varchar', { length: 128 }) public username: string;
	@ts() public createdAt: Date;
	constructor(data: Partial<MiUsedUsername>) { if (data) Object.assign(this, data); }
}

@Entity('signin')
export class MiSignin {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(128) public ip: string;
	@jsonb() public headers: Record<string, any>;
	@bool() public success: boolean;
}

@Entity('app')
export class MiApp {
	@pkId() public id: string;
	@colIdN({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'SET NULL', nullable: true }, false) public user: MiUser | null;
	@vc(64, { idx: true, comment: 'The secret key of the App.' }) public secret: string;
	@vc(128, { comment: 'The name of the App.' }) public name: string;
	@vc(512, { comment: 'The description of the App.' }) public description: string;
	@vc(64, { array: true, comment: 'The permission of the App.' }) public permission: string[];
	@vcN(512, { comment: 'The callbackUrl of the App.' }) public callbackUrl: string | null;
}

@Entity('auth_session')
export class MiAuthSession {
	@pkId() public id: string;
	@vc(128, { idx: true }) public token: string;
	@colIdN() public userId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'CASCADE', nullable: true }) public user: MiUser | null;
	@colId() public appId: MiApp['id'];
	@fkMany(() => MiApp) public app: MiApp | null;
}

@Entity('access_token')
export class MiAccessToken {
	@pkId() public id: string;
	@tsN() public lastUsedAt: Date | null;
	@vc(128, { idx: true }) public token: string;
	@vcN(128, { idx: true }) public session: string | null;
	@vc(128, { idx: true }) public hash: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colIdN() public appId: MiApp['id'] | null;
	@fkMany(() => MiApp) public app: MiApp | null;
	@vcN(128) public name: string | null;
	@vcN(512) public description: string | null;
	@vcN(512) public iconUrl: string | null;
	@vcArr(64) public permission: string[];
	@bool(false) public fetched: boolean;
}

@Entity('password_reset_request')
export class MiPasswordResetRequest {
	@pkId() public id: string;
	@vc(256, { idx: { unique: true } }) public token: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
}

@Entity('sw_subscription')
export class MiSwSubscription {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(512) public endpoint: string;
	@vc(256) public auth: string;
	@vc(128) public publickey: string;
	@bool(false) public sendReadMessage: boolean;
}

@Entity('avatar_decoration')
export class MiAvatarDecoration {
	@pkId() public id: string;
	@tsN() public updatedAt: Date | null;
	@vc(1024) public url: string;
	@vc(256) public name: string;
	@vc(2048) public description: string;
	@vcArr(128) public roleIdsThatCanBeUsedThisDecoration: string[];
	@vcN(128) public category: string | null;
}

@Entity('role_assignment')
@Index(['userId', 'roleId'], { unique: true })
export class MiRoleAssignment {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The user ID.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true, comment: 'The role ID.' }) public roleId: MiRole['id'];
	@fkMany(() => MiRole) public role: MiRole | null;
	@tsN({ idx: true }) public expiresAt: Date | null;
}
