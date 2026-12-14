import { NgOptimizedImage } from '@angular/common';
import { Component, computed, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { RequestCitizenBrief } from '../../models/request-detail';

@Component({
  imports: [NgOptimizedImage, RouterLink],
  selector: 'app-citizen-brief',
  styleUrl: './citizen-brief.component.scss',
  templateUrl: './citizen-brief.component.html',
})
export class CitizenBriefComponent {
  readonly citizen = input.required<RequestCitizenBrief>();
  protected readonly address = computed(() => {
    const person = this.citizen();
    return [
      person.address.street,
      person.neighborhood,
      [person.address.city, person.address.state].filter(Boolean).join(' / '),
    ]
      .filter(Boolean)
      .join(' · ');
  });
  protected readonly expanded = linkedSignal({
    source: () => this.citizen().id,
    computation: () => false,
  });
}
