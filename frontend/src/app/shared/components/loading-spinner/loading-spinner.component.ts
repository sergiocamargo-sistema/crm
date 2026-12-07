import { Component, input } from '@angular/core';

@Component({
  selector: 'app-loading-spinner',
  styleUrl: './loading-spinner.component.scss',
  templateUrl: './loading-spinner.component.html',
})
export class LoadingSpinnerComponent {
  readonly label = input('Carregando resultados...');
}
