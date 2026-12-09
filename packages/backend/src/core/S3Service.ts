/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { URL } from 'node:url';
import * as http from 'node:http';
import * as https from 'node:https';
import { Injectable } from '@nestjs/common';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { NodeHttpHandler, NodeHttpHandlerOptions } from '@smithy/node-http-handler';
import type { MiMeta } from '@/models/Meta.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { bindThis } from '@/decorators.js';
import type { DeleteObjectCommandInput, PutObjectCommandInput } from '@aws-sdk/client-s3';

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
	public getS3Client(meta: MiMeta): S3Client {
		const endpointUrl = resolveObjectStorageEndpointUrl(meta);
		const agent = this.httpRequestService.getAgentByUrl(endpointUrl, !meta.objectStorageUseProxy, true);
		const handlerOption: NodeHttpHandlerOptions = meta.objectStorageUseSSL
			? { httpsAgent: agent as https.Agent }
			: { httpAgent: agent as http.Agent };

		return new S3Client({
			endpoint: meta.objectStorageEndpoint?.trim() ? endpointUrl.href.replace(/\/$/, '') : undefined,
			credentials: (meta.objectStorageAccessKey !== null && meta.objectStorageSecretKey !== null)
				? { accessKeyId: meta.objectStorageAccessKey, secretAccessKey: meta.objectStorageSecretKey }
				: undefined,
			region: meta.objectStorageRegion || undefined,
			tls: meta.objectStorageUseSSL,
			forcePathStyle: meta.objectStorageEndpoint ? meta.objectStorageS3ForcePathStyle : false,
			requestHandler: new NodeHttpHandler(handlerOption),
			requestChecksumCalculation: 'WHEN_REQUIRED',
			responseChecksumValidation: 'WHEN_REQUIRED',
		});
	}

	@bindThis
	public async upload(meta: MiMeta, input: PutObjectCommandInput) {
		const client = this.getS3Client(meta);
		return new Upload({
			client,
			params: input,
			partSize: (client.config.endpoint && (await client.config.endpoint()).hostname === 'storage.googleapis.com')
				? 500 * 1024 * 1024
				: 8 * 1024 * 1024,
		}).done();
	}

	@bindThis
	public delete(meta: MiMeta, input: DeleteObjectCommandInput) {
		return this.getS3Client(meta).send(new DeleteObjectCommand(input));
	}
}
