/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import _Ajv, { type ValidateFunction } from 'ajv';
import type { Schema, SchemaType } from '@/misc/json-schema.js';
import type { MiLocalUser } from '@/models/User.js';
import type { MiAccessToken } from '@/models/user-models.js';
import { ApiError } from './error.js';
import type { IEndpointMeta } from './endpoints.js';
import type { BackendContext } from './endpoint-context.js';

const Ajv = _Ajv.default;
const ajv = new Ajv({ useDefaults: true });
ajv.addFormat('misskey:id', /^[a-zA-Z0-9]+$/);

export type Response = Record<string, any> | void;
export type File = { name: string | null; path: string };

type EndpointUser<T extends IEndpointMeta> = T['requireCredential'] extends true ? MiLocalUser : MiLocalUser | null;
type EndpointResult<T extends IEndpointMeta> = Promise<T['res'] extends undefined ? Response : SchemaType<NonNullable<T['res']>>>;

export type EndpointExec<T extends IEndpointMeta = IEndpointMeta> = (
	params: any, user: EndpointUser<T>, token: MiAccessToken | null, file?: File, ip?: string | null, headers?: Record<string, string> | null,
) => Promise<any>;

export interface EndpointExt<T extends IEndpointMeta = IEndpointMeta> {
	readonly token: MiAccessToken | null;
	readonly file?: File;
	readonly cleanup?: () => any;
	readonly ip?: string | null;
	readonly headers?: Record<string, string> | null;
	readonly errors: NonNullable<T['errors']>;
}

export interface EndpointInstance { exec: EndpointExec; getEtag?: () => Promise<string>; }

export interface EndpointDef<T extends IEndpointMeta = IEndpointMeta, Ps extends Schema = Schema> {
	readonly meta: T;
	readonly paramDef: Ps;
	create(ctx: BackendContext): EndpointInstance;
}

type RawExec<T extends IEndpointMeta, Ps extends Schema> = (
	params: SchemaType<Ps>, user: EndpointUser<T>, token: MiAccessToken | null, file?: File, cleanup?: () => any, ip?: string | null, headers?: Record<string, string> | null,
) => EndpointResult<T>;

function wrapExec<T extends IEndpointMeta, Ps extends Schema>(meta: T, paramDef: Ps, cb: RawExec<T, Ps>): EndpointExec<T> {
	let validate: ValidateFunction | undefined;
	return (params: any, user: EndpointUser<T>, token: MiAccessToken | null, file?: File, ip?: string | null, headers?: Record<string, string> | null) => {
		let cleanup: undefined | (() => void);
		if (meta.requireFile) {
			let cleaned = false;
			cleanup = () => { if (!cleaned) { cleaned = true; if (file) fs.unlink(file.path, () => {}); } };
			if (file == null) {
				return Promise.reject(new ApiError({ message: 'File required.', code: 'FILE_REQUIRED', id: '4267801e-70d1-416a-b011-4ee502885d8b' }));
			}
		}
		if (validate == null) {
			try {
				validate = ajv.compile(paramDef);
			} catch (err) {
				cleanup?.();
				return Promise.reject(err);
			}
		}
		if (!validate(params)) {
			if (file) cleanup!();
			const e = validate.errors![0];
			return Promise.reject(new ApiError(
				{ message: 'Invalid param.', code: 'INVALID_PARAM', id: '3d81ceae-475f-4600-b2a8-2bc116157532' },
				{ param: e.schemaPath, reason: e.message },
			));
		}
		return Promise.resolve().then(() => cb(params as SchemaType<Ps>, user, token, file, cleanup, ip, headers)).finally(() => cleanup?.());
	};
}

export abstract class Endpoint<T extends IEndpointMeta, Ps extends Schema> {
	public exec: EndpointExec<T>;
	constructor(meta: T, paramDef: Ps, cb: RawExec<T, Ps>) { this.exec = wrapExec(meta, paramDef, cb); }
}

export function defineEndpoint<const T extends IEndpointMeta, const Ps extends Schema>(
	meta: T,
	paramDef: Ps,
	cb: (ps: SchemaType<NoInfer<Ps>>, me: EndpointUser<NoInfer<T>>, ctx: BackendContext, ext: EndpointExt<NoInfer<T>>) => EndpointResult<NoInfer<T>>,
): EndpointDef<T, Ps> {
	const errors = (meta.errors ?? {}) as NonNullable<T['errors']>;
	return {
		meta,
		paramDef,
		create: ctx => ({
			exec: wrapExec(meta, paramDef, (ps, me, token, file, cleanup, ip, headers) =>
				cb(ps, me, ctx, { token, file, cleanup, ip, headers, errors })),
		}),
	};
}

export function defineEndpointWith<const T extends IEndpointMeta, const Ps extends Schema>(
	meta: T,
	paramDef: Ps,
	factory: (ctx: BackendContext, errors: NonNullable<NoInfer<T>['errors']>) => {
		exec: (ps: SchemaType<NoInfer<Ps>>, me: EndpointUser<NoInfer<T>>, ext: EndpointExt<NoInfer<T>>) => EndpointResult<NoInfer<T>>;
		getEtag?: () => Promise<string>;
	},
): EndpointDef<T, Ps> {
	const errors = (meta.errors ?? {}) as NonNullable<T['errors']>;
	return {
		meta,
		paramDef,
		create(ctx) {
			const inst = factory(ctx, errors);
			return {
				exec: wrapExec(meta, paramDef, (ps, me, token, file, cleanup, ip, headers) =>
					inst.exec(ps, me, { token, file, cleanup, ip, headers, errors })),
				getEtag: inst.getEtag,
			};
		},
	};
}
