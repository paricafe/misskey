/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare module 'react' {
	export type Key = string | number | bigint;

	export interface ReactElement<P = any, T = any> {
		type: T;
		props: P;
		key: string | null;
	}

	export type ReactNode =
		| ReactElement
		| string
		| number
		| bigint
		| boolean
		| Iterable<ReactNode>
		| null
		| undefined;

	export type RefCallback<T> = { bivarianceHack(instance: T | null): void }['bivarianceHack'];

	export interface RefObject<T> {
		current: T;
	}

	export interface MutableRefObject<T> {
		current: T;
	}

	export type Ref<T> = RefCallback<T> | RefObject<T | null> | null;

	export interface ErrorInfo {
		componentStack?: string | null;
	}

	export class Component<P = Record<string, never>, S = Record<string, never>> {
		props: Readonly<P>;
		state: Readonly<S>;
		constructor(props: P);
		setState(state: S | Partial<S> | ((prevState: Readonly<S>, props: Readonly<P>) => S | Partial<S> | null)): void;
		render(): ReactNode;
	}

	export interface ComponentClass<P = Record<string, never>, S = any> {
		new (props: P): Component<P, S>;
		getDerivedStateFromError?(error: Error): Partial<S> | null;
		displayName?: string;
	}

	export type FC<P = Record<string, never>> = (props: P) => ReactNode;
	export type ComponentType<P = Record<string, never>> = FC<P> | ComponentClass<P>;

	export type CSSProperties = Record<string, string | number | undefined>;

	export interface SyntheticEvent<T = Element, E = Event> {
		nativeEvent: E;
		currentTarget: EventTarget & T;
		target: EventTarget;
		bubbles: boolean;
		cancelable: boolean;
		defaultPrevented: boolean;
		eventPhase: number;
		isTrusted: boolean;
		timeStamp: number;
		type: string;
		preventDefault(): void;
		isDefaultPrevented(): boolean;
		stopPropagation(): void;
		isPropagationStopped(): boolean;
		persist(): void;
	}

	export interface MouseEvent<T = Element, E = globalThis.MouseEvent> extends SyntheticEvent<T, E> {
		altKey: boolean;
		button: number;
		buttons: number;
		clientX: number;
		clientY: number;
		ctrlKey: boolean;
		metaKey: boolean;
		pageX: number;
		pageY: number;
		relatedTarget: EventTarget | null;
		shiftKey: boolean;
	}

	export interface TouchEvent<T = Element> extends SyntheticEvent<T, globalThis.TouchEvent> {
		altKey: boolean;
		changedTouches: globalThis.TouchList;
		ctrlKey: boolean;
		metaKey: boolean;
		shiftKey: boolean;
		targetTouches: globalThis.TouchList;
		touches: globalThis.TouchList;
	}

	export interface WheelEvent<T = Element> extends MouseEvent<T, globalThis.WheelEvent> {
		deltaMode: number;
		deltaX: number;
		deltaY: number;
		deltaZ: number;
	}

	export interface KeyboardEvent<T = Element> extends SyntheticEvent<T, globalThis.KeyboardEvent> {
		altKey: boolean;
		code: string;
		ctrlKey: boolean;
		key: string;
		metaKey: boolean;
		repeat: boolean;
		shiftKey: boolean;
	}

	export interface CompositionEvent<T = Element> extends SyntheticEvent<T, globalThis.CompositionEvent> {
		data: string;
	}

	export interface FocusEvent<T = Element> extends SyntheticEvent<T, globalThis.FocusEvent> {
		relatedTarget: EventTarget | null;
	}

	export type FormEvent<T = Element> = SyntheticEvent<T, Event>;

	export interface ChangeEvent<T = Element> extends SyntheticEvent<T, Event> {
		target: EventTarget & T;
	}

	export interface ClipboardEvent<T = Element> extends SyntheticEvent<T, globalThis.ClipboardEvent> {
		clipboardData: DataTransfer | null;
	}

	export interface DragEvent<T = Element> extends MouseEvent<T> {
		dataTransfer: DataTransfer | null;
	}

	export interface PointerEvent<T = Element> extends MouseEvent<T, globalThis.PointerEvent> {
		pointerId: number;
		pointerType: string;
		isPrimary: boolean;
	}

	export interface TransitionEvent<T = Element> extends SyntheticEvent<T, globalThis.TransitionEvent> {
		propertyName: string;
		elapsedTime: number;
		pseudoElement: string;
	}

	export interface AriaAttributes {
		role?: string;
		'aria-activedescendant'?: string;
		'aria-atomic'?: boolean;
		'aria-busy'?: boolean;
		'aria-checked'?: boolean | 'mixed';
		'aria-controls'?: string;
		'aria-current'?: boolean | 'page' | 'step' | 'location' | 'date' | 'time';
		'aria-describedby'?: string;
		'aria-disabled'?: boolean;
		'aria-expanded'?: boolean;
		'aria-haspopup'?: boolean | 'menu' | 'listbox' | 'tree' | 'grid' | 'dialog';
		'aria-hidden'?: boolean;
		'aria-invalid'?: boolean;
		'aria-label'?: string;
		'aria-labelledby'?: string;
		'aria-live'?: 'off' | 'assertive' | 'polite';
		'aria-modal'?: boolean;
		'aria-orientation'?: 'horizontal' | 'vertical';
		'aria-pressed'?: boolean | 'mixed';
		'aria-selected'?: boolean;
		'aria-valuemax'?: number;
		'aria-valuemin'?: number;
		'aria-valuenow'?: number;
		'aria-valuetext'?: string;
	}

	export interface DOMAttributes<T> extends AriaAttributes {
		key?: Key | null;
		ref?: Ref<T>;
		children?: ReactNode;
		className?: string;
		style?: CSSProperties;
		id?: string;
		title?: string;
		tabIndex?: number;
		hidden?: boolean;
		inert?: boolean;
		draggable?: boolean | 'true' | 'false';
		dir?: 'ltr' | 'rtl' | 'auto';
		contentEditable?: boolean | 'true' | 'false' | 'plaintext-only' | 'inherit';
		suppressContentEditableWarning?: boolean;
		enterKeyHint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send';
		inputMode?: 'none' | 'text' | 'tel' | 'url' | 'email' | 'numeric' | 'decimal' | 'search';
		autoCapitalize?: string;
		onClick?: (ev: MouseEvent<T>) => void;
		onDoubleClick?: (ev: MouseEvent<T>) => void;
		onMouseDown?: (ev: MouseEvent<T>) => void;
		onMouseUp?: (ev: MouseEvent<T>) => void;
		onMouseMove?: (ev: MouseEvent<T>) => void;
		onMouseEnter?: (ev: MouseEvent<T>) => void;
		onMouseLeave?: (ev: MouseEvent<T>) => void;
		onMouseOver?: (ev: MouseEvent<T>) => void;
		onMouseOut?: (ev: MouseEvent<T>) => void;
		onContextMenu?: (ev: MouseEvent<T>) => void;
		onKeyDown?: (ev: KeyboardEvent<T>) => void;
		onKeyUp?: (ev: KeyboardEvent<T>) => void;
		onFocus?: (ev: FocusEvent<T>) => void;
		onBlur?: (ev: FocusEvent<T>) => void;
		onInput?: (ev: FormEvent<T>) => void;
		onBeforeInput?: (ev: FormEvent<T>) => void;
		onChange?: (ev: ChangeEvent<T>) => void;
		onSubmit?: (ev: FormEvent<T>) => void;
		onCompositionStart?: (ev: CompositionEvent<T>) => void;
		onCompositionUpdate?: (ev: CompositionEvent<T>) => void;
		onCompositionEnd?: (ev: CompositionEvent<T>) => void;
		onScroll?: (ev: SyntheticEvent<T>) => void;
		onLoad?: (ev: SyntheticEvent<T>) => void;
		onError?: (ev: SyntheticEvent<T>) => void;
		onTransitionEnd?: (ev: TransitionEvent<T>) => void;
		onTransitionCancel?: (ev: TransitionEvent<T>) => void;
		onPaste?: (ev: ClipboardEvent<T>) => void;
		onDragStart?: (ev: DragEvent<T>) => void;
		onDragEnd?: (ev: DragEvent<T>) => void;
		onDragEnter?: (ev: DragEvent<T>) => void;
		onDragOver?: (ev: DragEvent<T>) => void;
		onDragLeave?: (ev: DragEvent<T>) => void;
		onDrop?: (ev: DragEvent<T>) => void;
		onPointerDown?: (ev: PointerEvent<T>) => void;
		onPointerMove?: (ev: PointerEvent<T>) => void;
		onPointerUp?: (ev: PointerEvent<T>) => void;
		onPointerCancel?: (ev: PointerEvent<T>) => void;
		onPointerEnter?: (ev: PointerEvent<T>) => void;
		onPointerLeave?: (ev: PointerEvent<T>) => void;
		onTouchStart?: (ev: TouchEvent<T>) => void;
		onTouchMove?: (ev: TouchEvent<T>) => void;
		onTouchEnd?: (ev: TouchEvent<T>) => void;
		onTouchCancel?: (ev: TouchEvent<T>) => void;
		onWheel?: (ev: WheelEvent<T>) => void;
		[dataAttr: `data-${string}`]: string | number | boolean | undefined;
	}

	export type HTMLAttributes<T = HTMLElement> = DOMAttributes<T>;

	export interface ButtonHTMLAttributes<T = HTMLButtonElement> extends HTMLAttributes<T> {
		type?: 'button' | 'submit' | 'reset';
		disabled?: boolean;
		name?: string;
		value?: string;
	}

	export interface InputHTMLAttributes<T = HTMLInputElement> extends HTMLAttributes<T> {
		type?: string;
		value?: string | number;
		defaultValue?: string | number;
		checked?: boolean;
		placeholder?: string;
		disabled?: boolean;
		readOnly?: boolean;
		required?: boolean;
		pattern?: string;
		list?: string;
		step?: number | string;
		inputMode?: string;
		autoCapitalize?: string;
		autoFocus?: boolean;
		autoComplete?: string;
		spellCheck?: boolean;
		maxLength?: number;
		minLength?: number;
		min?: number | string;
		max?: number | string;
		accept?: string;
		capture?: boolean | 'user' | 'environment';
		multiple?: boolean;
		name?: string;
	}

	export interface SelectHTMLAttributes<T = HTMLSelectElement> extends HTMLAttributes<T> {
		value?: string | number | readonly string[];
		defaultValue?: string | number | readonly string[];
		disabled?: boolean;
		multiple?: boolean;
		name?: string;
	}

	export interface OptionHTMLAttributes<T = HTMLOptionElement> extends HTMLAttributes<T> {
		value?: string | number;
		disabled?: boolean;
		label?: string;
	}

	export interface TextareaHTMLAttributes<T = HTMLTextAreaElement> extends HTMLAttributes<T> {
		value?: string;
		defaultValue?: string;
		placeholder?: string;
		disabled?: boolean;
		readOnly?: boolean;
		required?: boolean;
		autoComplete?: string;
		spellCheck?: boolean;
		rows?: number;
		autoFocus?: boolean;
		maxLength?: number;
		name?: string;
	}

	export interface AnchorHTMLAttributes<T = HTMLAnchorElement> extends HTMLAttributes<T> {
		href?: string;
		target?: string;
		rel?: string;
		download?: string | boolean;
	}

	export interface ImgHTMLAttributes<T = HTMLImageElement> extends HTMLAttributes<T> {
		src?: string;
		alt?: string;
		width?: number | string;
		height?: number | string;
		loading?: 'eager' | 'lazy';
		decoding?: 'sync' | 'async' | 'auto';
		crossOrigin?: 'anonymous' | 'use-credentials' | '';
		draggable?: boolean;
	}

	export interface MediaHTMLAttributes<T = HTMLMediaElement> extends HTMLAttributes<T> {
		src?: string;
		controls?: boolean;
		autoPlay?: boolean;
		loop?: boolean;
		muted?: boolean;
		preload?: 'none' | 'metadata' | 'auto' | '';
		crossOrigin?: 'anonymous' | 'use-credentials' | '';
		onLoadedMetadata?: (ev: SyntheticEvent<T>) => void;
		onLoadStart?: (ev: SyntheticEvent<T>) => void;
		onCanPlay?: (ev: SyntheticEvent<T>) => void;
		onCanPlayThrough?: (ev: SyntheticEvent<T>) => void;
		onPlay?: (ev: SyntheticEvent<T>) => void;
		onPlaying?: (ev: SyntheticEvent<T>) => void;
		onPause?: (ev: SyntheticEvent<T>) => void;
		onWaiting?: (ev: SyntheticEvent<T>) => void;
		onEnded?: (ev: SyntheticEvent<T>) => void;
		onTimeUpdate?: (ev: SyntheticEvent<T>) => void;
		onSeeking?: (ev: SyntheticEvent<T>) => void;
		onSeeked?: (ev: SyntheticEvent<T>) => void;
		onDurationChange?: (ev: SyntheticEvent<T>) => void;
		onProgress?: (ev: SyntheticEvent<T>) => void;
		onEmptied?: (ev: SyntheticEvent<T>) => void;
		onVolumeChange?: (ev: SyntheticEvent<T>) => void;
		onRateChange?: (ev: SyntheticEvent<T>) => void;
	}

	export interface VideoHTMLAttributes<T = HTMLVideoElement> extends MediaHTMLAttributes<T> {
		playsInline?: boolean;
		poster?: string;
		width?: number | string;
		height?: number | string;
	}

	export type AudioHTMLAttributes<T = HTMLAudioElement> = MediaHTMLAttributes<T>;

	export interface DetailsHTMLAttributes<T = HTMLDetailsElement> extends HTMLAttributes<T> {
		open?: boolean;
		onToggle?: (ev: SyntheticEvent<T>) => void;
	}

	export interface IframeHTMLAttributes<T = HTMLIFrameElement> extends HTMLAttributes<T> {
		src?: string;
		width?: number | string;
		height?: number | string;
		allow?: string;
		allowFullScreen?: boolean;
		frameBorder?: number | string;
		loading?: 'eager' | 'lazy';
		name?: string;
		referrerPolicy?: string;
		sandbox?: string;
		scrolling?: string;
	}

	export interface SourceHTMLAttributes<T = HTMLSourceElement> extends HTMLAttributes<T> {
		src?: string;
		type?: string;
		media?: string;
	}

	export interface CanvasHTMLAttributes<T = HTMLCanvasElement> extends HTMLAttributes<T> {
		width?: number | string;
		height?: number | string;
	}

	export interface ProgressHTMLAttributes<T = HTMLProgressElement> extends HTMLAttributes<T> {
		value?: string | number;
		max?: string | number;
	}

	export interface TimeHTMLAttributes<T = HTMLTimeElement> extends HTMLAttributes<T> {
		dateTime?: string;
	}

	export interface SVGAttributes<T = SVGElement> extends HTMLAttributes<T> {
		xmlns?: string;
		viewBox?: string;
		width?: number | string;
		height?: number | string;
		fill?: string;
		stroke?: string;
		strokeWidth?: number | string;
		strokeLinecap?: 'butt' | 'round' | 'square' | 'inherit';
		strokeLinejoin?: 'miter' | 'round' | 'bevel' | 'inherit';
		strokeDasharray?: string | number;
		strokeDashoffset?: string | number;
		pathLength?: number | string;
		shapeRendering?: string;
		cx?: number | string;
		cy?: number | string;
		r?: number | string;
		d?: string;
		points?: string;
		transform?: string;
		preserveAspectRatio?: string;
		fillRule?: 'nonzero' | 'evenodd' | 'inherit';
		clipRule?: 'nonzero' | 'evenodd' | 'inherit';
		attributeName?: string;
		begin?: string;
		dur?: string;
		values?: string;
		calcMode?: 'discrete' | 'linear' | 'paced' | 'spline';
		keyTimes?: string;
		keySplines?: string;
		repeatCount?: number | string;
	}

	export interface IntrinsicPropsMap {
		a: AnchorHTMLAttributes<HTMLAnchorElement>;
		animate: SVGAttributes<SVGAnimateElement>;
		article: HTMLAttributes<HTMLElement>;
		aside: HTMLAttributes<HTMLElement>;
		audio: AudioHTMLAttributes<HTMLAudioElement>;
		b: HTMLAttributes<HTMLElement>;
		blockquote: HTMLAttributes<HTMLQuoteElement>;
		br: HTMLAttributes<HTMLBRElement>;
		button: ButtonHTMLAttributes<HTMLButtonElement>;
		canvas: CanvasHTMLAttributes<HTMLCanvasElement>;
		circle: SVGAttributes<SVGCircleElement>;
		code: HTMLAttributes<HTMLElement>;
		datalist: HTMLAttributes<HTMLDataListElement>;
		del: HTMLAttributes<HTMLModElement>;
		details: DetailsHTMLAttributes<HTMLDetailsElement>;
		div: HTMLAttributes<HTMLDivElement>;
		em: HTMLAttributes<HTMLElement>;
		footer: HTMLAttributes<HTMLElement>;
		form: HTMLAttributes<HTMLFormElement>;
		g: SVGAttributes<SVGGElement>;
		h1: HTMLAttributes<HTMLHeadingElement>;
		h2: HTMLAttributes<HTMLHeadingElement>;
		h3: HTMLAttributes<HTMLHeadingElement>;
		h4: HTMLAttributes<HTMLHeadingElement>;
		header: HTMLAttributes<HTMLElement>;
		i: HTMLAttributes<HTMLElement>;
		iframe: IframeHTMLAttributes<HTMLIFrameElement>;
		img: ImgHTMLAttributes<HTMLImageElement>;
		input: InputHTMLAttributes<HTMLInputElement>;
		kbd: HTMLAttributes<HTMLElement>;
		label: HTMLAttributes<HTMLLabelElement>;
		li: HTMLAttributes<HTMLLIElement>;
		line: SVGAttributes<SVGLineElement>;
		main: HTMLAttributes<HTMLElement>;
		nav: HTMLAttributes<HTMLElement>;
		ol: HTMLAttributes<HTMLOListElement>;
		option: OptionHTMLAttributes<HTMLOptionElement>;
		p: HTMLAttributes<HTMLParagraphElement>;
		path: SVGAttributes<SVGPathElement>;
		polyline: SVGAttributes<SVGPolylineElement>;
		pre: HTMLAttributes<HTMLPreElement>;
		progress: ProgressHTMLAttributes<HTMLProgressElement>;
		rect: SVGAttributes<SVGRectElement>;
		rt: HTMLAttributes<HTMLElement>;
		ruby: HTMLAttributes<HTMLElement>;
		section: HTMLAttributes<HTMLElement>;
		select: SelectHTMLAttributes<HTMLSelectElement>;
		small: HTMLAttributes<HTMLElement>;
		source: SourceHTMLAttributes<HTMLSourceElement>;
		span: HTMLAttributes<HTMLSpanElement>;
		strong: HTMLAttributes<HTMLElement>;
		summary: HTMLAttributes<HTMLElement>;
		svg: SVGAttributes<SVGSVGElement>;
		textarea: TextareaHTMLAttributes<HTMLTextAreaElement>;
		time: TimeHTMLAttributes<HTMLTimeElement>;
		ul: HTMLAttributes<HTMLUListElement>;
		video: VideoHTMLAttributes<HTMLVideoElement>;
	}

	export function createElement<K extends keyof IntrinsicPropsMap>(
		type: K,
		props?: IntrinsicPropsMap[K] | null,
		...children: ReactNode[]
	): ReactElement;
	export function createElement<P extends object>(
		type: ComponentType<P>,
		props?: (P & { key?: Key }) | null,
		...children: ReactNode[]
	): ReactElement;

	export const Fragment: ComponentType<{ children?: ReactNode }>;
	export const StrictMode: ComponentType<{ children?: ReactNode }>;

	export function act<T>(callback: () => Promise<T>): Promise<T>;
	export function act<T>(callback: () => T): T;

	export type ForwardedRef<T> = ((instance: T | null) => void) | MutableRefObject<T | null> | null;
	export type PropsWithoutRef<P> = P extends unknown ? ('ref' extends keyof P ? Omit<P, 'ref'> : P) : P;
	export type RefAttributes<T> = { ref?: Ref<T> };
	export type ForwardRefExoticComponent<P> = ComponentType<P>;

	export function memo<P extends object>(
		Component: ComponentType<P>,
		areEqual?: (prevProps: Readonly<P>, nextProps: Readonly<P>) => boolean,
	): ComponentType<P>;

	export function forwardRef<T, P = Record<string, never>>(
		render: (props: P, ref: ForwardedRef<T>) => ReactNode,
	): ForwardRefExoticComponent<PropsWithoutRef<P> & RefAttributes<T>>;

	export function useImperativeHandle<T, R extends T>(
		ref: ForwardedRef<T> | undefined,
		createHandle: () => R,
		deps?: readonly unknown[],
	): void;

	export function useState<S>(initialState: S | (() => S)): [S, (value: S | ((prev: S) => S)) => void];
	export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
	export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
	export function useRef<T>(initialValue: T): RefObject<T>;
	export function useRef<T = undefined>(): RefObject<T | undefined>;
	export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
	export function useCallback<T extends (...args: any[]) => any>(callback: T, deps: readonly unknown[]): T;
	export function useDeferredValue<T>(value: T, initialValue?: T): T;
	export function useTransition(): [boolean, (callback: () => void) => void];
	export function useId(): string;
	export interface ProviderProps<T> {
		value: T;
		children?: ReactNode;
	}

	export type Provider<T> = ComponentType<ProviderProps<T>>;

	export interface Context<T> {
		Provider: Provider<T>;
		Consumer: ComponentType<{ children: (value: T) => ReactNode }>;
		displayName?: string;
	}

	export function createContext<T>(defaultValue: T): Context<T>;
	export function useContext<T>(context: Context<T>): T;

	export function useSyncExternalStore<Snapshot>(
		subscribe: (onStoreChange: () => void) => () => void,
		getSnapshot: () => Snapshot,
		getServerSnapshot?: () => Snapshot,
	): Snapshot;
}

declare module 'react-dom' {
	import type { ReactNode } from 'react';

	export function createPortal(
		children: ReactNode,
		container: Element | DocumentFragment,
		key?: string | null,
	): ReactNode;
}

declare module 'react-dom/client' {
	import type { ReactNode } from 'react';

	export interface Root {
		render(children: ReactNode): void;
		unmount(): void;
	}

	export function createRoot(container: Element | DocumentFragment): Root;
}
