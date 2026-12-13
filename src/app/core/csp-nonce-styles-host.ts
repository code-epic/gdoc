import { Inject, Injectable, OnDestroy } from "@angular/core";
import { DOCUMENT } from "@angular/common";
import { ɵSharedStylesHost } from "@angular/platform-browser";

/**
 * Adaptador de estilos dinámicos compatible con CSP Nonce para Angular 12.
 * Lee el atributo `ngCspNonce` inyectado automáticamente por Sandra Server en `<app-root>`
 * (con respaldo en `<script nonce="...">`) y lo estampa en cada `<style>` creado por Angular
 * ANTES de insertarlo en el DOM, replicando el comportamiento nativo de Angular 16+.
 */
@Injectable()
export class CspNonceStylesHost extends ɵSharedStylesHost implements OnDestroy {
  private _hostNodes = new Map<Node, Node[]>();
  private readonly _nonce: string | null;

  constructor(@Inject(DOCUMENT) private _doc: Document) {
    super();
    this._nonce = this.resolveCspNonce();
    this._hostNodes.set(this._doc.head, []);
  }

  private resolveCspNonce(): string | null {
    if (!this._doc) return null;

    const appRoot = this._doc.querySelector("app-root");
    const rootNonce =
      appRoot?.getAttribute("ngCspNonce") ||
      appRoot?.getAttribute("ngcspnonce") ||
      appRoot?.getAttribute("nonce");
    if (rootNonce && rootNonce.trim()) {
      return rootNonce.trim();
    }

    const scriptWithNonce = this._doc.querySelector("script[nonce]");
    const scriptNonce =
      (scriptWithNonce as HTMLScriptElement | null)?.nonce ||
      scriptWithNonce?.getAttribute("nonce");
    return scriptNonce && scriptNonce.trim() ? scriptNonce.trim() : null;
  }

  private _addStylesToHost(
    styles: Set<string>,
    host: Node,
    styleNodes: Node[],
  ): void {
    styles.forEach((style: string) => {
      const styleEl = this._doc.createElement("style");
      if (this._nonce) {
        styleEl.setAttribute("nonce", this._nonce);
      }
      styleEl.textContent = style;
      styleNodes.push(host.appendChild(styleEl));
    });
  }

  addHost(hostNode: Node): void {
    const styleNodes: Node[] = [];
    this._addStylesToHost(
      new Set<string>(this.getAllStyles()),
      hostNode,
      styleNodes,
    );
    this._hostNodes.set(hostNode, styleNodes);
  }

  removeHost(hostNode: Node): void {
    const styleNodes = this._hostNodes.get(hostNode);
    if (styleNodes) {
      styleNodes.forEach((node) => {
        if (node.parentNode) {
          node.parentNode.removeChild(node);
        }
      });
    }
    this._hostNodes.delete(hostNode);
  }

  onStylesAdded(additions: Set<string>): void {
    this._hostNodes.forEach((styleNodes, hostNode) => {
      this._addStylesToHost(additions, hostNode, styleNodes);
    });
  }

  ngOnDestroy(): void {
    this._hostNodes.forEach((styleNodes) =>
      styleNodes.forEach((node) => {
        if (node.parentNode) {
          node.parentNode.removeChild(node);
        }
      }),
    );
    this._hostNodes.clear();
  }
}
