import {
  HttpClient,
  HttpHeaders,
  HttpEventType,
  HttpEvent,
  HttpResponse,
  HttpParams,
} from "@angular/common/http";
import { Injectable } from "@angular/core";
import { Observable } from "rxjs";
import { environment } from "src/environments/environment";

import { map, tap } from "rxjs/operators";
import { Sha256Service } from "../util/sha256";
import { ApiResponseEvaluatorService } from "./api-response-evaluator.service";

export type ApiParams =
  | HttpParams
  | {
      [param: string]:
        | string
        | number
        | boolean
        | ReadonlyArray<string | number | boolean>;
    };
export type ApiHeaders = HttpHeaders | { [header: string]: string | string[] };

export interface IAPICore {
  id?: string;
  concurrencia?: boolean;
  ruta?: string;
  funcion?: string;
  parametros?: string;
  protocolo?: string;
  retorna?: boolean;
  migrar?: false;
  modulo?: string;
  relacional?: boolean;
  valores?: any;
  coleccion?: string;
  version?: string;
  http?: number;
  https?: number;
  consumidores?: string;
  puertohttp?: number;
  puertohttps?: number;
  driver?: string;
  query?: string;
  metodo?: string;
  tipo?: string;
  prioridad?: string;
  logs?: boolean;
  descripcion?: string;
  entorno?: string;
  cache?: number;
  estatus?: boolean;
}

export interface ceDocumento {
  id?: string; // Id del documento
  nomb?: string; // Nombre
  obse?: string;
  tipo?: string;
  esta?: string;
  usua?: string;
}

export interface DocumentoAdjunto {
  archivo?: string; // CodeEncrypt
  usuario?: string;
  documento?: string;
}

export interface WTipoArchivo {
  ruta?: string;
  archivo?: string; // CodeEncrypt
}

export interface ProcessID {
  id: string;
  estatus: boolean;
  contenido?: string;
  mensaje?: string;
  segundos: string;
  rs?: any;
}

@Injectable({
  providedIn: "root",
})
export class ApiService {
  // Dirección Get para servicios en la página WEB
  URL = environment.API;
  private _url = environment.API;

  // hash = environment.Hash

  public pID: ProcessID = {
    id: "",
    estatus: false,
    mensaje: "",
    segundos: "",
    contenido: "",
  };

  public Xmeses = [
    { id: 0, mes: "ENERO", desde: "01-01 00:00:00", hasta: "01-31 23:59:59" },
    { id: 1, mes: "FEBRERO", desde: "02-01 00:00:00", hasta: "02-28 23:59:59" },
    { id: 2, mes: "MARZO", desde: "03-01 00:00:00", hasta: "03-31 23:59:59" },
    { id: 3, mes: "ABRIL", desde: "04-01 00:00:00", hasta: "04-30 23:59:59" },
    { id: 4, mes: "MAYO", desde: "05-01 00:00:00", hasta: "05-31 23:59:59" },
    { id: 5, mes: "JUNIO", desde: "06-01 00:00:00", hasta: "06-30 23:59:59" },
    { id: 6, mes: "JULIO", desde: "07-01 00:00:00", hasta: "07-31 23:59:59" },
    { id: 7, mes: "AGOSTO", desde: "08-01 00:00:00", hasta: "08-31 23:59:59" },
    {
      id: 8,
      mes: "SEPTIEMBRE",
      desde: "09-01 00:00:00",
      hasta: "10-01 23:59:59",
    },
    { id: 9, mes: "OCTUBRE", desde: "10-01 00:00:00", hasta: "11-01 23:59:59" },
    {
      id: 10,
      mes: "NOVIEMBRE",
      desde: "11-01 00:00:00",
      hasta: "12-01 23:59:59",
    },
    {
      id: 11,
      mes: "DICIEMBRE",
      desde: "12-01 00:00:00",
      hasta: "12-31 23:59:59",
    },
  ];

  public Xyear = [
    { id: 2024, year: "2024" },
    { id: 2025, year: "2025" },
    { id: 2026, year: "2026" },
    { id: 2027, year: "2027" },
    { id: 2028, year: "2028" },
  ];

