/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { onBeforeUnmount, onMounted, shallowRef } from 'vue';
import { EventEmitter } from 'eventemitter3';
import { safeURIDecode } from '@@/js/url.js';
import type { Component, ShallowRef } from 'vue';

interface RouteDefBase {
	path: string;
	query?: Record<string, string>;
	loginRequired?: boolean;
	name?: string;
	hash?: string;
	children?: RouteDef[];
}

interface RouteDefWithComponent extends RouteDefBase {
	component: Component,
}

interface RouteDefWithRedirect extends RouteDefBase {
	redirect: string | ((props: Map<string, string | boolean>) => string);
}

export type RouteDef = RouteDefWithComponent | RouteDefWithRedirect;

export type RouterFlag = 'forcePage';

export type RouterEvents = {
	change: (ctx: {
		beforeFullPath: string;
		fullPath: string;
		resolved: PathResolvedResult;
	}) => void;
	replace: (ctx: {
		fullPath: string;
	}) => void;
	forceReplace: (ctx: {
		onInit: boolean;
		fullPath: string;
	}) => void;
	push: (ctx: {
		beforeFullPath: string;
		fullPath: string;
		route: RouteDef | null;
		props: Map<string, string | boolean> | null;
	}) => void;
	forcePush: (ctx: {
		onInit: boolean;
		fullPath: string;
	}) => void;
	same: () => void;
};

export type PathResolvedResult = {
	route: RouteDef;
	props: Map<string, string | boolean>;
	child?: PathResolvedResult;
	redirected?: boolean;

	/** @internal */
	_parsedRoute: {
		fullPath: string;
		queryString: string | null;
		hash: string | null;
	};
};

type Prettify<T> = {
	[K in keyof T]: T[K]
} & {};

type RemoveNever<T> = {
	[K in keyof T as T[K] extends never ? never : K]: T[K];
} & {};

type IsPathParameter<Part extends string> = Part extends `${string}:${infer Parameter}` ? Parameter : never;

type GetPathParamKeys<Path extends string> =
	Path extends `${infer A}/${infer B}`
		? IsPathParameter<A> | GetPathParamKeys<B>
		: IsPathParameter<Path>;

type GetPathParams<Path extends string> = Prettify<{
	[Param in GetPathParamKeys<Path> as Param extends `${string}?` ? never : Param]: string;
} & {
	[Param in GetPathParamKeys<Path> as Param extends `${infer OptionalParam}?` ? OptionalParam : never]?: string;
}>;

type UnwrapReadOnly<T> = T extends ReadonlyArray<infer U>
	? U
	: T extends Readonly<infer U>
		? U
		: T;

type GetPaths<Def extends RouteDef> = Def extends { path: infer Path }
	? Path extends string
		? Def extends { children: infer Children }
			? Children extends RouteDef[]
				? Path | `${Path}${FlattenAllPaths<Children>}`
				: Path
			: Path
		: never
	: never;

type FlattenAllPaths<Defs extends RouteDef[]> = GetPaths<Defs[number]>;

type GetSinglePathQuery<Def extends RouteDef, Path extends FlattenAllPaths<RouteDef[]>> = RemoveNever<
	Def extends { path: infer BasePath, children: infer Children }
		? BasePath extends string
			? Path extends `${BasePath}${infer ChildPath}`
				? Children extends RouteDef[]
					? ChildPath extends FlattenAllPaths<Children>
						? GetPathQuery<Children, ChildPath>
						: Record<string, never>
					: never
				: never
			: never
		: Def['path'] extends Path
			? Def extends { query: infer Query }
				? Query extends Record<string, string>
					? UnwrapReadOnly<{ [Key in keyof Query]?: string; }>
					: Record<string, never>
				: Record<string, never>
			: Record<string, never>
>;

type GetPathQuery<Defs extends RouteDef[], Path extends FlattenAllPaths<Defs>> = GetSinglePathQuery<Defs[number], Path>;

type RequiredIfNotEmpty<K extends string, T extends Record<string, unknown>> = T extends Record<string, never>
	? { [Key in K]?: T }
	: { [Key in K]: T };

type NotRequiredIfEmpty<T extends Record<string, unknown>> = T extends Record<string, never> ? T | undefined : T;

type GetRouterOperationProps<Defs extends RouteDef[], Path extends FlattenAllPaths<Defs>> = NotRequiredIfEmpty<RequiredIfNotEmpty<'params', GetPathParams<Path>> & {
	query?: GetPathQuery<Defs, Path>;
	hash?: string;
}>;

