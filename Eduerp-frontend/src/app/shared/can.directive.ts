import { Directive, TemplateRef, ViewContainerRef, effect, inject, input } from '@angular/core';
import { PermissionAction } from '../core/permission-map';
import { PermissionService } from '../core/services/permission.service';

/**
 * Shows its element only when the signed-in user holds the permission. Usage:
 *   <button *appCan="'departments:create'">Add Department</button>
 * Hiding a button never replaces the server check, which always runs.
 */
@Directive({ selector: '[appCan]' })
export class CanDirective {
  private readonly permissions = inject(PermissionService);
  private readonly template = inject(TemplateRef<unknown>);
  private readonly container = inject(ViewContainerRef);
  readonly appCan = input.required<string>();
  private shown = false;

  constructor() {
    effect(() => {
      const [group, action] = this.appCan().split(':');
      this.permissions.permissions(); // re-evaluate when permissions load or change
      const allowed = this.permissions.can(group, (action as PermissionAction) || 'view');
      if (allowed && !this.shown) { this.container.createEmbeddedView(this.template); this.shown = true; }
      else if (!allowed && this.shown) { this.container.clear(); this.shown = false; }
    });
  }
}
