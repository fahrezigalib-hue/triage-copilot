// Local demo harness: runs the exact triage logic the Forge actions use,
// against fixture Jira issues. No Forge runtime, no network.
// (In production the same functions run inside Forge behind the Rovo agent.)
import { scoreIssue, findSimilar, summarizeQueue } from '../src/triage.js';

const adf = (text) => ({ version: 1, type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const NOW = new Date('2026-12-10T09:00:00Z');

const queue = [
  { key: 'PAY-482', summary: 'Checkout outage: payment failed for all users', description: adf('Steps to reproduce: open checkout and pay. Expected: payment succeeds. Actual: 500 error, service down since 08:40.'), issueType: 'Bug', priority: 'Highest', labels: ['payments'], components: ['checkout'], created: '2026-12-10T08:40:00Z', status: 'To Do', assignee: null, commentCount: 12, linkedIssueCount: 4 },
  { key: 'PAY-479', summary: 'Checkout payment fails with 500 error', description: adf('Some users report checkout payment failed this morning.'), issueType: 'Bug', priority: 'High', labels: [], components: ['checkout'], created: '2026-12-10T07:15:00Z', status: 'In Progress', assignee: 'Priya', commentCount: 3, linkedIssueCount: 0 },
  { key: 'PAY-455', summary: 'Dashboard slow, timeout after 30 seconds', description: adf('Large accounts see dashboard timeout. Performance regression since the update.'), issueType: 'Bug', priority: 'Medium', labels: ['performance'], components: ['web'], created: '2026-11-28T10:00:00Z', status: 'To Do', assignee: null, commentCount: 6, linkedIssueCount: 1 },
  { key: 'PAY-501', summary: 'Typo in invoice footer, cosmetic alignment', description: adf('Minor visual spacing issue, nice to have.'), issueType: 'Task', priority: 'Low', labels: ['ux'], components: ['billing'], created: '2026-12-09T15:00:00Z', status: 'To Do', assignee: 'Sam', commentCount: 0, linkedIssueCount: 0 },
  { key: 'PAY-497', summary: 'It crashes', description: null, issueType: 'Bug', priority: null, labels: [], components: [], created: '2026-12-08T11:00:00Z', status: 'To Do', assignee: null, commentCount: 1, linkedIssueCount: 0 },
];

const line = (s = '') => console.log(s);
line('=== Triage Copilot — local demo (same logic as the Forge actions) ===');
line();
line('User: Triage issue PAY-482');
const issue = queue[0];
const triage = scoreIssue(issue, NOW);
const similar = findSimilar(issue, queue);
line(`Agent: ${issue.key} is ${triage.urgency.toUpperCase()} — score ${triage.score}/100.`);
line('  Why:');
for (const s of triage.signals) line(`   - ${s.label} (${s.points > 0 ? '+' : ''}${s.points})`);
if (triage.suggestedLabels.length) line(`  Suggested labels: ${triage.suggestedLabels.join(', ')}`);
if (similar.length) {
  line('  Possibly related:');
  for (const s of similar) line(`   - ${s.key} "${s.summary}" similarity ${s.similarity}${s.likelyDuplicate ? ' (likely duplicate)' : ''}`);
}
line('  Next step: assign an owner now and link PAY-479 as related. A human makes the final call.');
line();
line('User: Triage PAY-497');
const thin = scoreIssue(queue[4], NOW);
line(`Agent: PAY-497 scores ${thin.score}/100 (${thin.urgency}), but it is not triageable yet. Missing:`);
for (const m of thin.missingInfo) line(`   - ${m}`);
line('  Next step: ask the reporter for reproduction steps before assigning.');
line();
line('User: How healthy is the PAY queue?');
const q = summarizeQueue(queue, NOW);
line(`Agent: ${q.total} open issues, ${q.unassigned} unassigned.`);
line(`  By urgency: critical ${q.byUrgency.critical}, high ${q.byUrgency.high}, medium ${q.byUrgency.medium}, low ${q.byUrgency.low}.`);
line(`  Oldest unassigned: ${q.oldestUnassigned.key} (${q.oldestUnassigned.ageDays} days).`);
line('  Top priority:');
for (const t of q.topPriority) line(`   - ${t.key}: ${t.score}/100 (${t.urgency})`);
line();
line('=== Demo end. In Jira, Rovo calls these same functions as agent actions. ===');