function buildFullPath(args: {
	path: string;
	params?: Record<string, string>;
	query?: Record<string, string>;
	hash?: string;
}) {
	let fullPath = args.path;

	if (args.params) {
		for (const key in args.params) {
			const value = args.params[key];
			const replaceRegex = new RegExp(`:${key}(\\?)?`, 'g');
			fullPath = fullPath.replace(replaceRegex, value ? encodeURIComponent(value) : '');
		}
		fullPath = fullPath.replace(/\/:\w+\?(?=\/|$)/g, '');
	}

	if (args.query) {
		const queryString = new URLSearchParams(args.query).toString();
		if (queryString) {
			fullPath += '?' + queryString;
		}
	}

	if (args.hash) {
		fullPath += '#' + encodeURIComponent(args.hash);
	}

	return fullPath;
}

type CompiledSegment =
	| { kind: 'static'; value: string }
	| { kind: 'wildcard'; name: string; optional: boolean }
	| { kind: 'param'; name: string; startsWith?: string; startsWithLen: number; optional: boolean };

type CompiledRoute = {
	route: RouteDef;
	order: number;
	segments: CompiledSegment[];
	children: CompiledRouteTable | null;
};

type CompiledRouteTable = {
	byFirst: Map<string, CompiledRoute[]>;
	dynamic: CompiledRoute[];
};

function compileSegments(path: string): CompiledSegment[] {
	const res: CompiledSegment[] = [];
	const trimmed = path.startsWith('/') ? path.substring(1) : path;
	if (trimmed.length === 0) return res;

	const rawParts = trimmed.split('/');
	for (let i = 0; i < rawParts.length; i++) {
		const part = rawParts[i];
		if (part.length === 0) continue;
		const colonIdx = part.indexOf(':');
		if (colonIdx !== -1) {
			const prefix = part.substring(0, colonIdx);
			const placeholder = part.substring(colonIdx + 1);
			const wildcard = placeholder.includes('(*)');
			const optional = placeholder.endsWith('?');
			const name = placeholder.replace('(*)', '').replace('?', '');
			if (wildcard) {
				res.push({ kind: 'wildcard', name, optional });
			} else {
				res.push({
					kind: 'param',
					name,
					startsWith: prefix !== '' ? prefix : undefined,
					startsWithLen: prefix.length,
					optional,
				});
			}
		} else {
			res.push({ kind: 'static', value: part });
		}
	}

	return res;
}

function compileRouteTable(routes: RouteDef[]): CompiledRouteTable {
	const byFirst = new Map<string, CompiledRoute[]>();
	const dynamic: CompiledRoute[] = [];

	for (let i = 0; i < routes.length; i++) {
		const route = routes[i];
		const segments = compileSegments(route.path);
		const children = route.children ? compileRouteTable(route.children) : null;
		const compiled: CompiledRoute = {
			route,
			order: i,
			segments,
			children,
		};

		const first = segments[0];
		if (first && first.kind === 'static') {
			let list = byFirst.get(first.value);
			if (!list) {
				list = [];
				byFirst.set(first.value, list);
			}
			list.push(compiled);
		} else {
			dynamic.push(compiled);
		}
	}

	return { byFirst, dynamic };
}

function splitNonEmptyPathParts(path: string): string[] {
	const parts: string[] = [];
	const len = path.length;
	let start = 0;
	while (start < len) {
		const slash = path.indexOf('/', start);
		if (slash === -1) {
			if (start < len) parts.push(path.substring(start));
			break;
		}
		if (slash > start) parts.push(path.substring(start, slash));
		start = slash + 1;
	}
	return parts;
}

export class Nirax<DEF extends RouteDef[]> extends EventEmitter<RouterEvents> {
	private compiledRoutes: CompiledRouteTable;
	public current: PathResolvedResult;
	public currentRef: ShallowRef<PathResolvedResult>;
	public currentRoute: ShallowRef<RouteDef>;
	private currentFullPath: string;
	private isLoggedIn: boolean;
	private notFoundPageComponent: Component;

	public navHook: ((fullPath: string, flag?: RouterFlag) => boolean) | null = null;

	constructor(routes: DEF, currentFullPath: Nirax<DEF>['currentFullPath'], isLoggedIn: boolean, notFoundPageComponent: Component) {
		super();

		this.compiledRoutes = compileRouteTable(routes);
		this.current = this.resolve(currentFullPath)!;
		this.currentRef = shallowRef(this.current);
		this.currentRoute = shallowRef(this.current.route);
		this.currentFullPath = currentFullPath;
		this.isLoggedIn = isLoggedIn;
		this.notFoundPageComponent = notFoundPageComponent;
	}

