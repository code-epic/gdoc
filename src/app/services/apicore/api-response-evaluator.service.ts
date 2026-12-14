import { Injectable } from "@angular/core";

export type ApiEvaluatedCase =
  | "ACCESS_LEVEL"
  | "SECURITY_VIOLATION"
  | "FORBIDDEN_GENERIC"
  | "FUNCTION_ERROR_77"
  | null;

export interface ApiEvaluationContext {
  endpoint?: string;
  funcion?: string;
  httpStatus?: number;
}

export interface ApiEvaluationResult {
  handled: boolean;
  caseType: ApiEvaluatedCase;
  payload?: any;
}

interface ActiveToastEntry {
  element: HTMLElement;
  count: number;
  countBadge: HTMLElement;
}

/**
 * Evaluador global de respuestas de ApiService / AuthInterceptorService.
 * Detecta errores críticos de negocio/seguridad del backend y renderiza
 * notificaciones Toast persistentes, aisladas y de máxima prioridad (z-index máximo).
 */
@Injectable({
  providedIn: "root",
})
export class ApiResponseEvaluatorService {
  private readonly CONTAINER_ID = "gdoc-critical-toast-root";
  private activeToasts = new Map<string, ActiveToastEntry>();

  /**
   * Evalúa una respuesta (cuerpo HTTP 200, error HTTP 4xx/5xx o fila de stream)
   * antes de resolver o rechazar el flujo hacia el consumidor.
   */
  public evaluarRespuesta(
    rawPayload: any,
    context: ApiEvaluationContext = {},
  ): ApiEvaluationResult {
    const payload = this.normalizarPayload(rawPayload);
    if (!payload || typeof payload !== "object") {
      return { handled: false, caseType: null };
    }

    const tipoNum =
      payload.tipo !== undefined && payload.tipo !== null
        ? Number(payload.tipo)
        : NaN;
    const codigo =
      payload.contenido && typeof payload.contenido === "object"
        ? String(payload.contenido.codigo || "").trim()
        : "";
    const msjRaw = typeof payload.msj === "string" ? payload.msj.trim() : "";
    const msjNorm = msjRaw
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    // Caso A1: Error de Nivel de Acceso / API Privada (solo cuando es ERR_ACCESS_LEVEL o mensaje de API privada/dominio)
    const esErrorNivelAcceso =
      codigo === "ERR_ACCESS_LEVEL" ||
      (tipoNum === 403 &&
        (msjNorm.includes("es privada") ||
          msjNorm.includes("acceso a ese dominio") ||
          (payload.contenido &&
            payload.contenido.aplicacion_requerida !== undefined)));

    if (esErrorNivelAcceso) {
      this.mostrarToastAccesoPrivado(payload, context);
      return {
        handled: true,
        caseType: "ACCESS_LEVEL",
        payload,
      };
    }

    // Caso A2: Violación de Seguridad / Intento de Inyección (tipo === 403 con ERR ACCESS / violación / inyección)
    const esViolacionSeguridad =
      tipoNum === 403 &&
      (msjNorm.includes("violacion") ||
        msjNorm.includes("inyeccion") ||
        msjNorm.includes("err access") ||
        codigo.toUpperCase().includes("VIOLATION") ||
        codigo.toUpperCase().includes("INJECTION"));

    if (esViolacionSeguridad) {
      this.mostrarToastViolacionSeguridad(payload, context);
      return {
        handled: true,
        caseType: "SECURITY_VIOLATION",
        payload,
      };
    }

    // Caso A3: Otro 403 genérico (sin asumir "API privada")
    if (tipoNum === 403) {
      this.mostrarToastForbiddenGenerico(payload, context);
      return {
        handled: true,
        caseType: "FORBIDDEN_GENERIC",
        payload,
      };
    }

    // Caso B: Error de Función de Backend (tipo === 77)
    if (tipoNum === 77) {
      this.mostrarToastErrorFuncion(payload, context);
      return {
        handled: true,
        caseType: "FUNCTION_ERROR_77",
        payload,
      };
    }

    return { handled: false, caseType: null };
  }

