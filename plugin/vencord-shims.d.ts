declare namespace JSX {
    interface IntrinsicElements {
        [elemName: string]: any;
    }
}

declare module "*.css" {}

declare module "@main/csp" {
    export const ConnectSrc: string[];
    export const ImageAndMediaSrc: string[];
    export const FrameSrc: string[];
    export const CspPolicies: Record<string, string[]>;
}

declare module "electron" {
    export interface IpcMainInvokeEvent {
        sender: unknown;
    }
    export const app: {
        once(event: string, listener: () => void): void;
        getPath(name: string): string;
        session?: any;
    };
    export const dialog: {
        showOpenDialog(win: any, options: any): Promise<{ canceled: boolean; filePaths: string[]; }>;
        showOpenDialog(options: any): Promise<{ canceled: boolean; filePaths: string[]; }>;
    };
    export const ipcMain: {
        on(channel: string, listener: (event: any, ...args: any[]) => void): void;
        removeAllListeners(channel: string): void;
    };
    export const shell: {
        openExternal(url: string): Promise<void>;
    };
    export class BrowserWindow {
        constructor(options?: any);
        webContents: {
            executeJavaScript(code: string): Promise<any>;
            getZoomFactor(): number;
            getURL(): string;
            getUserAgent(): string;
            setUserAgent(ua: string): void;
            insertCSS?(css: string): Promise<string>;
            on(event: string, listener: (...args: any[]) => void): void;
            session?: any;
            setWindowOpenHandler(handler: (details: { url: string; }) => { action: "allow" | "deny"; overrideBrowserWindowOptions?: any; }): void;
        };
        contentView?: {
            addChildView(view: any): void;
            removeChildView(view: any): void;
        };
        addBrowserView?(view: any): void;
        removeBrowserView?(view: any): void;
        loadURL(url: string): Promise<void>;
        getBounds(): { x: number; y: number; width: number; height: number; };
        setBounds(bounds: { x?: number; y?: number; width?: number; height?: number; }): void;
        show(): void;
        hide(): void;
        focus(): void;
        close(): void;
        destroy(): void;
        isDestroyed(): boolean;
        on(event: string, listener: (...args: any[]) => void): void;
        static getFocusedWindow(): BrowserWindow | null;
        static getAllWindows(): BrowserWindow[];
    }
    export const WebContentsView: new (options?: any) => {
        webContents: {
            loadURL(url: string): Promise<void>;
            focus(): void;
            close?(): void;
            destroy?(): void;
            isDestroyed(): boolean;
            on(event: string, listener: (...args: any[]) => void): void;
            setWindowOpenHandler(handler: (details: { url: string; }) => { action: "allow" | "deny"; overrideBrowserWindowOptions?: any; }): void;
        };
        setBounds(rect: { x: number; y: number; width: number; height: number; }): void;
    };
    export const BrowserView: new (options?: any) => {
        webContents: {
            loadURL(url: string): Promise<void>;
            focus(): void;
            isDestroyed(): boolean;
            on(event: string, listener: (...args: any[]) => void): void;
            setWindowOpenHandler(handler: (details: { url: string; }) => { action: "allow" | "deny"; overrideBrowserWindowOptions?: any; }): void;
        };
        setBounds(rect: { x: number; y: number; width: number; height: number; }): void;
    };
}

declare module "@api/ChatButtons" {
    export type ChatBarButtonFactory = (props: { isMainChat: boolean; channel: { id: string; }; }) => any;
    export const ChatBarButton: any;
}

declare module "@api/Settings" {
    export function definePluginSettings<T extends Record<string, any>>(def: T): {
        store: { [K in keyof T]: any };
        def: T;
        pluginName?: string;
    };
}

declare module "@utils/discord" {
    export function getCurrentChannel(): { id: string; name?: string; } | null;
    export function sendMessage(channelId: string, payload: { content: string; }): Promise<void>;
    export function copyWithToast(text: string, message?: string): void;
}

declare module "@utils/types" {
    export type IconComponent = (props: { height?: number; width?: number; className?: string; }) => any;
    export const OptionType: {
        STRING: number;
        NUMBER: number;
        BOOLEAN: number;
        SELECT: number;
        COMPONENT: number;
    };
    export default function definePlugin<T>(def: T): T;
}

declare module "@webpack/common" {
    export const React: any;
    export const ReactDOM: any;
    export const UserStore: { getCurrentUser(): { username?: string; globalName?: string; } | null; };
    export const openModal: (render: (props: { onClose: () => void; }) => any) => string;
    export const showToast: (message: string, type?: number) => void;
    export const useEffect: (fn: () => void | (() => void), deps?: any[]) => void;
    export const useMemo: <T>(fn: () => T, deps?: any[]) => T;
    export const useRef: <T>(initial: T) => { current: T };
    export const useState: <T>(initial: T | (() => T)) => [T, (v: T | ((prev: T) => T)) => void];
}

interface Window {
    VencordNative?: {
        pluginHelpers?: {
            CinemaCord?: Record<string, (...args: any[]) => Promise<any>>;
        };
    };
}
