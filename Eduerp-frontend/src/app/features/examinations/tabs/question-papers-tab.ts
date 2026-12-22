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
    <div><h2 id="qp-tab-title">Question Papers</h2><p>Question papers for each subject schedule.</p></div>
  </div>
  <div class="state unavailable">
    <span class="state-icon material-symbols-outlined" aria-hidden="true">lock_clock</span>
    <strong>Question paper upload is not available yet</strong>
    <p>This feature has not been set up on the server. You cannot upload, preview or download question papers from here for now.</p>
    <span class="pill warn">Upload unavailable</span>
  </div>
</section>
`,
})
export class QuestionPapersTab {}