  private normalizarPayload(raw: any): any {
    if (!raw) return null;
    if (typeof raw === "object") return raw;
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        try {
          return JSON.parse(trimmed);
        } catch {
          return null;
        }
      }
    }
    return null;
  }

  private mostrarToastAccesoPrivado(
    payload: any,
    context: ApiEvaluationContext,
  ): void {
    const contenido =
      payload.contenido && typeof payload.contenido === "object"
        ? payload.contenido
        : {};

    const funcion = contenido.funcion || context.funcion || "No especificada";
    const appRequerida = contenido.aplicacion_requerida || "";
    const codigo = contenido.codigo || "ERR_ACCESS_LEVEL";
    const ambito = appRequerida ? `API privada (${appRequerida})` : "API privada";

    const dedupeKey = `ACCESS_LEVEL::${funcion}::${codigo}`;

    this.renderPersistentToast({
      key: dedupeKey,
      variant: "access",
      badgeText: `Nivel 403 · ${codigo}`,
      title: "Acceso denegado — API privada",
      message: `La función "${funcion}" pertenece a una ${ambito} sin permiso en su sesión.`,
      timestampText: "",
      rawDiagnostic: JSON.stringify(
        {
          caso: "ERR_ACCESS_LEVEL",
          endpoint: context.endpoint || "",
          funcion,
          respuesta: payload,
        },
        null,
        2,
      ),
    });
  }

  private mostrarToastViolacionSeguridad(
    payload: any,
    context: ApiEvaluationContext,
  ): void {
    const contenido =
      payload.contenido && typeof payload.contenido === "object"
        ? payload.contenido
        : {};

    const funcion = contenido.funcion || context.funcion || "";
    const codigo = contenido.codigo || "VIOLACIÓN DE API";
    const msj =
      (typeof payload.msj === "string" && payload.msj.trim()) ||
      "Violación de seguridad detectada por el servidor.";

    const mensajeFinal = funcion
      ? `${msj} (función "${funcion}").`
      : msj;

    const dedupeKey = `SECURITY_VIOLATION::${funcion}::${msj}`;

    this.renderPersistentToast({
      key: dedupeKey,
      variant: "access",
      badgeText: `403 · ${codigo}`,
      title: "Violación de seguridad de API",
      message: mensajeFinal,
      timestampText: "",
      rawDiagnostic: JSON.stringify(
        {
          caso: "SECURITY_VIOLATION",
          endpoint: context.endpoint || "",
          funcion,
          respuesta: payload,
        },
        null,
        2,
      ),
    });
  }

  private mostrarToastForbiddenGenerico(
    payload: any,
    context: ApiEvaluationContext,
  ): void {
    const contenido =
      payload.contenido && typeof payload.contenido === "object"
        ? payload.contenido
        : {};

    const funcion = contenido.funcion || context.funcion || "";
    const codigo = contenido.codigo || "ACCESO DENEGADO";
    const msj =
      (typeof payload.msj === "string" && payload.msj.trim()) ||
      "El servidor rechazó la solicitud por falta de permisos.";

    const mensajeFinal = funcion
      ? `${msj} (función "${funcion}").`
      : msj;

    const dedupeKey = `FORBIDDEN_403::${funcion}::${msj}`;

    this.renderPersistentToast({
      key: dedupeKey,
      variant: "access",
      badgeText: `403 · ${codigo}`,
      title: "Acceso denegado",
      message: mensajeFinal,
      timestampText: "",
      rawDiagnostic: JSON.stringify(
        {
          caso: "FORBIDDEN_GENERIC",
          endpoint: context.endpoint || "",
          funcion,
          respuesta: payload,
        },
        null,
        2,
      ),
    });
  }

  private mostrarToastErrorFuncion(
    payload: any,
    context: ApiEvaluationContext,
  ): void {
    const funcion =
      (payload.contenido && payload.contenido.funcion) ||
      context.funcion ||
      "No especificada";
    const msj =
      (typeof payload.msj === "string" && payload.msj.trim()) ||
      "Error en la función";

    const dedupeKey = `FUNCTION_ERROR_77::${funcion}::${msj}`;

    this.renderPersistentToast({
      key: dedupeKey,
      variant: "fn-error",
      badgeText: "Tipo 77 · Error de función",
      title: "Error en función",
      message: `${msj} — función "${funcion}".`,
      timestampText: "",
      rawDiagnostic: JSON.stringify(
        {
          caso: "TIPO_77",
          endpoint: context.endpoint || "",
          funcion,
          respuesta: payload,
        },
        null,
        2,
      ),
    });
  }

  private getOrCreateContainer(): HTMLElement | null {
    if (typeof document === "undefined" || !document.body) return null;

    let container = document.getElementById(this.CONTAINER_ID);
    if (!container) {
      container = document.createElement("div");
      container.id = this.CONTAINER_ID;
      container.className = "gdoc-critical-toast-container";
      container.setAttribute("role", "region");
      container.setAttribute("aria-live", "assertive");
      container.setAttribute("aria-label", "Alertas críticas del sistema");
      document.body.appendChild(container);
    }
    return container;
  }

  private renderPersistentToast(cfg: {
    key: string;
    variant: "access" | "fn-error";
    badgeText: string;
    title: string;
    message: string;
    timestampText: string;
    rawDiagnostic: string;
  }): void {
    const container = this.getOrCreateContainer();
    if (!container) return;

    // Deduplicación: si el mismo error ya está visible, incrementar contador y pulsar
    const existing = this.activeToasts.get(cfg.key);
    if (existing && document.body.contains(existing.element)) {
      existing.count += 1;
      existing.countBadge.textContent = `×${existing.count}`;
      existing.countBadge.style.display = "inline-flex";
      existing.element.classList.remove("is-pulsing");
      // Forzar reflow para reiniciar animación de pulso
      void existing.element.offsetWidth;
      existing.element.classList.add("is-pulsing");
      return;
    }

    const toast = document.createElement("div");
    toast.className = `gdoc-critical-toast gdoc-critical-toast--${cfg.variant}`;
    toast.setAttribute("role", "alert");

    const iconSvg =
      cfg.variant === "access"
        ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>`
        : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;

    const timeHtml = cfg.timestampText
      ? `<span class="gdoc-ct-time">${this.escapeHtml(cfg.timestampText)}</span>`
      : "";

    toast.innerHTML = `
      <div class="gdoc-ct-header">
        <div class="gdoc-ct-header-left">
          <div class="gdoc-ct-icon">${iconSvg}</div>
          <div class="gdoc-ct-title-wrap">
            <div class="gdoc-ct-badges">
              <span class="gdoc-ct-badge">${this.escapeHtml(cfg.badgeText)}</span>
              <span class="gdoc-ct-count" style="display:none;">×1</span>
            </div>
            <div class="gdoc-ct-title">${this.escapeHtml(cfg.title)}</div>
          </div>
        </div>
        <button type="button" class="gdoc-ct-close" aria-label="Cerrar alerta" title="Cerrar alerta">&times;</button>
      </div>
      <div class="gdoc-ct-message">${this.escapeHtml(cfg.message)}</div>
      <div class="gdoc-ct-footer">
        ${timeHtml}
        <button type="button" class="gdoc-ct-copy" title="Copiar detalle técnico">Copiar detalle</button>
      </div>
    `;

    const countBadge = toast.querySelector(".gdoc-ct-count") as HTMLElement;
    const closeBtn = toast.querySelector(".gdoc-ct-close") as HTMLButtonElement;
    const copyBtn = toast.querySelector(".gdoc-ct-copy") as HTMLButtonElement;

    const dismiss = () => {
      toast.classList.add("is-closing");
      this.activeToasts.delete(cfg.key);
      setTimeout(() => {
        if (toast.parentNode) {
          toast.parentNode.removeChild(toast);
        }
      }, 220);
    };

    closeBtn.addEventListener("click", dismiss);

    copyBtn.addEventListener("click", () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(cfg.rawDiagnostic).then(() => {
          copyBtn.textContent = "Copiado";
          setTimeout(() => {
            copyBtn.textContent = "Copiar detalle";
          }, 1800);
        });
      }
    });

    this.activeToasts.set(cfg.key, {
      element: toast,
      count: 1,
      countBadge,
    });

    // Insertar arriba para que el error más reciente siempre tenga prioridad visual
    container.insertBefore(toast, container.firstChild);
  }

  private formatearFecha(fecha: any): string {
    if (!fecha || typeof fecha !== "string") return "";
    // Ignorar fecha cero de Go ("0001-01-01T00:00:00Z")
    if (fecha.startsWith("0001-01-01")) return "";
    const parsed = new Date(fecha);
    if (isNaN(parsed.getTime())) return fecha;
    return parsed.toLocaleString("es-VE", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  private resumirEndpoint(url: string): string {
    if (!url) return "";
    const idx = url.indexOf("/v1/api/");
    const clean = idx >= 0 ? url.substring(idx) : url;
    return clean.split(":")[0];
  }

  private escapeHtml(str: string): string {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
}
