/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Context, JsonLd } from 'jsonld/jsonld-spec.js';

const prefixed = (prefix: string, keys: readonly string[]): Record<string, string> =>
	Object.fromEntries(keys.map(k => [k, `${prefix}:${k}`]));

const typed = (prefix: string, type: string, keys: readonly string[]): Record<string, { '@id': string; '@type': string }> =>
	Object.fromEntries(keys.map(k => [k, { '@id': `${prefix}:${k}`, '@type': type }]));

const idRef = (prefix: string, keys: readonly string[]) => typed(prefix, '@id', keys);

const id_v1 = {
	'@context': {
		id: '@id',
		type: '@type',
		cred: 'https://w3id.org/credentials#',
		dc: 'http://purl.org/dc/terms/',
		identity: 'https://w3id.org/identity#',
		perm: 'https://w3id.org/permissions#',
		ps: 'https://w3id.org/payswarm#',
		rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
		rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
		sec: 'https://w3id.org/security#',
		schema: 'http://schema.org/',
		xsd: 'http://www.w3.org/2001/XMLSchema#',
		Group: 'https://www.w3.org/ns/activitystreams#Group',
		...idRef('cred', ['claim', 'credential', 'issuer', 'recipient']),
		...typed('cred', 'xsd:dateTime', ['issued']),
		...prefixed('cred', ['Credential', 'CryptographicKeyCredential']),
		...idRef('schema', ['about', 'address', 'image', 'url', 'member', 'memberOf']),
		...prefixed('schema', [
			'addressCountry', 'addressLocality', 'addressRegion', 'description', 'email',
			'familyName', 'givenName', 'name', 'postalCode', 'streetAddress',
			'Person', 'PostalAddress', 'Organization',
		]),
		...prefixed('rdfs', ['comment', 'label']),
		created: { '@id': 'dc:created', '@type': 'xsd:dateTime' },
		creator: { '@id': 'dc:creator', '@type': '@id' },
		title: 'dc:title',
		...idRef('identity', ['identityService', 'idp']),
		Identity: 'identity:Identity',
		paymentProcessor: 'ps:processor',
		preferences: { '@id': 'ps:preferences', '@type': '@vocab' },
		...prefixed('sec', [
			'cipherAlgorithm', 'cipherData', 'cipherKey', 'digestAlgorithm', 'digestValue',
			'domain', 'initializationVector', 'nonce', 'normalizationAlgorithm', 'password',
			'privateKeyPem', 'publicKeyPem', 'signature', 'signatureAlgorithm', 'signatureValue',
			'EncryptedMessage', 'GraphSignature2012', 'LinkedDataSignature2015',
		]),
		CryptographicKey: 'sec:Key',
		expires: { '@id': 'sec:expiration', '@type': 'xsd:dateTime' },
		...typed('sec', 'xsd:dateTime', ['revoked']),
		...idRef('sec', ['owner', 'privateKey', 'publicKey', 'publicKeyService']),
		...idRef('perm', ['accessControl', 'writePermission']),
	},
} satisfies JsonLd;

const security_v1 = {
	'@context': {
		id: '@id',
		type: '@type',
		dc: 'http://purl.org/dc/terms/',
		sec: 'https://w3id.org/security#',
		xsd: 'http://www.w3.org/2001/XMLSchema#',
		...prefixed('sec', [
			'EcdsaKoblitzSignature2016', 'Ed25519Signature2018', 'EncryptedMessage',
			'GraphSignature2012', 'LinkedDataSignature2015', 'LinkedDataSignature2016',
			'authenticationTag', 'canonicalizationAlgorithm', 'cipherAlgorithm', 'cipherData',
			'cipherKey', 'digestAlgorithm', 'digestValue', 'domain', 'encryptionKey',
			'initializationVector', 'iterationCount', 'nonce', 'normalizationAlgorithm', 'password',
			'privateKeyPem', 'publicKeyBase58', 'publicKeyPem', 'publicKeyWif', 'salt',
			'signature', 'signatureValue',
		]),
		CryptographicKey: 'sec:Key',
		signatureAlgorithm: 'sec:signingAlgorithm',
		created: { '@id': 'dc:created', '@type': 'xsd:dateTime' },
		creator: { '@id': 'dc:creator', '@type': '@id' },
		...typed('sec', 'xsd:dateTime', ['expiration', 'revoked']),
		expires: { '@id': 'sec:expiration', '@type': 'xsd:dateTime' },
		...idRef('sec', ['owner', 'privateKey', 'publicKey', 'publicKeyService']),
	},
} satisfies JsonLd;

