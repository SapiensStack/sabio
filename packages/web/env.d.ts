/// <reference types="vite/client" />

interface ImportMetaEnv {}

declare module '@novnc/novnc/lib/rfb.js' {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, channel: WebSocket)
    viewOnly: boolean
    scaleViewport: boolean
    focus(): void
    disconnect(): void
  }
}
