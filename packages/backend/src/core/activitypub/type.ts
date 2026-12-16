/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type Obj = { [x: string]: any };
export type ApObject = IObject | string | (IObject | string)[];

export interface IObject {
	'@context'?: string | string[] | Obj | Obj[];
	type: string | string[];
	id?: string;
	name?: string | null;
	summary?: string;
	_misskey_summary?: string;
	_misskey_followedMessage?: string | null;
	_misskey_requireSigninToViewContents?: boolean;
	_misskey_makeNotesFollowersOnlyBefore?: number | null;
	_misskey_makeNotesHiddenBefore?: number | null;
	published?: string;
	cc?: ApObject;
	to?: ApObject;
	audience?: ApObject;
	attributedTo?: ApObject;
	attachment?: any[];
	inReplyTo?: any;
	replies?: ICollection;
	content?: string | null;
	startTime?: Date;
	endTime?: Date;
	icon?: any;
	image?: any;
	mediaType?: string;
	url?: ApObject | string;
	href?: string;
	tag?: IObject | IObject[];
	sensitive?: boolean;
	updated?: string;
	width?: number;
	height?: number;
}

export function getApIds(value: ApObject | undefined): string[] {
	if (value == null) return [];
	return (Array.isArray(value) ? value : [value]).map(getApId);
}

export function getOneApId(value: ApObject): string {
	return getApId(Array.isArray(value) ? value[0] : value);
}

export function getApId(value: string | IObject | undefined): string {
	if (typeof value === 'string') return value;
	if (value != null && typeof value.id === 'string') return value.id;
	throw new Error('cannot determine id');
}

export function getApType(value: IObject): string | null {
	if (typeof value.type === 'string') return value.type;
	if (Array.isArray(value.type) && typeof value.type[0] === 'string') return value.type[0];
	return null;
}

export function getOneApHrefNullable(value: ApObject | undefined): string | undefined {
	return getApHrefNullable(Array.isArray(value) ? value[0] : value);
}

export function getApHrefNullable(value: string | IObject | undefined): string | undefined {
	if (typeof value === 'string') return value;
	if (typeof value?.href === 'string') return value.href;
	return undefined;
}

const byType = <T extends IObject>(...types: string[]) => (object: IObject): object is T => {
	const type = getApType(object);
	return type != null && types.includes(type);
};

export interface IActivity extends IObject {
	actor: IObject | string;
	object: IObject | string;
	target?: IObject | string;
	signature?: {
		type: string;
		created: Date;
		creator: string;
		domain?: string;
		nonce?: string;
		signatureValue: string;
	};
}

export interface ICollection extends IObject {
	type: 'Collection';
	totalItems: number;
	first?: IObject | string;
	items?: ApObject;
}

export interface IOrderedCollection extends IObject {
	type: 'OrderedCollection';
	totalItems: number;
	first?: IObject | string;
	orderedItems?: ApObject;
}

export const validPost = ['Note', 'Question', 'Article', 'Audio', 'Document', 'Image', 'Page', 'Video', 'Event'];
export const isPost = byType<IPost>(...validPost);

export interface IPost extends IObject {
	type: 'Note' | 'Question' | 'Article' | 'Audio' | 'Document' | 'Image' | 'Page' | 'Video' | 'Event';
	source?: { content: string; mediaType: string };
	_misskey_quote?: string;
	_misskey_content?: string;
	quoteUrl?: string;
}

interface IQuestionChoice {
	name?: string;
	replies?: ICollection;
	_misskey_votes?: number;
}

export interface IQuestion extends IObject {
	type: 'Note' | 'Question';
	actor: string;
	source?: { content: string; mediaType: string };
	_misskey_quote?: string;
	quoteUrl?: string;
	oneOf?: IQuestionChoice[];
	anyOf?: IQuestionChoice[];
	endTime?: Date;
	closed?: Date;
}

export const isQuestion = byType<IQuestion>('Note', 'Question');

export interface ITombstone extends IObject {
	type: 'Tombstone';
	formerType?: string;
	deleted?: Date;
}

export const isTombstone = byType<ITombstone>('Tombstone');

export const validActor = ['Person', 'Service', 'Group', 'Organization', 'Application'];
export const isActor = byType<IActor>(...validActor);

