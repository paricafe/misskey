/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Entity, Index } from 'typeorm';
import { bool, colIdN, fkMany, int, jsonb, jsonbN, pkId, txtN, vc, vcN } from './util/columns.js';
import { MiDriveFolder } from './content-models.js';
import { MiUser } from './User.js';

@Entity('drive_file')
@Index(['userId', 'folderId', 'id'])
export class MiDriveFile {
	@pkId() public id: string;
	@colIdN({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'SET NULL' }) public user: MiUser | null;
	@vcN(128, { idx: true, comment: 'The host of owner. It will be null if the user in local.' }) public userHost: string | null;
	@vc(32, { idx: true, comment: 'The MD5 hash of the DriveFile.' }) public md5: string;
	@vc(256, { comment: 'The file name of the DriveFile.' }) public name: string;
	@vc(128, { idx: true, comment: 'The content type (MIME) of the DriveFile.' }) public type: string;
	@int(undefined, { comment: 'The file size (bytes) of the DriveFile.' }) public size: number;
	@txtN({ comment: 'The comment of the DriveFile.' }) public comment: string | null;
	@vcN(128, { comment: 'The BlurHash string.' }) public blurhash: string | null;
	@jsonb({}, { comment: 'The any properties of the DriveFile. For example, it includes image width/height.' })
	public properties: { width?: number; height?: number; orientation?: number; avgColor?: string };
	@bool() public storedInternal: boolean;
	@vc(1024, { comment: 'The URL of the DriveFile.' }) public url: string;
	@vcN(512, { comment: 'The URL of the thumbnail of the DriveFile.' }) public thumbnailUrl: string | null;
	@vcN(512, { comment: 'The URL of the webpublic of the DriveFile.' }) public webpublicUrl: string | null;
	@vcN(128) public webpublicType: string | null;
	@vcN(256, { idx: { unique: true } }) public accessKey: string | null;
	@vcN(256, { idx: { unique: true } }) public thumbnailAccessKey: string | null;
	@vcN(256, { idx: { unique: true } }) public webpublicAccessKey: string | null;
	@vcN(1024, { idx: true, comment: 'The URI of the DriveFile. it will be null when the DriveFile is local.' }) public uri: string | null;
	@vcN(1024) public src: string | null;
	@colIdN({ idx: true, comment: 'The parent folder ID. If null, it means the DriveFile is located in root.' }) public folderId: MiDriveFolder['id'] | null;
	@fkMany(() => MiDriveFolder, { onDelete: 'SET NULL' }) public folder: MiDriveFolder | null;
	@bool(false, { idx: true, comment: 'Whether the DriveFile is NSFW.' }) public isSensitive: boolean;
	@bool(false, { idx: true, comment: 'Whether the DriveFile is NSFW. (predict)' }) public maybeSensitive: boolean;
	@bool(false, { idx: true }) public maybePorn: boolean;
	@bool(false, { idx: true, comment: 'Whether the DriveFile is direct link to remote server.' }) public isLink: boolean;
	@jsonbN({ default: {} }) public requestHeaders: Record<string, string> | null;
	@vcN(128) public requestIp: string | null;
}
