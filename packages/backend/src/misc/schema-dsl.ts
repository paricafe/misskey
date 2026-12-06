/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type Extra = Record<string, unknown>;
type Empty = Record<never, never>;
type SchemaNode = Record<string, unknown>;

export type SchemaRefName =
	| 'UserLite' | 'UserDetailedNotMeOnly' | 'MeDetailedOnly' | 'UserDetailedNotMe' | 'MeDetailed' | 'UserDetailed' | 'User'
	| 'UserList' | 'Achievement' | 'AchievementName' | 'Ad' | 'Announcement' | 'App' | 'Note' | 'NoteDraft'
	| 'NoteReaction' | 'NoteReactionWithNote' | 'NoteFavorite' | 'Notification' | 'DriveFile' | 'DriveFolder'
	| 'Following' | 'Muting' | 'RenoteMuting' | 'Blocking' | 'Hashtag' | 'InviteCode' | 'Page' | 'PageBlock'
	| 'Channel' | 'QueueCount' | 'QueueMetrics' | 'QueueJob' | 'Antenna' | 'Clip' | 'FederationInstance'
	| 'GalleryPost' | 'EmojiSimple' | 'EmojiDetailed' | 'EmojiDetailedAdmin' | 'Flash' | 'Signin'
	| 'RoleCondFormulaLogics' | 'RoleCondFormulaValueNot' | 'RoleCondFormulaValueIsLocalOrRemote'
	| 'RoleCondFormulaValueUserSettingBooleanSchema' | 'RoleCondFormulaValueAssignedRole'
	| 'RoleCondFormulaValueCreated' | 'RoleCondFormulaFollowersOrFollowingOrNotes' | 'RoleCondFormulaValue'
	| 'RoleLite' | 'Role' | 'RolePolicies' | 'ReversiGameLite' | 'ReversiGameDetailed'
	| 'MetaLite' | 'MetaDetailedOnly' | 'MetaDetailed' | 'MetaClientOptions'
	| 'UserWebhook' | 'SystemWebhook' | 'AbuseReportNotificationRecipient'
	| 'ChatMessage' | 'ChatMessageLite' | 'ChatMessageLiteFor1on1' | 'ChatMessageLiteForRoom'
	| 'ChatRoom' | 'ChatRoomInvitation' | 'ChatRoomMembership';

const merge = <const B extends object, const E extends object = Empty>(base: B, extra?: E): B & E =>
	(extra ? { ...base, ...extra } : base) as B & E;

const mk = <const T extends string, const O extends boolean, const N extends boolean, const Pr extends object = Empty>(
	type: T,
	optional: O,
	nullable: N,
	preset?: Pr,
) => <const E extends Extra = Empty>(extra?: E) =>
	merge({ type, optional, nullable, ...preset } as { readonly type: T; readonly optional: O; readonly nullable: N } & Pr, extra);

const mkRef = <const O extends boolean, const N extends boolean>(optional: O, nullable: N) =>
	<const R extends SchemaRefName, const E extends Extra = Empty>(ref: R, extra?: E) =>
		merge({ type: 'object' as const, optional, nullable, ref }, extra);

const mkArr = <const O extends boolean, const N extends boolean>(optional: O, nullable: N) =>
	<const I extends SchemaNode, const E extends Extra = Empty>(items: I, extra?: E) =>
		merge({ type: 'array' as const, optional, nullable, items }, extra);

const mkObj = <const O extends boolean, const N extends boolean>(optional: O, nullable: N) =>
	<const P extends Record<string, SchemaNode>, const E extends Extra = Empty>(properties: P, extra?: E) =>
		merge({ type: 'object' as const, optional, nullable, properties }, extra);

const mkEn = <const O extends boolean, const N extends boolean>(optional: O, nullable: N) =>
	<const V extends ReadonlyArray<string | null>, const E extends Extra = Empty>(values: V, extra?: E) =>
		merge({ type: 'string' as const, optional, nullable, enum: values }, extra);

