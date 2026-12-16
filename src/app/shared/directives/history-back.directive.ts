import { Directive, HostListener } from '@angular/core';

@Directive({
  selector: '[appHistoryBack]'
})
export class HistoryBackDirective {
  @HostListener('click', ['$event'])
  onClick(event: Event): void {
    event.preventDefault();
    window.history.back();
  }
}