const activitystreams = {
	'@context': {
		'@vocab': '_:',
		xsd: 'http://www.w3.org/2001/XMLSchema#',
		as: 'https://www.w3.org/ns/activitystreams#',
		ldp: 'http://www.w3.org/ns/ldp#',
		vcard: 'http://www.w3.org/2006/vcard/ns#',
		id: '@id',
		type: '@type',
		...prefixed('as', [
			'Accept', 'Activity', 'IntransitiveActivity', 'Add', 'Announce', 'Application',
			'Arrive', 'Article', 'Audio', 'Block', 'Collection', 'CollectionPage', 'Relationship',
			'Create', 'Delete', 'Dislike', 'Document', 'Event', 'Follow', 'Flag', 'Group',
			'Ignore', 'Image', 'Invite', 'Join', 'Leave', 'Like', 'Link', 'Mention', 'Note',
			'Object', 'Offer', 'OrderedCollection', 'OrderedCollectionPage', 'Organization',
			'Page', 'Person', 'Place', 'Profile', 'Question', 'Reject', 'Remove', 'Service',
			'TentativeAccept', 'TentativeReject', 'Tombstone', 'Undo', 'Update', 'Video', 'View',
			'Listen', 'Read', 'Move', 'Travel', 'IsFollowing', 'IsFollowedBy', 'IsContact', 'IsMember',
			'content', 'name', 'hreflang', 'mediaType', 'rel', 'summary', 'units',
			'preferredUsername', 'source',
		]),
		...idRef('as', [
			'subject', 'relationship', 'actor', 'attributedTo', 'attachment', 'bcc', 'bto', 'cc',
			'context', 'current', 'first', 'generator', 'icon', 'image', 'inReplyTo', 'items',
			'instrument', 'last', 'location', 'next', 'object', 'oneOf', 'anyOf', 'origin', 'prev',
			'preview', 'replies', 'result', 'audience', 'partOf', 'tag', 'target', 'to', 'url',
			'href', 'describes', 'formerType', 'outbox', 'following', 'followers', 'streams',
			'endpoints', 'uploadMedia', 'proxyUrl', 'liked', 'oauthAuthorizationEndpoint',
			'oauthTokenEndpoint', 'provideClientKey', 'signClientKey', 'sharedInbox', 'Public',
			'likes', 'shares', 'alsoKnownAs',
		]),
		orderedItems: { '@id': 'as:items', '@type': '@id', '@container': '@list' },
		inbox: { '@id': 'ldp:inbox', '@type': '@id' },
		contentMap: { '@id': 'as:content', '@container': '@language' },
		nameMap: { '@id': 'as:name', '@container': '@language' },
		summaryMap: { '@id': 'as:summary', '@container': '@language' },
		...typed('as', 'xsd:dateTime', ['closed', 'endTime', 'published', 'startTime', 'updated', 'deleted']),
		...typed('as', 'xsd:float', ['accuracy', 'altitude', 'latitude', 'longitude', 'radius']),
		duration: { '@id': 'as:duration', '@type': 'xsd:duration' },
		...typed('as', 'xsd:nonNegativeInteger', ['height', 'startIndex', 'totalItems', 'width']),
	},
} satisfies JsonLd;

const context_iris = [
	'https://www.w3.org/ns/activitystreams',
	'https://w3id.org/security/v1',
];

const extension_context_definition = {
	Key: 'sec:Key',
	...prefixed('as', ['manuallyApprovesFollowers', 'sensitive', 'Hashtag', 'quoteUrl']),
	toot: 'http://joinmastodon.org/ns#',
	...prefixed('toot', ['Emoji', 'featured', 'discoverable']),
	schema: 'http://schema.org#',
	...prefixed('schema', ['PropertyValue', 'value']),
	misskey: 'https://misskey-hub.net/ns#',
	_misskey_content: 'misskey:_misskey_content',
	_misskey_quote: 'misskey:_misskey_quote',
	_misskey_reaction: 'misskey:_misskey_reaction',
	_misskey_votes: 'misskey:_misskey_votes',
	_misskey_summary: 'misskey:_misskey_summary',
	_misskey_followedMessage: 'misskey:_misskey_followedMessage',
	_misskey_requireSigninToViewContents: 'misskey:_misskey_requireSigninToViewContents',
	_misskey_makeNotesFollowersOnlyBefore: 'misskey:_misskey_makeNotesFollowersOnlyBefore',
	_misskey_makeNotesHiddenBefore: 'misskey:_misskey_makeNotesHiddenBefore',
	_misskey_license: 'misskey:_misskey_license',
	freeText: { '@id': 'misskey:freeText', '@type': 'schema:text' },
	isCat: 'misskey:isCat',
	vcard: 'http://www.w3.org/2006/vcard/ns#',
} satisfies Context;

export const CONTEXT: (string | Context)[] = [...context_iris, extension_context_definition];

export const PRELOADED_CONTEXTS: Record<string, JsonLd> = {
	'https://w3id.org/identity/v1': id_v1,
	'https://w3id.org/security/v1': security_v1,
	'https://www.w3.org/ns/activitystreams': activitystreams,
};
