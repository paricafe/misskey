/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import type { MiMeta } from '@/models/Meta.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { bindThis } from '@/decorators.js';
import type { PutObjectCommandInput } from '@aws-sdk/client-s3';

export type S3UploadSource = Buffer | { path: string; size: number };

export function resolveObjectStorageEndpointUrl(meta: Pick<MiMeta, 'objectStorageEndpoint' | 'objectStoragePort' | 'objectStorageUseSSL'>): URL {
	const proto = meta.objectStorageUseSSL ? 'https' : 'http';
	const rawEndpoint = meta.objectStorageEndpoint?.trim() || 'example.net';
	const endpointNoScheme = rawEndpoint.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
	const rawAuthority = endpointNoScheme.split('/')[0];
	const hasExplicitPort = /:\d+$/.test(rawAuthority);
	const endpointUrl = new URL(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawEndpoint) ? rawEndpoint : `${proto}://${rawEndpoint}`);
	if (!hasExplicitPort && endpointUrl.port === '' && meta.objectStoragePort != null && meta.objectStoragePort !== 0) {
		endpointUrl.port = String(meta.objectStoragePort);
	}
	return endpointUrl;
}

@Injectable()
export class S3Service {
	constructor(private httpRequestService: HttpRequestService) {}

	@bindThis
	public async upload(meta: MiMeta, params: Omit<PutObjectCommandInput, 'Body'>, source: S3UploadSource) {
		const { createClient, upload } = await import('@/misc/s3.js');
		await upload(createClient(meta, this.httpRequestService), params, source);
	}

	@bindThis
	public async delete(meta: MiMeta, key: string) {
		const { createClient, DeleteObjectCommand } = await import('@/misc/s3.js');
		return createClient(meta, this.httpRequestService).send(new DeleteObjectCommand({
			Bucket: meta.objectStorageBucket ?? undefined,
			Key: key,
		}));
	}
}
