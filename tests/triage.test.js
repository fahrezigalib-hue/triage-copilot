import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractText, scoreIssue, findSimilar, buildTriageComment, summarizeQueue,
} from '../src/triage.js';

const NOW = new Date('2026-12-10T00:00:00Z');
const adf = (text) => ({
  version: 1, type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

test('extractText reads nested ADF', () => {
  const doc = {
    version: 1, type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Steps' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Open checkout and pay.' }] },
    ],
  };
  assert.match(extractText(doc), /Steps/);
  assert.match(extractText(doc), /Open checkout/);
});

test('extractText handles null and strings', () => {
  assert.equal(extractText(null), '');
  assert.equal(extractText('plain'), 'plain');
});

test('outage bug scores critical', () => {
  const t = scoreIssue({
    key: 'PAY-1', summary: 'Checkout outage: payment failed for all users',
    description: adf('Steps to reproduce: open checkout. Expected: payment succeeds. Actual: 500 error, service down.'),
    issueType: 'Bug', priority: 'Highest', labels: ['payments'], components: ['checkout'],
    created: '2026-12-09T00:00:00Z', assignee: null, commentCount: 7, linkedIssueCount: 3,
  }, NOW);
  assert.equal(t.urgency, 'critical');
  assert.ok(t.score >= 70 && t.score <= 100);
  assert.ok(t.signals.some((s) => s.id === 'outage'));
});

test('cosmetic typo scores low', () => {
  const t = scoreIssue({
    key: 'WEB-9', summary: 'Typo in footer, cosmetic alignment',
    description: adf('Minor visual spacing issue on the footer, nice to have fix someday when someone is nearby.'),
    issueType: 'Task', priority: 'Low', labels: ['ux'], components: ['web'],
    created: '2026-12-09T00:00:00Z', assignee: 'sam', commentCount: 0, linkedIssueCount: 0,
  }, NOW);
  assert.equal(t.urgency, 'low');
  assert.ok(t.score < 22);
});

test('score is clamped to 0..100', () => {
  const t = scoreIssue({
    key: 'X-1', summary: 'outage down crash data loss security breach payment failed blocked regression',
    description: adf('everything is broken'), issueType: 'Incident', priority: 'Highest',
    created: '2026-11-01T00:00:00Z', assignee: null, commentCount: 50, linkedIssueCount: 9,
  }, NOW);
  assert.ok(t.score <= 100);
});

test('missing info detected for thin bug', () => {
  const t = scoreIssue({
    key: 'APP-2', summary: 'It crashes', description: null, issueType: 'Bug',
    created: '2026-12-09T00:00:00Z',
  }, NOW);
  assert.ok(t.missingInfo.some((m) => /Description/.test(m)));
  assert.ok(t.missingInfo.some((m) => /reproduction/.test(m)));
  assert.ok(t.missingInfo.some((m) => /labels/.test(m)));
});

test('suggested labels from evidence only', () => {
  const t = scoreIssue({
    key: 'SEC-1', summary: 'Unauthorized access: permission leak in API',
    description: adf('Security vulnerability lets any user call the admin endpoint.'),
    issueType: 'Bug', priority: 'High', labels: [], components: ['api'],
    created: '2026-12-09T00:00:00Z', assignee: 'lee',
  }, NOW);
  assert.ok(t.suggestedLabels.includes('security'));
  assert.ok(t.suggestedLabels.includes('backend'));
  assert.ok(!t.suggestedLabels.includes('mobile'));
});

test('stale unassigned adds points', () => {
  const base = {
    key: 'A-1', summary: 'Login button slow', description: adf('The login button takes 20 seconds to respond on the main screen for many users.'),
    issueType: 'Bug', priority: 'Medium', labels: ['frontend'], components: ['web'],
    created: '2026-11-20T00:00:00Z',
  };
  const assigned = scoreIssue({ ...base, assignee: 'sam' }, NOW);
  const stale = scoreIssue({ ...base, assignee: null }, NOW);
  assert.ok(stale.score > assigned.score);
  assert.ok(stale.signals.some((s) => s.id === 'stale-unassigned'));
});

test('findSimilar flags likely duplicate', () => {
  const issue = { key: 'PAY-2', summary: 'Checkout payment fails with 500 error' };
  const similar = findSimilar(issue, [
    { key: 'PAY-1', summary: 'Checkout payment failed 500 error', status: 'In Progress' },
    { key: 'WEB-3', summary: 'Footer typo alignment', status: 'To Do' },
    { key: 'PAY-2', summary: 'Checkout payment fails with 500 error', status: 'To Do' },
  ]);
  assert.equal(similar.length, 1);
  assert.equal(similar[0].key, 'PAY-1');
  assert.equal(similar[0].likelyDuplicate, true);
});

test('findSimilar empty when nothing matches', () => {
  assert.deepEqual(findSimilar({ key: 'A-1', summary: 'Alpha beta' }, [
    { key: 'B-1', summary: 'Gamma delta epsilon' },
  ]), []);
  assert.deepEqual(findSimilar(null, null), []);
});

test('buildTriageComment returns ADF doc', () => {
  const issue = { key: 'PAY-1', summary: 'Outage' };
  const triage = scoreIssue({ ...issue, issueType: 'Bug', priority: 'High', created: '2026-12-09T00:00:00Z' }, NOW);
  const doc = buildTriageComment(issue, triage, [
    { key: 'PAY-0', summary: 'Old outage', similarity: 0.6, likelyDuplicate: true },
  ]);
  assert.equal(doc.type, 'doc');
  assert.equal(doc.version, 1);
  assert.match(JSON.stringify(doc), /Triage Copilot/);
  assert.match(JSON.stringify(doc), /likely duplicate/);
});

test('summarizeQueue counts urgency and unassigned', () => {
  const issues = [
    { key: 'P-1', summary: 'Payment outage down', description: adf('checkout payment failed, service down for everyone right now'), issueType: 'Bug', priority: 'Highest', labels: ['payments'], components: ['checkout'], created: '2026-12-01T00:00:00Z', assignee: null, commentCount: 9 },
    { key: 'P-2', summary: 'Typo cosmetic', description: adf('minor visual typo in the footer area of the marketing page layout'), issueType: 'Task', priority: 'Low', labels: ['ux'], components: ['web'], created: '2026-12-05T00:00:00Z', assignee: 'sam' },
    { key: 'P-3', summary: 'Slow dashboard', description: adf('dashboard takes forever to load, timeout after 30 seconds for large accounts'), issueType: 'Bug', priority: 'Medium', labels: ['performance'], components: ['web'], created: '2026-11-15T00:00:00Z', assignee: null },
  ];
  const q = summarizeQueue(issues, NOW);
  assert.equal(q.total, 3);
  assert.equal(q.unassigned, 2);
  assert.equal(q.byUrgency.critical + q.byUrgency.high + q.byUrgency.medium + q.byUrgency.low, 3);
  assert.equal(q.oldestUnassigned.key, 'P-3');
  assert.equal(q.topPriority[0].key, 'P-1');
});

test('summarizeQueue handles empty input', () => {
  const q = summarizeQueue([], NOW);
  assert.equal(q.total, 0);
  assert.equal(q.oldestUnassigned, null);
  assert.deepEqual(q.topPriority, []);
});

test('deterministic: same input same score', () => {
  const issue = { key: 'D-1', summary: 'API timeout slow', description: adf('endpoint timeout'), issueType: 'Bug', priority: 'High', created: '2026-12-01T00:00:00Z' };
  assert.equal(scoreIssue(issue, NOW).score, scoreIssue(issue, NOW).score);
});
