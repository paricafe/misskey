/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Entity, Index } from 'typeorm';
import { bool, colId, colIdArr, colIdN, fkMany, int, intN, jsonb, jsonbN, pkId, smallint, ts, tsN, vc, vcArr, vcN } from './util/columns.js';
import { MiDriveFile } from './DriveFile.js';
import { MiUser } from './User.js';

@Entity('chat_room')
export class MiChatRoom {
	@pkId() public id: string;
	@vc(256) public name: string;
	@colId({ idx: true }) public ownerId: MiUser['id'];
	@fkMany(() => MiUser) public owner: MiUser | null;
	@vc(2048, { default: '' }) public description: string;
	@bool(false) public isArchived: boolean;
}

@Entity('chat_message')
@Index('IDX_chat_message_fileId_id', ['fileId', 'id'], { where: '"fileId" IS NOT NULL' })
export class MiChatMessage {
	@pkId() public id: string;
	@colId({ idx: true }) public fromUserId: MiUser['id'];
	@fkMany(() => MiUser) public fromUser: MiUser | null;
	@colIdN({ idx: true }) public toUserId: MiUser['id'] | null;
	@fkMany(() => MiUser) public toUser: MiUser | null;
	@colIdN({ idx: true }) public toRoomId: MiChatRoom['id'] | null;
	@fkMany(() => MiChatRoom) public toRoom: MiChatRoom | null;
	@vcN(4096) public text: string | null;
	@vcN(512) public uri: string | null;
	@colIdArr() public reads: MiUser['id'][];
	@colIdN() public fileId: MiDriveFile['id'] | null;
	@fkMany(() => MiDriveFile, { onDelete: 'SET NULL' }) public file: MiDriveFile | null;
	@vcArr(1024) public reactions: string[];
}

@Entity('chat_room_membership')
@Index(['userId', 'roomId'], { unique: true })
export class MiChatRoomMembership {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public roomId: MiChatRoom['id'];
	@fkMany(() => MiChatRoom) public room: MiChatRoom | null;
	@bool(false) public isMuted: boolean;
}

@Entity('chat_room_invitation')
@Index(['userId', 'roomId'], { unique: true })
export class MiChatRoomInvitation {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public roomId: MiChatRoom['id'];
	@fkMany(() => MiChatRoom) public room: MiChatRoom | null;
	@bool(false) public ignored: boolean;
}

@Entity('chat_approval')
@Index(['userId', 'otherId'], { unique: true })
export class MiChatApproval {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public otherId: MiUser['id'];
	@fkMany(() => MiUser) public other: MiUser | null;
}

@Entity('bubble_game_record')
export class MiBubbleGameRecord {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@ts({ idx: true }) public seededAt: Date;
	@vc(1024) public seed: string;
	@int() public gameVersion: number;
	@vc(128) public gameMode: string;
	@int(undefined, { idx: true }) public score: number;
	@jsonb([]) public logs: number[][];
	@bool(false) public isVerified: boolean;
}

@Entity('pari_game_record')
@Index('IDX_pari_game_record_gameId_weekKey_score', ['gameId', 'weekKey', 'score'])
@Index('IDX_pari_game_record_gameId_score', ['gameId', 'score'])
@Index('IDX_pari_game_record_gameId_userId_weekKey', ['gameId', 'userId', 'weekKey'])
export class MiPariGameRecord {
	@pkId() public id: string;
	@vc(64) public gameId: string;
	@Index('IDX_pari_game_record_userId')
	@colId() public userId: MiUser['id'];
	@fkMany(() => MiUser, { onDelete: 'CASCADE' }, { name: 'userId', referencedColumnName: 'id', foreignKeyConstraintName: 'FK_pari_game_record_userId' })
	public user: MiUser | null;
	@int() public score: number;
	@int(0) public nearMisses: number;
	@int(0) public durationMs: number;
	@vc(16) public weekKey: string;
	@ts() public playedAt: Date;
}

@Entity('reversi_game')
export class MiReversiGame {
	@pkId() public id: string;
	@tsN({ comment: 'The started date of the ReversiGame.' }) public startedAt: Date | null;
	@tsN({ comment: 'The ended date of the ReversiGame.' }) public endedAt: Date | null;
	@colId() public user1Id: MiUser['id'];
	@fkMany(() => MiUser) public user1: MiUser | null;
	@colId() public user2Id: MiUser['id'];
	@fkMany(() => MiUser) public user2: MiUser | null;
	@bool(false) public user1Ready: boolean;
	@bool(false) public user2Ready: boolean;
	@intN() public black: number | null;
	@bool(false) public isStarted: boolean;
	@bool(false) public isEnded: boolean;
	@colIdN() public winnerId: MiUser['id'] | null;
	@colIdN() public surrenderedUserId: MiUser['id'] | null;
	@colIdN() public timeoutUserId: MiUser['id'] | null;
	@smallint(90) public timeLimitForEachTurn: number;
	@jsonb([]) public logs: number[][];
	@vc(64, { array: true }) public map: string[];
	@vc(32) public bw: string;
	@bool(false) public noIrregularRules: boolean;
	@bool(false) public isLlotheo: boolean;
	@bool(false) public canPutEverywhere: boolean;
	@bool(false) public loopedBoard: boolean;
	@jsonbN({ default: null }) public form1: any | null;
	@jsonbN({ default: null }) public form2: any | null;
	@vcN(32) public crc32: string | null;
}