  get httpOptions() {
    const token = sessionStorage.getItem("token");
    const headers: { [key: string]: string } = {
      "Content-Type": "application/json",
    };
    if (token) {
      headers["Authorization"] = "Bearer " + token;
    }
    return {
      headers: new HttpHeaders(headers),
    };
  }

  constructor(
    private http: HttpClient,
    private sha256: Sha256Service,
    private responseEvaluator: ApiResponseEvaluatorService,
  ) {}

  // Ejecutar Api generales
  Ejecutar(xAPI: IAPICore): Observable<any> {
    // return this.http.post<any>(this.URL + "crud" + this.hash, xAPI, this.httpOptions);
    const url = this.URL + "crud:" + environment.Hash;
    // console.info( JSON.stringify(xAPI ))
    return this.http.post<any>(url, xAPI, this.httpOptions);
  }

  /**
   * Ejecutar la coleccion
   * @param xObjeto Objeto Coleccion
   * @returns
   */
  ExecColeccion(xObjeto): Observable<any> {
    var url = this.URL + "ccoleccion";
    return this.http.post<any>(url, xObjeto, this.httpOptions);
  }

  // Ejecutar Api generales
  ExecFnx(fnx: any): any {
    const url = this.URL + "fnx";
    return this.http.post<any>(url, fnx, this.httpOptions);
  }

  //  Consulta el PID de una funcion
  GetFnxId(id: string): any {
    const url = this.URL + `fnx:${id}`;
    return this.http.get<any>(url, this.httpOptions);
  }