export const s = {
	str: mk('string', false, false),
	strN: mk('string', false, true),
	strO: mk('string', true, false),
	strON: mk('string', true, true),

	id: mk('string', false, false, { format: 'id' as const }),
	idN: mk('string', false, true, { format: 'id' as const }),
	idO: mk('string', true, false, { format: 'id' as const }),
	idON: mk('string', true, true, { format: 'id' as const }),

	url: mk('string', false, false, { format: 'url' as const }),
	urlN: mk('string', false, true, { format: 'url' as const }),
	urlO: mk('string', true, false, { format: 'url' as const }),
	urlON: mk('string', true, true, { format: 'url' as const }),

	date: mk('string', false, false, { format: 'date-time' as const }),
	dateN: mk('string', false, true, { format: 'date-time' as const }),
	dateO: mk('string', true, false, { format: 'date-time' as const }),
	dateON: mk('string', true, true, { format: 'date-time' as const }),

	bool: mk('boolean', false, false),
	boolN: mk('boolean', false, true),
	boolO: mk('boolean', true, false),
	boolON: mk('boolean', true, true),

	int: mk('integer', false, false),
	intN: mk('integer', false, true),
	intO: mk('integer', true, false),
	intON: mk('integer', true, true),

	num: mk('number', false, false),
	numN: mk('number', false, true),
	numO: mk('number', true, false),
	numON: mk('number', true, true),

	any: mk('any', false, false),

	ref: mkRef(false, false),
	refN: mkRef(false, true),
	refO: mkRef(true, false),
	refON: mkRef(true, true),

	arr: mkArr(false, false),
	arrN: mkArr(false, true),
	arrO: mkArr(true, false),
	arrON: mkArr(true, true),

	obj: mkObj(false, false),
	objN: mkObj(false, true),
	objO: mkObj(true, false),
	objON: mkObj(true, true),

	en: mkEn(false, false),
	enN: mkEn(false, true),
	enO: mkEn(true, false),
	enON: mkEn(true, true),

	rec: <const A extends SchemaNode | boolean, const E extends Extra = Empty>(additionalProperties: A, extra?: E) =>
		merge({ type: 'object' as const, optional: false as const, nullable: false as const, additionalProperties }, extra),
	recO: <const A extends SchemaNode | boolean, const E extends Extra = Empty>(additionalProperties: A, extra?: E) =>
		merge({ type: 'object' as const, optional: true as const, nullable: false as const, additionalProperties }, extra),

	bareObj: <const P extends Record<string, SchemaNode>, const E extends Extra = Empty>(properties: P, extra?: E) =>
		merge({ type: 'object' as const, properties }, extra),
	bareArr: <const I extends SchemaNode, const E extends Extra = Empty>(items: I, extra?: E) =>
		merge({ type: 'array' as const, items }, extra),
};

const mkP = <const T extends string, const Pr extends object = Empty>(type: T, preset?: Pr) =>
	<const E extends Extra = Empty>(extra?: E) =>
		merge({ type, ...preset } as { readonly type: T } & Pr, extra);

type PageProps<D extends number = 10, M extends number = 100> = {
	readonly limit: { readonly type: 'integer'; readonly minimum: 1; readonly maximum: M; readonly default: D };
	readonly sinceId: { readonly type: 'string'; readonly format: 'misskey:id' };
	readonly untilId: { readonly type: 'string'; readonly format: 'misskey:id' };
	readonly sinceDate: { readonly type: 'integer' };
	readonly untilDate: { readonly type: 'integer' };
};
type PageKey = keyof PageProps;

export const p = {
	id: mkP('string', { format: 'misskey:id' as const }),
	idN: mkP('string', { format: 'misskey:id' as const, nullable: true as const }),
	str: mkP('string'),
	strN: mkP('string', { nullable: true as const }),
	bool: mkP('boolean'),
	boolN: mkP('boolean', { nullable: true as const }),
	int: mkP('integer'),
	intN: mkP('integer', { nullable: true as const }),
	num: mkP('number'),
	numN: mkP('number', { nullable: true as const }),
	en: <const V extends ReadonlyArray<string | null>, const E extends Extra = Empty>(values: V, extra?: E) =>
		merge({ type: 'string' as const, enum: values }, extra),
	enN: <const V extends ReadonlyArray<string | null>, const E extends Extra = Empty>(values: V, extra?: E) =>
		merge({ type: 'string' as const, nullable: true as const, enum: values }, extra),
	arr: <const I extends SchemaNode, const E extends Extra = Empty>(items: I, extra?: E) =>
		merge({ type: 'array' as const, items }, extra),
	arrN: <const I extends SchemaNode, const E extends Extra = Empty>(items: I, extra?: E) =>
		merge({ type: 'array' as const, nullable: true as const, items }, extra),
	obj: <
		const P extends Record<string, SchemaNode>,
		const R extends ReadonlyArray<Extract<keyof P, string>> | undefined = undefined,
		const E extends Extra = Empty,
	>(properties: P, required?: R, extra?: E): (
		R extends ReadonlyArray<Extract<keyof P, string>>
			? { readonly type: 'object'; readonly properties: P; readonly required: R }
			: { readonly type: 'object'; readonly properties: P }
	) & E =>
		merge(required !== undefined ? { type: 'object' as const, properties, required } : { type: 'object' as const, properties }, extra) as never,
	page: <const D extends number = 10, const M extends number = 100>(def = 10 as D, maximum = 100 as M): PageProps<D, M> => ({
		limit: { type: 'integer', minimum: 1, maximum, default: def },
		sinceId: { type: 'string', format: 'misskey:id' },
		untilId: { type: 'string', format: 'misskey:id' },
		sinceDate: { type: 'integer' },
		untilDate: { type: 'integer' },
	}),
	paged: <
		const P extends Record<string, SchemaNode> = Empty,
		const R extends ReadonlyArray<Extract<keyof P, string> | PageKey> | undefined = undefined,
		const D extends number = 10,
		const M extends number = 100,
	>(extra?: P, required?: R, def?: D, maximum?: M): (
		R extends ReadonlyArray<Extract<keyof P, string> | PageKey>
			? { readonly type: 'object'; readonly properties: P & PageProps<D, M>; readonly required: R }
			: { readonly type: 'object'; readonly properties: P & PageProps<D, M> }
	) =>
		p.obj({ ...(extra ?? ({} as P)), ...p.page((def ?? 10) as D, (maximum ?? 100) as M) }, required as never) as never,
};

export const err = <const C extends string, const M extends string, const I extends string>(code: C, message: M, id: I) =>
	({ message, code, id } as const);
