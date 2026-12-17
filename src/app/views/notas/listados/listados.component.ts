import { Component, OnInit, ViewChild} from '@angular/core';
import { PageEvent } from '@angular/material/paginator';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { AngularFileUploaderComponent } from 'angular-file-uploader';
import { ToastrService } from 'ngx-toastr';
import { NgxUiLoaderService } from 'ngx-ui-loader';
import { ApiService, DocumentoAdjunto, IAPICore } from 'src/app/services/apicore/api.service';
import { LoginService } from 'src/app/services/seguridad/login.service';
import Swal from 'sweetalert2';
import jsPDF from 'jspdf';


@Component({
  selector: 'app-listados',
  templateUrl: './listados.component.html',
  styleUrls: ['./listados.component.scss']
})
export class ListadosComponent implements OnInit {

  @ViewChild('fileUpload1')

  private fileUpload1: AngularFileUploaderComponent;




  public paginador = 10
  public focus;
  public hashcontrol = ''
  public numControl = ''

  public archivos = []


  public buscar: string = ''
  lst = []
  lengthOfi = 0;
  pageSizeOfi = 10;
  pageSizeOptions: number[] = [5, 10, 25, 100];

  public lstNotaEntrega = [] //Listado Original
  public reportEntrega = []

  public buzon = []
  public placement = 'bottom'
  public longitud = 0;
  public pageSize = 10;

  public DocAdjunto: DocumentoAdjunto = {
    documento: '',
    archivo: '',
    usuario: ''
  }

  public llave: string = ''

  // MatPaginator Output
  pageEvent: PageEvent;
  public xAPI: IAPICore = {
    funcion: 'WKF_CNotaEntrega',
    parametros: '0'
  }

  constructor(private apiService: ApiService,
    private loginService: LoginService,
    private ngxService: NgxUiLoaderService,
    private toastrService: ToastrService,
    private modalService: NgbModal) { }

  ngOnInit(): void {
    this.listarBuzon()
  }


  async listarBuzon(): Promise<void> {

    this.ngxService.startLoader("loader-aceptar")
    try {
      this.apiService.Ejecutar(this.xAPI).subscribe(
        (data) => {
          console.log(data)
          data.Cuerpo.map((e) => {
            this.buzon.push(e)
            return e
          });
          this.longitud = this.buzon.length;
          if (this.longitud > 0) {

            this.lstNotaEntrega = this.buzon;
            this.pageSize = 10;
            this.recorrerElementos(0);
          }
          this.ngxService.stopLoader("loader-aceptar")
        },
        (error) => {
          this.ngxService.stopLoader("loader-aceptar")
        }
      )
    } catch (error) {
      console.error(error)
      this.ngxService.stopLoader("loader-aceptar")
    }
  }

  //recorrerElementos para paginar listados
  recorrerElementos(pagina: number) {
    let pag = this.pageSize * pagina
    this.buzon = this.lstNotaEntrega.slice(pag, pag + this.pageSize)

  }

  pageChangeEvent(e) {
    this.pageSize = e.pageSize
    this.recorrerElementos(e.pageIndex)
  }

  open(content, id) {
    this.numControl = id
    this.hashcontrol = btoa("D" + this.numControl) //Cifrar documentos
    this.modalService.open(content);

  }

  fileSelected(e) {
    this.archivos.push(e.target.files[0])
  }


  async SubirArchivo(e) {
    var frm = new FormData(document.forms.namedItem("forma"))
    // try {
    //   await this.apiService.EnviarArchivos(frm).subscribe(
    //     (data) => {
    //       this.xAPI.funcion = 'WKF_ADocumentoAdjunto'
    //       this.xAPI.parametros = ''
    //       this.DocAdjunto.archivo = this.archivos[0].name
    //       this.DocAdjunto.usuario = this.loginService.Usuario.id
    //       this.DocAdjunto.documento = this.numControl
    //       this.xAPI.valores = JSON.stringify(this.DocAdjunto)
    //       this.apiService.Ejecutar(this.xAPI).subscribe(
    //         (xdata) => {
    //           if (xdata.tipo == 1) {
    //             this.toastrService.success(
    //               'Tu archivo ha sido cargado con exito ',
    //               `GDoc Registro`
    //             );

    //           } else {
    //             this.toastrService.info(xdata.msj, `GDoc Wkf.Documento.Adjunto`);
    //           }
    //         },
    //         (error) => {
    //           this.toastrService.error(error, `GDoc Wkf.Documento.Adjunto`);
    //         }
    //       )
    //     }
    //   )
    // } catch (error) {
    //   console.error(error)
    // }

  }



  protected aceptar(msj: string) {

    Swal.fire({
      title: 'Imprimir nota de entrega # ' + msj,
      text: "¿Desde el PDF o Base de Datos?",
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#3085d6',
      cancelButtonColor: '#d33',
      confirmButtonText: 'PDF',
      cancelButtonText: 'Base de datos',
      allowEscapeKey: true,
    }).then((result) => {
      if (result.isConfirmed) {
        this.generarPdfNotaEntrega(msj);
      } else if (result.dismiss === Swal.DismissReason.cancel) {
        this.imprimir();
      }
    });
  }

  notaEntrega(llave: string) {
    this.llave = llave;
    this.xAPI.funcion = 'WKF_CNotaEntregaDetalles';
    this.xAPI.parametros = llave;

    this.ngxService.startLoader("loader-aceptar");

    this.apiService.Ejecutar(this.xAPI).subscribe(
      (data) => {
        this.reportEntrega = Array.isArray(data?.Cuerpo) ? data.Cuerpo : [];
        this.ngxService.stopLoader("loader-aceptar");
        if (this.reportEntrega.length === 0) {
          this.toastrService.warning(
            'No se encontraron registros para esta nota de entrega.',
            'Notas de Entrega',
          );
          return;
        }
        this.aceptar(llave);
      },
      (error) => {
        console.error('Error al consultar detalles de nota de entrega:', error);
        this.ngxService.stopLoader("loader-aceptar");
        this.toastrService.error(
          'No se pudieron obtener los detalles de la nota de entrega.',
          'Error',
        );
      }
    );
  }