  // EnviarArchivos generales
  EnviarArchivos(frm: FormData): Observable<any> {
    const httpOptions = {
      headers: new HttpHeaders({
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
    };
    return this.http.post<any>(this.URL + "subirarchivos", frm, httpOptions);
  }

  // EnviarArchivos dinamicos
  EnviarArchivosDinamicos(frm: FormData): Observable<any> {
    const httpOptions = {
      headers: new HttpHeaders({
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
    };
    return this.http.post<any>(this.URL + "subirarchivos", frm, httpOptions);
  }

  //  Consulta el PID de una funcion
  ExecFnxId(id: string): any {
    const url = this.URL + `fnx:${id}`;
    return this.http.get<any>(url, this.httpOptions);
  }

  // Consulta el Pid recursivamente
  ConsultarPidRecursivo(id: string, paquete: any, uuid: string) {
    this.ExecFnxId(id).subscribe(
      (data) => {
        setTimeout(() => {
          if (data.documento == "PROCESADO") {
            console.log(data);
            this.pID.id = id;
            this.pID.estatus = false;
            this.pID.contenido = paquete;
            this.pID.mensaje = uuid;
            // this.ws.contenido$.emit(this.pID)
          } else {
            this.ConsultarPidRecursivo(id, paquete, uuid);
          }
        }, 10000);
      },
      (error) => {
        console.log(error);
      },
    );
  }

  Dws(peticion: string): string {
    return this.URL + "dw/" + peticion;
  }

  esFichaFirmadaGenerada(nombreArchivo: string): boolean {
    const clean = (nombreArchivo || "").toString().trim().toUpperCase();
    return (
      clean.startsWith("PC-") ||
      clean.startsWith("EXT-") ||
      clean.startsWith("VAR-")
    );
  }

  private parseFechaAdjunto(raw: any): number {
    if (!raw) return NaN;
    const str = String(raw).trim();
    if (!str) return NaN;
    // Formato MySQL "YYYY-MM-DD HH:mm:ss" -> "YYYY-MM-DDTHH:mm:ss" (compatible con Safari/Chrome)
    const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(str)
      ? str.replace(/\s+/, "T")
      : str;
    const direct = Date.parse(normalized);
    if (!isNaN(direct)) return direct;
    // Formato "DD/MM/YYYY HH:mm:ss" o "DD-MM-YYYY HH:mm:ss"
    const m = str.match(
      /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
    );
    if (m) {
      const year = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10);
      return new Date(
        year,
        parseInt(m[2], 10) - 1,
        parseInt(m[1], 10),
        parseInt(m[4] || "0", 10),
        parseInt(m[5] || "0", 10),
        parseInt(m[6] || "0", 10),
      ).getTime();
    }
    return NaN;
  }

  /**
   * Extrae el nombre del adjunto más reciente registrado en `hz_adjunto` (o `archivo` como respaldo)
   * a partir de la respuesta de `WKF_CDocumentoDetalle`.
   */
  extraerUltimoAdjunto(
    detail: any,
    opciones?: { excluirFichasFirmadas?: boolean },
  ): string {
    if (!detail) return "";
    const excluirFichas = !!opciones?.excluirFichasFirmadas;
    const archivoDetalle = (detail.archivo || detail.anom || "")
      .toString()
      .trim();

    try {
      if (detail.hz_adjunto) {
        const rawHz =
          typeof detail.hz_adjunto === "string"
            ? JSON.parse(detail.hz_adjunto)
            : detail.hz_adjunto;
        const lista = Array.isArray(rawHz)
          ? rawHz
              .map((item: any) => {
                if (!item) return null;
                return typeof item === "string" ? JSON.parse(item) : item;
              })
              .filter(
                (item: any) =>
                  item &&
                  typeof item.nombre === "string" &&
                  item.nombre.trim() !== "",
              )
          : [];

        const candidatos = excluirFichas
          ? lista.filter(
              (item: any) => !this.esFichaFirmadaGenerada(item.nombre),
            )
          : lista;

        if (candidatos.length > 0) {
          let masReciente = candidatos[0];
          let maxTime = this.parseFechaAdjunto(
            masReciente.fecha || masReciente.fcre || "",
          );
          for (let i = 1; i < candidatos.length; i++) {
            const actual = candidatos[i];
            const t = this.parseFechaAdjunto(
              actual.fecha || actual.fcre || "",
            );
            if (isNaN(maxTime) || (!isNaN(t) && t >= maxTime)) {
              masReciente = actual;
              maxTime = t;
            } else if (isNaN(t)) {
              // Sin fecha válida, priorizar el último registro del arreglo
              masReciente = actual;
            }
          }
          return masReciente.nombre.toString().trim();
        }
      }
    } catch (err) {
      console.warn("[ApiService] Error parseando hz_adjunto:", err);
    }

    if (
      archivoDetalle &&
      (!excluirFichas || !this.esFichaFirmadaGenerada(archivoDetalle))
    ) {
      return archivoDetalle;
    }
    return archivoDetalle;
  }

  /**
   * Consulta `WKF_CDocumentoDetalle` validando estrictamente que `detail.ncontrol` coincida
   * con el número de control (`numc`) del documento.
   * - Si `preferirSeguimiento` es true (ej. Resoluciones), resuelve directamente el `id` más
   *   reciente en `WKF_CSeguimiento` por `numc` (evitando registros duplicados antiguos como
   *   `idd` desfasados) y hace un único llamado a `WKF_CDocumentoDetalle`.
   * - Nunca intenta `doc.id` cuando el objeto proviene de un buzón con `doc.idd`.
   */
  obtenerDetalleVerificado(
    doc: any,
    opciones?: { preferirSeguimiento?: boolean },
  ): Observable<any> {
    return new Observable<any>((observer) => {
      if (!doc) {
        observer.next(null);
        observer.complete();
        return;
      }

      const numcOriginal = (doc.numc || doc.ncontrol || doc.documento || "")
        .toString()
        .trim();
      const numcEsperado = numcOriginal.toUpperCase();

      const coincideNcontrol = (detail: any): boolean => {
        if (!detail) return false;
        if (!numcEsperado) return true;
        const nc = (detail.ncontrol || detail.numc || "")
          .toString()
          .trim()
          .toUpperCase();
        return nc === numcEsperado;
      };

      const consultarPorId = (
        idConsulta: string,
        onFail: () => void,
      ): void => {
        const xAPI: IAPICore = {
          funcion: "WKF_CDocumentoDetalle",
          parametros: `1,1,${idConsulta}`,
          valores: "",
        };
        this.Ejecutar(xAPI).subscribe(
          (data) => {
            const detail = data?.Cuerpo?.[0];
            if (coincideNcontrol(detail)) {
              doc._idVerificado = idConsulta;
              observer.next(detail);
              observer.complete();
            } else {
              onFail();
            }
          },
          () => {
            onFail();
          },
        );
      };

      const idLocalPrincipal =
        doc.idd !== null && doc.idd !== undefined && String(doc.idd).trim() !== ""
          ? String(doc.idd).trim()
          : doc.id !== null && doc.id !== undefined && String(doc.id).trim() !== ""
            ? String(doc.id).trim()
            : "";

      const resolverPorSeguimiento = (permitirFallbackLocal: boolean) => {
        const fallbackFinal = () => {
          if (permitirFallbackLocal && idLocalPrincipal) {
            consultarPorId(idLocalPrincipal, () => {
              observer.next(null);
              observer.complete();
            });
          } else {
            observer.next(null);
            observer.complete();
          }
        };

        if (!numcOriginal) {
          fallbackFinal();
          return;
        }
        const hoy = new Date().toISOString().slice(0, 10);
        const xAPISeg: IAPICore = {
          funcion: "WKF_CSeguimiento",
          // tipoDocumento = 2 corresponde a búsqueda exacta por NRO. CONTROL en Seguimiento
          parametros: `,2000-01-01,${hoy},${numcOriginal},2,0`,
          valores: "",
        };
        this.Ejecutar(xAPISeg).subscribe(
          (segData) => {
            const lista = Array.isArray(segData?.Cuerpo) ? segData.Cuerpo : [];
            const coincidencias = lista.filter((r: any) => {
              const nc = (r?.ncontrol || r?.numc || "")
                .toString()
                .trim()
                .toUpperCase();
              return nc === numcEsperado;
            });

            if (coincidencias.length === 0) {
              fallbackFinal();
              return;
            }

            // Priorizar el registro más reciente (mayor ID numérico), igual que Seguimiento
            coincidencias.sort(
              (a: any, b: any) => (Number(b?.id) || 0) - (Number(a?.id) || 0),
            );
            const match = coincidencias[0];

            const idReal =
              match.id !== null && match.id !== undefined
                ? String(match.id).trim()
                : "";

            if (!idReal) {
              observer.next({
                ncontrol: numcOriginal,
                archivo: (match.archivo || "").toString().trim(),
              });
              observer.complete();
              return;
            }

            consultarPorId(idReal, () => {
              observer.next({
                ncontrol: numcOriginal,
                archivo: (match.archivo || "").toString().trim(),
              });
              observer.complete();
            });
          },
          () => {
            fallbackFinal();
          },
        );
      };

      // Si ya se verificó el ID previamente en esta sesión, hacer un único llamado directo
      if (doc._idVerificado) {
        consultarPorId(String(doc._idVerificado).trim(), () => {
          doc._idVerificado = undefined;
          resolverPorSeguimiento(true);
        });
        return;
      }

      // En buzones donde el ID puede diferir del de Seguimiento (ej. Resoluciones),
      // resolver primero contra Seguimiento por numc para garantizar el mismo registro/PDF.
      if (opciones?.preferirSeguimiento && numcOriginal) {
        resolverPorSeguimiento(true);
        return;
      }

      if (idLocalPrincipal) {
        consultarPorId(idLocalPrincipal, () => {
          resolverPorSeguimiento(false);
        });
      } else {
        resolverPorSeguimiento(false);
      }
    });
  }

  /**
   * Consulta el detalle verificado del documento (`WKF_CDocumentoDetalle` validado por `numc`)
   * para resolver el adjunto más reciente sincronizado entre todas las áreas del sistema y lo abre
   * en una nueva pestaña con parámetro anti-caché.
   */
  abrirDocumentoActualizado(
    doc: any,
    opciones?: {
      excluirFichasFirmadas?: boolean;
      prefijo?: string;
      preferirSeguimiento?: boolean;
    },
  ): void {
    if (!doc) return;
    const numc = (doc.numc || doc.ncontrol || doc.documento || "")
      .toString()
      .trim();
    const fallback = (doc.archivo || doc.anom || "").toString().trim();
    const prefijo = opciones?.prefijo || "D";

    if (!numc) return;

    const construirUrl = (archivo: string) =>
      this.Dws(btoa(prefijo + numc) + "/" + archivo) + "?t=" + Date.now();

    // Abrir la pestaña de forma síncrona dentro del clic del usuario para evitar bloqueo de popups
    const win = window.open("", "_blank");
    if (win) {
      try {
        win.opener = null;
      } catch (_) {}
    }

    const navegar = (archivo: string) => {
      if (!archivo) {
        if (win && !win.closed) win.close();
        return;
      }
      const url = construirUrl(archivo);
      if (win && !win.closed) {
        win.location.href = url;
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    };

    this.obtenerDetalleVerificado(doc, {
      preferirSeguimiento: opciones?.preferirSeguimiento,
    }).subscribe(
      (detail) => {
        const archivoResuelto =
          this.extraerUltimoAdjunto(detail, {
            excluirFichasFirmadas: opciones?.excluirFichasFirmadas,
          }) || fallback;

        if (archivoResuelto) {
          doc.archivo = archivoResuelto;
          doc.anom = archivoResuelto;
        }
        navegar(archivoResuelto);
      },
      () => {
        navegar(fallback);
      },
    );
  }

  DwsImg(peticion: string) {
    const ruta = this.URL + "dwsimg/" + peticion;
    // console.log(ruta)
    const httpOptions = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
      responseType: "blob" as "json",
    };

    this.http.get(ruta, httpOptions).subscribe((response: any) => {
      const blob = new Blob([response], { type: "image/png" });
      const url = window.URL.createObjectURL(blob);
      window.open(url);
    });
  }

  DwsImgSource(peticion: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const ruta = this.URL + "dwsimg/" + peticion;
      const httpOptions = {
        headers: new HttpHeaders({
          "Content-Type": "application/json",
          Authorization: "Bearer " + sessionStorage.getItem("token"),
        }),
        responseType: "blob" as "json",
      };

      this.http.get(ruta, httpOptions).subscribe(
        (response: any) => {
          const blob = new Blob([response], { type: "image/png" });
          const url = window.URL.createObjectURL(blob);
          resolve(url); // Resolvemos la promesa con la URL de la imagen
        },
        (error) => {
          reject(error);
        },
      );
    });
  }

  DwsResol(peticion: string) {
    const ruta = this.URL + "dws/" + peticion;
    // console.log(ruta)
    const httpOptions = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
      responseType: "blob" as "json",
    };

    this.http.get(ruta, httpOptions).subscribe((response: any) => {
      const blob = new Blob([response], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      window.open(url);
    });
  }

  DwsResolDigital(peticion: string) {
    const ruta = this.URL + "dws/" + peticion;
    console.log(ruta);
    const httpOptions = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
      responseType: "blob" as "json",
    };

    this.http.get(ruta, httpOptions).subscribe((response: any) => {
      const blob = new Blob([response], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      window.open(url);
    });
  }

  DwsCdn(peticion: string) {
    const ruta = this.URL + "dwscdn/" + peticion;
    console.log(ruta);
    const httpOptions = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
      responseType: "blob" as "json",
    };

    this.http.get(ruta, httpOptions).subscribe((response: any) => {
      const blob = new Blob([response], { type: "application/pdf" });
      const url = window.URL.createObjectURL(blob);
      window.open(url);
    });
  }