export interface IActor extends IObject {
	type: 'Person' | 'Service' | 'Organization' | 'Group' | 'Application';
	name?: string;
	preferredUsername?: string;
	manuallyApprovesFollowers?: boolean;
	movedTo?: string;
	alsoKnownAs?: string[];
	discoverable?: boolean;
	inbox: string;
	sharedInbox?: string;
	publicKey?: { id: string; publicKeyPem: string };
	followers?: string | ICollection | IOrderedCollection;
	following?: string | ICollection | IOrderedCollection;
	featured?: string | IOrderedCollection;
	outbox: string | IOrderedCollection;
	endpoints?: { sharedInbox?: string };
	'vcard:bday'?: string;
	'vcard:Address'?: string;
}

export const isCollection = byType<ICollection>('Collection');
export const isOrderedCollection = byType<IOrderedCollection>('OrderedCollection');
export const isCollectionOrOrderedCollection = byType<ICollection | IOrderedCollection>('Collection', 'OrderedCollection');

export interface IApPropertyValue extends IObject {
	type: 'PropertyValue';
	identifier: IApPropertyValue;
	name: string;
	value: string;
}

export const isPropertyValue = (object: IObject): object is IApPropertyValue =>
	getApType(object) === 'PropertyValue' && typeof object.name === 'string' && 'value' in object && typeof object.value === 'string';

export interface IApMention extends IObject {
	type: 'Mention';
	href: string;
	name: string;
}

export const isMention = (object: IObject): object is IApMention =>
	getApType(object) === 'Mention' && typeof object.href === 'string';

export interface IApHashtag extends IObject {
	type: 'Hashtag';
	name: string;
}

export const isHashtag = (object: IObject): object is IApHashtag =>
	getApType(object) === 'Hashtag' && typeof object.name === 'string';

export interface IApEmoji extends IObject {
	type: 'Emoji';
	name: string;
	updated: string;
	_misskey_license?: { freeText: string | null };
}

export const isEmoji = (object: IObject): object is IApEmoji =>
	getApType(object) === 'Emoji' && !Array.isArray(object.icon) && object.icon.url != null;

export interface IKey extends IObject {
	type: 'Key';
	owner: string;
	publicKeyPem: string | Buffer;
}

export const validDocumentTypes = ['Audio', 'Document', 'Image', 'Page', 'Video'];

export interface IApDocument extends IObject {
	type: 'Audio' | 'Document' | 'Image' | 'Page' | 'Video';
}

export const isDocument = byType<IApDocument>(...validDocumentTypes);

export interface IApImage extends IApDocument { type: 'Image'; }
export interface ICreate extends IActivity { type: 'Create'; }
export interface IDelete extends IActivity { type: 'Delete'; }
export interface IUpdate extends IActivity { type: 'Update'; }
export interface IRead extends IActivity { type: 'Read'; }
export interface IUndo extends IActivity { type: 'Undo'; }
export interface IFollow extends IActivity { type: 'Follow'; }
export interface IAccept extends IActivity { type: 'Accept'; }
export interface IReject extends IActivity { type: 'Reject'; }
export interface IAdd extends IActivity { type: 'Add'; }
export interface IRemove extends IActivity { type: 'Remove'; }
export interface ILike extends IActivity {
	type: 'Like' | 'EmojiReaction' | 'EmojiReact';
	_misskey_reaction?: string;
}
export interface IAnnounce extends IActivity { type: 'Announce'; }
export interface IBlock extends IActivity { type: 'Block'; }
export interface IFlag extends IActivity { type: 'Flag'; }
export interface IMove extends IActivity { type: 'Move'; target: IObject | string; }

export const isCreate = byType<ICreate>('Create');
export const isDelete = byType<IDelete>('Delete');
export const isUpdate = byType<IUpdate>('Update');
export const isRead = byType<IRead>('Read');
export const isUndo = byType<IUndo>('Undo');
export const isFollow = byType<IFollow>('Follow');
export const isAccept = byType<IAccept>('Accept');
export const isReject = byType<IReject>('Reject');
export const isAdd = byType<IAdd>('Add');
export const isRemove = byType<IRemove>('Remove');
export const isLike = byType<ILike>('Like', 'EmojiReaction', 'EmojiReact');
export const isAnnounce = byType<IAnnounce>('Announce');
export const isBlock = byType<IBlock>('Block');
export const isFlag = byType<IFlag>('Flag');
export const isMove = byType<IMove>('Move');
export const isNote = byType<IPost>('Note');
