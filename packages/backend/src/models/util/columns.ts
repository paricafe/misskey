/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Index, JoinColumn, ManyToOne, OneToOne, PrimaryColumn } from 'typeorm';
import { id } from './id.js';
import type { ColumnOptions, ColumnType, IndexOptions, JoinColumnOptions, ObjectType, RelationOptions } from 'typeorm';

export type ColOpts = ColumnOptions & { idx?: boolean | IndexOptions };

function buildCol(type: ColumnType, opts?: ColOpts, base?: ColumnOptions): PropertyDecorator {
	const { idx, ...rest } = opts ?? {};
	const dec = Column({ ...base, ...rest, type });
	if (!idx) return dec;
	return (target, key) => {
		dec(target, key);
		(idx === true ? Index() : Index(idx))(target, key);
	};
}

export const pkId = (): PropertyDecorator => PrimaryColumn(id());
export const colId = (opts?: ColOpts): PropertyDecorator => buildCol('varchar', { ...id(), ...opts });
export const colIdN = (opts?: ColOpts): PropertyDecorator => colId({ nullable: true, ...opts });
export const colIdArr = (opts?: ColOpts): PropertyDecorator => colId({ array: true, default: '{}', ...opts });

export const vc = (length?: number, opts?: ColOpts): PropertyDecorator =>
	buildCol('varchar', opts, length !== undefined ? { length } : undefined);
export const vcN = (length?: number, opts?: ColOpts): PropertyDecorator =>
	vc(length, { nullable: true, ...opts });
export const vcArr = (length?: number, opts?: ColOpts): PropertyDecorator =>
	vc(length, { array: true, default: '{}', ...opts });

export const txt = (opts?: ColOpts): PropertyDecorator => buildCol('text', opts);
export const txtN = (opts?: ColOpts): PropertyDecorator => txt({ nullable: true, ...opts });

export const bool = (def?: boolean, opts?: ColOpts): PropertyDecorator =>
	buildCol('boolean', opts, def !== undefined ? { default: def } : undefined);
export const boolN = (opts?: ColOpts): PropertyDecorator => buildCol('boolean', { nullable: true, ...opts });

export const int = (def?: number, opts?: ColOpts): PropertyDecorator =>
	buildCol('integer', opts, def !== undefined ? { default: def } : undefined);
export const intN = (opts?: ColOpts): PropertyDecorator => buildCol('integer', { nullable: true, ...opts });
export const smallint = (def?: number, opts?: ColOpts): PropertyDecorator =>
	buildCol('smallint', opts, def !== undefined ? { default: def } : undefined);

export const ts = (opts?: ColOpts): PropertyDecorator => buildCol('timestamp with time zone', opts);
export const tsN = (opts?: ColOpts): PropertyDecorator => ts({ nullable: true, ...opts });

export const jsonb = (def?: unknown, opts?: ColOpts): PropertyDecorator =>
	buildCol('jsonb', opts, def !== undefined ? { default: def } : undefined);
export const jsonbN = (opts?: ColOpts): PropertyDecorator => jsonb(undefined, { nullable: true, ...opts });

export const en = (enumValues: readonly string[] | Record<string, string>, opts?: ColOpts): PropertyDecorator =>
	buildCol('enum', opts, { enum: Array.isArray(enumValues) ? [...enumValues] : enumValues });

export function fkMany<T>(
	target: (type?: unknown) => ObjectType<T>,
	opts: RelationOptions = { onDelete: 'CASCADE' },
	join?: JoinColumnOptions | false,
): PropertyDecorator {
	return (proto, key) => {
		ManyToOne(target, opts)(proto, key);
		if (join !== false) (join ? JoinColumn(join) : JoinColumn())(proto, key);
	};
}

export function fkOne<T>(
	target: (type?: unknown) => ObjectType<T>,
	opts: RelationOptions = { onDelete: 'CASCADE' },
	join?: JoinColumnOptions | false,
): PropertyDecorator {
	return (proto, key) => {
		OneToOne(target, opts)(proto, key);
		if (join !== false) (join ? JoinColumn(join) : JoinColumn())(proto, key);
	};
}
