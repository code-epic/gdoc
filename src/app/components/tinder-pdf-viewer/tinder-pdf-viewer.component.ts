import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ChangeDetectorRef,
  ViewChild,
  HostListener,
} from "@angular/core";
import { DomSanitizer, SafeResourceUrl } from "@angular/platform-browser";
import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import { ApiService, IAPICore } from "src/app/services/apicore/api.service";
import { environment } from "src/environments/environment";
import { FileService } from "src/app/services/apicore/file.service";
import { LectorService } from "src/app/services/resoluciones/lector.service";
import { HttpEventType } from "@angular/common/http";
import Swal from "sweetalert2";

/* ─── Interfaces públicas ─────────────────────────────── */

export interface DocumentComment {
  id: string;
  text: string;
  status: "pending" | "resolved";
  author: string;
  date: string;
}

export interface MeritModificationRecord {
  fecha: string;
  fechaFormateada: string;
  usuario: string;
  cedulaUsuario: string;
  perfil: string;
  accion: string;
  militarCedula: string;
  militarNombre: string;
  promocion: number | null;
  posicionAnterior: number | null;
  posicionNueva: number | null;
}

export interface TinderDocument {
  cedula?: string;
  nombres_apellidos?: string;
  ncontrol?: string;
  numc?: string;
  digital?: string;
  anom?: string;
  archivo?: string;
  comentarios?: DocumentComment[];
  documentos?: any[];
  mergedDocumentos?: any[];
  [key: string]: any;
}

export interface JwtUserData {
  userId: string;
  userName: string;
  userRole: string;
  userLogin?: string;
  userCedula?: string;
  userCargo?: string;
  perfil?: string;
}

export interface PdfAction {
  doc: TinderDocument;
  observations: string;
  index: number;
}

/* ─── Componente genérico visor PDF Tinder ─────────────── */
/*  Safari-safe: <object> tag, fallback data URL, sin       */
/*  backdrop-filter, sin 100vw, sin ng-deep.               */
/*  El padre provee: documentos, resolver PDF URL,          */
/*  y maneja las acciones (aprobar/rechazar).               */
/* ──────────────────────────────────────────────────────── */

@Component({
  selector: "app-tinder-pdf-viewer",
  templateUrl: "./tinder-pdf-viewer.component.html",
  styleUrls: ["./tinder-pdf-viewer.component.scss"],
})
export class TinderPdfViewerComponent implements OnChanges, OnDestroy {
  ResumenEntrada: TinderDocument;
  @HostListener("window:keydown", ["$event"])
  onWindowKeyDown(event: KeyboardEvent) {
    const isCtrlOrCmd = event.ctrlKey || event.metaKey;
    if (
      isCtrlOrCmd &&
      (event.key === "-" ||
        event.key === "+" ||
        event.key === "=" ||
        event.key === "0")
    ) {
      event.preventDefault();
    }
  }

  @HostListener("window:storage", ["$event"])
  onWindowStorageSync(event: StorageEvent): void {
    if (event.key !== "gdoc_datos_basicos_updated" || !event.newValue) return;
    try {
      const payload = JSON.parse(event.newValue);
      if (payload?.cedula && payload?.promocion) {
        this.applyPromocionUpdateByCedula(payload.cedula, payload.promocion);
      }
    } catch {}
  }

  @HostListener("window:gdoc-datos-basicos-updated", ["$event"])
  onDatosBasicosCustomEvent(event: any): void {
    const payload = event?.detail;
    if (payload?.cedula && payload?.promocion) {
      this.applyPromocionUpdateByCedula(payload.cedula, payload.promocion);
    }
  }

  @HostListener("window:focus")
  onWindowFocusSyncPromociones(): void {
    if (this.isAscensoDoc && this.unknownPromocionCount > 0) {
      this.syncMissingPromocionesFromDatosBasicos(false);
    }
  }
  /* ── Inputs ──────────────────────────────────────────── */
  @Input() documents: TinderDocument[] = [];
  @Input() startIndex = 0;
  @Input() jwtData: JwtUserData = {
    userId: "",
    userName: "",
    userRole: "",
    userLogin: "",
    userCedula: "",
    userCargo: "",
  };
  @Input() loading = false;
  @Input() useCanvas = false;
  @Input() profile:
    | "Edicion"
    | "Redactor"
    | "Revision"
    | "Jefe"
    | "Secretaria"
    | "Direccion"
    | "Aprobador" = "Edicion";
  @Input() isMinistro = false;
  @Input() approveLabel = "Aprobar y Firmar";
  @Input() rejectLabel = "Rechazar";
  @Input() approveIcon = "fas fa-signature";
  @Input() rejectIcon = "fas fa-times-circle";

  /**
   * Callback que resuelve la URL de descarga/visualización del PDF.
   * El componente llama a esta función al cambiar de documento.
   * Debe retornar la URL con autorización incluida o accesible.
   * Ejemplo: (doc) => apiService.Dws(btoa('D' + doc.ncontrol) + '/' + doc.archivo)
   */
  @Input() pdfUrlResolver: ((doc: TinderDocument) => string) | null = null;

  /* ── Outputs ─────────────────────────────────────────── */
  @Output() close = new EventEmitter<void>();
  @Output() approve = new EventEmitter<PdfAction>();
  @Output() reject = new EventEmitter<PdfAction>();
  @Output() navigate = new EventEmitter<{
    doc: TinderDocument;
    index: number;
  }>();
  @Output() pdfLoadError = new EventEmitter<string>();
  @Output() sendToReview = new EventEmitter<PdfAction>();
  @Output() sendToBoss = new EventEmitter<PdfAction>();
  @Output() sendToSecretariat = new EventEmitter<PdfAction>();
  @Output() sendToDirection = new EventEmitter<PdfAction>();
  @Output() sendToMinister = new EventEmitter<PdfAction>();
  @Output() approvedAndSigned = new EventEmitter<PdfAction>();

  /* ── Estado interno ──────────────────────────────────── */
  public currentIndex = 0;
  public pdfSrc: SafeResourceUrl | null = null;
  public rawPdfUrl: string | null = null;
  public loadingPdf = false;
  public actionExecuting = false;
  public analyzingDocument = false;
  public showEliminados = true;

  /* ── Orden de Mérito (Ascenso en modos de Revisión) ──── */
  public hasUnsavedMeritOrder = false;
  public savingMeritOrder = false;
  public dragCaseIndex: number | null = null;
  public dragOverCaseIndex: number | null = null;
  public isPromptingMeritChange = false;
  private handledEnterInput: HTMLInputElement | null = null;
  public showAjustesPromocion = true;
  public caseSearchQuery = "";
  public syncingPromociones = false;
  private lastPromocionSyncAt = 0;

  /* ── Agregar profesional manualmente al documento ────── */
  public showAddProfPanel = false;
  public newProfCedula = "";
  public searchingNewProf = false;
  public newProfError = "";
  public newProfPreview: any = null;

  public get canAddProfessional(): boolean {
    return this.useCanvas && this.isMeritEditableProfile;
  }

  public get unknownPromocionCount(): number {
    if (!this.isAscensoDoc) return 0;
    return this.validCases.filter((c: any) => this.getPromocionYear(c) === null)
      .length;
  }

  public clearCaseSearch(): void {
    this.caseSearchQuery = "";
  }

  public trackByCase = (
    index: number,
    item: { caso: any; realIndex: number },
  ): any => {
    const rawCed = item?.caso?.cedula || item?.caso?.persona?.cedula || "";
    const ced = String(rawCed).replace(/\D/g, "").trim();
    return ced || item?.caso || index;
  };

  public get filteredValidCases(): { caso: any; realIndex: number }[] {
    const list = this.validCases;
    const raw = (this.caseSearchQuery || "").trim();
    if (!raw) {
      return list.map((caso: any, realIndex: number) => ({ caso, realIndex }));
    }
    const stripAccents = (s: string) =>
      s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
    const queryText = stripAccents(raw);
    const queryDigits = raw.replace(/\D/g, "");

    const result: { caso: any; realIndex: number }[] = [];
    for (let idx = 0; idx < list.length; idx++) {
      const caso = list[idx];
      const nombre = stripAccents(
        String(
          caso?.nombres_apellidos ||
            `${caso?.nombres || ""} ${caso?.apellidos || ""}` ||
            caso?.nombre ||
            "",
        ),
      );
      const cedulaDigits = String(caso?.cedula || caso?.persona?.cedula || "").replace(
        /\D/g,
        "",
      );
      const matchesName = nombre.includes(queryText);
      const matchesCedula =
        queryDigits.length > 0 && cedulaDigits.includes(queryDigits);
      if (matchesName || matchesCedula) {
        result.push({ caso, realIndex: idx });
      }
    }
    return result;
  }

  /** Historial de ajustes que violan la regla de promoción (no bloqueante) */
  public get ajustesPromocion(): any[] {
    const doc: any = this.activeDoc;
    return doc && Array.isArray(doc.ajustesPromocion) ? doc.ajustesPromocion : [];
  }

  /** Historial completo de modificaciones al orden de mérito por perfil */
  public get historialModificaciones(): MeritModificationRecord[] {
    const doc: any = this.activeDoc;
    return doc && Array.isArray(doc.historialModificaciones)
      ? doc.historialModificaciones
      : [];
  }

  public selectedHistoryPerfil = "";

  public get historialPerfiles(): { perfil: string; count: number }[] {
    const records = this.historialModificaciones;
    if (records.length === 0) return [];
    const counts = new Map<string, number>();
    records.forEach((r) => {
      const p = (r?.perfil || "Usuario").trim();
      counts.set(p, (counts.get(p) || 0) + 1);
    });
    const priority = [
      "Edición (Redactor)",
      "Revisión (Resoluciones)",
      "Revisión (Jefe)",
      "Revisión (Dirección)",
      "Secretaría",
      "Aprobador y Firmante (MINISTRO)",
    ];
    return Array.from(counts.entries())
      .map(([perfil, count]) => ({ perfil, count }))
      .sort((a, b) => {
        const ia = priority.indexOf(a.perfil);
        const ib = priority.indexOf(b.perfil);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.perfil.localeCompare(b.perfil);
      });
  }

  public get activeHistoryPerfil(): string {
    const perfiles = this.historialPerfiles;
    if (perfiles.length === 0) return "";
    if (
      this.selectedHistoryPerfil &&
      perfiles.some((p) => p.perfil === this.selectedHistoryPerfil)
    ) {
      return this.selectedHistoryPerfil;
    }
    return perfiles[0].perfil;
  }

  public get filteredHistorialModificaciones(): MeritModificationRecord[] {
    const activePerfil = this.activeHistoryPerfil;
    if (!activePerfil) return [];
    return this.historialModificaciones
      .filter((r) => (r?.perfil || "Usuario").trim() === activePerfil)
      .slice()
      .reverse();
  }

  public selectHistoryPerfil(perfil: string): void {
    this.selectedHistoryPerfil = perfil;
  }

  public trackByHistoryPerfil = (_idx: number, item: { perfil: string }): string =>
    item.perfil;

  public trackByHistoryMod = (
    idx: number,
    item: MeritModificationRecord,
  ): string => `${item.fecha}_${item.militarCedula}_${idx}`;

  public get isAscensoDoc(): boolean {
    const asunto = (this.activeDoc?.asunto || this.activeDoc?.tipo || "")
      .toString()
      .toUpperCase();
    return asunto.includes("ASCENSO");
  }

  public get isAprobadorMode(): boolean {
    return this.profile === "Aprobador" || this.isMinistro;
  }

  public get isMeritEditableProfile(): boolean {
    return (
      this.profile === "Edicion" ||
      this.profile === "Redactor" ||
      this.profile === "Revision" ||
      this.profile === "Jefe" ||
      this.profile === "Secretaria" ||
      this.profile === "Direccion" ||
      this.isAprobadorMode
    );
  }

  public get canOrderMerit(): boolean {
    return (
      this.useCanvas &&
      this.isAscensoDoc &&
      this.isMeritEditableProfile &&
      this.validCases.length > 1
    );
  }

  public get canDeleteCase(): boolean {
    if (
      !this.useCanvas ||
      !this.isAscensoDoc ||
      this.validCases.length + this.eliminadoCases.length <= 1
    ) {
      return false;
    }

    const isAllowedProfile =
      this.profile === "Edicion" ||
      this.profile === "Redactor" ||
      this.profile === "Revision" ||
      this.profile === "Jefe" ||
      this.profile === "Direccion" ||
      this.profile === "Aprobador" ||
      this.isAprobadorMode;

    if (isAllowedProfile) {
      return true;
    }

    const cargo = (this.jwtData?.userCargo || "").trim().toUpperCase();
    const role = (this.jwtData?.userRole || "").trim().toUpperCase();
    const perfil = (
      this.jwtData?.perfil ||
      sessionStorage.getItem("perfil") ||
      ""
    )
      .trim()
      .toUpperCase();
    return (
      this.isMinistro ||
      cargo.includes("MINISTRO") ||
      role.includes("MINISTRO") ||
      perfil.includes("MINISTRO") ||
      perfil.includes("APROB")
    );
  }

  public get validCases() {
    if (!this.activeDoc) return [];
    const docs =
      this.activeDoc.mergedDocumentos || this.activeDoc.documentos || [];
    // Si todavía no se han analizado, estadoSincronizacion no existe (mostrarlos como válidos)
    return docs.filter((c: any) => c.estadoSincronizacion !== "eliminado");
  }

  public get eliminadoCases() {
    if (!this.activeDoc) return [];
    const docs =
      this.activeDoc.mergedDocumentos || this.activeDoc.documentos || [];
    return docs.filter((c: any) => c.estadoSincronizacion === "eliminado");
  }

  public executingType:
    | "approve"
    | "reject"
    | "sendToReview"
    | "sendToBoss"
    | "sendToSecretariat"
    | "sendToDirection"
    | "sendToMinister"
    | "" = "";
  public observations = "";
  @ViewChild("resueltoCanvas") resueltoCanvas: any;

  public hasSavedState = false;
  public hasSavedMeritOrder = false;
  public printModeActive = false;
  public pdfError = false;
  public pdfErrorMsg = "";
  public swipeDir: "" | "left" | "right" = "";
  public isSafari = false;
  public objectFailed = false;

  public searchCarpeta = "";
  public uniqueCarpetas: string[] = [];

  public activeTab: "explorador" | "metadata" | "history" | "comments" =
    "explorador";

  public showDetailsModal = false;
  public selectedCase: any = null;
  public loadingDetails = false;
  public modalDoc: any = null;
  public resumencuenta: string = "";
  public nCuenta: string = "";
  public rcuenta: boolean = false;

  private touchX = 0;
  private touchY = 0;
  private timer: any = null;
  private blobs: string[] = [];
  // API core object

  public xAPI: IAPICore = {
    funcion: "",
    parametros: "",
    valores: "",
  };

  public nuevo_numero_resuelto: string = "";

  public NombreArchivo: string = "";
  public NumeroControl: string = "";

  public fotosCasos: { [cedula: string]: any } = {};
  public loadingFotos: { [cedula: string]: boolean } = {};
  private rawUrlsMap: { [cedula: string]: string } = {};

  public DocumentoGlobal: any = {};

  constructor(
    private sanitizer: DomSanitizer,
    private cdr: ChangeDetectorRef,
    private apiService: ApiService,
    private fileService: FileService,
    private lectorService: LectorService,
  ) {
    // Detección robusta de Safari (desktop + iOS)
    const ua = navigator.userAgent.toLowerCase();
    const isIOS =
      /ipad|iphone|ipod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isSafariUA = /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(
      ua,
    );
    this.isSafari = isSafariUA || isIOS;
    // console.log(
    //   "[TinderPdfViewer] isSafari=",
    //   this.isSafari,
    //   "UA=",
    //   navigator.userAgent,
    // );
    //cargar obtenerWFD

    console.log("Validacion 1 ");
    console.log(this.documents);
    console.log("Control de datos");
  }

