import { Component, input, model } from '@angular/core';
import { IconComponent, type IconName } from '../icon/icon.component';

export interface ActivityShortcut {
  readonly id: string;
  readonly icon: IconName;
  readonly label: string;
  readonly badges: readonly {
    readonly count: number;
    readonly tone?: 'danger' | 'success';
  }[];
}

@Component({
  selector: 'app-activity-shortcuts',
  imports: [IconComponent],
  templateUrl: './activity-shortcuts.component.html',
  styleUrl: './activity-shortcuts.component.scss',
})
export class ActivityShortcutsComponent {
  readonly items = input.required<readonly ActivityShortcut[]>();
  readonly idPrefix = input.required<string>();
  readonly panelId = input.required<string>();
  readonly label = input.required<string>();
  readonly selected = model<string | null>(null);

  protected toggle(id: string): void {
    this.selected.update((current) => (current === id ? null : id));
  }
}
