import { Component, OnInit, Output, EventEmitter, Inject } from "@angular/core";
import {
  FormBuilder,
  FormGroup,
  Validators,
  AbstractControl,
} from "@angular/forms";
import { ROUTES } from "../sidebar/sidebar.component";
import { Location } from "@angular/common";
import { Router } from "@angular/router";

import { LoginService } from "src/app/services/seguridad/login.service";
import { MensajeService } from "src/app/services/util/mensaje.service";
import { ApiService, IAPICore } from "src/app/services/apicore/api.service";
import { UtilService } from "src/app/services/util/util.service";
import { Sha256Service } from "src/app/services/util/sha256";
import { NgbModal } from "@ng-bootstrap/ng-bootstrap";
import { environment } from "src/environments/environment";
import { WsSandraService } from "src/app/services/seguridad/ws-sandra.service";
import { DOCUMENT } from "@angular/common";
import { registerLocaleData } from "@angular/common";
import localeEs from "@angular/common/locales/es";

import { JwtHelperService } from "@auth0/angular-jwt";

registerLocaleData(localeEs);

export type TotpState =
  | "IDLE"
  | "QR_GENERATED_UNVERIFIED"
  | "VERIFYING"
  | "ACTIVE"
  | "DISABLING_CHALLENGE";

interface Change {
  usuario: string;
  clave: string;
  nueva: string;
  repite: string;
}

@Component({
  selector: "app-navbar",
  templateUrl: "./navbar.component.html",
  styleUrls: ["./navbar.component.scss"],
})
export class NavbarComponent implements OnInit {
  public focus;
  public listTitles: any[];
  public location: Location;
  @Output() onChange = new EventEmitter<any>();
  public nombre: string = "Analista";
  public alerta: boolean = false;
  public usuario: string = "";
  public cedula: string = "";
  public correo: string = "";
  public fecha: Date = new Date();

  public showClave = false;
  public showNueva = false;
  public showRepite = false;

  public changePasswordForm: FormGroup;

  public Change: Change = {
    usuario: "",
    clave: "",
    nueva: "",
    repite: "",
  };

  // Password Strength properties
  public passwordStrength: number = 0;
  public passwordStrengthLabel: string = "Sin seguridad";
  public passwordStrengthColor: string = "";
  public passwordStrengthWidth: number = 0;

  // Propiedades de Seguridad (Tabs y Máquina de Estados 2FA / TOTP)
  public activeSecurityTab: "password" | "totp" = "password";
  public totpState: TotpState = "IDLE";
  public showTotpSection: boolean = false;
  public showTotpQrPreview: boolean = false;
  public totpQrCodeUrl: string = "";
  public totpSecret: string = "";
  public isTotpSecretCopied: boolean = false;
  public isTotpActive: boolean = false;
  public isGeneratingTotp: boolean = false;

  // Flujo de confirmación en tiempo real al crear un nuevo TOTP (gtotp)
  public isTotpPendingConfirm: boolean = false;
  public confirmOtp: string[] = ["", "", "", "", "", ""];
  public isConfirmOtpInvalid: boolean = false;
  public isConfirmOtpSuccess: boolean = false;
  public isVerifyingConfirmTotp: boolean = false;
  public confirmOtpErrorMsg: string = "";
  public showExitTotpWarning: boolean = false;
  public isRollingBackTotp: boolean = false;

  // Flujo de verificación 6 dígitos antes de desactivar TOTP (_SYS_UUserTOTP)
  public showDisableTotpVerify: boolean = false;
  public disableOtp: string[] = ["", "", "", "", "", ""];
  public isDisableOtpInvalid: boolean = false;
  public isDisableOtpSuccess: boolean = false;
  public isVerifyingDisableTotp: boolean = false;
  public disableOtpErrorMsg: string = "";

  public get pendingTotpVerification(): boolean {
    return (
      this.isTotpPendingConfirm ||
      this.totpState === "QR_GENERATED_UNVERIFIED"
    );
  }

  public booleanIsSidenav = false;

  public xAPI: IAPICore = {
    funcion: "",
    parametros: "",
  };

  public token;
  public tipo;
  public blCargando = false;