  generarPdfNotaEntrega(llave: string) {
    const registros = this.reportEntrega || [];
    if (registros.length === 0) {
      this.toastrService.warning(
        'No hay registros para generar el PDF de la nota de entrega.',
        'Notas de Entrega',
      );
      return;
    }

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'letter',
    });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const marginX = 12;
    const tableW = pageW - marginX * 2;
    const colWidths = [10, 28, 28, 24, 64, tableW - (10 + 28 + 28 + 24 + 64)];
    const headers = ['#', 'N-CONTROL', 'N-ORIGEN', 'FECHA', 'UNIDAD O DEPENDENCIA', 'OBSERVACIÓN'];

    const drawHeader = (isFirstPage: boolean): number => {
      let y = 14;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(10);
      pdf.setTextColor(20, 20, 20);
      pdf.text('REPÚBLICA BOLIVARIANA DE VENEZUELA', pageW / 2, y, { align: 'center' });
      y += 5;
      pdf.text('MINISTERIO DEL PODER POPULAR PARA LA DEFENSA', pageW / 2, y, { align: 'center' });
      y += 8;

      if (isFirstPage) {
        pdf.setFontSize(12);
        pdf.text('NOTA DE ENTREGA DE DOCUMENTO', pageW / 2, y, { align: 'center' });
        y += 6;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.5);
        pdf.setTextColor(70, 70, 70);
        pdf.text(`Nota N°: ${llave}`, marginX, y);
        pdf.text(`Fecha de impresión: ${new Date().toLocaleString('es-VE')}`, pageW - marginX, y, { align: 'right' });
        y += 5;
      }

      // Cabecera de tabla
      pdf.setFillColor(23, 43, 77);
      pdf.rect(marginX, y, tableW, 7.5, 'F');
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(255, 255, 255);
      let x = marginX;
      headers.forEach((h, idx) => {
        pdf.text(h, x + 2, y + 5);
        x += colWidths[idx];
      });
      return y + 7.5;
    };

    let y = drawHeader(true);

    registros.forEach((e: any, idx: number) => {
      const fecha = e?.fcre ? String(e.fcre).substring(0, 10) : '';
      const udep = (e?.udep || '').toString().toUpperCase();
      const obs = (e?.obse || e?.observacion || '').toString().toUpperCase();

      const values = [
        String(idx + 1),
        (e?.numc || '').toString(),
        (e?.nori || '').toString(),
        fecha,
        udep,
        obs,
      ];

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      const wrapped = values.map((val, cIdx) =>
        pdf.splitTextToSize(val, colWidths[cIdx] - 3),
      );
      const maxLines = Math.max(1, ...wrapped.map((lines) => lines.length));
      const rowH = Math.max(6.5, maxLines * 4 + 2.5);

      if (y + rowH > pageH - 28) {
        pdf.addPage();
        y = drawHeader(false);
      }

      if (idx % 2 === 1) {
        pdf.setFillColor(245, 247, 250);
        pdf.rect(marginX, y, tableW, rowH, 'F');
      }
      pdf.setDrawColor(190, 198, 208);
      pdf.rect(marginX, y, tableW, rowH, 'S');

      pdf.setTextColor(20, 20, 20);
      let x = marginX;
      wrapped.forEach((lines, cIdx) => {
        pdf.text(lines, x + 1.5, y + 4.5);
        x += colWidths[cIdx];
      });
      y += rowH;
    });

    // Bloque final de NOTA
    if (y + 22 > pageH - 18) {
      pdf.addPage();
      y = 20;
    }
    y += 10;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(20, 20, 20);
    pdf.text('NOTA:', marginX, y);

    // Pie de página en todas las páginas
    const totalPages = (pdf.internal as any).getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      pdf.setPage(p);
      pdf.setDrawColor(180, 180, 180);
      pdf.line(marginX, pageH - 16, pageW - marginX, pageH - 16);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(80, 80, 80);
      pdf.text('Ministerio del Poder Popular para la Defensa', marginX, pageH - 11);
      pdf.text(llave || '', marginX, pageH - 7);
      pdf.text(`Página ${p} de ${totalPages}  |  Total: ${registros.length} Reg.`, pageW - marginX, pageH - 9, {
        align: 'right',
      });
    }

    const blobUrl = URL.createObjectURL(pdf.output('blob'));
    window.open(blobUrl, '_blank');
  }

  imprimir() {
    const el = document.getElementById('prtNota');
    if (!el) return;
    const contenido = el.innerHTML;
    const ventana = window.open('', '_blank');
    if (!ventana) {
      this.toastrService.warning(
        'El navegador bloqueó la ventana de impresión. Permita ventanas emergentes e intente de nuevo.',
        'Impresión',
      );
      return;
    }

    ventana.document.open();
    ventana.document.write(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Nota de Entrega - ${this.llave}</title>
  <style>
    body { margin: 16px; font-family: Calibri, Arial, sans-serif; color: #000; }
    h3 { text-align: center; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { padding: 5px 6px; }
    .footer { margin-top: 24px; font-size: 12px; }
  </style>
</head>
<body>${contenido}</body>
</html>`);
    ventana.document.close();
    setTimeout(() => {
      ventana.focus();
      ventana.print();
    }, 250);
  }






}