	public init(triggerForceReplace = false) {
		const res = this.resolveForNavigation(this.currentFullPath);

		if (triggerForceReplace && res.route.path === '/:(*)') {
			this.emit('forceReplace', {
				onInit: true,
				fullPath: res._parsedRoute.fullPath,
			});
		}

		this.navigate(res, false);
		this.emit('replace', {
			fullPath: res._parsedRoute.fullPath,
		});
	}

	public resolve(fullPath: string): PathResolvedResult | null {
		let path = fullPath;
		let queryString: string | null = null;
		let hash: string | null = null;
		if (path[0] === '/') path = path.substring(1);

		const hashIdx = path.indexOf('#');
		if (hashIdx !== -1) {
			hash = path.substring(hashIdx + 1);
			path = path.substring(0, hashIdx);
		}

		const queryIdx = path.indexOf('?');
		if (queryIdx !== -1) {
			queryString = path.substring(queryIdx + 1);
			path = path.substring(0, queryIdx);
		}

		const _parsedRoute = {
			fullPath,
			queryString,
			hash,
		};

		const _parts = splitNonEmptyPathParts(path);
		const partsLen = _parts.length;

		function matchSingle(compiled: CompiledRoute, startIdx: number): PathResolvedResult | null {
			const segments = compiled.segments;
			let idx = startIdx;
			let capKeys: string[] | null = null;
			let capVals: string[] | null = null;

			for (let i = 0; i < segments.length; i++) {
				const seg = segments[i];
				if (seg.kind === 'static') {
					if (idx < partsLen && seg.value === _parts[idx]) {
						idx++;
					} else {
						return null;
					}
				} else {
					const hasPart = idx < partsLen;
					if (!hasPart && !seg.optional) {
						return null;
					}
					if (seg.kind === 'wildcard') {
						if (hasPart) {
							const rest = idx === 0 && partsLen === 1
								? _parts[0]
								: _parts.slice(idx).join('/');
							(capKeys ??= []).push(seg.name);
							(capVals ??= []).push(safeURIDecode(rest));
							idx = partsLen;
						}
						break;
					} else if (seg.startsWith !== undefined) {
						if (!hasPart || !_parts[idx].startsWith(seg.startsWith)) {
							return null;
						}
						(capKeys ??= []).push(seg.name);
						(capVals ??= []).push(safeURIDecode(_parts[idx].substring(seg.startsWithLen)));
						idx++;
					} else {
						if (hasPart) {
							(capKeys ??= []).push(seg.name);
							(capVals ??= []).push(safeURIDecode(_parts[idx]));
						}
						idx++;
					}
				}
			}

			const route = compiled.route;
			if (idx >= partsLen) {
				const props = new Map<string, string>();
				if (capKeys && capVals) {
					for (let k = 0; k < capKeys.length; k++) {
						props.set(capKeys[k], capVals[k]);
					}
				}

				if (compiled.children) {
					const child = checkTable(compiled.children, partsLen);
					if (child) {
						return {
							route,
							props,
							child,
							_parsedRoute,
						};
					}
					return null;
				}

				if (route.hash != null && hash != null) {
					props.set(route.hash, safeURIDecode(hash));
				}

				if (route.query != null && queryString != null) {
					const params = new URLSearchParams(queryString);
					for (const [qKey, qVal] of params) {
						const as = route.query[qKey];
						if (as != null) {
							props.set(as, safeURIDecode(qVal));
						}
					}
				}

				return {
					route,
					props,
					_parsedRoute,
				};
			} else if (compiled.children) {
				const child = checkTable(compiled.children, idx);
				if (child) {
					const props = new Map<string, string>();
					if (capKeys && capVals) {
						for (let k = 0; k < capKeys.length; k++) {
							props.set(capKeys[k], capVals[k]);
						}
					}
					return {
						route,
						props,
						child,
						_parsedRoute,
					};
				}
			}

			return null;
		}

		function checkTable(table: CompiledRouteTable, startIdx: number): PathResolvedResult | null {
			const staticCandidates = startIdx < partsLen ? table.byFirst.get(_parts[startIdx]) : undefined;
			const dynamicCandidates = table.dynamic;
			if (!staticCandidates || staticCandidates.length === 0) {
				for (let i = 0; i < dynamicCandidates.length; i++) {
					const matched = matchSingle(dynamicCandidates[i], startIdx);
					if (matched) return matched;
				}
				return null;
			}

			let si = 0;
			let di = 0;
			const sLen = staticCandidates.length;
			const dLen = dynamicCandidates.length;
			while (si < sLen && di < dLen) {
				const candidate = staticCandidates[si].order < dynamicCandidates[di].order
					? staticCandidates[si++]
					: dynamicCandidates[di++];
				const matched = matchSingle(candidate, startIdx);
				if (matched) return matched;
			}
			while (si < sLen) {
				const matched = matchSingle(staticCandidates[si++], startIdx);
				if (matched) return matched;
			}
			while (di < dLen) {
				const matched = matchSingle(dynamicCandidates[di++], startIdx);
				if (matched) return matched;
			}
			return null;
		}

		return checkTable(this.compiledRoutes, 0);
	}

