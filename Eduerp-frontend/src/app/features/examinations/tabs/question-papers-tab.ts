import { Component } from '@angular/core';

/**
 * Question Papers tab. The backend has no question-paper table, upload route or file storage,
 * so this tab reports the dependency instead of showing controls that cannot work.
 */
@Component({
  selector: 'app-exam-question-papers-tab',
  styleUrl: './exam-workspace.css',
  template: `
<section class="workspace" aria-labelledby="qp-tab-title">
  <div class="workspace-heading">
    <div><h2 id="qp-tab-title">Question Papers</h2><p>Upload, preview and manage question papers for each subject schedule.</p></div>
  </div>
  <div class="state">
    <span class="material-symbols-outlined" aria-hidden="true">cloud_off</span>
    <strong>Question paper storage is not available yet</strong>
    <p>The server has no question-paper records, upload endpoint or secure file storage. Uploads stay disabled until that backend support exists, so no paper can be lost or exposed.</p>
  </div>
  <div class="table-scroll">
    <table aria-label="Required backend support">
      <thead><tr><th>Needed</th><th>Purpose</th></tr></thead>
      <tbody>
        <tr><td><strong>question_papers table</strong></td><td>Links a paper to an examination schedule, with version, status and uploader.</td></tr>
        <tr><td><strong>Upload and replace API</strong></td><td>Admin-only, with file type and size checks (PDF), and malware scanning if available.</td></tr>
        <tr><td><strong>Private file storage</strong></td><td>Files stored outside the public folder and served only to authorized roles.</td></tr>
        <tr><td><strong>Download and preview API</strong></td><td>Short-lived access with role checks, and an audit entry for every access.</td></tr>
      </tbody>
    </table>
  </div>
</section>
`,
})
export class QuestionPapersTab {}
