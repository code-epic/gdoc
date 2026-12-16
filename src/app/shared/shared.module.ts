import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MaterialModule } from './material/material/material.module';
import { ChartBarComponent } from './components/chart-bar/chart-bar.component';
import { HistoryBackDirective } from './directives/history-back.directive';



@NgModule({
  declarations: [
    ChartBarComponent,
    HistoryBackDirective
  ],
  imports: [
    CommonModule,
    MaterialModule
  ],
  exports: [
    MaterialModule,
    ChartBarComponent,
    HistoryBackDirective
  ]
})
export class SharedModule { }
