import { Component } from '@angular/core';
import { DocumentDirectory } from '../../document-management/document-directory';

@Component({
  imports: [DocumentDirectory],
  selector: 'app-my-documents',
  styleUrl: './my-documents.css',
  templateUrl: './my-documents.html',
})
export class MyDocuments {}