  constructor(
    location: Location,
    private msj: MensajeService,
    private fb: FormBuilder,
    private loginService: LoginService,
    private apiService: ApiService,
    private utilservice: UtilService,
    private modalService: NgbModal,
    private sha256: Sha256Service,
    private ws: WsSandraService,
    private router: Router,
    @Inject(DOCUMENT) private document: Document,
  ) {
    this.location = location;
  }

  ngOnInit() {
    this.initForm();

    this.listTitles = ROUTES.filter((listTitle) => listTitle);

    this.nombre = this.loginService.Usuario.nombre;
    this.cedula = this.loginService.Usuario.cedula;
    this.correo = this.loginService.Usuario.correo;

    setInterval(() => {
      this.fecha = new Date();
    }, 1000);

    this.verificarDepartamentoResoluciones();

    this.msj.contenido$.subscribe((e) => {
      // console.log(e)
      this.alerta = e.valor;

      // Guardar el estado en sessionStorage para persistencia
      if (this.estaEnResoluciones()) {
        this.alerta = e.valor;
        sessionStorage.setItem("alertaEstado", JSON.stringify(e.valor));
      }
    });

    // Recuperar el estado guardado si existe
    if (this.estaEnResoluciones()) {
      const estadoGuardado = sessionStorage.getItem("alertaEstado");
      if (estadoGuardado) {
        this.alerta = JSON.parse(estadoGuardado);
      }
    } else {
      // Si no estamos en resoluciones, forzar a false
      this.alerta = false;
      sessionStorage.removeItem("alertaEstado");
    }

    this.accionesGenerales();
  }

  initForm() {
    this.changePasswordForm = this.fb.group(
      {
        clave: ["", Validators.required],
        nueva: [
          "",
          [
            Validators.required,
            Validators.minLength(8),
            Validators.maxLength(16),
            Validators.pattern(
              /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,16}$/,
            ),
          ],
        ],
        repite: ["", Validators.required],
      },
      {
        validators: this.checkPasswords, // Nota: es 'validators' en plural para FormBuilder
      },
    );