  getDwsCdn(tpf: WTipoArchivo): Observable<any> {
    const ruta = this.URL + "dwscdn";

    const httpOptions = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
      responseType: "blob" as "json",
    };

    return this.http.post<any>(ruta, tpf, httpOptions);
  }

  // Ejecutar Api generales
  EjecutarProceso(xInterface): Observable<any> {
    // return this.http.post<any>(this.URL + "crud" + this.hash, xAPI, this.httpOptions);
    const url = this.URL + "pascensos";
    // console.info( JSON.stringify(xAPI ))
    return this.http.post<any>(url, xInterface, this.httpOptions);
  }
  // Ejecutar Api generales
  EjecutarIngreso(xInterface): Observable<any> {
    // return this.http.post<any>(this.URL + "crud" + this.hash, xAPI, this.httpOptions);
    const url = this.URL + "pingresos";
    // console.info( JSON.stringify(xAPI ))
    return this.http.post<any>(url, xInterface, this.httpOptions);
  }

  EjecutarLotes(xInterface, accion: string = ""): Observable<any> {
    // return this.http.post<any>(this.URL + "crud" + this.hash, xAPI, this.httpOptions);
    const url = this.URL + accion;
    // console.info( JSON.stringify(xAPI ))
    return this.http.post<any>(url, xInterface, this.httpOptions);
  }

  /**
   * @param id uuid del usuario su conexion
   * @returns
   */
  ExecBackup(dump): Observable<any> {
    var url = this.URL + "db/dump";
    return this.http.post<any>(url, dump, this.httpOptions);
  }

  /**
   * @param id uuid del usuario su conexion
   * @returns
   */
  ExecRestore(restore): Observable<any> {
    var url = this.URL + "db/restore";
    return this.http.post<any>(url, restore, this.httpOptions);
  }

  /**
   * @param tipo png | base64
   * @returns QR
   */
  GenerarQR_TOTP(tipo: string): Observable<any> {
    var url = this.URL + "wusuario/gtotp/" + tipo;
    return this.http.post<any>(url, {}, this.httpOptions);
  }

  /**
   * @param tipo png | base64
   * @returns QR
   */
  Validar_TOTP(codigo: string, tempAuthToken: string): Observable<any> {
    const options = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + tempAuthToken,
      }),
    };

    const url = this.URL + "wusuario/vtotp";
    return this.http.post<any>(url, { codigo: codigo }, options);
  }

  /**
   * @param tempAuthToken Token temporal de sesión
   * @returns Observable con respuesta de múltiples sesiones
   */
  MultipleSesion(tempAuthToken: string): Observable<any> {
    const options = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + tempAuthToken,
      }),
    };

    var url = this.URL + "wusuario/multiplesesion";
    return this.http.post<any>(url, {}, options);
  }

  /**
   * @param id Identificador de imagen QR
   * @returns QR en base64
   */
  GetImageQR(id: string): Observable<any> {
    var url = this.URL + "imgslocalbase64/" + id;
    console.log(url);
    return this.http.get(url, this.httpOptions);
  }

  /**
   * @param objeto Payload para generar QR
   * @returns QR
   */
  MakeQR(objeto): Observable<any> {
    var url = this.URL + "makeqr";
    return this.http.post<any>(url, objeto, this.httpOptions);
  }

  /**
   * Realiza una petición POST genérica que retorna un Blob
   * @param endpoint Endpoint relativo
   * @param body Cuerpo de la petición
   */
  public postBlob(
    endpoint: string,
    body: unknown,
    params?: ApiParams,
    headers?: ApiHeaders,
  ): Observable<Blob> {
    return this.http.post(this._resolveUrl(endpoint), body, {
      params,
      headers,
      responseType: "blob",
    });
  }

  /**
   * Construye la URL completa manejando slashes y dominios
   */
  private _resolveUrl(endpoint: string): string {
    if (/^https?:\/\//.test(endpoint)) return endpoint;

    // Asegurar que la URL base termine en /
    const baseUrl = this._url.endsWith("/") ? this._url : `${this._url}/`;
    // Limpiar el endpoint de slash inicial
    const cleanEndpoint = endpoint.startsWith("/")
      ? endpoint.substring(1)
      : endpoint;

    let url = baseUrl + cleanEndpoint;

    // Regla: si el endpoint inicia con 'crud' o 'fnx' y NO contiene ya el hash, lo anexamos.
    // Se asume que estos endpoints requieren la firma del hash.
    if (
      cleanEndpoint.startsWith("crud") &&
      !cleanEndpoint.includes(environment.Hash)
    ) {
      url += ":" + environment.Hash;
    }

    return url;
  }

  //logica de federacion de sistema
  public ConexionFederada(targetUser: string = "informatica"): Observable<any> {
    const url = this.URL + "federation/connect/sssifanb";
    const body = { target_user: targetUser };
    const options = {
      headers: new HttpHeaders({
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.getItem("token"),
      }),
    };
    return this.http.post<any>(url, body, options);
  }

  /**
   * Construye las cabeceras homologadas con firma HMAC-SHA256
   * (Web-API-key, X-Signature, X-Timestamp y Authorization) para peticiones fetch().
   */
  public async buildSignedHeaders(
    serializedBody?: string,
    extraHeaders: Record<string, string> = {},
    tokenOverride?: string,
  ): Promise<Record<string, string>> {
    const token = tokenOverride ?? sessionStorage.getItem("token");
    const headers: Record<string, string> = { ...extraHeaders };

    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const timestamp = new Date().getTime().toString();
    const payload = (serializedBody ?? "") + timestamp;
    const signature = await this.sha256.hmac(payload, environment.Hash);
    headers["Web-API-key"] = environment.Hash;
    headers["X-Signature"] = signature;
    headers["X-Timestamp"] = timestamp;

    return headers;
  }

  /**
   * Realiza una petición POST con consumo en streaming (NDJSON / SSE)
   * Procesa cada fila en tiempo real a medida que el servidor envía datos.
   *
   * @param endpoint Ruta o endpoint relativo (ej: "crudstream")
   * @param body Payload JSON a enviar
   * @param onRow Callback que recibe cada elemento parseado
   * @param signal Opcional: AbortSignal para cancelar la petición
   */
  public async postStream<T>(
    endpoint: string,
    body: unknown,
    onRow: (row: T) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const url = this._resolveUrl(endpoint);
    console.info(`[ApiService] Iniciando stream hacia: ${url}`);

    const serializedBody =
      body !== null && body !== undefined ? JSON.stringify(body) : undefined;

    const headers = await this.buildSignedHeaders(serializedBody, {
      "Content-Type": "application/json",
      Accept: "application/x-ndjson, text/event-stream, text/plain, */*",
    });

    const reqFuncion =
      body && typeof body === "object" ? (body as any).funcion : undefined;

    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: serializedBody,
        signal,
      });

      if (!response.ok) {
        let errorBody = "";
        try {
          errorBody = await response.text();
        } catch (_) {
          errorBody = response.statusText;
        }
        this.responseEvaluator.evaluarRespuesta(errorBody, {
          endpoint: url,
          funcion: reqFuncion,
          httpStatus: response.status,
        });
        throw new Error(
          `[ApiService] Error HTTP ${response.status}: ${errorBody || response.statusText}`,
        );
      }

      if (!response.body) {
        throw new Error("[ApiService] El cuerpo de la respuesta no contiene un stream legible.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let partialChunk = "";
      let rowCount = 0;

      const processLine = (rawLine: string) => {
        let line = rawLine.trim();
        if (!line) return;

        // Soporte para formato SSE: ignorar comentarios o prefijo "data:"
        if (line.startsWith(":")) return;
        if (line.startsWith("data:")) {
          line = line.replace(/^data:\s*/, "").trim();
        }

        if (!line || line === "[DONE]") return;

        try {
          const row = JSON.parse(line) as T;
          this.responseEvaluator.evaluarRespuesta(row, {
            endpoint: url,
            funcion: reqFuncion,
            httpStatus: response.status,
          });
          rowCount++;
          onRow(row);
        } catch (parseError) {
          console.warn("[ApiService] No se pudo parsear la línea JSON:", line, parseError);
        }
      };

      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          // Procesar cualquier remanente que haya quedado en el buffer
          const finalRemaining = partialChunk + decoder.decode();
          if (finalRemaining.trim()) {
            const finalLines = finalRemaining.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
            for (const line of finalLines) {
              processLine(line);
            }
          }
          console.info(`[ApiService] Stream finalizado con éxito. Total filas recibidas: ${rowCount}`);
          break;
        }

        const chunk = partialChunk + decoder.decode(value, { stream: true });
        const lines = chunk.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

        // El último elemento queda para el siguiente ciclo si la línea no está completa
        partialChunk = lines.pop() || "";

        for (const line of lines) {
          processLine(line);
        }
      }
    } catch (error: any) {
      if (error?.name === "AbortError" || signal?.aborted) {
        console.warn("[ApiService] Stream cancelado por el usuario.");
        throw error;
      }
      console.error("[ApiService] Fallo en postStream:", error);
      throw error;
    }
  }
}
