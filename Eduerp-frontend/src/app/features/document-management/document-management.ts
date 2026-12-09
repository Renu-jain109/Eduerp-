import { Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { DocumentDirectory } from './document-directory';
import { DocumentOwner } from '../../core/services/shared-documents.service';

@Component({
  imports: [DocumentDirectory, RouterLink],
  selector: 'app-document-management',
  styleUrl: './document-management.css',
  templateUrl: './document-management.html',
})
export class DocumentManagement {
  readonly applicationOwner = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((params): DocumentOwner | undefined => {
    const id = Number(params.get('application'));
    return Number.isSafeInteger(id) && id > 0 ? { type: 'application', id } : undefined;
  })));
}