    // Suscribirse a cambios para que la validación de "Repetir" sea instantánea al cambiar "Nueva"
    this.changePasswordForm.get("nueva").valueChanges.subscribe(() => {
      this.changePasswordForm.get("repite").updateValueAndValidity();
    });
  }

  checkPasswords(group: AbstractControl) {
    const nueva = group.get("nueva").value;
    const repite = group.get("repite").value;
    return nueva === repite ? null : { notSame: true };
  }

  // Método para verificar si estamos en el departamento de resoluciones
  private verificarDepartamentoResoluciones(): void {
    if (!this.estaEnResoluciones()) {
      this.alerta = false;
      sessionStorage.removeItem("alertaEstado");
    }
  }

  // Método para verificar si estamos en el departamento de resoluciones
  private estaEnResoluciones(): boolean {
    const currentPath = this.location.path();
    // Ajusta estas rutas según tus necesidades exactas
    return (
      currentPath.includes("/resoluciones") ||
      currentPath.includes("/rsalertas") ||
      currentPath.includes("/rsconsulta")
    );
  }

  open(content) {
    this.modalService.open(content);
  }

  getTitle() {
    var titlee = this.location.prepareExternalUrl(this.location.path());
    if (titlee.charAt(0) === "#") {
      titlee = titlee.slice(1);
    }

    for (var item = 0; item < this.listTitles.length; item++) {
      if (this.listTitles[item].path === titlee) {
        return this.listTitles[item].title;
      }
    }
    return "Principal";
  }

  onChangeSidenav() {
    this.booleanIsSidenav = !this.booleanIsSidenav;
    this.onChange.emit(true);
  }

  cerrar() {
    this.loginService.logout();
  }

  // 3. Asegura que el Modal inicialice todo correctamente
  ModalChangePassword(modal) {
    this.changePasswordForm.reset();
    // Reiniciamos valores de fuerza de contraseña
    this.passwordStrengthWidth = 0;
    this.passwordStrengthLabel = "Sin seguridad";
    this.passwordStrengthColor = "";
    this.activeSecurityTab = "password";
    this.cancelarDesactivarTotp();
    this.resetConfirmOtpState();
    this.showExitTotpWarning = false;
    this.showTotpQrPreview = false;
    this.showClave = false;
    this.showNueva = false;
    this.showRepite = false;
    this.totpState = this.isTotpActive ? "ACTIVE" : "IDLE";

    this.Change.usuario = this.loginService.Usuario.usuario;

    this.modalService.open(modal, {
      centered: true,
      size: "lg",
      backdrop: true,
      keyboard: true,
      beforeDismiss: () => this.canDismissSecurityModal(),
      windowClass: "fondo-modal modal-security-corp",
    });

    this.enfocarInputPassword();
  }

  /**
   * Guardia de cierre (canDeactivate del modal): intercepta Escape, clic fuera
   * del modal (backdrop) y botón X mientras exista un QR sin verificar.
   */
  private canDismissSecurityModal(): boolean {
    if (
      this.isVerifyingDisableTotp ||
      this.isVerifyingConfirmTotp ||
      this.isGeneratingTotp ||
      this.isRollingBackTotp
    ) {
      return false;
    }

    if (this.pendingTotpVerification) {
      this.activeSecurityTab = "totp";
      this.showExitTotpWarning = true;
      this.enfocarConfirmOtp();
      return false;
    }

    return true;
  }

  private enfocarInputPassword() {
    setTimeout(() => {
      const el = this.document.getElementById(
        "sec-clave-actual",
      ) as HTMLInputElement;
      if (el) el.focus();
    }, 90);
  }

  selectSecurityTab(tab: "password" | "totp") {
    if (this.pendingTotpVerification && tab === "password") {
      this.showExitTotpWarning = true;
      this.enfocarConfirmOtp();
      return;
    }
    this.activeSecurityTab = tab;
    if (tab === "password") {
      this.enfocarInputPassword();
    } else if (tab === "totp") {
      if (this.isTotpActive && !this.totpQrCodeUrl && this.totpSecret) {
        this.activarSinEvento();
      }
      if (this.pendingTotpVerification) {
        this.enfocarConfirmOtp();
      } else if (this.showDisableTotpVerify) {
        setTimeout(() => {
          const first = this.document.querySelector(
            ".sec-otp-box",
          ) as HTMLInputElement;
          if (first) first.focus();
        }, 60);
      }
    }
  }

  get pwdVal(): string {
    return (this.changePasswordForm?.get("nueva")?.value || "") as string;
  }
  get pwdHasLength(): boolean {
    return this.pwdVal.length >= 8 && this.pwdVal.length <= 16;
  }
  get pwdHasUpper(): boolean {
    return /[A-Z]/.test(this.pwdVal);
  }
  get pwdHasLower(): boolean {
    return /[a-z]/.test(this.pwdVal);
  }
  get pwdHasNumber(): boolean {
    return /[0-9]/.test(this.pwdVal);
  }
  get pwdHasSymbol(): boolean {
    return /[@$!%*?&]/.test(this.pwdVal);
  }

  async ChangesPassword() {
    if (this.changePasswordForm.invalid) {
      this.utilservice.AlertMini(
        "top-end",
        "error",
        "Verifique los campos del formulario",
        3000,
      );
      this.changePasswordForm.markAllAsTouched();
      return;
    }

    if (!this.Change.usuario) {
      this.utilservice.AlertMini(
        "top-end",
        "error",
        "No existe un usuario",
        3000,
      );
      return;
    }

    const formValues = this.changePasswordForm.value;
    let claveHash = "";
    let nuevaHash = "";

    await this.sha256.hash(formValues.clave).then((hash) => {
      claveHash = hash;
    });

    await this.sha256.hash(formValues.nueva).then((hash) => {
      nuevaHash = hash;
    });

    let xApi = {
      funcion: environment.funcion.ACTUALIZAR_CLAVE_USUARIO,
      parametros: `${this.Change.usuario},${claveHash},${nuevaHash}`,
    };

    this.apiService.Ejecutar(xApi).subscribe(
      (data) => {
        this.clearModal();
        if (data.ModifiedCount > 0) {
          this.utilservice.AlertMini(
            "top-end",
            "success",
            "Contraseña actualizada exitosamente",
            3000,
          );
          this.cerrar();
        }
      },
      (error) => {
        // console.log(error)
        this.clearModal();
      },
    );
  }

  clearModal() {
    this.changePasswordForm.reset();
    this.modalService.dismissAll();
  }

  // ... (dentro de la clase NavbarComponent)

  /**
   * Activa o solicita desactivación segura (con código de 6 dígitos) de 2FA/TOTP.
   */
  toggleTotp(event: any) {
    const isChecked = event.target.checked;

    if (isChecked) {
      this.cancelarDesactivarTotp();
      this.showTotpSection = true;
      this.generateTotp();
    } else {
      // Si el TOTP ya existe, revertir el switch visualmente y exigir código de 6 dígitos primero
      event.target.checked = true;
      this.iniciarDesactivarTotp();
    }
  }

  /**
   * Inicia la creación de TOTP por primera vez (o cuando no existe).
   */
  activarNuevoTotp() {
    if (this.isGeneratingTotp || this.isTotpActive) return;
    this.cancelarDesactivarTotp();
    this.showTotpSection = true;
    this.generateTotp();
  }

  /**
   * Abre el panel de confirmación con código de 6 dígitos antes de llamar a _SYS_UUserTOTP.
   */
  iniciarDesactivarTotp() {
    this.totpState = "DISABLING_CHALLENGE";
    this.showDisableTotpVerify = true;
    this.isDisableOtpInvalid = false;
    this.isDisableOtpSuccess = false;
    this.disableOtpErrorMsg = "";
    this.disableOtp = ["", "", "", "", "", ""];

    setTimeout(() => {
      const inputs = this.document.querySelectorAll(
        ".sec-otp-box",
      ) as NodeListOf<HTMLInputElement>;
      inputs.forEach((i) => (i.value = ""));
      if (inputs.length > 0) {
        inputs[0].focus();
      }
    }, 60);
  }

  cancelarDesactivarTotp() {
    this.showDisableTotpVerify = false;
    this.isDisableOtpInvalid = false;
    this.isDisableOtpSuccess = false;
    this.isVerifyingDisableTotp = false;
    this.disableOtpErrorMsg = "";
    this.disableOtp = ["", "", "", "", "", ""];
    if (this.isTotpActive) {
      this.totpState = "ACTIVE";
    }
    const inputs = this.document.querySelectorAll(
      ".sec-otp-box",
    ) as NodeListOf<HTMLInputElement>;
    inputs.forEach((i) => (i.value = ""));
  }

  onSecOtpPaste(event: ClipboardEvent) {
    event.preventDefault();
    const pastedData = event.clipboardData?.getData("text").trim();
    if (pastedData && /^[0-9]{6}$/.test(pastedData)) {
      const inputs = Array.from(
        this.document.querySelectorAll(".sec-otp-box"),
      ) as HTMLInputElement[];
      const digits = pastedData.split("");
      inputs.forEach((input, idx) => {
        if (digits[idx]) {
          input.value = digits[idx];
        }
      });
      this.disableOtp = digits;
      if (inputs.length > 0) {
        inputs[inputs.length - 1].focus();
        this.verificarYEliminarTotp();
      }
    }
  }

  onSecOtpInput(event: any, index: number, nextInput: HTMLInputElement | null) {
    const input = event.target as HTMLInputElement;
    const raw = (input.value || "").replace(/\D/g, "");
    const value = raw.slice(-1);
    input.value = value;

    if (!value) {
      this.disableOtp[index] = "";
      return;
    }

    this.disableOtp[index] = value;
    this.disableOtpErrorMsg = "";

    if (nextInput) {
      nextInput.focus();
      nextInput.select();
    }

    const code = this.obtenerCodigoSecOtp();
    if (code.length === 6) {
      this.verificarYEliminarTotp();
    }
  }

  onSecOtpKeydown(
    event: KeyboardEvent,
    index: number,
    prevInput: HTMLInputElement | null,
    nextInput: HTMLInputElement | null = null,
  ) {
    const input = event.target as HTMLInputElement;
    if (event.key === "Backspace") {
      if (!input.value && prevInput) {
        prevInput.focus();
        prevInput.select();
      } else {
        this.disableOtp[index] = "";
      }
    } else if (event.key === "ArrowLeft" && prevInput) {
      event.preventDefault();
      prevInput.focus();
      prevInput.select();
    } else if (event.key === "ArrowRight" && nextInput) {
      event.preventDefault();
      nextInput.focus();
      nextInput.select();
    }
  }

  // =========================================================================
  // CONFIRMACIÓN EN TIEMPO REAL DEL NUEVO TOTP (gtotp) Y REVERSIÓN SEGURA
  // =========================================================================

  private resetConfirmOtpState() {
    this.confirmOtp = ["", "", "", "", "", ""];
    this.isConfirmOtpInvalid = false;
    this.isConfirmOtpSuccess = false;
    this.isVerifyingConfirmTotp = false;
    this.confirmOtpErrorMsg = "";
    const inputs = this.document.querySelectorAll(
      ".sec-confirm-otp-box",
    ) as NodeListOf<HTMLInputElement>;
    inputs.forEach((i) => (i.value = ""));
  }

  private enfocarConfirmOtp() {
    setTimeout(() => {
      const inputs = this.document.querySelectorAll(
        ".sec-confirm-otp-box",
      ) as NodeListOf<HTMLInputElement>;
      if (inputs.length > 0) {
        inputs[0].focus();
      }
    }, 60);
  }

  onConfirmOtpPaste(event: ClipboardEvent) {
    event.preventDefault();
    const pastedData = (event.clipboardData?.getData("text") || "")
      .replace(/\D/g, "")
      .trim();
    if (pastedData.length === 6) {
      const inputs = Array.from(
        this.document.querySelectorAll(".sec-confirm-otp-box"),
      ) as HTMLInputElement[];
      const digits = pastedData.split("");
      inputs.forEach((input, idx) => {
        if (digits[idx]) input.value = digits[idx];
      });
      this.confirmOtp = digits;
      this.confirmOtpErrorMsg = "";
      if (inputs.length > 0) {
        inputs[inputs.length - 1].focus();
        this.confirmarActivacionTotp();
      }
    }
  }

  onConfirmOtpInput(
    event: any,
    index: number,
    nextInput: HTMLInputElement | null,
  ) {
    const input = event.target as HTMLInputElement;
    const raw = (input.value || "").replace(/\D/g, "");
    const value = raw.slice(-1);
    input.value = value;

    if (!value) {
      this.confirmOtp[index] = "";
      return;
    }

    this.confirmOtp[index] = value;
    this.confirmOtpErrorMsg = "";
    this.showExitTotpWarning = false;

    if (nextInput) {
      nextInput.focus();
      nextInput.select();
    }

    const code = this.obtenerCodigoConfirmOtp();
    if (code.length === 6) {
      this.confirmarActivacionTotp();
    }
  }

  onConfirmOtpKeydown(
    event: KeyboardEvent,
    index: number,
    prevInput: HTMLInputElement | null,
    nextInput: HTMLInputElement | null = null,
  ) {
    const input = event.target as HTMLInputElement;
    if (event.key === "Backspace") {
      if (!input.value && prevInput) {
        prevInput.focus();
        prevInput.select();
      } else {
        this.confirmOtp[index] = "";
      }
    } else if (event.key === "ArrowLeft" && prevInput) {
      event.preventDefault();
      prevInput.focus();
      prevInput.select();
    } else if (event.key === "ArrowRight" && nextInput) {
      event.preventDefault();
      nextInput.focus();
      nextInput.select();
    }
  }

  private obtenerCodigoConfirmOtp(): string {
    const inputs = Array.from(
      this.document.querySelectorAll(".sec-confirm-otp-box"),
    ) as HTMLInputElement[];
    return inputs.map((i) => i.value).join("");
  }

  private manejarErrorConfirmOtp(mensaje: string) {
    this.isConfirmOtpInvalid = true;
    this.confirmOtpErrorMsg = mensaje;
    this.confirmOtp = ["", "", "", "", "", ""];

    const inputs = this.document.querySelectorAll(
      ".sec-confirm-otp-box",
    ) as NodeListOf<HTMLInputElement>;
    inputs.forEach((i) => (i.value = ""));

    setTimeout(() => {
      if (inputs.length > 0) inputs[0].focus();
    }, 0);
    setTimeout(() => {
      this.isConfirmOtpInvalid = false;
    }, 520);

    this.utilservice.AlertMini("top-end", "error", mensaje, 3500);
  }

  /**
   * Valida en tiempo real el código de 6 dígitos del nuevo QR generado por gtotp
   * para confirmar que el usuario escaneó correctamente el código antes de salir.
   */
  confirmarActivacionTotp() {
    const otpCode = this.obtenerCodigoConfirmOtp();
    if (otpCode.length !== 6 || this.isVerifyingConfirmTotp) {
      if (otpCode.length < 6) {
        this.confirmOtpErrorMsg =
          "Ingrese los 6 dígitos generados por su aplicación autenticadora.";
      }
      return;
    }

    const currentToken = sessionStorage.getItem("token") || "";
    if (!currentToken) {
      this.manejarErrorConfirmOtp("No se encontró una sesión activa válida.");
      return;
    }

    this.isVerifyingConfirmTotp = true;
    this.totpState = "VERIFYING";
    this.confirmOtpErrorMsg = "";

    this.apiService.Validar_TOTP(otpCode, currentToken).subscribe(
      (data) => {
        this.isVerifyingConfirmTotp = false;
        if (data && data.msj === "Ok") {
          this.isConfirmOtpSuccess = true;
          setTimeout(() => {
            this.isTotpPendingConfirm = false;
            this.showExitTotpWarning = false;
            this.isTotpActive = true;
            this.totpState = "ACTIVE";
            this.showTotpSection = true;
            this.showTotpQrPreview = false;
            this.resetConfirmOtpState();
            this.utilservice.AlertMini(
              "top-end",
              "success",
              "¡2FA confirmado y activado correctamente!",
              3500,
            );
          }, 700);
        } else {
          this.totpState = "QR_GENERATED_UNVERIFIED";
          this.manejarErrorConfirmOtp(
            data?.msj || "Código incorrecto. Verifique el código en su app.",
          );
        }
      },
      (error) => {
        this.isVerifyingConfirmTotp = false;
        this.totpState = "QR_GENERATED_UNVERIFIED";
        const msg =
          error?.error?.msj ||
          "Código incorrecto o expirado. Verifique e intente de nuevo.";
        this.manejarErrorConfirmOtp(msg);
      },
    );
  }

  /**
   * Intercepta el cierre o cancelación del modal. Si hay un TOTP recién generado
   * pendiente de confirmación, exige confirmar los 6 dígitos u omitir (lo cual
   * ejecuta _SYS_UUserTOTP en tiempo real para borrar el token creado).
   */
  intentarCerrarModal(modal: any) {
    if (
      this.isVerifyingDisableTotp ||
      this.isVerifyingConfirmTotp ||
      this.isGeneratingTotp ||
      this.isRollingBackTotp
    ) {
      return;
    }

    if (this.isTotpPendingConfirm) {
      this.activeSecurityTab = "totp";
      this.showExitTotpWarning = true;
      this.enfocarConfirmOtp();
      return;
    }

    modal.dismiss("Close");
  }

  continuarConfirmacionTotp() {
    this.showExitTotpWarning = false;
    this.enfocarConfirmOtp();
  }

  /**
   * Si el usuario omite o cancela sin confirmar el QR generado, invoca en tiempo
   * real _SYS_UUserTOTP para eliminar el secreto TOTP creado en backend.
   */
  omitirYDescartarTotpPendiente(modal?: any) {
    if (this.isRollingBackTotp) return;

    if (!this.totpSecret) {
      this.isTotpPendingConfirm = false;
      this.showExitTotpWarning = false;
      this.resetConfirmOtpState();
      if (modal) modal.dismiss("Discard");
      return;
    }

    this.isRollingBackTotp = true;
    this.xAPI = {} as IAPICore;
    this.xAPI.funcion = environment.funcion.ACTUALIZAR_TOTP;
    this.xAPI.parametros = this.totpSecret;

    this.apiService.Ejecutar(this.xAPI).subscribe(
      () => {
        this.isRollingBackTotp = false;
        this.isTotpPendingConfirm = false;
        this.showExitTotpWarning = false;
        this.isTotpActive = false;
        this.totpState = "IDLE";
        this.showTotpSection = false;
        this.showTotpQrPreview = false;
        this.totpQrCodeUrl = "";
        this.totpSecret = "";
        this.resetConfirmOtpState();
        this.utilservice.AlertMini(
          "top-end",
          "info",
          "Activación 2FA descartada. El token generado fue eliminado.",
          3500,
        );
        if (modal) modal.dismiss("Discard");
      },
      (error) => {
        this.isRollingBackTotp = false;
        console.error("Error al revertir TOTP pendiente (_SYS_UUserTOTP):", error);
        this.utilservice.AlertMini(
          "top-end",
          "error",
          "No se pudo revertir el código TOTP pendiente. Intente nuevamente.",
          4000,
        );
      },
    );
  }

  private obtenerCodigoSecOtp(): string {
    const inputs = Array.from(
      this.document.querySelectorAll(".sec-otp-box"),
    ) as HTMLInputElement[];
    return inputs.map((i) => i.value).join("");
  }

  private manejarErrorSecOtp(mensaje: string) {
    this.isDisableOtpInvalid = true;
    this.disableOtpErrorMsg = mensaje;
    this.disableOtp = ["", "", "", "", "", ""];

    const inputs = this.document.querySelectorAll(
      ".sec-otp-box",
    ) as NodeListOf<HTMLInputElement>;
    inputs.forEach((i) => (i.value = ""));

    setTimeout(() => {
      if (inputs.length > 0) inputs[0].focus();
    }, 0);
    setTimeout(() => {
      this.isDisableOtpInvalid = false;
    }, 520);

    this.utilservice.AlertMini("top-end", "error", mensaje, 3500);
  }

  /**
   * Valida primero el código TOTP de 6 dígitos (igual que en login) y solo si
   * es válido ejecuta _SYS_UUserTOTP (limpiarTotp).
   */
  verificarYEliminarTotp() {
    const otpCode = this.obtenerCodigoSecOtp();
    if (otpCode.length !== 6 || this.isVerifyingDisableTotp) {
      if (otpCode.length < 6) {
        this.disableOtpErrorMsg = "Ingrese los 6 dígitos de su aplicación autenticadora.";
      }
      return;
    }

    const currentToken = sessionStorage.getItem("token") || "";
    if (!currentToken) {
      this.manejarErrorSecOtp("No se encontró una sesión activa válida.");
      return;
    }

    this.isVerifyingDisableTotp = true;
    this.totpState = "VERIFYING";
    this.disableOtpErrorMsg = "";

    this.apiService.Validar_TOTP(otpCode, currentToken).subscribe(
      (data) => {
        if (data && data.msj === "Ok") {
          this.isDisableOtpSuccess = true;
          setTimeout(() => {
            this.limpiarTotp();
          }, 550);
        } else {
          this.isVerifyingDisableTotp = false;
          this.totpState = "DISABLING_CHALLENGE";
          this.manejarErrorSecOtp(
            data?.msj || "Código TOTP inválido. Verifique e intente nuevamente.",
          );
        }
      },
      (error) => {
        this.isVerifyingDisableTotp = false;
        this.totpState = "DISABLING_CHALLENGE";
        const msg =
          error?.error?.msj ||
          "Código incorrecto o expirado. Inténtelo nuevamente.";
        this.manejarErrorSecOtp(msg);
      },
    );
  }

  /**
   * Llama al backend para generar un nuevo secreto y código QR para TOTP.
   * Queda en estado pendiente de confirmación hasta validar los 6 dígitos en tiempo real.
   */
  async generateTotp() {
    this.isGeneratingTotp = true;
    this.totpQrCodeUrl = "";
    this.totpSecret = "";
    this.showExitTotpWarning = false;
    this.resetConfirmOtpState();

    this.apiService.GenerarQR_TOTP("base64").subscribe(
      (data) => {
        this.isGeneratingTotp = false;
        this.totpQrCodeUrl = data.contenido;
        this.totpSecret = data.msj;
        this.isTotpPendingConfirm = true;
        this.isTotpActive = false;
        this.totpState = "QR_GENERATED_UNVERIFIED";
        this.showTotpSection = true;
        this.showTotpQrPreview = true;
        this.enfocarConfirmOtp();
      },
      (error) => {
        this.isGeneratingTotp = false;
        console.error("Error al generar el código TOTP", error);
        this.utilservice.AlertMini(
          "top-end",
          "error",
          "No se pudo generar el código 2FA.",
          4000,
        );
        this.showTotpSection = false;
      },
    );
  }

  async limpiarTotp() {
    this.xAPI = {} as IAPICore;
    this.xAPI.funcion = environment.funcion.ACTUALIZAR_TOTP;
    this.xAPI.parametros = this.totpSecret;

    this.apiService.Ejecutar(this.xAPI).subscribe(
      (data) => {
        this.isVerifyingDisableTotp = false;
        this.showTotpSection = false;
        this.showTotpQrPreview = false;
        this.isTotpActive = false;
        this.totpState = "IDLE";
        this.totpQrCodeUrl = "";
        this.totpSecret = "";
        this.cancelarDesactivarTotp();
        this.utilservice.AlertMini(
          "top-end",
          "success",
          "Autenticación de Dos Factores (2FA) desactivada correctamente.",
          3500,
        );
      },
      (error) => {
        this.isVerifyingDisableTotp = false;
        console.error("Error al actualizar TOTP (_SYS_UUserTOTP):", error);
        this.utilservice.AlertMini(
          "top-end",
          "error",
          "El código fue validado, pero ocurrió un error al desactivar el 2FA.",
          4000,
        );
      },
    );
  }

  /**
   * Copia la clave secreta de TOTP al portapapeles del usuario.
   */
  copyTotpSecret() {
    if (!this.totpSecret) return;

    navigator.clipboard
      .writeText(this.totpSecret)
      .then(() => {
        this.isTotpSecretCopied = true;
        setTimeout(() => {
          this.isTotpSecretCopied = false;
        }, 2500);
      })
      .catch((err) => {
        console.error("Error al copiar la clave TOTP:", err);
        this.utilservice.AlertMini(
          "top-end",
          "error",
          "No se pudo copiar la clave.",
          3000,
        );
      });
  }

  /**
   * Check Password Strength
   * @param password
   */
  checkPasswordStrength(password: string): void {
    const checks = [
      /.{8,}/, // Mínimo 8 caracteres
      /[A-Z]/, // Al menos una mayúscula
      /[a-z]/, // Al menos una minúscula
      /[0-9]/, // Al menos un número
      /[@$!%*?&]/, // Al menos un símbolo
    ];

    const result = checks.reduce((score, regex) => {
      return score + (regex.test(password) ? 20 : 0);
    }, 0);

    this.passwordStrengthWidth = result;

    if (result < 40) {
      this.passwordStrengthLabel = "Débil";
      this.passwordStrengthColor = "bg-danger";
    } else if (result < 80) {
      this.passwordStrengthLabel = "Media";
      this.passwordStrengthColor = "bg-warning";
    } else if (result < 100) {
      this.passwordStrengthLabel = "Buena";
      this.passwordStrengthColor = "bg-info";
    } else {
      this.passwordStrengthLabel = "Fuerte";
      this.passwordStrengthColor = "bg-success";
    }
  }

  activarSinEvento() {
    this.isTotpActive = true;
    this.totpState = "ACTIVE";
    this.apiService.GetImageQR(this.totpSecret).subscribe(
      (data) => {
        console.log(data);
        this.totpQrCodeUrl = data.contenido;
      },
      (error) => {
        console.error("Error al generar el código TOTP", error);
      },
    );
  }

  accionesGenerales() {
    const token = sessionStorage.getItem("token");
    if (token !== null) {
      try {
        const helper = new JwtHelperService();
        const decodedToken = helper.decodeToken(token);
        this.token = decodedToken;
        this.usuario = this.token.Usuario;

        // this.token = jwt_decode(token);
        // this.usuario = this.token.Usuario.usuario;
        this.tipo = this.token.Usuario.nombre;
        if (
          this.token.Usuario.token !== undefined &&
          this.token.Usuario.token !== ""
        ) {
          this.showTotpSection = true;
          this.totpSecret = this.token.Usuario.token;
          this.activarSinEvento();
        }

        // console.log(this.token.Usuario)
        this.ws.Run(this.token.usuario);
      } catch (error) {
        console.error("Error decoding token in Navbar:", error);
        // Optional: Redirect to login or handle invalid session
      }
    } else {
      // Handle case where there is no token (e.g. redirect to login)
      // For now, ensure variables used later are safe
      this.usuario = "";
    }
  }
}