	private resolveForNavigation(fullPath: string, _redirectCount = 0): PathResolvedResult {
		const res = this.resolve(fullPath);

		if (res == null) {
			throw new Error('no route found for: ' + fullPath);
		}

		for (let current: PathResolvedResult | undefined = res; current != null; current = current.child) {
			if ('redirect' in current.route) {
				let redirectPath: string;
				if (typeof current.route.redirect === 'function') {
					redirectPath = current.route.redirect(current.props);
				} else {
					redirectPath = current.route.redirect + (current._parsedRoute.queryString ? '?' + current._parsedRoute.queryString : '') + (current._parsedRoute.hash ? '#' + current._parsedRoute.hash : '');
				}
				if (_DEV_) console.log('Redirecting from', current._parsedRoute.fullPath, 'to', redirectPath);
				if (_redirectCount > 10) {
					throw new Error('redirect loop detected');
				}
				return this.resolveForNavigation(redirectPath, _redirectCount + 1);
			}
		}

		return {
			...res,
			redirected: _redirectCount > 0,
		};
	}

	private navigate(res: PathResolvedResult, emitChange = true) {
		const beforeFullPath = this.currentFullPath;
		this.currentFullPath = res._parsedRoute.fullPath;

		if (res.route.loginRequired && !this.isLoggedIn && 'component' in res.route) {
			res.route.component = this.notFoundPageComponent;
			res.props.set('showLoginPopup', true);
		}

		this.current = res;
		this.currentRef.value = res;
		this.currentRoute.value = res.route;

		if (emitChange && res.route.path !== '/:(*)') {
			this.emit('change', {
				beforeFullPath,
				fullPath: res._parsedRoute.fullPath,
				resolved: res,
			});
		}

		return res;
	}

	public getCurrentFullPath() {
		return this.currentFullPath;
	}

	public push<P extends FlattenAllPaths<DEF>>(path: P, props?: GetRouterOperationProps<DEF, P>, flag?: RouterFlag | null) {
		const fullPath = buildFullPath({
			path,
			params: props?.params,
			query: props?.query,
			hash: props?.hash,
		});
		this.pushByPath(fullPath, flag);
	}

	public replace<P extends FlattenAllPaths<DEF>>(path: P, props?: GetRouterOperationProps<DEF, P>) {
		const fullPath = buildFullPath({
			path,
			params: props?.params,
			query: props?.query,
			hash: props?.hash,
		});
		this.replaceByPath(fullPath);
	}

	public pushByPath(fullPath: string, flag?: RouterFlag | null) {
		const beforeFullPath = this.currentFullPath;
		if (fullPath === beforeFullPath) {
			this.emit('same');
			return;
		}
		if (this.navHook) {
			const cancel = this.navHook(fullPath, flag ?? undefined);
			if (cancel) return;
		}
		const res = this.resolveForNavigation(fullPath);
		if (res.route.path === '/:(*)') {
			this.emit('forcePush', {
				fullPath: res._parsedRoute.fullPath,
				onInit: false,
			});
		} else {
			this.navigate(res);
			this.emit('push', {
				beforeFullPath,
				fullPath: res._parsedRoute.fullPath,
				route: res.route,
				props: res.props,
			});
		}
	}

	public replaceByPath(fullPath: string) {
		const res = this.resolveForNavigation(fullPath);
		if (res.route.path === '/:(*)') {
			this.emit('forceReplace', {
				fullPath: res._parsedRoute.fullPath,
				onInit: false,
			});
		} else {
			this.navigate(res);
			this.emit('replace', {
				fullPath: res._parsedRoute.fullPath,
			});
		}
	}

	public useListener<E extends keyof RouterEvents>(event: E, listener: EventEmitter.EventListener<RouterEvents, E>) {
		this.addListener(event, listener);

		onBeforeUnmount(() => {
			this.removeListener(event, listener);
		});
	}
}