  /* ── Lifecycle ───────────────────────────────────────── */

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.documents || changes.startIndex) {
      if (changes.documents && this.documents) {
        this.extractUniqueCarpetas();
      }

      if (this.documents.length > 0) {
        const idx = changes.startIndex
          ? changes.startIndex.currentValue
          : this.currentIndex;
        this.currentIndex = Math.max(
          0,
          Math.min(idx, this.documents.length - 1),
        );
        this.loadCurrentPdf();

        this.ResumenEntrada = this.documents[this.currentIndex];
      }
    }

    if (
      changes.defaultBasamentoLegal &&
      !changes.defaultBasamentoLegal.firstChange &&
      this.activeDoc &&
      !(this.activeDoc.basamentoLegal && this.activeDoc.basamentoLegal.trim())
    ) {
      this.updateCanvasData();
    }
  }

  private extractUniqueCarpetas() {
    const set = new Set<string>();
    if (this.documents && this.documents.length > 0) {
      this.documents.forEach((d: any) => {
        const num = (d.numero_carpeta || d.numc || d.ncontrol || "")
          .toString()
          .trim();
        if (num && num !== "000000") {
          set.add(num);
        }
      });
    }
    this.uniqueCarpetas = Array.from(set).sort();
  }

  public goToCarpeta(folderStr: string) {
    if (!folderStr || this.actionExecuting) return;

    // Primero buscar coincidencia exacta
    const query = folderStr.trim().toLowerCase();
    let index = this.documents.findIndex((d: any) => {
      const numC = (d.numero_carpeta || d.numc || d.ncontrol || "")
        .toString()
        .toLowerCase()
        .trim();
      return numC === query;
    });

    // Si no hay exacta, buscar que lo contenga
    if (index === -1) {
      index = this.documents.findIndex((d: any) => {
        const numC = (d.numero_carpeta || d.numc || d.ncontrol || "")
          .toString()
          .toLowerCase();
        return numC.includes(query);
      });
    }

    if (index !== -1) {
      this.currentIndex = index;
      this.loadCurrentPdf();
      this.navigate.emit({ doc: this.activeDoc, index: this.currentIndex });
      this.searchCarpeta = ""; // limpiar tras selección
    } else {
      console.warn("Carpeta no encontrada:", folderStr);
    }
  }

  ngOnDestroy(): void {
    this.revokeAll();
    this.clearPhotosMap();
    if (this.timer) {
      clearTimeout(this.timer);
    }
  }

  /* ── Getters ─────────────────────────────────────────── */

  get activeDoc(): TinderDocument | null {
    return this.documents[this.currentIndex] || null;
  }

  get total(): number {
    return this.documents.length;
  }

  get isFirst(): boolean {
    return this.currentIndex === 0;
  }

  get isLast(): boolean {
    return this.currentIndex >= this.documents.length - 1;
  }

  private _defaultBasamentoLegal =
    `Por disposición de la Ciudadana DELCY ELOÍNA RODRÍGUEZ GÓMEZ, titular de la cédula de identidad N° V-10.353.667, en su condición de Presidenta Encargada de la República Bolivariana de Venezuela, Comandante en Jefe de la Fuerza Armada Nacional Bolivariana, conforme a la Decisión de la Sala Constitucional del Tribunal Supremo de Justicia en Ponencia Conjunta de fecha 3 de enero de 2026; según lo establecido en el artículo 78 numeral 19 del Decreto N° 1.424 con Rango, Valor y Fuerza de Ley Orgánica de la Administración Pública de fecha 17 de noviembre de 2014, en concordancia con lo establecido en los artículos 30, 90, 91, 92, 98 numeral 1.a y 132 de la Ley Constitucional de la Fuerza Armada Nacional Bolivariana, publicada en la Gaceta Oficial de la República Bolivariana de Venezuela Extraordinaria N° 6.508 de fecha 30 de enero de 2020,`;

  @Input()
  set defaultBasamentoLegal(value: string) {
    if (value && value.trim().length > 0) {
      this._defaultBasamentoLegal = value;
    }
  }
  get defaultBasamentoLegal(): string {
    return this._defaultBasamentoLegal;
  }

  public canvasData: any = null;

  public lineSpacing = 1.15;

  public increaseLineSpacing() {
    this.lineSpacing = parseFloat((this.lineSpacing + 0.05).toFixed(2));
  }

  public decreaseLineSpacing() {
    this.lineSpacing = parseFloat(
      Math.max(0.5, this.lineSpacing - 0.05).toFixed(2),
    );
  }

  private normalizeRankKey(val: string): string {
    return (val || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
  }

  private toTitleCaseSpanish(text: string): string {
    if (!text) return "";
    const minorWords = new Set(["de", "del", "la", "las", "el", "los", "y", "en"]);
    return text
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .map((word, idx) => {
        if (idx > 0 && minorWords.has(word)) return word;
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .join(" ");
  }

  private lookupSessionCatalog(
    storageKey: string,
    code: any,
    codeKeys: string[],
    nameKeys: string[],
  ): string {
    if (code === undefined || code === null || code === "") return "";
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return "";
      const list = JSON.parse(atob(raw));
      if (!Array.isArray(list)) return "";
      const found = list.find((item: any) =>
        codeKeys.some((k) => item?.[k] != null && String(item[k]) === String(code)),
      );
      if (!found) return "";
      for (const nk of nameKeys) {
        if (found[nk]) return String(found[nk]).trim();
      }
    } catch {
      return "";
    }
    return "";
  }

  private expandGradoAbbreviation(raw: string): string {
    if (!raw) return "";
    let str = String(raw).trim();
    if (/^\d+$/.test(str)) {
      const fromSession = this.lookupSessionCatalog(
        "MPPD_CGrado",
        str,
        ["cod_grado", "codigo", "id", "n_codigo"],
        ["nombres_grado", "nombre_grado", "des_grado", "grado", "nombre"],
      );
      if (fromSession) str = fromSession;
    }

    const abbrMap: Record<string, string> = {
      TTE: "TENIENTE",
      "1TTE": "PRIMER TENIENTE",
      "1ER TTE": "PRIMER TENIENTE",
      "1RO TTE": "PRIMER TENIENTE",
      "1ER TENIENTE": "PRIMER TENIENTE",
      "1RO TENIENTE": "PRIMER TENIENTE",
      PTTE: "PRIMER TENIENTE",
      SUBTTE: "TENIENTE",
      STTE: "TENIENTE",
      CAP: "CAPITÁN",
      MY: "MAYOR",
      MAY: "MAYOR",
      TCNEL: "TENIENTE CORONEL",
      "TTE CNEL": "TENIENTE CORONEL",
      "T CNEL": "TENIENTE CORONEL",
      CNEL: "CORONEL",
      GB: "GENERAL DE BRIGADA",
      "G B": "GENERAL DE BRIGADA",
      "GRAL BGDA": "GENERAL DE BRIGADA",
      GD: "GENERAL DE DIVISIÓN",
      "G D": "GENERAL DE DIVISIÓN",
      "GRAL DIV": "GENERAL DE DIVISIÓN",
      MG: "MAYOR GENERAL",
      "M G": "MAYOR GENERAL",
      GJ: "GENERAL EN JEFE",
      "G J": "GENERAL EN JEFE",
      AN: "ALFÉREZ DE NAVÍO",
      "A N": "ALFÉREZ DE NAVÍO",
      TF: "TENIENTE DE FRAGATA",
      "T F": "TENIENTE DE FRAGATA",
      TN: "TENIENTE DE NAVÍO",
      "T N": "TENIENTE DE NAVÍO",
      CC: "CAPITÁN DE CORBETA",
      "C C": "CAPITÁN DE CORBETA",
      CF: "CAPITÁN DE FRAGATA",
      "C F": "CAPITÁN DE FRAGATA",
      CN: "CAPITÁN DE NAVÍO",
      "C N": "CAPITÁN DE NAVÍO",
      CA: "CONTRALMIRANTE",
      "C A": "CONTRALMIRANTE",
      VA: "VICEALMIRANTE",
      "V A": "VICEALMIRANTE",
      ALM: "ALMIRANTE",
      AJ: "ALMIRANTE EN JEFE",
      "A J": "ALMIRANTE EN JEFE",
      S2: "SARGENTO SEGUNDO",
      "S 2": "SARGENTO SEGUNDO",
      SDO: "SARGENTO SEGUNDO",
      S1: "SARGENTO PRIMERO",
      "S 1": "SARGENTO PRIMERO",
      SPRO: "SARGENTO PRIMERO",
      SM3: "SARGENTO MAYOR DE TERCERA",
      SM2: "SARGENTO MAYOR DE SEGUNDA",
      SM1: "SARGENTO MAYOR DE PRIMERA",
      SA: "SARGENTO AYUDANTE",
      SS: "SARGENTO SUPERVISOR",
      C2: "CABO SEGUNDO",
      C1: "CABO PRIMERO",
      MT3: "MAESTRE DE TERCERA",
      MT2: "MAESTRE DE SEGUNDA",
      MT1: "MAESTRE DE PRIMERA",
      MM: "MAESTRE MAYOR",
      MS: "MAESTRE SUPERVISOR",
    };

    const cleanKey = this.normalizeRankKey(str)
      .replace(/[./]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return abbrMap[cleanKey] || str;
  }

  private resolveGradoActual(caso: any): string {
    const raw =
      caso?.grado_actual ||
      caso?.nombres_grado ||
      caso?.nombre_grado ||
      caso?.des_grado ||
      caso?.ngrado ||
      caso?.grado ||
      caso?.agrado ||
      caso?.cod_grado ||
      caso?.cargo ||
      caso?.persona?.grado ||
      "";
    if (!raw || raw === "S/G") return "";
    return this.expandGradoAbbreviation(String(raw));
  }

  private resolveGradoAscenso(caso: any, gradoActual: string): string {
    const explicit =
      caso?.grado_ascenso ||
      caso?.nuevo_grado ||
      caso?.grado_destino ||
      caso?.grado_propuesto ||
      caso?.grado_a_ascender ||
      this.activeDoc?.grado_ascenso ||
      this.activeDoc?.nuevo_grado;
    if (explicit && String(explicit).trim()) {
      return this.expandGradoAbbreviation(String(explicit)).toUpperCase();
    }

    const nextRankMap: Record<string, string> = {
      TENIENTE: "PRIMER TENIENTE",
      "PRIMER TENIENTE": "CAPITÁN",
      CAPITAN: "MAYOR",
      MAYOR: "TENIENTE CORONEL",
      "TENIENTE CORONEL": "CORONEL",
      CORONEL: "GENERAL DE BRIGADA",
      "GENERAL DE BRIGADA": "GENERAL DE DIVISIÓN",
      "GENERAL DE DIVISION": "MAYOR GENERAL",
      "MAYOR GENERAL": "GENERAL EN JEFE",
      "ALFEREZ DE NAVIO": "TENIENTE DE FRAGATA",
      "TENIENTE DE FRAGATA": "TENIENTE DE NAVÍO",
      "TENIENTE DE NAVIO": "CAPITÁN DE CORBETA",
      "CAPITAN DE CORBETA": "CAPITÁN DE FRAGATA",
      "CAPITAN DE FRAGATA": "CAPITÁN DE NAVÍO",
      "CAPITAN DE NAVIO": "CONTRALMIRANTE",
      CONTRALMIRANTE: "VICEALMIRANTE",
      VICEALMIRANTE: "ALMIRANTE",
      ALMIRANTE: "ALMIRANTE EN JEFE",
      "SARGENTO SEGUNDO": "SARGENTO PRIMERO",
      "SARGENTO PRIMERO": "SARGENTO MAYOR DE TERCERA",
      "SARGENTO MAYOR DE TERCERA": "SARGENTO MAYOR DE SEGUNDA",
      "SARGENTO MAYOR DE SEGUNDA": "SARGENTO MAYOR DE PRIMERA",
      "SARGENTO MAYOR DE PRIMERA": "SARGENTO AYUDANTE",
      "SARGENTO AYUDANTE": "SARGENTO SUPERVISOR",
      "CABO SEGUNDO": "CABO PRIMERO",
      "CABO PRIMERO": "MAESTRE DE TERCERA",
      "MAESTRE DE TERCERA": "MAESTRE DE SEGUNDA",
      "MAESTRE DE SEGUNDA": "MAESTRE DE PRIMERA",
      "MAESTRE DE PRIMERA": "MAESTRE MAYOR",
      "MAESTRE MAYOR": "MAESTRE SUPERVISOR",
    };

    const key = this.normalizeRankKey(gradoActual);
    return nextRankMap[key] || "";
  }

  private resolveCategoria(caso: any): string {
    const raw =
      caso?.categoria ||
      caso?.nombre_categoria ||
      caso?.des_categoria ||
      caso?.cod_categoria ||
      caso?.persona?.categoria ||
      this.activeDoc?.categoria ||
      "";
    if (!raw) return "";
    const str = String(raw).trim();
    const abbrMap: Record<string, string> = {
      EFE: "EFECTIVO",
      ASI: "ASIMILADO",
      RES: "RESERVA",
      TRP: "TROPA",
      HNO: "HONORARIOS",
      MIL: "MILICIA",
    };
    const upper = str.toUpperCase();
    if (abbrMap[upper]) return abbrMap[upper];
    if (/^\d+$/.test(str)) {
      const fromSession = this.lookupSessionCatalog(
        "MPPD_CCategorias",
        str,
        ["cod_categoria", "codigo", "id"],
        ["nombre_categoria", "nombre", "descripcion"],
      );
      if (fromSession) return fromSession.toUpperCase();
    }
    return upper;
  }

  private resolveComponenteFull(caso: any): string {
    const raw =
      caso?.componente ||
      caso?.nombre_componente ||
      caso?.des_componente ||
      caso?.cod_componente ||
      caso?.persona?.componente ||
      this.activeDoc?.componente ||
      "";
    if (!raw || raw === "S/C") return "";
    let str = String(raw).trim();
    if (/^\d+$/.test(str)) {
      const fromSession = this.lookupSessionCatalog(
        "MPPD_CComponente",
        str,
        ["cod_componente", "codigo", "id"],
        ["nombre_componente", "nombre", "descripcion"],
      );
      if (fromSession) str = fromSession;
    }
    const key = this.normalizeRankKey(str);
    const fullNames: Record<string, string> = {
      "1": "Ejército Bolivariano",
      EB: "Ejército Bolivariano",
      EJB: "Ejército Bolivariano",
      EJERCITO: "Ejército Bolivariano",
      "EJERCITO BOLIVARIANO": "Ejército Bolivariano",
      "2": "Armada Bolivariana",
      AB: "Armada Bolivariana",
      ARB: "Armada Bolivariana",
      ARMADA: "Armada Bolivariana",
      "ARMADA BOLIVARIANA": "Armada Bolivariana",
      "3": "Aviación Militar Bolivariana",
      AMB: "Aviación Militar Bolivariana",
      AVB: "Aviación Militar Bolivariana",
      AVIACION: "Aviación Militar Bolivariana",
      "AVIACION MILITAR": "Aviación Militar Bolivariana",
      "AVIACION MILITAR BOLIVARIANA": "Aviación Militar Bolivariana",
      "4": "Guardia Nacional Bolivariana",
      GNB: "Guardia Nacional Bolivariana",
      "GUARDIA NACIONAL": "Guardia Nacional Bolivariana",
      "GUARDIA NACIONAL BOLIVARIANA": "Guardia Nacional Bolivariana",
      "5": "Milicia Bolivariana",
      MB: "Milicia Bolivariana",
      MILICIA: "Milicia Bolivariana",
      "MILICIA BOLIVARIANA": "Milicia Bolivariana",
    };
    return fullNames[key] || this.toTitleCaseSpanish(str);
  }

  private formatAntiguedadText(caso: any): string {
    const raw =
      caso?.antiguedad ||
      caso?.fecha_antiguedad ||
      caso?.f_antiguedad ||
      caso?.fantiguedad ||
      this.activeDoc?.antiguedad ||
      this.activeDoc?.fecha_antiguedad ||
      this.activeDoc?.fecha_resolucion ||
      caso?.fecha_ultimo_ascenso ||
      caso?.fultimoascenso ||
      caso?.ultimo_ascenso ||
      "";
    if (!raw) return "";
    const str = String(raw).trim();
    const meses = [
      "enero",
      "febrero",
      "marzo",
      "abril",
      "mayo",
      "junio",
      "julio",
      "agosto",
      "septiembre",
      "octubre",
      "noviembre",
      "diciembre",
    ];

    // Formato YYYY-MM-DD (o ISO)
    const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
      const year = isoMatch[1];
      const monthIdx = parseInt(isoMatch[2], 10) - 1;
      const day = parseInt(isoMatch[3], 10);
      if (monthIdx >= 0 && monthIdx < 12 && day >= 1 && day <= 31) {
        return `${day} de ${meses[monthIdx]} de ${year}`;
      }
    }

    // Formato DD/MM/YYYY o DD-MM-YYYY
    const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmyMatch) {
      const day = parseInt(dmyMatch[1], 10);
      const monthIdx = parseInt(dmyMatch[2], 10) - 1;
      const year = dmyMatch[3];
      if (monthIdx >= 0 && monthIdx < 12 && day >= 1 && day <= 31) {
        return `${day} de ${meses[monthIdx]} de ${year}`;
      }
    }

    return str.toLowerCase();
  }

  private pluralizeGradoUpper(grado: string): string {
    if (!grado) return "";
    const upper = grado.trim().toUpperCase();
    const key = this.normalizeRankKey(upper);
    const pluralMap: Record<string, string> = {
      TENIENTE: "TENIENTES",
      "PRIMER TENIENTE": "PRIMEROS TENIENTES",
      CAPITAN: "CAPITANES",
      MAYOR: "MAYORES",
      "TENIENTE CORONEL": "TENIENTES CORONELES",
      CORONEL: "CORONELES",
      "GENERAL DE BRIGADA": "GENERALES DE BRIGADA",
      "GENERAL DE DIVISION": "GENERALES DE DIVISIÓN",
      "MAYOR GENERAL": "MAYORES GENERALES",
      "GENERAL EN JEFE": "GENERALES EN JEFE",
      "ALFEREZ DE NAVIO": "ALFÉRECES DE NAVÍO",
      "TENIENTE DE FRAGATA": "TENIENTES DE FRAGATA",
      "TENIENTE DE NAVIO": "TENIENTES DE NAVÍO",
      "CAPITAN DE CORBETA": "CAPITANES DE CORBETA",
      "CAPITAN DE FRAGATA": "CAPITANES DE FRAGATA",
      "CAPITAN DE NAVIO": "CAPITANES DE NAVÍO",
      CONTRALMIRANTE: "CONTRALMIRANTES",
      VICEALMIRANTE: "VICEALMIRANTES",
      ALMIRANTE: "ALMIRANTES",
      "ALMIRANTE EN JEFE": "ALMIRANTES EN JEFE",
      "SARGENTO SEGUNDO": "SARGENTOS SEGUNDOS",
      "SARGENTO PRIMERO": "SARGENTOS PRIMEROS",
      "SARGENTO MAYOR DE TERCERA": "SARGENTOS MAYORES DE TERCERA",
      "SARGENTO MAYOR DE SEGUNDA": "SARGENTOS MAYORES DE SEGUNDA",
      "SARGENTO MAYOR DE PRIMERA": "SARGENTOS MAYORES DE PRIMERA",
      "SARGENTO AYUDANTE": "SARGENTOS AYUDANTES",
      "SARGENTO SUPERVISOR": "SARGENTOS SUPERVISORES",
      "CABO SEGUNDO": "CABOS SEGUNDOS",
      "CABO PRIMERO": "CABOS PRIMEROS",
      "MAESTRE DE TERCERA": "MAESTRES DE TERCERA",
      "MAESTRE DE SEGUNDA": "MAESTRES DE SEGUNDA",
      "MAESTRE DE PRIMERA": "MAESTRES DE PRIMERA",
      "MAESTRE MAYOR": "MAESTRES MAYORES",
      "MAESTRE SUPERVISOR": "MAESTRES SUPERVISORES",
    };
    if (pluralMap[key]) return pluralMap[key];

    const words = upper.split(/\s+/);
    const stopIdx = words.findIndex((w) => w === "DE" || w === "DEL" || w === "EN");
    const limit = stopIdx === -1 ? words.length : stopIdx;
    return words
      .map((w, idx) => {
        if (idx >= limit || w.endsWith("S")) return w;
        if (w.endsWith("Z")) return w.slice(0, -1) + "CES";
        if (/[AEIOUÁÉÍÓÚ]$/.test(w)) return w + "S";
        return w + "ES";
      })
      .join(" ");
  }

  generateHeaderHtml(isFirstPage: boolean): string {
    if (!isFirstPage) return "";
    if (this.activeDoc && this.activeDoc._headerHtml) {
      return this.activeDoc._headerHtml;
    }

    if (this.isAscensoDoc) {
      const cases = this.activeDoc?.documentos || [];
      const refPersona = cases[0] || {};
      const gradoActualRaw = this.resolveGradoActual(refPersona);
      const gradoAscensoUpper = this.resolveGradoAscenso(
        refPersona,
        gradoActualRaw,
      );
      const categoriaUpper = this.resolveCategoria(refPersona);
      const antiguedadLower = this.formatAntiguedadText(refPersona);
      const gradoActualUpper = gradoActualRaw ? gradoActualRaw.toUpperCase() : "";
      const gradoActualPluralUpper = this.pluralizeGradoUpper(gradoActualRaw);
      const componenteTitle = this.resolveComponenteFull(refPersona);

      const gradoAscensoHtml = gradoAscensoUpper
        ? ` <strong>${gradoAscensoUpper}</strong>`
        : "";
      const categoriaHtml = categoriaUpper
        ? ` <strong>${categoriaUpper}</strong>`
        : "";
      const antiguedadHtml = antiguedadLower
        ? ` <strong>${antiguedadLower}</strong>`
        : "";
      const gradoActualHtml = gradoActualUpper ? ` ${gradoActualUpper}` : "";
      const gradoActualPluralHtml = gradoActualPluralUpper
        ? ` ${gradoActualPluralUpper}`
        : "";
      const componenteHtml = componenteTitle ? ` ${componenteTitle}` : "";

      if (cases.length === 1) {
        const persona = cases[0];
        const nombreCompleto = (
          persona.nombres_apellidos ||
          `${persona.nombres || ""} ${persona.apellidos || ""}`
        )
          .trim()
          .toUpperCase();
        const cedulaFormateada = String(persona.cedula || "")
          .replace(/\D/g, "")
          .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
        return `<p style="margin-top: 13pt; line-height: 1.75;"><u>ÚNICO:</u> <strong>ASCENDER</strong> al Grado de${gradoAscensoHtml} en la categoría${categoriaHtml}, con antigüedad del${antiguedadHtml}, al${gradoActualHtml} de la${componenteHtml} <strong>${nombreCompleto}</strong>, C.I. N° ${cedulaFormateada}</p>`;
      }
      return `<p style="margin-top: 13pt; line-height: 1.75;"><u>ÚNICO:</u> <strong>ASCENDER</strong> al Grado de${gradoAscensoHtml} en la categoría${categoriaHtml}, con antigüedad del${antiguedadHtml}, a los${gradoActualPluralHtml} de la${componenteHtml}, que se indican a continuación:</p>`;
    }

    const superiorUnit = "ÚNICO:";
    const asunto =
      this.activeDoc?.asunto || "Efectuar los siguientes nombramientos:";
    const subordinateUnit = "";

    return `
      <p style="margin-top: 13pt;"><strong>${superiorUnit}</strong> ${asunto}</p>
      <p style="text-align: center;"><strong>${subordinateUnit}</strong></p>
    `;
  }

  public updateCanvasData() {
    if (!this.activeDoc) {
      this.canvasData = null;
      return;
    }

    const basamentoLegalText =
      (this.activeDoc.basamentoLegal &&
        String(this.activeDoc.basamentoLegal).trim()) ||
      (this.activeDoc.preamble && String(this.activeDoc.preamble).trim()) ||
      this.defaultBasamentoLegal;
    const cases = this.activeDoc.documentos || [];
    const pages = [];

    // --- HOJA ÚNICA CONTINUA ---
    let headerHtml =
      this.activeDoc._headerHtml || this.generateHeaderHtml(true);

    let casesHtml = this.activeDoc["_pageCasesHtml_0"];
    if (casesHtml === undefined || casesHtml === null) {
      if (this.isAscensoDoc) {
        casesHtml = cases.length > 1 ? this.buildAscensoTableHtml(cases) : "";
      } else {
        const formattedCases = cases.map((persona: any) => {
          const cedulaFormateada = String(persona.cedula || "").replace(
            /\B(?=(\d{3})+(?!\d))/g,
            ".",
          );
          return `<p style="text-indent: 0; margin-left: 40px; margin-top: 0; margin-bottom: 6pt;">- ${persona.grado || "Ciudadano(a)"} <strong>${(persona.nombres_apellidos || persona.nombres + " " + persona.apellidos).toUpperCase()}</strong>, C.I. N° <strong>${cedulaFormateada}</strong></p>`;
        });
        casesHtml = formattedCases.join("\n");
      }
    } else {
      // Si el html guardado contiene el encabezado anterior de forma redundante,
      // lo limpiamos para evitar duplicación, ya que ahora unico_parrafo se renderiza por separado.
      if (
        casesHtml.includes("ÚNICO:") ||
        casesHtml.includes("unico") ||
        casesHtml.includes("Unico") ||
        casesHtml.includes("nombramiento")
      ) {
        const matchIdx = casesHtml.indexOf("&mdash;");
        if (matchIdx !== -1) {
          casesHtml = casesHtml.substring(matchIdx);
        } else {
          const matchIdx2 = casesHtml.indexOf("—");
          if (matchIdx2 !== -1) {
            casesHtml = casesHtml.substring(matchIdx2);
          }
        }
      }
    }

    pages.push({
      pageIndex: 0,
      headerHtml: "",
      casesHtml: casesHtml,
    });

    const isAdmin = this.jwtData?.userCargo?.toUpperCase() === "ADMINISTRADOR";
    const rawDateStr = isAdmin
      ? this.activeDoc.documentos?.[0]?.fecha_resolucion ||
      this.activeDoc.fecha_resolucion
      : this.activeDoc.fecha_resolucion;
    let formattedDate = "";
    if (rawDateStr && rawDateStr.includes("-")) {
      const parts = rawDateStr.split("-");
      if (parts.length === 3) {
        const year = parts[0];
        const monthNum = parseInt(parts[1], 10);
        const day = parts[2];
        const months = [
          "ENE",
          "FEB",
          "MAR",
          "ABR",
          "MAY",
          "JUN",
          "JUL",
          "AGO",
          "SEP",
          "OCT",
          "NOV",
          "DIC",
        ];
        formattedDate = `${day}${months[monthNum - 1]}${year}`;
      } else {
        formattedDate = rawDateStr;
      }
    } else if (rawDateStr) {
      formattedDate = rawDateStr;
    } else {
      const rawDate = new Date();
      const months = [
        "ENE",
        "FEB",
        "MAR",
        "ABR",
        "MAY",
        "JUN",
        "JUL",
        "AGO",
        "SEP",
        "OCT",
        "NOV",
        "DIC",
      ];
      formattedDate = `${String(rawDate.getDate()).padStart(2, "0")}${months[rawDate.getMonth()]}${rawDate.getFullYear()}`;
    }

    // Asegurarse de que no queden espacios (e.g., "08 AGO 2026" -> "08AGO2026")
    formattedDate = formattedDate.replace(/\s+/g, "");

    const resNum =
      (isAdmin &&
        (this.activeDoc.numero_resol || this.activeDoc.numero_resuelto)) ||
      this.activeDoc.numc ||
      this.activeDoc.ncontrol ||
      this.activeDoc.numero_carpeta ||
      "000000";

    this.canvasData = {
      header: {
        resolutionNum: resNum,
        date: formattedDate,
        anniversaries: "216°, 167° y 27°",
      },
      bodyData: this.activeDoc, // Referencia para mutar estado directamente desde canvas
      body: {
        basamentoLegal: basamentoLegalText,
        unicoParrafo: headerHtml,
        action: this.activeDoc.action || this.activeDoc.resuelve || "RESUELVE",
      },
      pages: pages,
      styles: this.activeDoc.styles || null,
      comentarios: this.activeDoc.comentarios || [],
      signatures: {
        initials: "LARM/JAOG/B.O.merb",
        mainSignatory: "GUSTAVO ENRIQUE GONZÁLEZ LÓPEZ",
        signatoryTitle: "General en Jefe",
        signatoryRole: `Ministro del Poder Popular<br>para la Defensa`,
        wetStampImageUrl: "./assets/img/mppd/sello_mppd.png",
        signatureImageUrl: "./assets/img/mppd/firma_mppd.png",
      },
    };
    // console.log("[TinderPdfViewer] canvasData:", this.canvasData);
  }

  public async printCanvas() {
    // Congelar la repaginación durante la captura. ngOnChanges agenda una
    // repaginación cada 200 ms; si se ejecuta a mitad de la captura destruye los
    // nodos .a4-canvas y html2canvas falla con
    // "Unable to find element in cloned iframe".
    if (this.resueltoCanvas) {
      this.resueltoCanvas.paginationFrozen = true;
      this.resueltoCanvas.cancelPendingPagination();
    }
    // 1. Mostrar modal de carga inicial
    Swal.fire({
      title: "Generando PDF...",
      text: "Por favor espere mientras se procesa el documento.",
      allowOutsideClick: false,
      showConfirmButton: false,
      didOpen: () => {
        Swal.showLoading();
      },
    });

    this.printModeActive = true;
    this.loadingPdf = true;

    // Limpiar espacios en blanco de la fecha de resolución antes de generar
    if (this.activeDoc?.fecha_resolucion) {
      this.activeDoc.fecha_resolucion = this.activeDoc.fecha_resolucion
        .toString()
        .replace(/\s+/g, "");
    }

    // Asignar un nuevo objeto para forzar la detección de cambios en Angular (@Input)
    if (this.canvasData?.header?.date) {
      this.canvasData = {
        ...this.canvasData,
        header: {
          ...this.canvasData.header,
          date: this.canvasData.header.date.toString().replace(/\s+/g, ""),
        },
      };
    }

    this.cdr.detectChanges();

    // LIMPIEZA FORZADA DEL DOM (Anula el caché visual de contenteditable)
    const dateSpans = document.querySelectorAll(
      ".a4-canvas .m-resolucion-lugar-fecha .variable, .a4-canvas .doc-header u",
    );
    dateSpans.forEach((span) => {
      if (
        span.textContent &&
        span.textContent.match(/[A-Z]/i) &&
        span.textContent.match(/[0-9]/)
      ) {
        span.textContent = span.textContent.replace(/\s+/g, "");
      }
    });

    // 2. Guardar y temporalmente resetear el zoom a 1.0 para evitar distorsión de escala
    let originalZoom = 1.0;
    if (this.resueltoCanvas) {
      originalZoom = this.resueltoCanvas.zoomScale || 1.0;
      this.resueltoCanvas.zoomScale = 1.0;
      this.cdr.detectChanges();
    }

    // Pequeño retardo para permitir que las firmas, sellos y el zoom se rendericen en el DOM
    await new Promise((resolve) => setTimeout(resolve, 300));

    try {
      // 0. Asignar nuevo numero de resolucion antes de inyectar firma y generar PDF
      await this.crearSemillero();
    } catch (e) {
      // Si falla, detenemos el flujo de firmado
      this.actionExecuting = false;
      this.printModeActive = false;
      this.loadingPdf = false;
      Swal.close();
      if (this.resueltoCanvas) {
        this.resueltoCanvas.paginationFrozen = false;
      }
      this.cdr.detectChanges();
      return;
    }

    // crearSemillero() reasigna canvasData y con ello agenda otra repaginación:
    // se cancela y se deja asentar el DOM antes de capturar.
    if (this.resueltoCanvas) {
      this.resueltoCanvas.cancelPendingPagination();
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    await (document as any).fonts.ready;

    try {
      const pdf = new jsPDF({
        orientation: "p",
        unit: "mm",
        format: [215.9, 330.2], // Oficio (8.5 x 13 pulgadas)
      });

      const pageWidth = 215.9;
      const pageHeight = 330.2; // Oficio

      // Selector acotado al contenedor del documento y sin el sandbox de medición:
      // el querySelectorAll global incluía páginas desechables del sandbox.
      const canvasHost =
        (this.resueltoCanvas?.containerRef?.nativeElement as HTMLElement) ||
        document.body;
      const canvases = Array.from(
        canvasHost.querySelectorAll<HTMLElement>(".a4-canvas"),
      ).filter((el) => !el.closest(".a4-measurement-sandbox"));
      if (canvases.length > 0) {
        for (let i = 0; i < canvases.length; i++) {
          // Re-consultar el nodo en cada iteración: si Angular lo reemplazó, se
          // usa el vigente en lugar de una referencia desprendida del DOM.
          let canvasElement =
            canvasHost.querySelectorAll<HTMLElement>(".a4-canvas")[i] ||
            canvases[i];
          if (!canvasElement || !canvasElement.isConnected) {
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
            canvasElement =
              canvasHost.querySelectorAll<HTMLElement>(".a4-canvas")[i] ||
              canvasElement;
          }
          if (!canvasElement || !canvasElement.isConnected) {
            console.warn(
              `[TinderPdfViewer] La página ${i + 1} no está en el DOM; se omite de la captura.`,
            );
            continue;
          }

          // Paso 1: Recolectar posiciones exactas de subrayado ANTES de quitar los estilos
          const underlinePositions = this.collectUnderlinePositions(
            canvasElement,
            pageWidth,
            pageHeight,
          );

          // Paso 2: Quitar subrayados temporalmente del DOM para que html2canvas no los dibuje mal.
          // El try/finally garantiza que se restauren aunque la captura falle.
          const strippedUnderlines = this.stripUnderlines(canvasElement);
          let htmlCanvas: HTMLCanvasElement;
          try {
            htmlCanvas = await html2canvas(canvasElement, {
              scale: 2,
              useCORS: true,
              logging: false,
              allowTaint: true,
              backgroundColor: "#ffffff",
            });
          } finally {
            this.restoreUnderlines(strippedUnderlines);
          }

          // Paso 3: Los subrayados ya se restauraron en el finally anterior

          const imgData = htmlCanvas.toDataURL("image/jpeg", 0.98);

          if (i > 0) {
            pdf.addPage();
          }
          pdf.addImage(imgData, "JPEG", 0, 0, pageWidth, pageHeight);

          // Paso 4: Dibujar subrayados con precisión en jsPDF
          pdf.setDrawColor(0, 0, 0);
          pdf.setLineWidth(0.25);
          underlinePositions.forEach((pos) => {
            pdf.line(pos.x, pos.y, pos.x + pos.width, pos.y);
          });

          // Dibujar "M P P D" verticalmente en la esquina superior derecha en TODAS las páginas (corrido 0.5cm a la izquierda para evitar corte en impresión)
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(10);
          pdf.setTextColor(0, 0, 128);
          pdf.text("M\nP\nP\nD", 200, 20);
        }
      }

      const cleanNumc = (
        this.activeDoc?.numc ||
        this.activeDoc?.ncontrol ||
        this.canvasData?.header?.resolutionNum ||
        ""
      )
        .toString()
        .replace(/[\r\n\t]+/g, "")
        .trim();
      const filename = cleanNumc
        ? `${cleanNumc}.pdf`
        : `${new Date().getTime()}.pdf`;

      // MPPD ya fue dibujado en cada pagina dentro del loop anterior

      // Generar el blob del PDF local original
      const pdfBlob = pdf.output("blob");

      // Construir formulario multipart
      const formData = new FormData();
      formData.append("archivos", pdfBlob, filename);
      formData.append(
        "nombre",
        this.activeDoc?.signatures?.mainSignatory || "MINISTRO DE LA DEFENSA",
      );
      formData.append("locacion", "Caracas, Venezuela");
      formData.append("razon", "Firma de Resolución Ministerial");
      formData.append("contacto", "MPPD");
      formData.append("codigo", filename);
      formData.append("return", "true"); // <-- Solicitar retorno de archivo PDF firmado directamente

      // Firma digital visible en cabecera (esquina superior derecha, sutil ~2cm)
      formData.append("visible", "true");

      // --- NUEVOS PARÁMETROS PARA EL BACKEND EN GO ---
      formData.append("transparente", "true"); // El Widget Annotation será INVISIBLE
      formData.append("page", "1"); // Página donde se ubicará el Widget interactivo

      // Coordenadas PDF (en puntos, no mm) para colocar el Widget Annotation
      // Arriba a la derecha: x ~ 195mm (550pts), y ~ 20mm desde arriba (930pts desde abajo)
      formData.append("llx", "540"); // Margen izquierdo
      formData.append("lly", "910"); // Margen inferior
      formData.append("urx", "580"); // Margen derecho
      formData.append("ury", "970"); // Margen superior

      // Consumir servicio Go de firma con barras de progreso de subida
      const signedPdfBlob = await new Promise<Blob>(
        (resolvePromise, rejectPromise) => {
          this.fileService.FirmarPDFProgress(formData).subscribe(
            (event: any) => {
              if (event.type === HttpEventType.UploadProgress) {
                const progress = Math.round(100 * (event.loaded / event.total));
                Swal.update({
                  title: "Enviando al servidor...",
                  html: `Progreso de subida: <b>${progress}%</b><br><div style="width: 100%; background: #e9ecef; border-radius: 4px; overflow: hidden; margin-top: 10px;"><div style="width: ${progress}%; height: 8px; background: #2dce89; transition: width 0.1s ease;"></div></div>`,
                });
              } else if (event.type === HttpEventType.Response) {
                if (event.body) {
                  resolvePromise(event.body);
                } else {
                  rejectPromise(
                    new Error(
                      "No se recibieron datos en la respuesta del servidor.",
                    ),
                  );
                }
              }
            },
            (err: any) => {
              rejectPromise(err);
            },
          );
        },
      );

      // Cerrar modal de carga con éxito
      Swal.close();

      // Ofrecer la opción de ver/descargar el documento firmado devuelto por Go
      await Swal.fire({
        title: "Proceso Completado",
        text: "El documento ha sido firmado digitalmente y guardado con éxito. ¿Desea descargar una copia firmada para verla?",
        icon: "success",
        showCancelButton: true,
        confirmButtonText: "Sí, descargar",
        cancelButtonText: "No, continuar",
        confirmButtonColor: "#2dce89",
        cancelButtonColor: "#8898aa",
      }).then((resAlert) => {
        if (resAlert.isConfirmed) {
          const downloadUrl = window.URL.createObjectURL(signedPdfBlob);
          const link = document.createElement("a");
          link.href = downloadUrl;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          window.URL.revokeObjectURL(downloadUrl);
          if (this.resueltoCanvas) {
            this.resueltoCanvas.zoomScale = originalZoom;
          }
          this.printModeActive = false;
          this.loadingPdf = false;
          this.cdr.detectChanges();
        }
      });
    } catch (err) {
      console.error("Error generando/firmando PDF: ", err);
      await Swal.fire({
        title: "Error",
        text: "Ocurrió un error al generar o firmar el documento PDF.",
        icon: "error",
        confirmButtonColor: "#f5365c",
      });
      // Se propaga el error: onApprove() debe abortar y NO marcar el documento
      // como firmado cuando el PDF no se pudo generar.
      throw err;
    } finally {
      // 3. Restaurar zoom original y apagar modo de impresión
      if (this.resueltoCanvas) {
        this.resueltoCanvas.zoomScale = originalZoom;
        this.resueltoCanvas.paginationFrozen = false;
      }
      this.printModeActive = false;
      this.loadingPdf = false;
      this.cdr.detectChanges();
    }
  }

  public async printCanvasAdmin() {
    // Mismo congelamiento que printCanvas(): la repaginación automática no debe
    // reemplazar los nodos .a4-canvas durante la captura.
    if (this.resueltoCanvas) {
      this.resueltoCanvas.paginationFrozen = true;
      this.resueltoCanvas.cancelPendingPagination();
    }

    // 1. Mostrar modal de carga inicial
    Swal.fire({
      title: "Generando PDF (Administrador)...",
      text: "Por favor espere mientras se procesa el documento con los datos cargados en memoria.",
      allowOutsideClick: false,
      showConfirmButton: false,
      didOpen: () => {
        Swal.showLoading();
      },
    });

    this.printModeActive = true;
    this.loadingPdf = true;

    // Limpiar espacios en blanco de la fecha de resolución antes de generar
    if (this.activeDoc?.fecha_resolucion) {
      this.activeDoc.fecha_resolucion = this.activeDoc.fecha_resolucion
        .toString()
        .replace(/\s+/g, "");
    }
    if (this.activeDoc?.documentos?.[0]?.fecha_resolucion) {
      this.activeDoc.documentos[0].fecha_resolucion =
        this.activeDoc.documentos[0].fecha_resolucion
          .toString()
          .replace(/\s+/g, "");
    }

    // Asignar un nuevo objeto para forzar la detección de cambios en Angular (@Input)
    if (this.canvasData?.header?.date) {
      this.canvasData = {
        ...this.canvasData,
        header: {
          ...this.canvasData.header,
          date: this.canvasData.header.date.toString().replace(/\s+/g, ""),
        },
      };
    }

    this.cdr.detectChanges();

    // LIMPIEZA FORZADA DEL DOM (Anula el caché visual de contenteditable)
    const dateSpans = document.querySelectorAll(
      ".a4-canvas .m-resolucion-lugar-fecha .variable, .a4-canvas .doc-header u",
    );
    dateSpans.forEach((span) => {
      if (
        span.textContent &&
        span.textContent.match(/[A-Z]/i) &&
        span.textContent.match(/[0-9]/)
      ) {
        span.textContent = span.textContent.replace(/\s+/g, "");
      }
    });

    // 2. Guardar y temporalmente resetear el zoom a 1.0 para evitar distorsión de escala
    let originalZoom = 1.0;
    if (this.resueltoCanvas) {
      originalZoom = this.resueltoCanvas.zoomScale || 1.0;
      this.resueltoCanvas.zoomScale = 1.0;
      this.cdr.detectChanges();
    }

    // Pequeño retardo para permitir que las firmas, sellos y el zoom se rendericen en el DOM
    await new Promise((resolve) => setTimeout(resolve, 300));

    // Omitimos crearSemillero() para tomar los números y fecha de resolución de los datos ya en memoria.

    await (document as any).fonts.ready;

    try {
      const pdf = new jsPDF({
        orientation: "p",
        unit: "mm",
        format: [215.9, 330.2], // Oficio (8.5 x 13 pulgadas)
      });

      const pageWidth = 215.9;
      const pageHeight = 330.2; // Oficio

      // Selector acotado al contenedor del documento y sin el sandbox de medición:
      // el querySelectorAll global incluía páginas desechables del sandbox.
      const canvasHost =
        (this.resueltoCanvas?.containerRef?.nativeElement as HTMLElement) ||
        document.body;
      const canvases = Array.from(
        canvasHost.querySelectorAll<HTMLElement>(".a4-canvas"),
      ).filter((el) => !el.closest(".a4-measurement-sandbox"));
      if (canvases.length > 0) {
        for (let i = 0; i < canvases.length; i++) {
          // Re-consultar el nodo en cada iteración: si Angular lo reemplazó, se
          // usa el vigente en lugar de una referencia desprendida del DOM.
          let canvasElement =
            canvasHost.querySelectorAll<HTMLElement>(".a4-canvas")[i] ||
            canvases[i];
          if (!canvasElement || !canvasElement.isConnected) {
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
            canvasElement =
              canvasHost.querySelectorAll<HTMLElement>(".a4-canvas")[i] ||
              canvasElement;
          }
          if (!canvasElement || !canvasElement.isConnected) {
            console.warn(
              `[TinderPdfViewer] La página ${i + 1} no está en el DOM; se omite de la captura.`,
            );
            continue;
          }

          // Paso 1: Recolectar posiciones exactas de subrayado ANTES de quitar los estilos
          const underlinePositions = this.collectUnderlinePositions(
            canvasElement,
            pageWidth,
            pageHeight,
          );

          // Paso 2: Quitar subrayados temporalmente del DOM para que html2canvas no los dibuje mal.
          // El try/finally garantiza que se restauren aunque la captura falle.
          const strippedUnderlines = this.stripUnderlines(canvasElement);
          let htmlCanvas: HTMLCanvasElement;
          try {
            htmlCanvas = await html2canvas(canvasElement, {
              scale: 2,
              useCORS: true,
              logging: false,
              allowTaint: true,
              backgroundColor: "#ffffff",
            });
          } finally {
            this.restoreUnderlines(strippedUnderlines);
          }

          // Paso 3: Los subrayados ya se restauraron en el finally anterior

          const imgData = htmlCanvas.toDataURL("image/jpeg", 0.98);

          if (i > 0) {
            pdf.addPage();
          }
          pdf.addImage(imgData, "JPEG", 0, 0, pageWidth, pageHeight);

          // Paso 4: Dibujar subrayados con precisión en jsPDF
          pdf.setDrawColor(0, 0, 0);
          pdf.setLineWidth(0.25);
          underlinePositions.forEach((pos) => {
            pdf.line(pos.x, pos.y, pos.x + pos.width, pos.y);
          });

          // Dibujar "M P P D" verticalmente en la esquina superior derecha en TODAS las páginas (corrido 0.5cm a la izquierda para evitar corte en impresión)
          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(10);
          pdf.setTextColor(0, 0, 128);
          pdf.text("M\nP\nP\nD", 200, 20);
        }
      }

      const cleanNumc = this.activeDoc?.numero_resol
        .toString()
        .replace(/[\r\n\t]+/g, "")
        .trim();

      const filename = cleanNumc
        ? `${cleanNumc}.pdf`
        : `${new Date().getTime()}.pdf`;

      // MPPD ya fue dibujado en cada pagina dentro del loop anterior

      // Generar el blob del PDF local original
      const pdfBlob = pdf.output("blob");

      // Construir formulario multipart
      const formData = new FormData();
      formData.append("archivos", pdfBlob, filename);
      formData.append(
        "nombre",
        this.activeDoc?.signatures?.mainSignatory || "MINISTRO DE LA DEFENSA",
      );
      formData.append("locacion", "Caracas, Venezuela");
      formData.append("razon", "Firma de Resolución Ministerial");
      formData.append("contacto", "MPPD");
      formData.append("codigo", filename);
      formData.append("return", "true"); // <-- Solicitar retorno de archivo PDF firmado directamente

      // Firma digital visible en cabecera (esquina superior derecha, sutil ~2cm)
      formData.append("visible", "true");

      // --- NUEVOS PARÁMETROS PARA EL BACKEND EN GO ---
      formData.append("transparente", "true"); // El Widget Annotation será INVISIBLE
      formData.append("page", "1"); // Página donde se ubicará el Widget interactivo

      // Coordenadas PDF (en puntos, no mm) para colocar el Widget Annotation
      formData.append("llx", "540"); // Margen izquierdo
      formData.append("lly", "910"); // Margen inferior
      formData.append("urx", "580"); // Margen derecho
      formData.append("ury", "970"); // Margen superior

      // Consumir servicio Go de firma con barras de progreso de subida
      const signedPdfBlob = await new Promise<Blob>(
        (resolvePromise, rejectPromise) => {
          this.fileService.FirmarPDFProgress(formData).subscribe(
            (event: any) => {
              if (event.type === HttpEventType.UploadProgress) {
                const progress = Math.round(100 * (event.loaded / event.total));
                Swal.update({
                  title: "Enviando al servidor...",
                  html: `Progreso de subida: <b>${progress}%</b><br><div style="width: 100%; background: #e9ecef; border-radius: 4px; overflow: hidden; margin-top: 10px;"><div style="width: ${progress}%; height: 8px; background: #2dce89; transition: width 0.1s ease;"></div></div>`,
                });
              } else if (event.type === HttpEventType.Response) {
                if (event.body) {
                  resolvePromise(event.body);
                } else {
                  rejectPromise(
                    new Error(
                      "No se recibieron datos en la respuesta del servidor.",
                    ),
                  );
                }
              }
            },
            (err: any) => {
              rejectPromise(err);
            },
          );
        },
      );

      // Cerrar modal de carga con éxito
      Swal.close();

      // Ofrecer la opción de ver/descargar el documento firmado devuelto por Go
      await Swal.fire({
        title: "Proceso Completado",
        text: "El documento ha sido firmado digitalmente y guardado con éxito. ¿Desea descargar una copia firmada para verla?",
        icon: "success",
        showCancelButton: true,
        confirmButtonText: "Sí, descargar",
        cancelButtonText: "No, continuar",
        confirmButtonColor: "#2dce89",
        cancelButtonColor: "#8898aa",
      }).then((resAlert) => {
        if (resAlert.isConfirmed) {
          const downloadUrl = window.URL.createObjectURL(signedPdfBlob);
          const link = document.createElement("a");
          link.href = downloadUrl;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          window.URL.revokeObjectURL(downloadUrl);
        }
      });
    } catch (err) {
      console.error("Error generando/firmando PDF (Administrador): ", err);
      Swal.fire({
        title: "Error",
        text: "Ocurrió un error al generar o firmar el documento PDF.",
        icon: "error",
        confirmButtonColor: "#f5365c",
      });
    } finally {
      // 3. Restaurar zoom original y apagar modo de impresión
      if (this.resueltoCanvas) {
        this.resueltoCanvas.zoomScale = originalZoom;
        this.resueltoCanvas.paginationFrozen = false;
      }
      this.printModeActive = false;
      this.loadingPdf = false;
      this.cdr.detectChanges();
    }
  }

  public confirmSaveDocumentState() {
    Swal.fire({
      title: "¿Guardar Cambios?",
      text: "¿Está seguro que desea guardar el progreso actual de la resolución?",
      icon: "info",
      showCancelButton: true,
      confirmButtonColor: "#5e72e4",
      cancelButtonColor: "#8898aa",
      confirmButtonText: "Sí, guardar",
      cancelButtonText: "Cancelar",
    }).then((result) => {
      if (result.isConfirmed) {
        this.saveDocumentState();
      }
    });
  }

  public syncFromCanvas() {
    console.log("uff control");
    if (this.resueltoCanvas && this.resueltoCanvas.documentData) {
      // Sincronizar todos los cambios del canvas a activeDoc
      this.activeDoc.basamentoLegal =
        this.resueltoCanvas.documentData.body?.basamentoLegal ||
        this.activeDoc.basamentoLegal;
      this.activeDoc._headerHtml =
        this.resueltoCanvas.documentData.body?.unicoParrafo ||
        this.activeDoc._headerHtml;
      this.activeDoc.action =
        this.resueltoCanvas.documentData.body?.action ||
        this.activeDoc.action ||
        "RESUELVE";
      this.activeDoc.resuelve = this.activeDoc.action;

      if (this.resueltoCanvas.documentData.styles) {
        this.activeDoc.styles = JSON.parse(
          JSON.stringify(this.resueltoCanvas.documentData.styles),
        );
      }

      if (this.resueltoCanvas.documentData.comentarios) {
        this.activeDoc.comentarios = JSON.parse(
          JSON.stringify(this.resueltoCanvas.documentData.comentarios),
        );
      }

      let allCasesHtml = "";
      if (
        this.resueltoCanvas.documentData.pages &&
        this.resueltoCanvas.documentData.pages.length > 0
      ) {
        this.resueltoCanvas.documentData.pages.forEach((p: any) => {
          allCasesHtml += p.casesHtml || "";
        });
        this.activeDoc["_pageCasesHtml_0"] = allCasesHtml;
      }

      this.syncNamesFromCanvas(allCasesHtml);
    }
  }

  public onCanvasCasesEdited(): void {
    if (!this.hasUnsavedMeritOrder) {
      this.hasUnsavedMeritOrder = true;
      this.cdr.detectChanges();
    }
  }

  public onCanvasCasesBlur(): void {
    this.syncNamesFromCanvas();
    this.cdr.detectChanges();
  }

  /**
   * Lee los nombres editados directamente en la tabla del documento (.ascenso-merit-table)
   * y los sincroniza hacia activeDoc.documentos y mergedDocumentos para que no se pierdan
   * al reordenar el orden de mérito ni al guardar/reabrir el documento.
   */
  private syncNamesFromCanvas(htmlOverride?: string): void {
    if (!this.activeDoc) return;
    let html = htmlOverride;
    if (html === undefined) {
      html = "";
      if (this.resueltoCanvas?.documentData?.pages?.length) {
        this.resueltoCanvas.documentData.pages.forEach((p: any) => {
          html += p.casesHtml || "";
        });
      } else {
        html = this.activeDoc["_pageCasesHtml_0"] || "";
      }
    }
    if (!html || !html.includes("<tr")) return;

    try {
      const parser = new DOMParser();
      const parsed = parser.parseFromString(
        `<div id="tpv-names-root">${html}</div>`,
        "text/html",
      );
      const root = parsed.getElementById("tpv-names-root");
      if (!root) return;

      const nameByCedula = new Map<string, string>();
      const rows = Array.from(root.querySelectorAll("table.ascenso-merit-table tr"));
      rows.forEach((row) => {
        const cells = row.querySelectorAll("td");
        if (cells.length >= 3) {
          const editedName = (cells[1].textContent || "")
            .replace(/\s+/g, " ")
            .trim()
            .toUpperCase();
          const ced = this.normalizeCedula(cells[2].textContent || "");
          if (ced && editedName) {
            nameByCedula.set(ced, editedName);
          }
        }
      });

      if (nameByCedula.size === 0) return;

      const applyName = (list?: any[]) => {
        if (!Array.isArray(list)) return;
        list.forEach((item: any) => {
          const ced = this.normalizeCedula(
            item?.cedula || item?.persona?.cedula || "",
          );
          if (ced && nameByCedula.has(ced)) {
            const newName = nameByCedula.get(ced)!;
            item.nombres_apellidos = newName;
            item.nombres = newName;
            item.apellidos = "";
          }
        });
      };

      applyName(this.activeDoc.documentos);
      applyName(this.activeDoc.mergedDocumentos);
    } catch (e) {
      console.error("Error sincronizando nombres editados desde el documento:", e);
    }
  }

  public saveDocumentState(silent: boolean = false): Promise<boolean> {
    if (!this.activeDoc) return Promise.resolve(false);

    // Asegurarnos de que tenemos los datos más recientes SIN destruir el estado actual del canvas
    this.syncFromCanvas();

    const userCed = this.jwtData?.userCedula;
    const numeroCarpeta = this.activeDoc.numero_carpeta || "000000";
    const numeroResolucion =
      this.activeDoc.numc || this.activeDoc.ncontrol || "";

    console.log(this.jwtData);

    const now = new Date();
    const editRecord = {
      usuario: userCed,
      fecha: now.toLocaleString("es-VE"),
      nombre: this.jwtData?.userName || "Usuario",
      login: this.jwtData?.userLogin || "",
    };

    if (!this.activeDoc.ediciones) {
      this.activeDoc.ediciones = [];
    }
    this.activeDoc.ediciones.push(editRecord);

    // Objeto task (lst) con todos los elementos de la resolución
    const lst = {
      fecha_resolucion: this.activeDoc.fecha_resolucion,
      numero_carpeta: numeroCarpeta,
      numero_resolucion: numeroResolucion,
      basamento_legal:
        this.activeDoc.basamentoLegal || this.defaultBasamentoLegal,
      resuelve:
        this.activeDoc.action || this.activeDoc.resuelve || "RESUELVE",
      unico_parrafo:
        this.activeDoc._headerHtml || this.generateHeaderHtml(true),
      lista_casos: this.activeDoc["_pageCasesHtml_0"] || "",
      documentos_originales: this.activeDoc.documentos || [],
      styles: this.activeDoc.styles || null,
      ediciones: this.activeDoc.ediciones,
      comentarios: this.activeDoc.comentarios || [],
      ajustes_promocion: (this.activeDoc as any).ajustesPromocion || [],
      historial_modificaciones:
        (this.activeDoc as any).historialModificaciones || [],
      orden_merito_guardado: this.isAscensoDoc,
    };

    let obj = {
      usuario: this.jwtData?.userId,
      numero_carpeta: numeroCarpeta,
      numero_resolucion: numeroResolucion,
      task: lst,
      fecha: new Date(),
    };

    let cl = {
      coleccion: "estatus_resolucion",
      numero_carpeta: `${numeroCarpeta}`,
      numero_resolucion: `${numeroResolucion}`,
      driver: environment.driver.PRINCIPAL,
      objeto: obj,
      donde: '{\"numero_carpeta\":\"' + numeroCarpeta + '\"}',
      upsert: true,
    };

    return new Promise((resolve) => {
      this.apiService.ExecColeccion(cl).subscribe(
        (res: any) => {
          console.log("Estado de resolución guardado con éxito", res);
          this.hasSavedState = true;
          if (this.isAscensoDoc) {
            this.hasSavedMeritOrder = true;
          }
          this.hasUnsavedMeritOrder = false;

          // Re-analizar el documento por si hubo ediciones manuales en el texto
          this.analyzeDocument(this.activeDoc);

          if (!silent) {
            Swal.fire({
              title: "¡Guardado!",
              text: "El estado del documento se ha guardado exitosamente.",
              icon: "success",
              confirmButtonColor: "#2dce89",
              confirmButtonText: "Aceptar",
            });
          }
          resolve(true);
        },
        (err: any) => {
          console.error("Error al guardar estado de resolución", err);
          if (!silent) {
            Swal.fire({
              title: "Error",
              text: "Ocurrió un error al intentar guardar el estado del documento.",
              icon: "error",
              confirmButtonColor: "#f5365c",
              confirmButtonText: "Aceptar",
            });
          }
          resolve(false);
        },
      );
    });
  }

  public onResolutionChange(value: string) {
    this.updateActiveDoc("numc", value);
    this.updateActiveDoc("ncontrol", value);
    this.updateCanvasData();
  }

  public updateActiveDoc(field: string, value: string) {
    if (this.activeDoc) {
      if (field === "fecha_resolucion" && value) {
        this.activeDoc[field] = value.toString().replace(/\s+/g, "");
      } else if (field === "action") {
        this.activeDoc["action"] = value;
        this.activeDoc["resuelve"] = value;
      } else {
        this.activeDoc[field] = value;
      }
    }
  }

  public onCanvasDateChange(dateStr: string) {
    if (!this.activeDoc) return;
    try {
      const cleanStr = dateStr
        .replace(/de/gi, "")
        .replace(/del/gi, "")
        .replace(/,/g, "")
        .replace(/\s+/g, " ")
        .trim();
      const parts = cleanStr.split(" ");
      if (parts.length >= 3) {
        const day = parts[0].padStart(2, "0");
        const monthStr = parts[1].toUpperCase().substring(0, 3);
        const year = parts[2];
        const months = [
          "ENE",
          "FEB",
          "MAR",
          "ABR",
          "MAY",
          "JUN",
          "JUL",
          "AGO",
          "SEP",
          "OCT",
          "NOV",
          "DIC",
        ];
        const monthIdx = months.findIndex((m) => monthStr.startsWith(m)) + 1;
        if (monthIdx > 0 && year.length === 4) {
          this.activeDoc.fecha_resolucion = `${year}-${String(monthIdx).padStart(2, "0")}-${day}`;
          this.updateCanvasData();
          return;
        }
      }
    } catch (e) { }
    this.activeDoc.fecha_resolucion = dateStr
      ? dateStr.toString().replace(/\s+/g, "")
      : dateStr;
    this.updateCanvasData();
  }

  /* ── Navegación ──────────────────────────────────────── */

  nextDocument(): void {
    if (this.isLast || this.actionExecuting) {
      return;
    }
    this.swipeDir = "right";
    setTimeout(() => {
      this.currentIndex++;
      this.cleanState();
      this.swipeDir = "";
      const doc = this.activeDoc;
      if (doc) {
        this.navigate.emit({ doc, index: this.currentIndex });
      }
      this.loadCurrentPdf();
    }, 300);
  }

  prevDocument(): void {
    if (this.isFirst || this.actionExecuting) {
      return;
    }
    this.swipeDir = "left";
    setTimeout(() => {
      this.currentIndex--;
      this.cleanState();
      this.swipeDir = "";
      const doc = this.activeDoc;
      if (doc) {
        this.navigate.emit({ doc, index: this.currentIndex });
      }
      this.loadCurrentPdf();
    }, 300);
  }

  onClose(): void {
    this.close.emit();
  }

  /** Abre el PDF actual en una nueva pestaña (útil para Safari/iOS) */
  openPdfInNewTab(): void {
    if (!this.rawPdfUrl) {
      return;
    }
    console.log(
      "[TinderPdfViewer] openPdfInNewTab",
      this.rawPdfUrl.substring(0, 80),
    );
    const win = window.open(this.rawPdfUrl, "_blank");
    if (!win || win.closed || typeof win.closed === "undefined") {
      // Popup bloqueado: intentar con location.href
      const a = document.createElement("a");
      a.href = this.rawPdfUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }

  /* ── Acciones ────────────────────────────────────────── */

  async onApprove(): Promise<void> {
    if (this.actionExecuting || !this.activeDoc) {
      return;
    }
    this.actionExecuting = true;
    this.executingType = "approve";

    try {
      // 1. Comportarse como "Guardar PDF": Generar, subir y firmar
      await this.printCanvas();

      // 2. Pasar al siguiente paso: FIRMADO POR MINISTRO 7766
      await this.actualizarEstatusFirma("7766");

      // 3. Emitir el ruteo para avanzar el visor al siguiente documento
      this.approvedAndSigned.emit({
        doc: this.activeDoc,
        observations: this.observations.trim(),
        index: this.currentIndex,
      });
    } catch (e) {
      console.error("[TinderPdfViewer] Error en onApprove:", e);
    } finally {
      this.actionExecuting = false;
    }
  }

  onReject(): void {
    console.log("estece quieto");
    if (this.actionExecuting || !this.activeDoc) {
      return;
    }

    const isFirstReject = this.profile === "Revision"; // Primer rechazo hacia Edición
    const hasComments =
      this.activeDoc.comentarios && this.activeDoc.comentarios.length > 0;
    const prefilledObservation =
      this.observations.trim() !== ""
        ? this.observations.trim()
        : isFirstReject && hasComments
          ? "DOCUMENTO CON COMENTARIOS/OBSERVACIONES EN EL TEXTO"
          : "";

    Swal.fire({
      title: "¿Rechazar Documento?",
      text: "Por favor confirme el rechazo y verifique el motivo:",
      input: "textarea",
      inputValue: prefilledObservation,
      inputPlaceholder:
        "Escriba las observaciones o motivos del rechazo aquí...",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#e07a8e",
      cancelButtonColor: "#8898aa",
      confirmButtonText: "Sí, rechazar",
      cancelButtonText: "Cancelar",
      inputValidator: (value) => {
        if (!value || value.trim() === "") {
          if (isFirstReject && hasComments) {
            return null; // Permitido si es Revisión y hay comentarios
          }
          return "Debe ingresar una observación que justifique el rechazo.";
        }
        return null;
      },
    }).then(async (result) => {
      if (!result.isConfirmed) return;

      this.observations = result.value
        ? result.value.trim().toUpperCase()
        : "DOCUMENTO CON COMENTARIOS EN EL TEXTO";

      this.actionExecuting = true;
      this.executingType = "reject";
      this.syncFromCanvas();
      // aqui debemos implementar el metodo de rechazo para mover y actualizar el estatus
      // hacer un regitro de rechazo a:
      // console.log("----------");
      // console.log(this.activeDoc);
      let rechazoTTL = {
        funcion: "rechazos_resolucion",
      };
      let obj = {
        usuario: this.jwtData?.userId,
        numero_carpeta: this.activeDoc.numero_carpeta,
        ncontrol_documento: this.activeDoc.ncontrol_documento,
        cedula: this.activeDoc.cedula,
        fecha_resolucion: this.activeDoc.fecha_resolucion,
        responsable: this.jwtData.userName,
        observacion: this.observations.trim(),
        fecha: new Date(),
      };

      let cl = {
        coleccion: "rechazos_resolucion",
        numero_carpeta: `${this.activeDoc.numero_carpeta}`,
        numero_resolucion: `${this.activeDoc.numc}`,
        driver: environment.driver.PRINCIPAL,
        objeto: obj,
        donde: `{"numero_carpeta":"${this.activeDoc.numero_carpeta}"}`,
        upsert: true,
      };
      await this.apiService.ExecColeccion(cl).subscribe(
        (response) => {
          console.log("Se registro el rechazo a: " + this.activeDoc.ncontrol);

          let registro_rechazo_db = {
            rusuario: this.jwtData?.userId,
            rnumero_carpeta: this.activeDoc.numero_carpeta,
            rresponsable: this.jwtData.userName,
            robservaciones: this.observations.trim(),
            restatus: 0,
          };

          let RegistrarAPI = {} as IAPICore;
          RegistrarAPI = {
            funcion: environment.funcion.INSERTAR_RECHAZOS_RESOLUCIONES,
            valores: JSON.stringify(registro_rechazo_db),
          };
          console.log(RegistrarAPI);
          this.apiService.Ejecutar(RegistrarAPI).subscribe(
            (response) => {
              console.log(
                "Se registro el rechazo a: " + this.activeDoc.ncontrol,
              );
            },
            (error) => {
              console.error(error);
            },
          );
        },
        (error) => {
          console.error(error);
        },
      );

      this.reject.emit({
        doc: this.activeDoc,
        observations: this.observations.trim(),
        index: this.currentIndex,
      });
    });
  }

  private async actualizarEstatusFirma(estatus: string): Promise<void> {
    console.log("Alta seleccion de datos y control");
    if (!this.activeDoc) return;
    const targetDocs =
      this.activeDoc.documentos && this.activeDoc.documentos.length > 0
        ? this.activeDoc.documentos
        : [this.activeDoc];

    const numero_carpeta = this.activeDoc.numero_carpeta || "000000";

    for (const doc of targetDocs) {
      const cedulaVal = doc.cedula || doc.persona?.cedula || "";
      if (!cedulaVal) continue;

      const xAPI = {} as IAPICore;
      xAPI.funcion = environment.funcion.ACTUALIZAR_ESTATUS_FIRMA;
      xAPI.parametros = `${estatus},${cedulaVal},${numero_carpeta},${this.activeDoc.numc},${this.activeDoc.fecha_resolucion}`;
      xAPI.valores = null;
      console.log("Imprimiendo documentos en lista");

      console.log(this.activeDoc);

      console.log("FINALIZANDO ");
      try {
        await this.apiService.Ejecutar(xAPI).toPromise();
        console.log(
          `[TinderPdfViewer] Estatus de firma actualizado a ${estatus} para C.I. ${cedulaVal} en carpeta ${numero_carpeta}`,
        );
      } catch (err) {
        console.error(
          `[TinderPdfViewer] Error actualizando estatus para C.I. ${cedulaVal}:`,
          err,
        );
      }
    }
  }

  private validarResolucionYFecha(): boolean {
    if (!this.activeDoc) return false;

    const numRes = (
      this.activeDoc.numc ||
      this.activeDoc.ncontrol ||
      this.activeDoc.numero_resolucion ||
      ""
    )
      .toString()
      .trim();

    const fechaRes = (this.activeDoc.fecha_resolucion || "").toString().trim();

    if (!numRes) {
      Swal.fire({
        title: "Campo Requerido",
        text: "Por favor, ingrese el número de resolución en el lienzo antes de enviar.",
        icon: "warning",
        confirmButtonColor: "#fb6340",
      });
      return false;
    }

    if (!fechaRes) {
      Swal.fire({
        title: "Campo Requerido",
        text: "Por favor, ingrese la fecha de resolución en el lienzo antes de enviar.",
        icon: "warning",
        confirmButtonColor: "#fb6340",
      });
      return false;
    }

    return true;
  }

  async onSendToReview(): Promise<void> {
    if (this.actionExecuting || !this.activeDoc) return;
    if (!this.validarResolucionYFecha()) return;

    const result = await Swal.fire({
      title: "¿Está seguro?",
      text: `¿Está seguro de enviar este caso a Revisión (Resolución)?`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, enviar",
      cancelButtonText: "No",
      confirmButtonColor: "#11cdef",
      cancelButtonColor: "#8898aa",
    });

    if (!result.isConfirmed) return;

    this.actionExecuting = true;
    this.executingType = "sendToReview";
    if (this.hasUnsavedMeritOrder && this.canOrderMerit) {
      await this.saveDocumentState(true);
    }
    await this.actualizarEstatusFirma("990");
    this.sendToReview.emit({
      doc: this.activeDoc,
      observations: this.observations.trim(),
      index: this.currentIndex,
    });
  }

  async onSendToBoss(): Promise<void> {
    if (this.actionExecuting || !this.activeDoc) return;
    if (!this.validarResolucionYFecha()) return;

    const result = await Swal.fire({
      title: "¿Está seguro?",
      text: `¿Está seguro de enviar este caso a Revisión (Jefe)?`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, enviar",
      cancelButtonText: "No",
      confirmButtonColor: "#172b4d",
      cancelButtonColor: "#8898aa",
    });

    if (!result.isConfirmed) return;

    this.actionExecuting = true;
    this.executingType = "sendToBoss";
    if (this.hasUnsavedMeritOrder && this.canOrderMerit) {
      await this.saveDocumentState(true);
    }
    await this.actualizarEstatusFirma("991");
    this.sendToBoss.emit({
      doc: this.activeDoc,
      observations: this.observations.trim(),
      index: this.currentIndex,
    });
  }

  async onSendToSecretariat(): Promise<void> {
    if (this.actionExecuting || !this.activeDoc) return;
    if (!this.validarResolucionYFecha()) return;

    const result = await Swal.fire({
      title: "¿Está seguro?",
      text: `¿Está seguro de enviar este caso a Revisión (Secretaría)?`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, enviar",
      cancelButtonText: "No",
      confirmButtonColor: "#fb6340",
      cancelButtonColor: "#8898aa",
    });

    if (!result.isConfirmed) return;

    this.actionExecuting = true;
    this.executingType = "sendToSecretariat";
    if (this.hasUnsavedMeritOrder && this.canOrderMerit) {
      await this.saveDocumentState(true);
    }
    await this.actualizarEstatusFirma("930");
    this.sendToSecretariat.emit({
      doc: this.activeDoc,
      observations: this.observations.trim(),
      index: this.currentIndex,
    });
  }

  async onSendToDirection(): Promise<void> {
    if (this.actionExecuting || !this.activeDoc) return;
    if (!this.validarResolucionYFecha()) return;

    const result = await Swal.fire({
      title: "¿Está seguro?",
      text: `¿Está seguro de enviar este caso a Revisión (Dirección)?`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, enviar",
      cancelButtonText: "No",
      confirmButtonColor: "#8965e0",
      cancelButtonColor: "#8898aa",
    });

    if (!result.isConfirmed) return;

    this.actionExecuting = true;
    this.executingType = "sendToDirection";
    if (this.hasUnsavedMeritOrder && this.canOrderMerit) {
      await this.saveDocumentState(true);
    }
    await this.actualizarEstatusFirma("340");
    this.sendToDirection.emit({
      doc: this.activeDoc,
      observations: this.observations.trim(),
      index: this.currentIndex,
    });
  }

  async onSendToMinister(): Promise<void> {
    if (this.actionExecuting || !this.activeDoc) return;
    if (!this.validarResolucionYFecha()) return;

    const result = await Swal.fire({
      title: "¿Está seguro?",
      text: `¿Está seguro de enviar este caso al Aprobador (Ministro)?`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, enviar",
      cancelButtonText: "No",
      confirmButtonColor: "#f5365c",
      cancelButtonColor: "#8898aa",
    });

    if (!result.isConfirmed) return;

    this.actionExecuting = true;
    this.executingType = "sendToMinister";
    if (this.hasUnsavedMeritOrder && this.canOrderMerit) {
      await this.saveDocumentState(true);
    }
    await this.actualizarEstatusFirma("880");
    this.sendToMinister.emit({
      doc: this.activeDoc,
      observations: this.observations.trim(),
      index: this.currentIndex,
    });
  }

  /** El padre llama esto cuando la acción termina (éxito o error) */
  resetAction(): void {
    this.actionExecuting = false;
    this.executingType = "";
    this.cdr.detectChanges();
  }

  /** El padre llama esto para forzar recarga del PDF tras acción */
  reloadAfterAction(): void {
    this.resetAction();
    this.loadCurrentPdf();
  }

  /** El padre llama esto cuando se eliminaron documentos y necesita ajustar el índice */
  adjustIndexAfterRemoval(): void {
    if (this.currentIndex >= this.documents.length) {
      this.currentIndex = Math.max(0, this.documents.length - 1);
    }
    if (this.documents.length === 0) {
      this.onClose();
      return;
    }
    this.loadCurrentPdf();
  }

  /* ── Touch ───────────────────────────────────────────── */

  onTouchStart(e: TouchEvent): void {
    this.touchX = e.touches[0].clientX;
    this.touchY = e.touches[0].clientY;
  }

  onTouchEnd(e: TouchEvent): void {
    if (this.actionExecuting) {
      return;
    }
    const dx = e.changedTouches[0].clientX - this.touchX;
    const dy = e.changedTouches[0].clientY - this.touchY;
    if (Math.abs(dx) > 120 && Math.abs(dy) < 100) {
      dx > 0 ? this.onApprove() : this.onReject();
    }
  }

  /* ── Keyboard ────────────────────────────────────────── */

  onKeyDown(event: KeyboardEvent): void {
    if (this.actionExecuting) {
      return;
    }
    const tag = (event.target as HTMLElement)?.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT") {
      return;
    }

    switch (event.key) {
      case "Escape":
        this.onClose();
        event.preventDefault();
        break;
    }
  }

  /* ── Carga de PDF (Safari-safe) ──────────────────────── */

  /**
   * Carga un PDF desde una URL externa.
   * Estrategia cross-browser:
   *  - Safari/iOS: fetch con auth → blob URL → <embed>; si falla, data URL → <embed>;
   *    si aún falla, ofrece abrir en nueva pestaña.
   *  - Chrome/Firefox/Edge: fetch con auth → blob URL → <object>, fallback a data URL.
   */
  loadPdfFromUrl(url: string): void {
    // console.log(
    //   "[TinderPdfViewer] loadPdfFromUrl",
    //   url,
    //   "isSafari=",
    //   this.isSafari,
    // );
    this.loadingPdf = true;
    this.pdfError = false;
    this.pdfErrorMsg = "";
    this.objectFailed = false;
    this.rawPdfUrl = url;
    this.revokeAll();

    const token = sessionStorage.getItem("token") || "";
    const headers: Record<string, string> = {};
    if (token) {
      headers["Authorization"] = "Bearer " + token;
    }

    fetch(url, { headers })
      .then((res) => {
        const ct = res.headers.get("content-type") || "unknown";
        // console.log(
        //   "[TinderPdfViewer] fetch status",
        //   res.status,
        //   "content-type",
        //   ct,
        // );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        return res.blob();
      })
      .then((blob) => {
        console.log(
          "[TinderPdfViewer] blob size",
          blob.size,
          "type",
          blob.type,
        );
        if (blob.size === 0) {
          throw new Error("PDF vacío (0 bytes)");
        }

        if (!blob.type || blob.type === "application/octet-stream") {
          // Forzar tipo PDF
          blob = new Blob([blob], { type: "application/pdf" });
        }

        if (this.isSafari) {
          // Safari/iOS: data URL (base64) es el método más confiable.
          // Blob URLs en <embed>/<iframe> a menudo muestran PDF en blanco en Safari.
          console.log("[TinderPdfViewer] Safari → data URL directo");
          this.fallbackDataUrl(blob);
          return;
        }

        // Desktop/Android: blob URL primero
        const blobUrl = URL.createObjectURL(blob);
        this.blobs.push(blobUrl);
        this.rawPdfUrl = blobUrl;
        this.pdfSrc = this.sanitizer.bypassSecurityTrustResourceUrl(blobUrl);

        this.timer = setTimeout(() => {
          if (this.loadingPdf && !this.pdfError) {
            console.log("[TinderPdfViewer] blob timeout, fallback a data URL");
            this.fallbackDataUrl(blob);
          }
        }, 5000);

        this.cdr.detectChanges();
      })
      .catch((err) => {
        console.error("[TinderPdfViewer] PDF fetch error:", err);
        this.pdfError = true;
        this.pdfErrorMsg = err.message || "Error cargando PDF";
        this.loadingPdf = false;
        this.pdfLoadError.emit(this.pdfErrorMsg);
        this.cdr.detectChanges();
      });
  }

  /** Fallback: blob → data URL (funciona en Safari y todos los navegadores) */
  private fallbackDataUrl(blob: Blob): void {
    console.log("[TinderPdfViewer] fallbackDataUrl, blob size", blob.size);
    const reader = new FileReader();
    reader.onloadend = () => {
      if (reader.result) {
        const dataUrl = reader.result as string;
        this.rawPdfUrl = dataUrl;
        this.pdfSrc = this.sanitizer.bypassSecurityTrustResourceUrl(dataUrl);
        console.log("[TinderPdfViewer] data URL length", dataUrl.length);

        if (this.isSafari) {
          // En Safari, el data URL en <embed> a veces no dispara load.
          // Ocultamos el spinner para permitir que el visor nativo trabaje.
          setTimeout(() => {
            if (this.loadingPdf) {
              this.loadingPdf = false;
              this.cdr.detectChanges();
            }
          }, 1200);
        } else {
          this.loadingPdf = false;
        }
        this.cdr.detectChanges();
      }
    };
    reader.onerror = () => {
      console.error("[TinderPdfViewer] FileReader error");
      this.loadingPdf = false;
      this.objectFailed = true;
      this.cdr.detectChanges();
    };
    reader.readAsDataURL(blob);
  }

  /** <object> disparó load correctamente */
  onObjectLoad(): void {
    console.log("[TinderPdfViewer] onObjectLoad");
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.loadingPdf = false;
    this.cdr.detectChanges();
  }

  /** <object> falló al renderizar */
  onObjectError(): void {
    console.log("[TinderPdfViewer] onObjectError");
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.objectFailed = true;
    this.loadingPdf = false;
    this.cdr.detectChanges();
  }

  /* ── Helpers internos ────────────────────────────────── */

  public ObtenerResuelto(
    numero_carpeta: string,
    numero_resolucion: string,
  ): Promise<any> {
    return new Promise((resolve) => {
      const cleanNumeroResolucion = numero_resolucion
        ? numero_resolucion.replace(/[\r\n\t]+/g, "").trim()
        : "";
      const cleanNumeroCarpeta = numero_carpeta
        ? numero_carpeta.replace(/[\r\n\t]+/g, "").trim()
        : "";
      const xAPI = {} as IAPICore;
      xAPI.funcion = environment.funcion.OBTENER_RESUELTO;
      xAPI.parametros = `${cleanNumeroCarpeta}`;
      this.apiService.Ejecutar(xAPI).subscribe(
        (data: any) => {
          resolve(data && data.length > 0 ? data[0] : null);
        },
        (err: any) => {
          console.error("Error al obtener resuelto desde PostgreSQL:", err);
          resolve(null);
        },
      );
    });
  }

  private loadSavedState(): Promise<void> {
    return new Promise(async (resolve) => {
      const doc = this.activeDoc;
      if (!doc) {
        resolve();
        return;
      }

      this.hasSavedState = false;
      this.hasSavedMeritOrder = false;
      this.hasUnsavedMeritOrder = false;
      const idUser =
        this.jwtData?.userId || sessionStorage.getItem("id") || "Desconocido";
      const numero_carpeta = doc.numero_carpeta || "000000";
      const resolucion = doc.ncontrol || doc.numc || "";

      let hasSavedMeritOrder = false;

      const pgTemplate = await this.ObtenerResuelto(numero_carpeta, resolucion);
      if (pgTemplate) {
        this.hasSavedState = true;
        console.log(
          "[TinderPdfViewer] pgTemplate de PostgreSQL recuperado:",
          pgTemplate,
        );

        // Cargar basamento legal, unico parrafo y lista de casos desde pgTemplate.task si existe
        if (pgTemplate.task) {
          if (
            pgTemplate.task.basamento_legal !== undefined &&
            pgTemplate.task.basamento_legal !== null &&
            String(pgTemplate.task.basamento_legal).trim().length > 0
          ) {
            doc.basamentoLegal = pgTemplate.task.basamento_legal;
          }
          if (
            pgTemplate.task.unico_parrafo !== undefined &&
            pgTemplate.task.unico_parrafo !== null
          ) {
            const savedHeader = String(pgTemplate.task.unico_parrafo);
            const hasEmptyAscensoPlaceholders =
              this.isAscensoDoc &&
              /Grado de\s+en la categor[ií]a/i.test(savedHeader);
            if (!hasEmptyAscensoPlaceholders) {
              doc._headerHtml = savedHeader;
            }
          }
          if (
            pgTemplate.task.resuelve !== undefined &&
            pgTemplate.task.resuelve !== null
          ) {
            doc.action = pgTemplate.task.resuelve;
            doc.resuelve = pgTemplate.task.resuelve;
          }
          if (
            pgTemplate.task.lista_casos !== undefined &&
            pgTemplate.task.lista_casos !== null
          ) {
            doc["_pageCasesHtml_0"] = pgTemplate.task.lista_casos;
          }
          if (pgTemplate.task.styles) {
            doc.styles = pgTemplate.task.styles;
          }
          if (pgTemplate.task.ediciones) {
            doc.ediciones = pgTemplate.task.ediciones;
          }
          if (pgTemplate.task.comentarios) {
            doc.comentarios = pgTemplate.task.comentarios;
          }
          if (Array.isArray(pgTemplate.task.ajustes_promocion)) {
            (doc as any).ajustesPromocion = pgTemplate.task.ajustes_promocion;
          }
          if (Array.isArray(pgTemplate.task.historial_modificaciones)) {
            (doc as any).historialModificaciones =
              pgTemplate.task.historial_modificaciones;
          }
          if (pgTemplate.task.orden_merito_guardado === true) {
            this.hasSavedMeritOrder = true;
          }
          // Restaurar profesionales agregados manualmente que fueron guardados en documentos_originales
          if (
            Array.isArray(pgTemplate.task.documentos_originales) &&
            Array.isArray(doc.documentos)
          ) {
            const existingCedulas = new Set<string>(
              doc.documentos
                .map((d: any) =>
                  this.normalizeCedula(d.cedula || d.persona?.cedula || ""),
                )
                .filter((c: string) => c.length > 0),
            );
            pgTemplate.task.documentos_originales.forEach((orig: any) => {
              const ced = this.normalizeCedula(
                orig?.cedula || orig?.persona?.cedula || "",
              );
              if (ced && !existingCedulas.has(ced) && orig?.agregadoManualmente) {
                doc.documentos.push({ ...orig });
                existingCedulas.add(ced);
              }
            });
          }

          // Restaurar orden de mérito, fijados, no recomendados y nombres editados si fueron guardados
          if (
            this.isAscensoDoc &&
            Array.isArray(pgTemplate.task.documentos_originales) &&
            Array.isArray(doc.documentos) &&
            doc.documentos.length > 1
          ) {
            const savedMap = new Map<string, any>();
            pgTemplate.task.documentos_originales.forEach(
              (orig: any, idx: number) => {
                const ced = this.normalizeCedula(
                  orig.cedula || orig.persona?.cedula || "",
                );
                if (!ced) return;
                const ord =
                  orig.orden != null && Number(orig.orden) > 0
                    ? Number(orig.orden)
                    : idx + 1;
                savedMap.set(ced, {
                  orden: ord,
                  fijado: !!orig.fijado,
                  estadoSincronizacion: orig.estadoSincronizacion,
                  _ordenPrevio: orig._ordenPrevio,
                  nombres_apellidos: orig.nombres_apellidos,
                  nombres: orig.nombres,
                  apellidos: orig.apellidos,
                  promocion: orig.promocion,
                  fecha_ingreso: orig.fecha_ingreso,
                  anio_promocion: orig.anio_promocion,
                });
              },
            );
            if (savedMap.size > 0) {
              hasSavedMeritOrder = true;
              this.hasSavedMeritOrder = true;
              doc.documentos.forEach((d: any) => {
                const ced = this.normalizeCedula(
                  d.cedula || d.persona?.cedula || "",
                );
                if (ced && savedMap.has(ced)) {
                  const saved = savedMap.get(ced);
                  d.orden = saved.orden;
                  if (saved.fijado) {
                    d.fijado = true;
                  }
                  if (saved.estadoSincronizacion) {
                    d.estadoSincronizacion = saved.estadoSincronizacion;
                  }
                  if (saved._ordenPrevio !== undefined) {
                    d._ordenPrevio = saved._ordenPrevio;
                  }
                  if (saved.nombres_apellidos) {
                    d.nombres_apellidos = saved.nombres_apellidos;
                  }
                  if (saved.nombres) {
                    d.nombres = saved.nombres;
                  }
                  if (saved.apellidos !== undefined) {
                    d.apellidos = saved.apellidos;
                  }
                  if (saved.promocion && !this.getPromocionYear(d)) {
                    d.promocion = saved.promocion;
                  }
                  if (saved.fecha_ingreso && !d.fecha_ingreso) {
                    d.fecha_ingreso = saved.fecha_ingreso;
                  }
                  if (saved.anio_promocion && !d.anio_promocion) {
                    d.anio_promocion = saved.anio_promocion;
                  }
                }
              });
              doc.documentos.sort((a: any, b: any) => {
                const aElim = a.estadoSincronizacion === "eliminado" ? 1 : 0;
                const bElim = b.estadoSincronizacion === "eliminado" ? 1 : 0;
                if (aElim !== bElim) return aElim - bElim;
                const oa =
                  a.orden != null && Number(a.orden) > 0
                    ? Number(a.orden)
                    : Number.MAX_SAFE_INTEGER;
                const ob =
                  b.orden != null && Number(b.orden) > 0
                    ? Number(b.orden)
                    : Number.MAX_SAFE_INTEGER;
                return oa - ob;
              });
            }
          }
        }

        // Asociar número de resolución de PG si existe
        const resNum = pgTemplate.task.numero_resolucion;
        if (resNum) {
          doc.numc = resNum;
          doc.ncontrol = resNum;
          doc.numero_resolucion = resNum;
        }

        // Asociar fecha de resolución de PG si existe
        const resFecha = pgTemplate.task.fecha_resolucion;
        if (resFecha) {
          doc.fecha_resolucion = resFecha.toString().replace(/\s+/g, "");
        }
      }

      // Ordenar por defecto por año de promoción (más alta → más baja) SOLO si aún no existe
      // un orden de mérito guardado en base de datos.
      if (
        !hasSavedMeritOrder &&
        this.isAscensoDoc &&
        Array.isArray(doc.documentos) &&
        doc.documentos.length > 1
      ) {
        const beforeOrder = doc.documentos
          .map((d: any) => this.normalizeCedula(d.cedula || d.persona?.cedula || ""))
          .join(",");

        // Si existen ajustes manuales aprobados (excepciones de promoción),
        // se respeta el orden guardado; si no, se agrupa por promoción (más alta → más baja).
        const hasOverrides =
          Array.isArray((doc as any).ajustesPromocion) &&
          (doc as any).ajustesPromocion.length > 0;
        doc.documentos.sort((a: any, b: any) => {
          if (!hasOverrides) {
            const yearA = this.getPromocionYear(a);
            const yearB = this.getPromocionYear(b);
            // Promoción desconocida al final del listado
            const ya = yearA === null ? -Infinity : yearA;
            const yb = yearB === null ? -Infinity : yearB;
            if (ya !== yb) {
              return yb > ya ? 1 : -1;
            }
          }
          const oa =
            a.orden != null && Number(a.orden) > 0
              ? Number(a.orden)
              : Number.MAX_SAFE_INTEGER;
          const ob =
            b.orden != null && Number(b.orden) > 0
              ? Number(b.orden)
              : Number.MAX_SAFE_INTEGER;
          return oa - ob;
        });

        doc.documentos.forEach((d: any, idx: number) => {
          d.orden = idx + 1;
        });

        const afterOrder = doc.documentos
          .map((d: any) => this.normalizeCedula(d.cedula || d.persona?.cedula || ""))
          .join(",");

        if (
          beforeOrder !== afterOrder &&
          doc["_pageCasesHtml_0"] &&
          doc["_pageCasesHtml_0"].includes("<table")
        ) {
          doc["_pageCasesHtml_0"] = this.reorderCasesHtmlByMerit(
            doc["_pageCasesHtml_0"],
            doc.documentos,
          );
        }
      }

      // Asegurar valores por defecto inicializados para evitar conflictos y campos en blanco
      if (!doc.numc) {
        doc.numc = doc.ncontrol || doc.numero_carpeta || "000000";
      }
      if (!doc.ncontrol) {
        doc.ncontrol = doc.numc;
      }
      if (!doc.fecha_resolucion) {
        let defDate = "";
        if (doc.fecha) {
          const d = new Date(doc.fecha);
          if (!isNaN(d.getTime())) {
            defDate = d.toISOString().substring(0, 10);
          }
        }
        if (!defDate) {
          defDate = new Date().toISOString().substring(0, 10);
        }
        doc.fecha_resolucion = defDate;
      }

      resolve();
    });
  }

  private async loadCurrentPdf(): Promise<void> {
    const doc = this.activeDoc;
    if (!doc) return;

    this.caseSearchQuery = "";
    this.selectedHistoryPerfil = "";
    this.showAddProfPanel = false;
    this.newProfCedula = "";
    this.newProfPreview = null;
    this.newProfError = "";
    this.loadPhotosForCases(true);

    this.loadingPdf = true;
    this.pdfError = false;
    this.pdfErrorMsg = "";
    this.objectFailed = false;
    this.revokeAll();
    this.cdr.detectChanges();

    // Intentar recuperar el estado de base de datos antes de pintar
    await this.loadSavedState();

    // Iniciar análisis de documento
    this.analyzeDocument(doc);

    // Sincronizar promociones faltantes ("Prom. Desconocida") desde Datos Básicos
    if (this.isAscensoDoc) {
      this.syncMissingPromocionesFromDatosBasicos(true);
    }

    this.updateCanvasData();
    this.cdr.detectChanges();

    if (!doc) {
      this.loadingPdf = false;
      this.cdr.detectChanges();
      return;
    }

    if (this.pdfUrlResolver) {
      try {
        const url = this.pdfUrlResolver(doc);
        if (url) {
          this.loadPdfFromUrl(url);
        } else {
          this.pdfError = true;
          this.pdfErrorMsg = "Sin archivo PDF asociado";
          this.loadingPdf = false;
          this.cdr.detectChanges();
        }
      } catch (err: any) {
        this.pdfError = true;
        this.pdfErrorMsg = err.message || "Error resolviendo URL del PDF";
        this.loadingPdf = false;
        this.cdr.detectChanges();
      }
    } else {
      // Sin resolver: mostrar placeholder
      this.loadingPdf = false;
      this.pdfError = true;
      this.pdfErrorMsg = "No se proporcionó resolvedor de URLs";
      this.cdr.detectChanges();
    }
  }

  private cleanState(): void {
    this.observations = "";
    this.pdfError = false;
    this.pdfErrorMsg = "";
    this.objectFailed = false;
  }

  private revokeAll(): void {
    this.blobs.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch (_) { }
    });
    this.blobs = [];
  }

  trackByIndex(i: number): number {
    return i;
  }

  //001260

  async crearSemillero(): Promise<void> {
    const xAPI = {} as IAPICore;
    xAPI.funcion = environment.funcion.OBTENER_NUMERO_RESUELTO;
    xAPI.parametros = ``;
    try {
      const data: any = await this.apiService.Ejecutar(xAPI).toPromise();
      if (data && data.Cuerpo && data.Cuerpo.length) {
        const numeroActual = parseInt(data.Cuerpo[0].numero, 10) || 0;
        const nuevoNumero = numeroActual + 1;
        const cleanNumero = nuevoNumero.toString().padStart(6, "0");
        this.nuevo_numero_resuelto = cleanNumero;

        const today = new Date();
        const day = String(today.getDate()).padStart(2, "0");
        const months = [
          "ENE",
          "FEB",
          "MAR",
          "ABR",
          "MAY",
          "JUN",
          "JUL",
          "AGO",
          "SEP",
          "OCT",
          "NOV",
          "DIC",
        ];
        const month = months[today.getMonth()];
        const year = today.getFullYear();
        const dateStr = `${day} ${month} ${year}`;

        if (this.canvasData && this.canvasData.header) {
          this.canvasData = {
            ...this.canvasData,
            header: {
              ...this.canvasData.header,
              resolutionNum: cleanNumero,
              date: dateStr,
            },
          };
        }
        if (this.activeDoc) {
          this.activeDoc.numc = cleanNumero;
          this.activeDoc.fecha_resolucion = dateStr;
          if (
            this.activeDoc.documentos &&
            this.activeDoc.documentos.length > 0
          ) {
            this.activeDoc.documentos.forEach((d: any) => {
              d.numc = cleanNumero;
              d.fecha_resolucion = dateStr;
            });
          }
        }
        this.cdr.detectChanges();

        await this.grabarResuelto(cleanNumero);
      } else {
        throw new Error("Respuesta inválida del servidor");
      }
    } catch (err) {
      console.error("Error al obtener resuelto:", err);
      Swal.fire({
        title: "Error",
        text: "Ocurrió un error al intentar obtener el número de resolución.",
        icon: "error",
        confirmButtonColor: "#f5365c",
        confirmButtonText: "Aceptar",
      });
      throw err;
    }
  }

  async grabarResuelto(numero: any): Promise<void> {
    let xAPI = {} as IAPICore;
    xAPI.funcion = environment.funcion.INSERTAR_NUMERO_RESUELTO;
    xAPI.parametros = `${numero},RESOLUCION,NUEVO,${this.jwtData?.userId}`;
    try {
      await this.apiService.Ejecutar(xAPI).toPromise();
    } catch (err) {
      console.error("Error al grabar resuelto:", err);
      Swal.fire({
        title: "Error",
        text: "Ocurrió un error al intentar guardar el número de resolución.",
        icon: "error",
        confirmButtonColor: "#f5365c",
        confirmButtonText: "Aceptar",
      });
      throw err;
    }
  }

  /**
   * Recolecta las posiciones exactas de cada LÍNEA de texto subrayado.
   *
   * Estrategia:
   * 1. Caminar solo los NODOS DE TEXTO del DOM.
   * 2. Filtrar si el nodo de texto tiene algún ancestro subrayado (<u>, style underline, etc.).
   * 3. Medir palabra por palabra (\S+) para agrupar en líneas visuales exactas.
   *    Esto evita que el Range del navegador se extienda hacia el margen derecho
   *    al haber un salto de línea en párrafos de más de una línea.
   * 4. Fusionar segmentos adyacentes de la misma línea (por ejemplo palabras contiguas).
   */
  private collectUnderlinePositions(
    canvasElement: HTMLElement,
    pageWidthMm: number,
    pageHeightMm: number,
  ): Array<{ x: number; y: number; width: number }> {
    const rawPositions: Array<{ x: number; y: number; width: number }> = [];
    const canvasRect = canvasElement.getBoundingClientRect();
    const scaleX = pageWidthMm / canvasRect.width;
    const scaleY = pageHeightMm / canvasRect.height;

    // Caminar solo los nodos de texto del DOM
    const walker = document.createTreeWalker(
      canvasElement,
      NodeFilter.SHOW_TEXT,
    );
    let textNode = walker.nextNode() as Text;

    while (textNode) {
      const text = textNode.textContent;

      if (text && text.trim().length > 0) {
        if (this.isTextNodeUnderlined(textNode, canvasElement)) {
          // Extraer cada palabra individual para delimitar exactamente las líneas visibles
          const regex = /\S+/g;
          let match: RegExpExecArray | null;

          interface LineSegment {
            top: number;
            bottom: number;
            left: number;
            right: number;
            height: number;
          }
          const lines: LineSegment[] = [];

          while ((match = regex.exec(text)) !== null) {
            const wordRange = document.createRange();
            wordRange.setStart(textNode, match.index);
            wordRange.setEnd(textNode, match.index + match[0].length);

            const rects = wordRange.getClientRects();
            if (rects.length > 0) {
              const rect = rects[0];
              if (
                rect.width > 0 &&
                rect.height > 0 &&
                rect.bottom >= canvasRect.top &&
                rect.top <= canvasRect.bottom
              ) {
                // Buscar si pertenece a una línea existente en la misma fila vertical
                const existingLine = lines.find(
                  (l) =>
                    Math.abs(l.bottom - rect.bottom) <
                    Math.max(rect.height, l.height) * 0.5,
                );

                if (existingLine) {
                  existingLine.left = Math.min(existingLine.left, rect.left);
                  existingLine.right = Math.max(existingLine.right, rect.right);
                  existingLine.bottom = Math.max(
                    existingLine.bottom,
                    rect.bottom,
                  );
                  existingLine.height = Math.max(
                    existingLine.height,
                    rect.height,
                  );
                } else {
                  lines.push({
                    top: rect.top,
                    bottom: rect.bottom,
                    left: rect.left,
                    right: rect.right,
                    height: rect.height,
                  });
                }
              }
            }
          }

          lines.forEach((line) => {
            const widthPx = line.right - line.left;
            if (widthPx < 2) return;

            // Offset para que la línea quede justo debajo del texto
            const offsetPx = line.height * 0.08;

            const x = (line.left - canvasRect.left) * scaleX;
            const y = (line.bottom - canvasRect.top + offsetPx) * scaleY;
            const width = widthPx * scaleX;

            rawPositions.push({ x, y, width });
          });
        }
      }

      textNode = walker.nextNode() as Text;
    }

    return this.mergeUnderlinePositions(rawPositions);
  }

  /**
   * Une segmentos adyacentes o superpuestos en la misma línea horizontal
   * para dibujar líneas de subrayado continuas y sin huecos entre palabras.
   */
  private mergeUnderlinePositions(
    positions: Array<{ x: number; y: number; width: number }>,
  ): Array<{ x: number; y: number; width: number }> {
    if (positions.length <= 1) return positions;

    // Ordenar primero por Y (arriba hacia abajo) y luego por X (izquierda a derecha)
    positions.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 0.8) {
        return a.y - b.y;
      }
      return a.x - b.x;
    });

    const merged: Array<{ x: number; y: number; width: number }> = [];
    let current = { ...positions[0] };

    for (let i = 1; i < positions.length; i++) {
      const next = positions[i];
      const sameLine = Math.abs(current.y - next.y) <= 0.8;
      const currentRight = current.x + current.width;
      // Adyacentes o separados como máximo por un espacio en blanco (3.5 mm)
      const isAdjacentOrOverlapping = next.x <= currentRight + 3.5;

      if (sameLine && isAdjacentOrOverlapping) {
        const newRight = Math.max(currentRight, next.x + next.width);
        current.width = newRight - current.x;
        current.y = Math.max(current.y, next.y);
      } else {
        merged.push(current);
        current = { ...next };
      }
    }
    merged.push(current);

    return merged;
  }

  /**
   * Verifica si un nodo de texto debe ser subrayado comprobando sus ancestros.
   */
  private isTextNodeUnderlined(textNode: Text, boundary: HTMLElement): boolean {
    let ancestor = textNode.parentElement;
    while (ancestor && ancestor !== boundary) {
      if (ancestor.tagName.toUpperCase() === "U") return true;
      if (ancestor.classList.contains("underline")) return true;

      const td = ancestor.style.textDecoration || "";
      const tdl = (ancestor.style as any).textDecorationLine || "";

      if (td.includes("none") || tdl.includes("none")) {
        return false;
      }
      if (
        td.includes("underline") ||
        tdl.includes("underline") ||
        ancestor.getAttribute("style")?.includes("underline")
      ) {
        return true;
      }
      ancestor = ancestor.parentElement;
    }
    return false;
  }

  /**
   * Elimina TEMPORALMENTE todos los subrayados y bordes inferiores del canvas
   * para que html2canvas genere la imagen completamente limpia de líneas.
   */
  private stripUnderlines(canvasElement: HTMLElement): Array<{
    el: HTMLElement;
    originalDecoration: string;
    originalLine: string;
    originalBorderBottom: string;
  }> {
    const stripped: Array<{
      el: HTMLElement;
      originalDecoration: string;
      originalLine: string;
      originalBorderBottom: string;
    }> = [];

    const allEls = canvasElement.querySelectorAll("*");
    allEls.forEach((el: Element) => {
      const htmlEl = el as HTMLElement;
      const isU = htmlEl.tagName.toUpperCase() === "U";
      const isUnderlineClass = htmlEl.classList.contains("underline");
      const styleDec = htmlEl.style.textDecoration || "";
      const styleLine = (htmlEl.style as any).textDecorationLine || "";
      const styleBB = htmlEl.style.borderBottom || "";
      const attrStyle = htmlEl.getAttribute("style") || "";

      const hasUnderline =
        isU ||
        isUnderlineClass ||
        styleDec.includes("underline") ||
        styleLine.includes("underline") ||
        styleBB.includes("solid") ||
        attrStyle.includes("underline");

      if (hasUnderline) {
        stripped.push({
          el: htmlEl,
          originalDecoration: htmlEl.style.textDecoration,
          originalLine: (htmlEl.style as any).textDecorationLine || "",
          originalBorderBottom: htmlEl.style.borderBottom,
        });

        htmlEl.style.setProperty("text-decoration", "none", "important");
        htmlEl.style.setProperty("text-decoration-line", "none", "important");
        htmlEl.style.setProperty("border-bottom", "none", "important");
      }
    });

    return stripped;
  }

  /**
   * Restaura los subrayados en el DOM después de que html2canvas ha capturado la imagen.
   */
  private restoreUnderlines(
    stripped: Array<{
      el: HTMLElement;
      originalDecoration: string;
      originalLine: string;
      originalBorderBottom: string;
    }>,
  ): void {
    stripped.forEach(
      ({ el, originalDecoration, originalLine, originalBorderBottom }) => {
        el.style.removeProperty("text-decoration");
        el.style.removeProperty("text-decoration-line");
        el.style.removeProperty("border-bottom");

        if (originalDecoration) {
          el.style.textDecoration = originalDecoration;
        }
        if (originalLine) {
          (el.style as any).textDecorationLine = originalLine;
        }
        if (originalBorderBottom) {
          el.style.borderBottom = originalBorderBottom;
        }
      },
    );
  }

  //Evaluar si existe el campo digital

  private buildFallbackModalDoc(caso: any): any {
    const cleanDate = (val: any): string => {
      if (!val) return "N/A";
      const s = String(val).trim();
      return s.length >= 10 ? s.substring(0, 10) : s || "N/A";
    };

    return {
      ncontrol:
        caso?.digital ||
        caso?.numero_carpeta ||
        caso?.ncontrol ||
        caso?.numc ||
        this.activeDoc?.numero_carpeta ||
        "N/A",
      norigen:
        caso?.cuenta_oficio ||
        caso?.cuenta ||
        caso?.norigen ||
        caso?.numero_resol ||
        "N/A",
      forigen: cleanDate(
        caso?.fecha_entrada || caso?.forigen || caso?.fecha_resolucion,
      ),
      fcreacion: cleanDate(
        caso?.f_modificado || caso?.fcreacion || caso?.created_at,
      ),
      tipo: (
        caso?.des_tipo_resol ||
        caso?.des_tipo_entrada ||
        caso?.tipo ||
        this.activeDoc?.asunto ||
        "RESOLUCIÓN"
      )
        .toString()
        .toUpperCase(),
      remitente: (
        caso?.des_responsable ||
        caso?.responsable ||
        caso?.remitente ||
        "N/A"
      )
        .toString()
        .toUpperCase(),
      unidad: (
        caso?.unidad ||
        caso?.des_carpeta ||
        caso?.dependencia ||
        "N/A"
      )
        .toString()
        .toUpperCase(),
      comando: (caso?.comando || caso?.componente || "N/A")
        .toString()
        .toUpperCase(),
      contenido: (
        caso?.asunto ||
        caso?.contenido ||
        caso?.motivo ||
        this.activeDoc?.asunto ||
        "Sin contenido de oficio registrado para este expediente."
      )
        .toString()
        .toUpperCase(),
      instrucciones: (caso?.observacion || caso?.instrucciones || "")
        .toString()
        .toUpperCase(),
    };
  }

  public obtenerWFD(caso: any) {
    this.selectedCase = caso;
    this.showDetailsModal = true;
    this.loadingDetails = true;
    this.modalDoc = null;
    this.NombreArchivo = "";
    this.NumeroControl = "";
    this.rcuenta = false;
    this.resumencuenta = "";
    this.nCuenta = "";
    this.cdr.detectChanges();

    const numcVal = (caso?.digital || "").toString().trim();
    const invalidDigital =
      !numcVal ||
      numcVal === "0" ||
      numcVal.toUpperCase() === "N/A" ||
      numcVal.toUpperCase() === "S/N";

    // Si el registro no tiene número de control digital asociado, no consultar WKF_CObtenerWFD("")
    // porque devuelve un documento distinto; mostrar los datos propios del expediente seleccionado.
    if (invalidDigital) {
      this.modalDoc = this.buildFallbackModalDoc(caso);
      this.loadingDetails = false;
      this.cdr.detectChanges();
      return;
    }

    const xAPI: IAPICore = {
      funcion: "WKF_CObtenerWFD",
      parametros: numcVal,
      valores: "",
    };

    this.apiService.Ejecutar(xAPI).subscribe(
      (data) => {
        if (this.selectedCase !== caso) return;
        if (data && data.Cuerpo && data.Cuerpo.length > 0) {
          const targetUpper = numcVal.toUpperCase();
          const matched =
            data.Cuerpo.find((item: any) => {
              const itemNumc = (item?.numc || "").toString().trim().toUpperCase();
              return (
                itemNumc === targetUpper ||
                (itemNumc && (itemNumc.includes(targetUpper) || targetUpper.includes(itemNumc)))
              );
            }) || null;

          if (matched && matched.wfd) {
            this.NombreArchivo = matched.anom || "";
            this.NumeroControl = matched.numc || numcVal;
            this.openDetailsModal(caso, matched.wfd);
            return;
          }
        }
        // Si no hubo coincidencia real con el número digital del registro, usar datos del propio expediente
        this.modalDoc = this.buildFallbackModalDoc(caso);
        this.loadingDetails = false;
        this.cdr.detectChanges();
      },
      (error) => {
        console.error(
          "Error al consultar obtenerWFD, usando datos locales del expediente:",
          error,
        );
        if (this.selectedCase !== caso) return;
        this.modalDoc = this.buildFallbackModalDoc(caso);
        this.loadingDetails = false;
        this.cdr.detectChanges();
      },
    );
  }

  public openDetailsModal(caso: any, idwkf: string) {
    this.selectedCase = caso;
    this.showDetailsModal = true;
    this.loadingDetails = true;
    this.modalDoc = null;
    this.rcuenta = false;
    this.resumencuenta = "";
    this.nCuenta = "";

    const xAPI: IAPICore = {
      funcion: "WKF_CDocumentoDetalle",
      parametros: `1,1,${idwkf}`,
      valores: "",
    };

    this.apiService.Ejecutar(xAPI).subscribe(
      (data) => {
        if (this.selectedCase !== caso) return;
        try {
          if (data && data.Cuerpo && data.Cuerpo.length > 0) {
            const e = data.Cuerpo[0];
            this.modalDoc = e;
            this.modalDoc.contenido = (e.contenido || "").toUpperCase();
            this.modalDoc.instrucciones = (e.instrucciones || "").toUpperCase();

            if (e.fcreacion) {
              this.modalDoc.fcreacion = e.fcreacion.substring(0, 10);
            }
            if (e.forigen) {
              this.modalDoc.forigen = e.forigen.substring(0, 10);
            }

            const punto_cuenta = this.modalDoc.subdocumento
              ? JSON.parse(this.modalDoc.subdocumento)
              : [];
            const lstSubDoc = punto_cuenta.map((item: any) => {
              return typeof item === "object" ? item : JSON.parse(item);
            });

            if (lstSubDoc.length > 0) {
              this.resumencuenta = lstSubDoc[0].resumen || "";
              this.nCuenta = lstSubDoc[0].cuenta || "";
              this.rcuenta = true;
            }
          } else {
            this.modalDoc = this.buildFallbackModalDoc(caso);
          }
        } catch (err) {
          console.error("Error al procesar los detalles del documento:", err);
          if (!this.modalDoc) {
            this.modalDoc = this.buildFallbackModalDoc(caso);
          }
        } finally {
          this.loadingDetails = false;
          this.cdr.detectChanges();
        }
      },
      (error) => {
        console.error("Error al consultar detalles del documento:", error);
        if (this.selectedCase !== caso) return;
        this.modalDoc = this.buildFallbackModalDoc(caso);
        this.loadingDetails = false;
        this.cdr.detectChanges();
      },
    );
  }

  public closeDetailsModal() {
    this.showDetailsModal = false;
    this.selectedCase = null;
    this.modalDoc = null;
    this.rcuenta = false;
    this.resumencuenta = "";
    this.nCuenta = "";
    this.cdr.detectChanges();
  }

  public verPdf(caso: any) {
    let url: any;
    const hasDigital = !!(caso?.digital && String(caso.digital).trim() !== "");
    const hasAnom = !!(caso?.anom && String(caso.anom).trim() !== "");

    if (hasDigital && this.NombreArchivo && this.NombreArchivo.trim() !== "") {
      url = this.apiService.Dws(
        btoa("D" + this.NumeroControl) + "/" + this.NombreArchivo,
      );
    } else if (hasAnom) {
      url = this.apiService.Dws(btoa("RE" + caso.cedula) + "/" + caso.anom);
    } else {
      Swal.fire({
        title: "Atención",
        text: "El documento digital PDF no ha sido cargado en el sistema.",
        icon: "warning",
        confirmButtonColor: "#3a86c8",
        confirmButtonText: "Aceptar",
      });
      return;
    }

    window.open(url, "_blank");
  }

  get pendingCommentsCount(): number {
    if (!this.activeDoc || !this.activeDoc.comentarios) return 0;
    return this.activeDoc.comentarios.filter((c) => c.status === "pending")
      .length;
  }

  public resolveComment(id: string) {
    if (!this.activeDoc || !this.activeDoc.comentarios) return;
    const comment = this.activeDoc.comentarios.find((c) => c.id === id);
    if (comment) {
      comment.status = "resolved";
      // Also notify the canvas to remove the yellow highlight if it's currently showing
      if (this.resueltoCanvas) {
        this.resueltoCanvas.removeHighlight(id);
      }
      this.saveDocumentState();
      this.cdr.detectChanges();
    }
  }

  public onCommentAdded() {
    this.syncFromCanvas();
    this.saveDocumentState();
  }

  private loadPhotoForCedula(cedulaRaw: any, docRef?: any): void {
    const cedula = (cedulaRaw || "").toString().replace(/\./g, "").trim();
    if (
      !cedula ||
      this.loadingFotos[cedula] ||
      Object.prototype.hasOwnProperty.call(this.fotosCasos, cedula)
    ) {
      return;
    }

    const expectedDoc = docRef || this.activeDoc;
    this.loadingFotos[cedula] = true;
    const payload = {
      ruta: "img/temp/" + cedula + "/",
      archivo: "foto.jpg",
    };
    this.apiService.postBlob("federate/sssifanb/dwscdn", payload).subscribe({
      next: (data: Blob) => {
        this.loadingFotos[cedula] = false;
        if (expectedDoc && this.activeDoc !== expectedDoc) return;
        if (data && data.size > 0) {
          const rawUrl = URL.createObjectURL(data);
          this.rawUrlsMap[cedula] = rawUrl;
          this.fotosCasos[cedula] =
            this.sanitizer.bypassSecurityTrustUrl(rawUrl);
        } else {
          this.fotosCasos[cedula] = "";
        }
        this.cdr.detectChanges();
      },
      error: () => {
        this.loadingFotos[cedula] = false;
        if (expectedDoc && this.activeDoc !== expectedDoc) return;
        this.fotosCasos[cedula] = "";
        this.cdr.detectChanges();
      },
    });
  }

  private loadPhotosForCases(reset: boolean = false) {
    if (reset) {
      this.clearPhotosMap();
    }

    const doc = this.activeDoc;
    if (!doc) return;

    // Obtener lista de casos (agrupados o el documento único de fallback)
    const list =
      doc.mergedDocumentos && doc.mergedDocumentos.length > 0
        ? doc.mergedDocumentos
        : doc.documentos && doc.documentos.length > 0
          ? doc.documentos
          : [doc];

    const queue = Array.from(
      new Set<string>(
        list
          .map((caso: any) =>
            (caso?.cedula || caso?.persona?.cedula || "")
              .toString()
              .replace(/\./g, "")
              .trim(),
          )
          .filter(
            (ced: string) =>
              ced.length > 0 &&
              !this.loadingFotos[ced] &&
              !Object.prototype.hasOwnProperty.call(this.fotosCasos, ced),
          ),
      ),
    );

    if (queue.length === 0) return;

    // Cargar fotos en cola con concurrencia controlada (máx. 3 simultáneas)
    // para no saturar las conexiones HTTP ni bloquear búsquedas en documentos grandes.
    const MAX_CONCURRENT = 3;
    let cursor = 0;

    const runWorker = () => {
      if (this.activeDoc !== doc || cursor >= queue.length) return;
      if (this.searchingNewProf) {
        setTimeout(runWorker, 250);
        return;
      }
      const cedula = queue[cursor++];
      if (
        this.loadingFotos[cedula] ||
        Object.prototype.hasOwnProperty.call(this.fotosCasos, cedula)
      ) {
        runWorker();
        return;
      }

      this.loadingFotos[cedula] = true;
      const payload = {
        ruta: "img/temp/" + cedula + "/",
        archivo: "foto.jpg",
      };
      this.apiService.postBlob("federate/sssifanb/dwscdn", payload).subscribe({
        next: (data: Blob) => {
          this.loadingFotos[cedula] = false;
          if (this.activeDoc !== doc) return;
          if (data && data.size > 0) {
            const rawUrl = URL.createObjectURL(data);
            this.rawUrlsMap[cedula] = rawUrl;
            this.fotosCasos[cedula] =
              this.sanitizer.bypassSecurityTrustUrl(rawUrl);
          } else {
            this.fotosCasos[cedula] = "";
          }
          this.cdr.detectChanges();
          runWorker();
        },
        error: () => {
          this.loadingFotos[cedula] = false;
          if (this.activeDoc !== doc) return;
          this.fotosCasos[cedula] = "";
          this.cdr.detectChanges();
          runWorker();
        },
      });
    };

    const workers = Math.min(MAX_CONCURRENT, queue.length);
    for (let w = 0; w < workers; w++) {
      runWorker();
    }
  }

  public verFotoAmpliada(cedula: string) {
    if (!cedula) return;
    const cleanCed = cedula.toString().replace(/\./g, "").trim();
    const rawUrl = this.rawUrlsMap[cleanCed];

    const swalOptions: any = {
      imageAlt: "Fotografía Militar",
      imageHeight: 500,
      confirmButtonColor: "#00b4d8",
      confirmButtonText: "Cerrar",
      background: "#1b263b",
      color: "#ffffff",
    };

    if (rawUrl) {
      swalOptions.imageUrl = rawUrl;
    } else {
      swalOptions.imageUrl =
        "https://app.ipsfa.gob.ve/sssifanb/afiliacion/temp/" +
        cleanCed +
        "/foto.jpg";
    }

    Swal.fire(swalOptions);
  }

  private clearPhotosMap() {
    Object.keys(this.rawUrlsMap).forEach((key) => {
      const url = this.rawUrlsMap[key];
      if (url) {
        URL.revokeObjectURL(url);
      }
    });
    this.rawUrlsMap = {};
    this.fotosCasos = {};
    this.loadingFotos = {};
  }

  /* ── Analisis de Documento (LectorService) ───────────── */
  private analyzeDocument(doc: TinderDocument): void {
    if (!doc) return;

    this.analyzingDocument = true;
    this.cdr.detectChanges();

    setTimeout(() => {
      let htmlCompleto = "";
      if (doc._headerHtml) {
        htmlCompleto +=
          (doc._headerHtml.includes("<p")
            ? doc._headerHtml
            : `<p>${doc._headerHtml}</p>`) + " ";
      }
      if (doc["_pageCasesHtml_0"]) {
        htmlCompleto += doc["_pageCasesHtml_0"].includes("<p")
          ? doc["_pageCasesHtml_0"]
          : `<p>${doc["_pageCasesHtml_0"]}</p>`;
      }

      let parsedOficiales: any[] = [];
      if (htmlCompleto) {
        parsedOficiales = this.lectorService.extraerDatosMilitar(htmlCompleto);
      }

      this.syncCases(doc, parsedOficiales, htmlCompleto);
      this.analyzingDocument = false;
      this.cdr.detectChanges();

      // Intentar recargar fotos si hay cedulas nuevas
      this.loadPhotosForCases();
    }, 500); // Simulate streaming / non-blocking process
  }

  private syncCases(
    doc: TinderDocument,
    parsedOficiales: any[],
    htmlCompleto: string,
  ): void {
    const originalDocs = doc.documentos || [];
    let mergedDocs: any[] = [];
    const addedCedulas = new Set<string>();

    const isEmptyHtml = !htmlCompleto || htmlCompleto.trim().length === 0;

    // Mapeo rápido de lo analizado
    const parsedMap = new Map();
    if (!isEmptyHtml) {
      parsedOficiales.forEach((o) => {
        const ced = (o.cedula || "").toString().replace(/\./g, "").trim();
        if (ced) parsedMap.set(ced, o);
      });
    }

    // 1. Los que están en el doc original
    originalDocs.forEach((d) => {
      const ced = (d.cedula || d.persona?.cedula || "")
        .toString()
        .replace(/\./g, "")
        .trim();
      if (ced && addedCedulas.has(ced)) {
        return; // Skip duplicate
      }
      if (ced) addedCedulas.add(ced);

      const clone = { ...d };

      if (isEmptyHtml) {
        clone.estadoSincronizacion =
          d.estadoSincronizacion === "eliminado" ? "eliminado" : "pendiente";
      } else if (parsedMap.has(ced)) {
        clone.estadoSincronizacion = "sin alteraciones";
        const parsed = parsedMap.get(ced);
        // Si LectorService extrae el cargo/grado en 'cargo', actualizar ambos para visualización
        if (
          parsed.cargo &&
          parsed.cargo !== "S/G" &&
          parsed.cargo !== "Oficial"
        ) {
          clone.grado = parsed.cargo;
          clone.cargo = parsed.cargo;
        }
      } else {
        clone.estadoSincronizacion = "eliminado";
      }
      mergedDocs.push(clone);
    });

    // 2. Los que están en el texto parseado y NO estaban originales
    if (!isEmptyHtml) {
      parsedOficiales.forEach((o) => {
        const ced = (o.cedula || "").toString().replace(/\./g, "").trim();
        if (ced && !addedCedulas.has(ced)) {
          addedCedulas.add(ced);
          mergedDocs.push({
            cedula: o.cedula,
            nombres_apellidos: o.nombre,
            nombres: o.nombre,
            grado: o.cargo && o.cargo !== "S/G" ? o.cargo : "",
            componente: o.componente || "S/C",
            cargo: o.cargo,
            estadoSincronizacion: "nuevo",
          });
        }
      });
    }

    // 3. Ordenar (Los "eliminado" van al final)
    mergedDocs.sort((a, b) => {
      if (
        a.estadoSincronizacion === "eliminado" &&
        b.estadoSincronizacion !== "eliminado"
      )
        return 1;
      if (
        b.estadoSincronizacion === "eliminado" &&
        a.estadoSincronizacion !== "eliminado"
      )
        return -1;
      return 0;
    });

    doc.mergedDocumentos = mergedDocs;
  }

  /* ── Ordenamiento de Mérito (Ascenso - Revisión) ──────── */

  private normalizeCedula(ced: any): string {
    return (ced || "").toString().replace(/\D/g, "").trim();
  }

  public getPromocionYear(caso: any): number | null {
    if (!caso) return null;
    const raw =
      caso.fecha_ingreso ??
      caso.f_ingreso ??
      caso.fingreso ??
      caso.fecha_graduacion ??
      caso.f_graduacion ??
      caso.fgraduacion ??
      caso.anio_promocion ??
      caso.promocion ??
      caso.fecha_promocion ??
      caso.f_promocion ??
      caso.persona?.fecha_ingreso ??
      caso.persona?.f_ingreso ??
      caso.persona?.fingreso ??
      caso.persona?.fecha_graduacion ??
      caso.persona?.f_graduacion ??
      caso.persona?.fgraduacion ??
      caso.persona?.anio_promocion ??
      caso.persona?.promocion ??
      caso.persona?.fecha_promocion ??
      caso.persona?.f_promocion;
    if (raw === undefined || raw === null || raw === "") return null;
    const match = String(raw).match(/(\d{4})/);
    if (!match) return null;
    const year = parseInt(match[1], 10);
    if (isNaN(year) || year < 1950 || year > 2100) return null;
    return year;
  }

  /**
   * Actualiza en memoria la promoción/fecha de ingreso de un profesional por cédula
   * cuando se actualiza desde Datos Básicos (en la misma pestaña, otra pestaña o vía API).
   */
  private applyPromocionUpdateByCedula(
    cedula: any,
    promocionRaw: any,
  ): boolean {
    if (!this.activeDoc || !promocionRaw) return false;
    const cleanCed = this.normalizeCedula(cedula);
    if (!cleanCed) return false;

    const match = String(promocionRaw).match(/(\d{4})/);
    if (!match) return false;
    const year = parseInt(match[1], 10);
    if (isNaN(year) || year < 1950 || year > 2100) return false;

    let updated = false;
    const applyTo = (list?: any[]) => {
      if (!Array.isArray(list)) return;
      list.forEach((item: any) => {
        const itemCed = this.normalizeCedula(
          item?.cedula || item?.persona?.cedula || "",
        );
        if (itemCed && itemCed === cleanCed) {
          item.promocion = promocionRaw;
          item.fecha_ingreso = promocionRaw;
          item.anio_promocion = year;
          if (item.persona) {
            item.persona.promocion = promocionRaw;
            item.persona.fecha_ingreso = promocionRaw;
            item.persona.anio_promocion = year;
          }
          updated = true;
        }
      });
    };

    applyTo(this.activeDoc.documentos);
    applyTo(this.activeDoc.mergedDocumentos);

    if (updated) {
      this.pruneResolvedPromocionOverrides(this.validCases);
      this.cdr.detectChanges();
    }
    return updated;
  }

  /**
   * Consulta Datos Básicos (MPPD_CDatosBasicos) para todos los profesionales
   * del documento que aún figuran como "Prom. Desconocida" y sincroniza
   * de inmediato el año de promoción en el listado.
   */
  public syncMissingPromocionesFromDatosBasicos(force: boolean = false): void {
    if (!this.activeDoc || !this.isAscensoDoc || this.syncingPromociones) {
      return;
    }
    const now = Date.now();
    if (!force && now - this.lastPromocionSyncAt < 5000) {
      return;
    }

    const docRef = this.activeDoc;
    const sourceList =
      (Array.isArray(docRef.mergedDocumentos) && docRef.mergedDocumentos.length > 0
        ? docRef.mergedDocumentos
        : docRef.documentos) || [];

    const missingCedulas = Array.from(
      new Set<string>(
        sourceList
          .filter((c: any) => this.getPromocionYear(c) === null)
          .map((c: any) =>
            this.normalizeCedula(c?.cedula || c?.persona?.cedula || ""),
          )
          .filter((ced: string) => ced.length > 0),
      ),
    );

    if (missingCedulas.length === 0) return;

    this.lastPromocionSyncAt = now;
    this.syncingPromociones = true;
    this.cdr.detectChanges();

    // Consultar en cola controlada (máx. 2 simultáneas) y ceder prioridad si el usuario
    // está buscando un profesional manualmente para evitar saturación y timeouts.
    const MAX_CONCURRENT = 2;
    let cursor = 0;
    let activeWorkers = 0;
    let anyUpdated = false;

    const finishWorker = () => {
      activeWorkers--;
      if (activeWorkers <= 0) {
        this.syncingPromociones = false;
        if (anyUpdated && this.activeDoc === docRef) {
          this.pruneResolvedPromocionOverrides(this.validCases);
        }
        this.cdr.detectChanges();
      }
    };

    const runWorker = () => {
      if (this.activeDoc !== docRef || cursor >= missingCedulas.length) {
        finishWorker();
        return;
      }
      if (this.searchingNewProf) {
        setTimeout(runWorker, 300);
        return;
      }
      const ced = missingCedulas[cursor++];
      const xAPI: IAPICore = {
        funcion:
          environment.funcion.DATOS_BASICOS_CONSULTAR || "MPPD_CDatosBasicos",
        parametros: ced,
        valores: "",
      };
      this.apiService.Ejecutar(xAPI).subscribe(
        (data: any) => {
          if (this.activeDoc === docRef && data?.Cuerpo?.length > 0) {
            const db = data.Cuerpo[0];
            const rawPromo =
              db.promocion ??
              db.fecha_ingreso ??
              db.f_ingreso ??
              db.fecha_graduacion ??
              db.anio_promocion;
            if (rawPromo && this.applyPromocionUpdateByCedula(ced, rawPromo)) {
              anyUpdated = true;
            }
          }
          runWorker();
        },
        () => {
          runWorker();
        },
      );
    };

    const workers = Math.min(MAX_CONCURRENT, missingCedulas.length);
    activeWorkers = workers;
    for (let w = 0; w < workers; w++) {
      runWorker();
    }
  }

  /**
   * Valida la regla de promoción SOLO para el militar movido, comparándolo
   * contra los registros que realmente "cruzó" en el movimiento.
   * Regla: un militar de promoción más baja (año menor) no debe quedar por
   * encima de uno de promoción más alta (año mayor).
   */
  private validateMeritOrderByPromocion(
    reordered: any[],
    original: any[],
    moved: any,
  ): {
    valid: boolean;
    reason?: string;
  } {
    const yMoved = this.getPromocionYear(moved);
    if (yMoved === null) return { valid: true };

    const prevIdx = original.indexOf(moved);
    const newIdx = reordered.indexOf(moved);
    if (prevIdx === -1 || newIdx === -1 || prevIdx === newIdx) {
      return { valid: true };
    }
    const prevAbove = new Set(original.slice(0, prevIdx));
    const newAbove = new Set(reordered.slice(0, newIdx));
    const nombre = this.getCasoDisplayName(moved);

    // Subió: quedó por encima de registros que antes estaban arriba
    for (const x of Array.from(prevAbove)) {
      if (newAbove.has(x)) continue;
      const y = this.getPromocionYear(x);
      if (y !== null && y > yMoved) {
        return {
          valid: false,
          reason: `${nombre} (promoción ${yMoved}) quedaría por encima de ${this.getCasoDisplayName(x)} (promoción ${y}).`,
        };
      }
    }
    // Bajó: registros que antes estaban debajo quedan ahora por encima
    for (const x of Array.from(newAbove)) {
      if (prevAbove.has(x)) continue;
      const y = this.getPromocionYear(x);
      if (y !== null && y < yMoved) {
        return {
          valid: false,
          reason: `${this.getCasoDisplayName(x)} (promoción ${y}) quedaría por encima de ${nombre} (promoción ${yMoved}).`,
        };
      }
    }
    return { valid: true };
  }

  public get pinnedCasesCount(): number {
    return this.validCases.filter((c: any) => !!c.fijado).length;
  }

  private getCasoDisplayName(caso: any): string {
    return (
      caso?.nombres_apellidos ||
      `${caso?.nombres || ""} ${caso?.apellidos || ""}`
    )
      .trim()
      .toUpperCase();
  }

  private syncPinnedFlagsToActiveDoc(): void {
    if (!this.activeDoc || !Array.isArray(this.activeDoc.documentos)) return;
    const pinMap = new Map<string, boolean>();
    this.validCases.forEach((c: any) => {
      const ced = this.normalizeCedula(c.cedula || c.persona?.cedula || "");
      if (ced) {
        pinMap.set(ced, !!c.fijado);
      }
    });
    this.activeDoc.documentos.forEach((d: any) => {
      const ced = this.normalizeCedula(d.cedula || d.persona?.cedula || "");
      if (ced && pinMap.has(ced)) {
        d.fijado = pinMap.get(ced);
      }
    });
  }

  public togglePinCase(index: number): void {
    if (!this.canOrderMerit) return;
    const list = this.validCases;
    if (index < 0 || index >= list.length) return;
    const caso = list[index];
    caso.fijado = !caso.fijado;
    this.syncPinnedFlagsToActiveDoc();
    this.hasUnsavedMeritOrder = true;
    this.cdr.detectChanges();
  }

  public unpinAllCases(): void {
    if (!this.canOrderMerit || this.pinnedCasesCount === 0) return;
    this.validCases.forEach((c: any) => {
      c.fijado = false;
    });
    this.syncPinnedFlagsToActiveDoc();
    this.hasUnsavedMeritOrder = true;
    this.cdr.detectChanges();
  }

  /**
   * Reordena moviendo un elemento no fijado desde `fromIndex` hasta `toIndex`
   * manteniendo intactas todas las posiciones fijadas (los demás fluyen alrededor).
   */
  private reorderWithPinnedPositions(
    list: any[],
    fromIndex: number,
    toIndex: number,
  ): {
    list: any[] | null;
    blockedByPin?: { position: number; name: string };
  } {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      fromIndex >= list.length ||
      toIndex < 0 ||
      toIndex >= list.length
    ) {
      return { list: null };
    }
    if (list[fromIndex]?.fijado) {
      return { list: null };
    }
    if (list[toIndex]?.fijado) {
      return {
        list: null,
        blockedByPin: {
          position: toIndex + 1,
          name: this.getCasoDisplayName(list[toIndex]),
        },
      };
    }

    const unpinnedItems: any[] = [];
    const unpinnedSlots: number[] = [];
    for (let i = 0; i < list.length; i++) {
      if (!list[i]?.fijado) {
        unpinnedItems.push(list[i]);
        unpinnedSlots.push(i);
      }
    }

    const fromUnpinnedIdx = unpinnedSlots.indexOf(fromIndex);
    const toUnpinnedIdx = unpinnedSlots.indexOf(toIndex);
    if (fromUnpinnedIdx === -1 || toUnpinnedIdx === -1) {
      return { list: null };
    }

    const [moved] = unpinnedItems.splice(fromUnpinnedIdx, 1);
    unpinnedItems.splice(toUnpinnedIdx, 0, moved);

    const result = [...list];
    for (let k = 0; k < unpinnedSlots.length; k++) {
      result[unpinnedSlots[k]] = unpinnedItems[k];
    }
    return { list: result };
  }

  private findNextUnpinnedIndex(
    list: any[],
    fromIndex: number,
    delta: number,
  ): number {
    let idx = fromIndex + delta;
    while (idx >= 0 && idx < list.length && list[idx]?.fijado) {
      idx += delta;
    }
    return idx >= 0 && idx < list.length ? idx : -1;
  }

  private showPinnedPositionWarning(position: number, name: string): void {
    const label = name ? `<strong>${name}</strong>` : "ese militar";
    if (this.isAprobadorMode) {
      Swal.fire({
        title: "Posición Fijada",
        html: `
          <div style="text-align: left; font-size: 0.95rem; line-height: 1.5; color: #e2e8f0;">
            <p style="margin-bottom: 10px;">La posición <strong>#${position}</strong> está fijada para ${label}.</p>
            <div style="padding: 10px 12px; border-radius: 8px; background: rgba(245, 185, 66, 0.14); border-left: 3px solid #f5b942; color: #fde68a; font-size: 0.88rem;">
              <i class="fas fa-thumbtack" style="margin-right: 6px;"></i>
              Desfije esa posición primero o elija un puesto libre para reubicar.
            </div>
          </div>
        `,
        icon: "info",
        background: "#0f172a",
        color: "#f8fafc",
        confirmButtonColor: "#f5b942",
        confirmButtonText:
          '<span style="color:#0f172a;font-weight:700;">Entendido</span>',
      });
      return;
    }

    Swal.fire({
      title: "Posición fijada",
      text: `La posición #${position} está fijada. Desfíjela primero o seleccione otra posición disponible.`,
      icon: "info",
      confirmButtonColor: "#3085d6",
      confirmButtonText: "Entendido",
    });
  }

  public canMoveCase(index: number, delta: number): boolean {
    const list = this.validCases;
    if (index < 0 || index >= list.length || list[index]?.fijado) return false;
    const targetIndex = this.findNextUnpinnedIndex(list, index, delta);
    if (targetIndex === -1) return false;
    const { list: reordered } = this.reorderWithPinnedPositions(
      list,
      index,
      targetIndex,
    );
    if (!reordered) return false;
    return true;
  }

  /**
   * Alerta no bloqueante de la regla de promoción. Si el usuario confirma,
   * se registra el ajuste en el historial de ajustes de promoción.
   */
  private async confirmPromocionOverride(
    reason: string,
    caso: any,
    fromIndex: number,
    toIndex: number,
  ): Promise<boolean> {
    const nombre = this.getCasoDisplayName(caso) || "el militar";
    const result = await Swal.fire({
      title: "Alerta de orden por promoción",
      html: `
        <div style="text-align:left; font-size:0.95rem; line-height:1.5;">
          <p style="margin-bottom:10px;">${reason}</p>
          <p>¿Aún así desea mover a <strong>${nombre}</strong> de la posición
          <strong>${fromIndex + 1}</strong> a la <strong>${toIndex + 1}</strong>?</p>
          <p style="font-size:0.85rem; opacity:0.8;">El ajuste quedará registrado en el historial.</p>
        </div>`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Sí, realizar cambio",
      cancelButtonText: "Cancelar",
      confirmButtonColor: "#f5b942",
      cancelButtonColor: "#e07a5f",
      reverseButtons: true,
    });
    if (!result.isConfirmed) return false;

    const doc: any = this.activeDoc;
    if (doc) {
      if (!Array.isArray(doc.ajustesPromocion)) doc.ajustesPromocion = [];
      doc.ajustesPromocion.push({
        cedula: caso?.cedula || caso?.persona?.cedula || "",
        nombre,
        promocion: this.getPromocionYear(caso),
        desde: fromIndex + 1,
        hasta: toIndex + 1,
        motivo: reason,
        usuario: this.jwtData?.userName || this.jwtData?.userLogin || "Usuario",
        fecha: new Date().toISOString(),
      });
    }
    return true;
  }

  /**
   * Verifica si el militar en `index` incumple actualmente la regla de promoción
   * respecto a los demás militares de `list` (alguien de promoción menor arriba
   * o alguien de promoción mayor abajo).
   */
  private hasPromocionConflictAtIndex(list: any[], index: number): boolean {
    const y = this.getPromocionYear(list[index]);
    if (y === null) return false;
    for (let i = 0; i < index; i++) {
      const yAbove = this.getPromocionYear(list[i]);
      if (yAbove !== null && yAbove < y) return true;
    }
    for (let j = index + 1; j < list.length; j++) {
      const yBelow = this.getPromocionYear(list[j]);
      if (yBelow !== null && yBelow > y) return true;
    }
    return false;
  }

  /**
   * Elimina de inmediato del historial de ajustes de promoción aquellos registros
   * cuya persona ya regresó a su posición original o a una posición que cumple
   * la regla de promoción (o fue retirada de la lista activa).
   */
  private pruneResolvedPromocionOverrides(reorderedValid: any[]): void {
    const doc: any = this.activeDoc;
    if (
      !doc ||
      !Array.isArray(doc.ajustesPromocion) ||
      doc.ajustesPromocion.length === 0
    ) {
      return;
    }

    const indexByCedula = new Map<string, number>();
    reorderedValid.forEach((caso, idx) => {
      const ced = this.normalizeCedula(
        caso?.cedula || caso?.persona?.cedula || "",
      );
      if (ced) indexByCedula.set(ced, idx);
    });

    doc.ajustesPromocion = doc.ajustesPromocion.filter((aj: any) => {
      const ced = this.normalizeCedula(aj?.cedula || "");
      if (!ced || !indexByCedula.has(ced)) {
        return false;
      }
      const currentIdx = indexByCedula.get(ced)!;
      const returnedToOriginal =
        aj?.desde != null && currentIdx + 1 === Number(aj.desde);
      if (returnedToOriginal) {
        return false;
      }
      return this.hasPromocionConflictAtIndex(reorderedValid, currentIdx);
    });
  }

  private showPromocionOrderWarning(reason: string): void {
    if (this.isAprobadorMode) {
      Swal.fire({
        title: "Movimiento Restringido por Promoción",
        html: `
          <div style="text-align: left; font-size: 0.95rem; line-height: 1.5; color: #e2e8f0;">
            <p style="margin-bottom: 10px;">${reason}</p>
            <div style="padding: 10px 12px; border-radius: 8px; background: rgba(245, 185, 66, 0.14); border-left: 3px solid #f5b942; color: #fde68a; font-size: 0.88rem;">
              <i class="fas fa-info-circle" style="margin-right: 6px;"></i>
              Solo puede intercambiar posiciones entre militares de la <strong>misma promoción</strong>.
            </div>
          </div>
        `,
        icon: "warning",
        background: "#0f172a",
        color: "#f8fafc",
        confirmButtonColor: "#f5b942",
        confirmButtonText: '<span style="color:#0f172a;font-weight:700;">Entendido</span>',
      });
      return;
    }

    Swal.fire({
      title: "Orden de mérito no permitido",
      text: reason,
      icon: "warning",
      confirmButtonColor: "#3085d6",
      confirmButtonText: "Entendido",
    });
  }

  public onCaseDragStart(event: DragEvent, index: number): void {
    if (!this.canOrderMerit || this.validCases[index]?.fijado) return;
    this.dragCaseIndex = index;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(index));
    }
  }

  public onCaseDragOver(event: DragEvent, index: number): void {
    if (!this.canOrderMerit || this.dragCaseIndex === null) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = this.validCases[index]?.fijado
        ? "none"
        : "move";
    }
    this.dragOverCaseIndex = this.validCases[index]?.fijado ? null : index;
  }

  public onCaseDragLeave(index: number): void {
    if (this.dragOverCaseIndex === index) {
      this.dragOverCaseIndex = null;
    }
  }

  public async onCaseDrop(event: DragEvent, toIndex: number): Promise<void> {
    if (!this.canOrderMerit) return;
    event.preventDefault();
    const fromIndex = this.dragCaseIndex;
    this.dragCaseIndex = null;
    this.dragOverCaseIndex = null;

    if (fromIndex === null || fromIndex === toIndex) return;
    const list = [...this.validCases];
    const { list: reordered, blockedByPin } = this.reorderWithPinnedPositions(
      list,
      fromIndex,
      toIndex,
    );
    if (blockedByPin) {
      this.showPinnedPositionWarning(blockedByPin.position, blockedByPin.name);
      return;
    }
    if (!reordered) return;
    const movedCaso = list[fromIndex];
    const finalIndex = reordered.indexOf(movedCaso);
    const check = this.validateMeritOrderByPromocion(reordered, list, movedCaso);
    if (!check.valid) {
      const ok = await this.confirmPromocionOverride(
        check.reason!,
        movedCaso,
        fromIndex,
        finalIndex,
      );
      if (!ok) return;
      this.recordMeritModification(
        movedCaso,
        "Cambio de posición (Excepción promoción)",
        fromIndex + 1,
        finalIndex + 1,
      );
    } else {
      this.recordMeritModification(
        movedCaso,
        "Cambio de posición",
        fromIndex + 1,
        finalIndex + 1,
      );
    }
    this.applyMeritOrder(reordered);
  }

  public onCaseDragEnd(): void {
    this.dragCaseIndex = null;
    this.dragOverCaseIndex = null;
  }

  public async moveCaseOrder(fromIndex: number, delta: number): Promise<void> {
    if (!this.canOrderMerit) return;
    const list = [...this.validCases];
    if (fromIndex < 0 || fromIndex >= list.length || list[fromIndex]?.fijado) {
      return;
    }
    const toIndex = this.findNextUnpinnedIndex(list, fromIndex, delta);
    if (toIndex === -1) return;
    const { list: reordered } = this.reorderWithPinnedPositions(
      list,
      fromIndex,
      toIndex,
    );
    if (!reordered) return;
    const movedCaso = list[fromIndex];
    const finalIndex = reordered.indexOf(movedCaso);
    const check = this.validateMeritOrderByPromocion(reordered, list, movedCaso);
    if (!check.valid) {
      const ok = await this.confirmPromocionOverride(
        check.reason!,
        movedCaso,
        fromIndex,
        finalIndex,
      );
      if (!ok) return;
      this.recordMeritModification(
        movedCaso,
        "Cambio de posición (Excepción promoción)",
        fromIndex + 1,
        finalIndex + 1,
      );
    } else {
      this.recordMeritModification(
        movedCaso,
        "Cambio de posición",
        fromIndex + 1,
        finalIndex + 1,
      );
    }
    this.applyMeritOrder(reordered);
  }

  public async onCaseOrderInputChange(
    fromIndex: number,
    event: Event,
  ): Promise<void> {
    if (!this.canOrderMerit || this.isPromptingMeritChange) return;
    const input = event.target as HTMLInputElement;
    if (event?.type === "change" && this.handledEnterInput === input) {
      this.handledEnterInput = null;
      return;
    }
    const list = [...this.validCases];
    if (list[fromIndex]?.fijado) {
      input.value = String(fromIndex + 1);
      return;
    }
    const parsed = parseInt(input.value, 10);
    if (isNaN(parsed)) {
      input.value = String(fromIndex + 1);
      return;
    }
    const clamped = Math.max(1, Math.min(list.length, parsed));
    const toIndex = clamped - 1;
    if (toIndex === fromIndex) {
      input.value = String(clamped);
      return;
    }
    const { list: reordered, blockedByPin } = this.reorderWithPinnedPositions(
      list,
      fromIndex,
      toIndex,
    );
    if (blockedByPin) {
      input.value = String(fromIndex + 1);
      this.showPinnedPositionWarning(blockedByPin.position, blockedByPin.name);
      return;
    }
    if (!reordered) {
      input.value = String(fromIndex + 1);
      return;
    }
    const movedCaso = list[fromIndex];
    const check = this.validateMeritOrderByPromocion(reordered, list, movedCaso);
    if (!check.valid) {
      // Regla de promoción: alerta NO bloqueante, se pide confirmación y se registra
      this.isPromptingMeritChange = true;
      try {
        const ok = await this.confirmPromocionOverride(
          check.reason!,
          movedCaso,
          fromIndex,
          toIndex,
        );
        if (!ok) {
          input.value = String(fromIndex + 1);
          return;
        }
        input.value = String(clamped);
        this.recordMeritModification(
          movedCaso,
          "Cambio de posición (Excepción promoción)",
          fromIndex + 1,
          clamped,
        );
        this.applyMeritOrder(reordered);
        this.cdr.detectChanges();
      } finally {
        this.isPromptingMeritChange = false;
      }
      return;
    }

    input.value = String(clamped);
    this.recordMeritModification(
      movedCaso,
      "Cambio de posición",
      fromIndex + 1,
      clamped,
    );
    this.applyMeritOrder(reordered);
    this.cdr.detectChanges();
  }

  public onCaseOrderInputEnter(fromIndex: number, event: any): void {
    if (event) {
      if (typeof event.preventDefault === "function") {
        event.preventDefault();
      }
      if (typeof event.stopPropagation === "function") {
        event.stopPropagation();
      }
    }
    const input = event?.target as HTMLInputElement;
    this.handledEnterInput = input || null;
    this.onCaseOrderInputChange(fromIndex, event);
    if (input && typeof input.blur === "function") {
      input.blur();
    }
    setTimeout(() => {
      if (this.handledEnterInput === input) {
        this.handledEnterInput = null;
      }
    }, 0);
  }

  public getPerfilDisplayLabel(): string {
    if (this.isAprobadorMode || this.profile === "Aprobador") {
      return "Aprobador y Firmante (MINISTRO)";
    }
    switch (this.profile) {
      case "Edicion":
      case "Redactor":
        return "Edición (Redactor)";
      case "Revision":
        return "Revisión (Resoluciones)";
      case "Jefe":
        return "Revisión (Jefe)";
      case "Direccion":
        return "Revisión (Dirección)";
      case "Secretaria":
        return "Secretaría";
      default:
        return (
          this.jwtData?.perfil ||
          sessionStorage.getItem("perfil") ||
          this.profile ||
          "Usuario"
        );
    }
  }

  private recordMeritModification(
    caso: any,
    accion: string,
    posicionAnterior: number | null,
    posicionNueva: number | null,
  ): void {
    const doc: any = this.activeDoc;
    if (!doc || !caso) return;
    if (!Array.isArray(doc.historialModificaciones)) {
      doc.historialModificaciones = [];
    }
    const now = new Date();
    const record: MeritModificationRecord = {
      fecha: now.toISOString(),
      fechaFormateada: now.toLocaleString("es-VE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
      usuario: (
        this.jwtData?.userName ||
        this.jwtData?.userLogin ||
        "Usuario"
      ).toString().toUpperCase(),
      cedulaUsuario: (this.jwtData?.userCedula || "").toString(),
      perfil: this.getPerfilDisplayLabel(),
      accion,
      militarCedula: (caso?.cedula || caso?.persona?.cedula || "").toString(),
      militarNombre: this.getCasoDisplayName(caso) || "SIN NOMBRE",
      promocion: this.getPromocionYear(caso),
      posicionAnterior,
      posicionNueva,
    };
    doc.historialModificaciones.push(record);
  }

  public descargarHistorialModificacionesPdf(perfilFilter?: string): void {
    const allRecords = this.historialModificaciones;
    const records = perfilFilter
      ? allRecords.filter(
          (r) => (r?.perfil || "Usuario").trim() === perfilFilter.trim(),
        )
      : allRecords;

    if (!records || records.length === 0) {
      Swal.fire({
        icon: "info",
        title: "Sin modificaciones",
        text: "No hay modificaciones registradas en el historial para exportar.",
        confirmButtonColor: "#5eaaa8",
      });
      return;
    }

    const pdf = new jsPDF({
      orientation: "landscape",
      unit: "mm",
      format: "letter",
    });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 12;
    const tableW = pageW - marginX * 2;
    const numeroCarpeta =
      this.activeDoc?.numero_carpeta ||
      this.activeDoc?.ncontrol ||
      this.activeDoc?.numc ||
      "S/N";
    const numeroResol = this.activeDoc?.numc || this.activeDoc?.ncontrol || "S/N";
    const asunto = (this.activeDoc?.asunto || "RESOLUCIÓN DE ASCENSO")
      .toString()
      .toUpperCase();
    const emitido = new Date().toLocaleString("es-VE");

    const drawHeader = (isFirstPage: boolean): number => {
      let y = 12;
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(10);
      pdf.setTextColor(23, 43, 77);
      pdf.text(
        "REPÚBLICA BOLIVARIANA DE VENEZUELA - MINISTERIO DEL PODER POPULAR PARA LA DEFENSA",
        pageW / 2,
        y,
        { align: "center" },
      );
      y += 5.5;
      pdf.setFontSize(12);
      const tituloReporte = perfilFilter
        ? `HISTORIAL DE MODIFICACIONES - PERFIL: ${perfilFilter.toUpperCase()}`
        : "HISTORIAL DE MODIFICACIONES DEL ORDEN DE MÉRITO";
      pdf.text(tituloReporte, pageW / 2, y, { align: "center" });
      y += 6;

      if (isFirstPage) {
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8.5);
        pdf.setTextColor(60, 60, 60);
        pdf.text(`Carpeta N°: ${numeroCarpeta}`, marginX, y);
        pdf.text(`Resolución N°: ${numeroResol}`, marginX + 65, y);
        pdf.text(`Emitido: ${emitido}`, pageW - marginX, y, { align: "right" });
        y += 4.5;
        if (perfilFilter) {
          pdf.setFont("helvetica", "bold");
          pdf.text(`Perfil: ${perfilFilter}`, marginX, y);
          pdf.setFont("helvetica", "normal");
          y += 4.5;
        }
        const asuntoLines = pdf.splitTextToSize(`Asunto: ${asunto}`, tableW);
        pdf.text(asuntoLines, marginX, y);
        y += asuntoLines.length * 4 + 2;
      }

      // Cabecera de tabla
      const cols = [
        { label: "#", w: 9 },
        { label: "Fecha / Hora", w: 30 },
        { label: "Perfil", w: 40 },
        { label: "Usuario", w: 38 },
        { label: "Acción", w: 38 },
        { label: "Profesional", w: 58 },
        { label: "C.I.", w: 22 },
        { label: "Posición", w: 20 },
      ];
      pdf.setFillColor(23, 43, 77);
      pdf.rect(marginX, y, tableW, 7.5, "F");
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(8);
      pdf.setTextColor(255, 255, 255);
      let x = marginX;
      cols.forEach((col) => {
        pdf.text(col.label, x + 2, y + 5);
        x += col.w;
      });
      return y + 7.5;
    };

    const colWidths = [9, 30, 40, 38, 38, 58, 22, 20];
    let y = drawHeader(true);

    records.forEach((rec, idx) => {
      const posLabel =
        rec.posicionAnterior != null && rec.posicionNueva != null
          ? `${rec.posicionAnterior} -> ${rec.posicionNueva}`
          : rec.posicionAnterior != null
            ? `${rec.posicionAnterior} -> NR`
            : rec.posicionNueva != null
              ? `NR -> ${rec.posicionNueva}`
              : "-";

      const values = [
        String(idx + 1),
        rec.fechaFormateada || rec.fecha,
        rec.perfil || "-",
        rec.usuario || "-",
        rec.accion || "-",
        rec.militarNombre || "-",
        rec.militarCedula || "-",
        posLabel,
      ];

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(7.5);
      const wrappedCols = values.map((val, cIdx) =>
        pdf.splitTextToSize(String(val), colWidths[cIdx] - 3),
      );
      const maxLines = Math.max(...wrappedCols.map((lines) => lines.length));
      const rowH = Math.max(6.5, maxLines * 3.8 + 2.5);

      if (y + rowH > pageH - 14) {
        pdf.addPage();
        y = drawHeader(false);
      }

      if (idx % 2 === 1) {
        pdf.setFillColor(244, 246, 250);
        pdf.rect(marginX, y, tableW, rowH, "F");
      }
      pdf.setDrawColor(220, 226, 234);
      pdf.rect(marginX, y, tableW, rowH, "S");

      pdf.setTextColor(30, 41, 59);
      let x = marginX;
      wrappedCols.forEach((lines, cIdx) => {
        pdf.text(lines, x + 1.5, y + 4.2);
        x += colWidths[cIdx];
      });
      y += rowH;
    });

    const totalPages = (pdf.internal as any).getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      pdf.setPage(p);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `Página ${p} de ${totalPages}  |  Total de modificaciones: ${records.length}`,
        pageW / 2,
        pageH - 7,
        { align: "center" },
      );
    }

    const safeCarpeta = String(numeroCarpeta).replace(/[^a-zA-Z0-9_-]/g, "_");
    const safePerfil = perfilFilter
      ? "_" +
        perfilFilter
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-zA-Z0-9]+/g, "_")
          .replace(/^_|_$/g, "")
      : "";
    pdf.save(`Historial_Modificaciones${safePerfil}_${safeCarpeta}.pdf`);
  }

  public toggleAddProfPanel(): void {
    this.showAddProfPanel = !this.showAddProfPanel;
    if (!this.showAddProfPanel) {
      this.newProfCedula = "";
      this.newProfPreview = null;
      this.newProfError = "";
      this.searchingNewProf = false;
    }
  }

  public buscarProfesionalParaAgregar(): void {
    if (!this.canAddProfessional || !this.activeDoc || this.searchingNewProf) {
      return;
    }
    const cleanCed = this.normalizeCedula(this.newProfCedula);
    this.newProfError = "";
    this.newProfPreview = null;

    if (!cleanCed || cleanCed.length < 5) {
      this.newProfError = "Ingrese un número de cédula válido.";
      return;
    }

    // Verificar si ya está en la lista activa
    const existsActive = this.validCases.some(
      (c: any) =>
        this.normalizeCedula(c?.cedula || c?.persona?.cedula || "") === cleanCed,
    );
    if (existsActive) {
      this.newProfError = `La cédula ${cleanCed} ya se encuentra en la lista de profesionales.`;
      return;
    }

    // Verificar si está en No Recomendados
    const existsNR = this.eliminadoCases.find(
      (c: any) =>
        this.normalizeCedula(c?.cedula || c?.persona?.cedula || "") === cleanCed,
    );
    if (existsNR) {
      this.newProfError = `La cédula ${cleanCed} está en No Recomendados. Puede restaurarla desde esa sección.`;
      return;
    }

    this.searchingNewProf = true;
    this.cdr.detectChanges();

    const xAPI: IAPICore = {
      funcion:
        environment.funcion.DATOS_BASICOS_CONSULTAR || "MPPD_CDatosBasicos",
      parametros: cleanCed,
      valores: "",
    };

    this.apiService.Ejecutar(xAPI).subscribe(
      (data: any) => {
        this.searchingNewProf = false;
        if (data && Array.isArray(data.Cuerpo) && data.Cuerpo.length > 0) {
          const db = data.Cuerpo[0];
          const nombreCompleto = (
            db.nombres_apellidos ||
            db.nombres ||
            db.nombre ||
            ""
          )
            .toString()
            .replace(/\s+/g, " ")
            .trim()
            .toUpperCase();

          const rawPromo =
            db.promocion ??
            db.fecha_ingreso ??
            db.f_ingreso ??
            db.fecha_graduacion ??
            db.anio_promocion ??
            "";
          const promoYear = this.getPromocionYear({ promocion: rawPromo });

          this.newProfPreview = {
            cedula: cleanCed,
            nombres_apellidos: nombreCompleto || "SIN NOMBRE",
            nombres: nombreCompleto || "SIN NOMBRE",
            apellidos: "",
            promocion: rawPromo || "",
            fecha_ingreso: rawPromo || "",
            anio_promocion: promoYear,
            grado:
              db.des_grado ||
              (typeof db.grado === "string" && isNaN(Number(db.grado))
                ? db.grado
                : ""),
            componente:
              db.des_componente ||
              (typeof db.componente === "string" && isNaN(Number(db.componente))
                ? db.componente
                : ""),
            ultimo_ascenso: db.ultimo_ascenso || "",
            rawDb: db,
          };
        } else {
          this.newProfError = `No se encontraron datos básicos para la cédula ${cleanCed}.`;
        }
        this.cdr.detectChanges();
      },
      (err) => {
        console.error("Error buscando profesional en Datos Básicos:", err);
        this.searchingNewProf = false;
        this.newProfError =
          "Error al consultar Datos Básicos. Intente nuevamente.";
        this.cdr.detectChanges();
      },
    );
  }

  public confirmarAgregarProfesional(): void {
    if (!this.canAddProfessional || !this.activeDoc || !this.newProfPreview) {
      return;
    }

    const preview = this.newProfPreview;
    const cleanCed = this.normalizeCedula(preview.cedula);

    // Doble chequeo anti-duplicados
    const alreadyInValid = this.validCases.some(
      (c: any) =>
        this.normalizeCedula(c?.cedula || c?.persona?.cedula || "") === cleanCed,
    );
    if (alreadyInValid) {
      this.newProfError = `La cédula ${cleanCed} ya fue agregada.`;
      return;
    }

    const nuevoRegistro: any = {
      cedula: cleanCed,
      nombres_apellidos: preview.nombres_apellidos,
      nombres: preview.nombres_apellidos,
      apellidos: "",
      grado: preview.grado || "",
      componente: preview.componente || "",
      promocion: preview.promocion || "",
      fecha_ingreso: preview.fecha_ingreso || "",
      anio_promocion: preview.anio_promocion,
      numero_carpeta: this.activeDoc.numero_carpeta || "",
      asunto: this.activeDoc.asunto || "",
      estadoSincronizacion: "sin alteraciones",
      fijado: false,
      agregadoManualmente: true,
    };

    // Capturar la lista válida ANTES de insertar en activeDoc.documentos para evitar duplicados
    // cuando mergedDocumentos aún no ha sido inicializado.
    const currentValid = [...this.validCases];

    if (!Array.isArray(this.activeDoc.documentos)) {
      this.activeDoc.documentos = [];
    }
    this.activeDoc.documentos.push({ ...nuevoRegistro });

    const newValidList = [...currentValid, nuevoRegistro];

    // Si es un documento de ascenso sin orden previo guardado, ubicar según su promoción;
    // si ya tiene orden guardado, ubicar al final para que el usuario lo posicione libremente.
    if (this.isAscensoDoc && !this.hasSavedMeritOrder && preview.anio_promocion) {
      newValidList.sort((a: any, b: any) => {
        const ya = this.getPromocionYear(a);
        const yb = this.getPromocionYear(b);
        const va = ya === null ? -Infinity : ya;
        const vb = yb === null ? -Infinity : yb;
        if (va !== vb) return vb > va ? 1 : -1;
        return (a.orden ?? 9999) - (b.orden ?? 9999);
      });
    }

    const finalPos = newValidList.indexOf(nuevoRegistro) + 1;

    if (this.isAscensoDoc) {
      this.applyMeritOrder(newValidList);
    } else {
      const eliminados = this.eliminadoCases;
      this.activeDoc.mergedDocumentos = [...newValidList, ...eliminados];
      const cedFmt = this.formatCedulaConPuntoFinal(cleanCed);
      const gradoPrefix = nuevoRegistro.grado ? `${nuevoRegistro.grado} ` : "";
      const newLine = `<p style="text-indent: 0; margin-left: 40px; margin-top: 0; margin-bottom: 6pt;">- ${gradoPrefix}<strong>${nuevoRegistro.nombres_apellidos}</strong>, C.I. N° <strong>${cedFmt}</strong></p>`;
      this.syncFromCanvas();
      this.activeDoc["_pageCasesHtml_0"] =
        (this.activeDoc["_pageCasesHtml_0"] || "") + newLine;
      this.hasUnsavedMeritOrder = true;
      this.updateCanvasData();
    }

    this.recordMeritModification(
      nuevoRegistro,
      "Profesional agregado",
      null,
      finalPos > 0 ? finalPos : newValidList.length,
    );

    this.loadPhotoForCedula(cleanCed, this.activeDoc);
    this.newProfCedula = "";
    this.newProfPreview = null;
    this.newProfError = "";
    this.showAddProfPanel = false;
    this.cdr.detectChanges();

    Swal.fire({
      icon: "success",
      title: "Profesional agregado",
      text: `${nuevoRegistro.nombres_apellidos} fue agregado a la lista y al documento en la posición ${finalPos}. Recuerde guardar el documento para conservar los cambios.`,
      timer: 2600,
      showConfirmButton: false,
    });
  }

  public async saveMeritOrder(): Promise<void> {
    if (!this.canOrderMerit || this.savingMeritOrder) return;
    this.savingMeritOrder = true;
    this.cdr.detectChanges();
    await this.saveDocumentState(false);
    this.savingMeritOrder = false;
    this.cdr.detectChanges();
  }

  public async eliminarCaso(index: number): Promise<void> {
    if (!this.canDeleteCase) return;
    if (index < 0 || index >= this.validCases.length) return;
    const caso = this.validCases[index];
    if (!caso) return;

    const militarNombre = (
      caso.nombres_apellidos ||
      (caso.nombres ? `${caso.nombres} ${caso.apellidos || ""}` : "") ||
      caso.nombre ||
      "el militar"
    )
      .trim()
      .toUpperCase();

    const confirm = await Swal.fire({
      title: "¿Está seguro de marcar como No Recomendado?",
      html: `¿Desea marcar como <strong>No Recomendado (NR)</strong> a <strong>${militarNombre}</strong>, retirarlo del documento y moverlo a No Recomendados?`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Sí, No Recomendar",
      cancelButtonText: "Cancelar",
      confirmButtonColor: "#e07a5f",
      cancelButtonColor: "#6c757d",
      reverseButtons: true,
    });

    if (!confirm.isConfirmed) return;

    // Guardar posición previa para que si se restaura regrese a su lugar
    caso._ordenPrevio = caso.orden ?? index + 1;

    // 1. Marcar como eliminado y desfijar
    caso.estadoSincronizacion = "eliminado";
    caso.fijado = false;

    const cleanCedula = this.normalizeCedula(
      caso.cedula || caso.persona?.cedula || ""
    );

    if (Array.isArray(this.activeDoc.documentos)) {
      const docItem = this.activeDoc.documentos.find(
        (d: any) =>
          this.normalizeCedula(d.cedula || d.persona?.cedula || "") ===
          cleanCedula
      );
      if (docItem) {
        docItem._ordenPrevio = caso._ordenPrevio;
        docItem.estadoSincronizacion = "eliminado";
        docItem.fijado = false;
      }
    }
    if (Array.isArray(this.activeDoc.mergedDocumentos)) {
      const mergedItem = this.activeDoc.mergedDocumentos.find(
        (d: any) =>
          this.normalizeCedula(d.cedula || d.persona?.cedula || "") ===
          cleanCedula
      );
      if (mergedItem) {
        mergedItem._ordenPrevio = caso._ordenPrevio;
        mergedItem.estadoSincronizacion = "eliminado";
        mergedItem.fijado = false;
      }
    }

    // 2. Re-ordenar y renumerar los casos válidos restantes (1..N) y reconstruir el documento
    this.recordMeritModification(
      caso,
      "No Recomendado (NR)",
      caso._ordenPrevio ?? index + 1,
      null,
    );
    const remainingValid = this.validCases;
    this.applyMeritOrder(remainingValid);

    // 3. Mostrar y desplegar la sección de Historial
    this.showEliminados = true;
    this.hasUnsavedMeritOrder = true;
    this.updateCanvasData();
    this.cdr.detectChanges();

    Swal.fire({
      icon: "success",
      title: "Marcado como No Recomendado",
      text: `${militarNombre} ha sido retirado del documento y movido a No Recomendados.`,
      timer: 2000,
      showConfirmButton: false,
    });
  }

  public async restaurarCaso(caso: any): Promise<void> {
    if (!this.canDeleteCase) return;
    if (!caso) return;
    const militarNombre = (
      caso.nombres_apellidos ||
      (caso.nombres ? `${caso.nombres} ${caso.apellidos || ""}` : "") ||
      caso.nombre ||
      "el militar"
    )
      .trim()
      .toUpperCase();

    const confirm = await Swal.fire({
      title: "¿Desea restaurar este registro?",
      html: `¿Desea restaurar a <strong>${militarNombre}</strong> a la lista de ascendidos y al documento?`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, restaurar",
      cancelButtonText: "Cancelar",
      confirmButtonColor: "#2dce89",
      cancelButtonColor: "#6c757d",
      reverseButtons: true,
    });

    if (!confirm.isConfirmed) return;

    caso.estadoSincronizacion = "sin alteraciones";
    if (caso._ordenPrevio !== undefined) {
      caso.orden = caso._ordenPrevio;
    }
    const cleanCedula = this.normalizeCedula(
      caso.cedula || caso.persona?.cedula || ""
    );

    if (Array.isArray(this.activeDoc.documentos)) {
      const docItem = this.activeDoc.documentos.find(
        (d: any) =>
          this.normalizeCedula(d.cedula || d.persona?.cedula || "") ===
          cleanCedula
      );
      if (docItem) {
        docItem.estadoSincronizacion = "sin alteraciones";
        if (docItem._ordenPrevio !== undefined) {
          docItem.orden = docItem._ordenPrevio;
        }
      }
    }
    if (Array.isArray(this.activeDoc.mergedDocumentos)) {
      const mergedItem = this.activeDoc.mergedDocumentos.find(
        (d: any) =>
          this.normalizeCedula(d.cedula || d.persona?.cedula || "") ===
          cleanCedula
      );
      if (mergedItem) {
        mergedItem.estadoSincronizacion = "sin alteraciones";
        if (mergedItem._ordenPrevio !== undefined) {
          mergedItem.orden = mergedItem._ordenPrevio;
        }
      }
    }

    // Ordenar los casos válidos respetando la posición original asignada
    const validList = [...this.validCases];
    validList.sort((a, b) => {
      const ordA = Number(a.orden ?? a.orden_merito ?? 9999);
      const ordB = Number(b.orden ?? b.orden_merito ?? 9999);
      return ordA - ordB;
    });

    this.applyMeritOrder(validList);

    const restoredPos = validList.indexOf(caso) + 1;
    this.recordMeritModification(
      caso,
      "Restaurado",
      null,
      restoredPos > 0 ? restoredPos : caso.orden ?? null,
    );

    this.hasUnsavedMeritOrder = true;
    this.updateCanvasData();
    this.cdr.detectChanges();

    Swal.fire({
      icon: "success",
      title: "Registro restaurado",
      text: `${militarNombre} ha sido reintegrado a la lista y al documento.`,
      timer: 2000,
      showConfirmButton: false,
    });
  }

  private applyMeritOrder(reorderedValid: any[]): void {
    if (!this.activeDoc) return;

    // Preservar cualquier corrección de nombre hecha directamente en el documento antes de reconstruir la tabla
    this.syncNamesFromCanvas();

    // 1. Asignar orden 1..N a cada militar válido
    reorderedValid.forEach((caso, idx) => {
      caso.orden = idx + 1;
    });

    // 1b. Actualizar de inmediato Ajustes de Promoción (eliminar si volvió a su posición original o válida)
    this.pruneResolvedPromocionOverrides(reorderedValid);

    // 2. Actualizar mergedDocumentos manteniendo eliminados al final
    const eliminados = this.eliminadoCases;
    this.activeDoc.mergedDocumentos = [...reorderedValid, ...eliminados];

    // 3. Reordenar activeDoc.documentos en sincronía
    if (Array.isArray(this.activeDoc.documentos)) {
      const orderIndexMap = new Map<string, number>();
      reorderedValid.forEach((c, idx) => {
        const ced = this.normalizeCedula(c.cedula || c.persona?.cedula || "");
        if (ced) {
          orderIndexMap.set(ced, idx);
        }
      });

      this.activeDoc.documentos.forEach((d: any) => {
        const ced = this.normalizeCedula(d.cedula || d.persona?.cedula || "");
        if (ced && orderIndexMap.has(ced)) {
          d.orden = (orderIndexMap.get(ced) as number) + 1;
        }
      });

      this.activeDoc.documentos.sort((a: any, b: any) => {
        const cedA = this.normalizeCedula(a.cedula || a.persona?.cedula || "");
        const cedB = this.normalizeCedula(b.cedula || b.persona?.cedula || "");
        const idxA = orderIndexMap.has(cedA)
          ? (orderIndexMap.get(cedA) as number)
          : Number.MAX_SAFE_INTEGER;
        const idxB = orderIndexMap.has(cedB)
          ? (orderIndexMap.get(cedB) as number)
          : Number.MAX_SAFE_INTEGER;
        return idxA - idxB;
      });
    }

    // 4. Sincronizar directamente el HTML del lienzo con el nuevo orden de los militares válidos exclusivamente
    if (this.isAscensoDoc && reorderedValid && reorderedValid.length > 0) {
      // Para documentos de ascenso, reconstruir la tabla canónica con los casos válidos exclusivamente
      this.activeDoc["_pageCasesHtml_0"] = this.buildAscensoTableHtml(reorderedValid);
    } else {
      let currentHtml = this.activeDoc["_pageCasesHtml_0"];
      if (!currentHtml || currentHtml.trim().length === 0) {
        this.syncFromCanvas();
        currentHtml = this.activeDoc["_pageCasesHtml_0"];
      }
      if (currentHtml && currentHtml.trim().length > 0) {
        this.activeDoc["_pageCasesHtml_0"] = this.reorderCasesHtmlByMerit(
          currentHtml,
          reorderedValid,
        );
      }
    }

    this.hasUnsavedMeritOrder = true;
    this.updateCanvasData();
    this.cdr.detectChanges();
  }

  private formatCedulaConPuntoFinal(cedula: any): string {
    const clean = String(cedula || "").replace(/\D/g, "");
    if (!clean) return "";
    return clean.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + ".";
  }

  private buildAscensoTableHtml(cases: any[]): string {
    if (!Array.isArray(cases) || cases.length === 0) return "";
    const rows = cases
      .map((persona: any, idx: number) => {
        const rawOrden = Number(persona.orden ?? persona.orden_merito);
        const ordenNum =
          !isNaN(rawOrden) && rawOrden > 0 ? rawOrden : idx + 1;
        const nombreCompleto = (
          persona.nombres_apellidos ||
          `${persona.nombres || ""} ${persona.apellidos || ""}`
        )
          .trim()
          .toUpperCase();
        const cedulaFormateada = this.formatCedulaConPuntoFinal(persona.cedula);
        return `<tr>
          <td style="border: none; width: 1%; white-space: nowrap; padding: 2pt 0.3in 2pt 0; vertical-align: top; text-align: left;">${ordenNum}.</td>
          <td style="border: none; padding: 2pt 12pt 2pt 0; vertical-align: top; text-align: left;">${nombreCompleto}</td>
          <td style="border: none; width: 1%; white-space: nowrap; padding: 2pt 0; vertical-align: top; text-align: right;">${cedulaFormateada}</td>
        </tr>`;
      })
      .join("\n");

    return `<table class="ascenso-merit-table" style="width: 100%; border-collapse: collapse; border: none; font-family: 'Tahoma', sans-serif; font-size: 13pt; line-height: 1.5; margin-top: 6pt; margin-bottom: 6pt;">
      <tbody>
        ${rows}
      </tbody>
    </table>`;
  }

  private reorderCasesHtmlByMerit(html: string, orderedCases: any[]): string {
    try {
      const parser = new DOMParser();
      const parsed = parser.parseFromString(
        `<div id="tpv-merit-root">${html}</div>`,
        "text/html",
      );
      const root = parsed.getElementById("tpv-merit-root");
      if (!root) return html;

      const orderRank = new Map<string, number>();
      orderedCases.forEach((c, idx) => {
        const ced = this.normalizeCedula(c.cedula || c.persona?.cedula || "");
        if (ced) {
          orderRank.set(ced, idx);
        }
      });

      // Caso A: Tabla de Ascenso (filas <tr> dentro de <table>)
      const tableRows = Array.from(root.querySelectorAll("table tr")) as HTMLTableRowElement[];
      if (tableRows.length > 0) {
        const matchedRows: Array<{ rank: number; row: HTMLTableRowElement; parent: HTMLElement }> = [];
        tableRows.forEach((row) => {
          const text = row.textContent || "";
          const digitTokens = text.match(/\d[\d\.]{4,}/g) || [];
          let matchedRank: number | null = null;
          let isMilitaryRow = false;
          for (const token of digitTokens) {
            const clean = token.replace(/\D/g, "");
            if (clean.length >= 6) {
              isMilitaryRow = true;
              if (orderRank.has(clean)) {
                matchedRank = orderRank.get(clean) as number;
                break;
              }
            }
          }
          if (matchedRank !== null && row.parentElement) {
            matchedRows.push({ rank: matchedRank, row, parent: row.parentElement });
          } else if (isMilitaryRow) {
            // Si la fila tiene una cédula de militar eliminado -> remover del documento
            row.remove();
          }
        });

        if (matchedRows.length > 0) {
          matchedRows.sort((a, b) => a.rank - b.rank);
          const parentContainer = matchedRows[0].parent;
          matchedRows.forEach((item, i) => {
            const firstCell = item.row.querySelector("td, th");
            if (firstCell) {
              firstCell.textContent = `${i + 1}.`;
            }
            parentContainer.appendChild(item.row);
          });
          return root.innerHTML;
        }
      }

      // Caso B: Párrafos tradicionales
      const children = Array.from(root.children) as HTMLElement[];
      if (children.length === 0) return root.innerHTML;

      const slots: number[] = [];
      const matchedElements: Array<{ rank: number; el: HTMLElement }> = [];

      children.forEach((el, idx) => {
        const text = el.textContent || "";
        const digitTokens = text.match(/\d[\d\.]{4,}/g) || [];
        let matchedRank: number | null = null;
        let isMilitaryEl = false;

        for (const token of digitTokens) {
          const clean = token.replace(/\D/g, "");
          if (clean.length >= 6) {
            isMilitaryEl = true;
            if (orderRank.has(clean)) {
              matchedRank = orderRank.get(clean) as number;
              break;
            }
          }
        }

        if (matchedRank !== null) {
          slots.push(idx);
          matchedElements.push({ rank: matchedRank, el });
        } else if (isMilitaryEl) {
          el.remove();
        }
      });

      if (matchedElements.length === 0) return root.innerHTML;

      matchedElements.sort((a, b) => a.rank - b.rank);

      const reorderedChildren = Array.from(root.children) as HTMLElement[];
      slots.forEach((slotIdx, i) => {
        if (slotIdx < reorderedChildren.length && matchedElements[i]) {
          reorderedChildren[slotIdx] = matchedElements[i].el;
        }
      });

      root.innerHTML = "";
      reorderedChildren.forEach((el) => root.appendChild(el));
      return root.innerHTML;
    } catch (e) {
      console.error("Error reordenando HTML por orden de mérito:", e);
      return html;
    }
  }


  private removeCaseFromDocumentHtml(html: string, cedula: string): string {
    if (!html || !cedula) return html;
    try {
      const cleanTargetCedula = this.normalizeCedula(cedula);
      if (!cleanTargetCedula) return html;

      const parser = new DOMParser();
      const parsed = parser.parseFromString(
        `<div id="tpv-merit-root">${html}</div>`,
        "text/html"
      );
      const root = parsed.getElementById("tpv-merit-root");
      if (!root) return html;

      // 1. Caso Tabla (filas <tr>)
      const tableRows = Array.from(root.querySelectorAll("table tr")) as HTMLTableRowElement[];
      let foundInTable = false;
      if (tableRows.length > 0) {
        tableRows.forEach((row) => {
          const text = row.textContent || "";
          const digitTokens = text.match(/\d[\d\.]{4,}/g) || [];
          for (const token of digitTokens) {
            if (token.replace(/\D/g, "") === cleanTargetCedula) {
              row.remove();
              foundInTable = true;
              break;
            }
          }
        });

        if (foundInTable) {
          const remainingRows = Array.from(root.querySelectorAll("table tr")) as HTMLTableRowElement[];
          remainingRows.forEach((row, i) => {
            const firstCell = row.querySelector("td, th");
            if (firstCell && /^\s*\d+\.?\s*$/.test(firstCell.textContent || "")) {
              firstCell.textContent = `${i + 1}.`;
            }
          });
          return root.innerHTML;
        }
      }

      // 2. Caso elementos párrafo o div
      const children = Array.from(root.children) as HTMLElement[];
      children.forEach((el) => {
        const text = el.textContent || "";
        const digitTokens = text.match(/\d[\d\.]{4,}/g) || [];
        for (const token of digitTokens) {
          if (token.replace(/\D/g, "") === cleanTargetCedula) {
            el.remove();
            break;
          }
        }
      });

      return root.innerHTML;
    } catch (e) {
      console.error("Error al eliminar caso del HTML del documento:", e);
      return html;
    }
  }

  private addOrRestoreCaseInDocumentHtml(
    html: string,
    caso: any,
    orden: number
  ): string {
    if (!html || !caso) return html;
    try {
      const cleanTargetCedula = this.normalizeCedula(
        caso.cedula || caso.persona?.cedula || ""
      );
      if (!cleanTargetCedula) return html;

      const parser = new DOMParser();
      const parsed = parser.parseFromString(
        `<div id="tpv-merit-root">${html}</div>`,
        "text/html"
      );
      const root = parsed.getElementById("tpv-merit-root");
      if (!root) return html;

      const allText = root.textContent || "";
      const digitTokens = allText.match(/\d[\d\.]{4,}/g) || [];
      const alreadyExists = digitTokens.some(
        (t) => t.replace(/\D/g, "") === cleanTargetCedula
      );
      if (alreadyExists) return html;

      const tbody =
        root.querySelector("table tbody") || root.querySelector("table");
      const nombreCompleto = (
        caso.nombres_apellidos ||
        `${caso.nombres || ""} ${caso.apellidos || ""}`
      )
        .trim()
        .toUpperCase();
      const cedulaFormateada = this.formatCedulaConPuntoFinal(caso.cedula);

      if (tbody) {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td style="border: none; width: 1%; white-space: nowrap; padding: 2pt 0.3in 2pt 0; vertical-align: top; text-align: left;">${orden}.</td>
          <td style="border: none; padding: 2pt 12pt 2pt 0; vertical-align: top; text-align: left;">${nombreCompleto}</td>
          <td style="border: none; width: 1%; white-space: nowrap; padding: 2pt 0; vertical-align: top; text-align: right;">${cedulaFormateada}</td>
        `;
        tbody.appendChild(tr);
        return root.innerHTML;
      }

      const p = document.createElement("p");
      p.style.textIndent = "0";
      p.style.marginLeft = "40px";
      p.style.marginTop = "0";
      p.style.marginBottom = "6pt";
      p.innerHTML = `- ${caso.grado || "Ciudadano(a)"} <strong>${nombreCompleto}</strong>, C.I. N° <strong>${cedulaFormateada}</strong>`;
      root.appendChild(p);

      return root.innerHTML;
    } catch (e) {
      console.error("Error al restaurar caso en HTML del documento:", e);
      return html;
    }
  }
}
