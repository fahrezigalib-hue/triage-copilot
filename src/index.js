// index.js — Forge action handlers for the Triage Copilot Rovo agent.
// All scoring/similarity logic lives in ./triage.js (pure, unit-tested).
import api, { route } from '@forge/api';
import { scoreIssue, findSimilar, buildTriageComment, summarizeQueue } from './triage.js';

const ISSUE_FIELDS = [
  'summary', 'description', 'issuetype', 'priority', 'labels', 'components',
  'created', 'updated', 'status', 'assignee', 'reporter', 'comment', 'issuelinks',
].join(',');

function normalize(raw) {
  const f = raw.fields || {};
  return {
    key: raw.key,
    summary: f.summary || '',
    description: f.description || null,
    issueType: f.issuetype?.name || null,
    priority: f.priority?.name || null,
    labels: f.labels || [],
    components: (f.components || []).map((c) => c.name),
    created: f.created || null,
    updated: f.updated || null,
    status: f.status?.name || null,
    assignee: f.assignee?.displayName || null,
    reporter: f.reporter?.displayName || null,
    commentCount: f.comment?.total || 0,
    linkedIssueCount: (f.issuelinks || []).length,
  };
}

async function fetchIssue(issueKey) {
  const res = await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS}`,
    { headers: { Accept: 'application/json' } },
  );
  if (!res.ok) throw new Error(`Jira issue fetch failed for ${issueKey}: ${res.status}`);
  return normalize(await res.json());
}

async function searchIssues(jql, maxResults = 50) {
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, maxResults, fields: ISSUE_FIELDS.split(',') }),
  });
  if (!res.ok) throw new Error(`Jira search failed: ${res.status}`);
  const data = await res.json();
  return (data.issues || []).map(normalize);
}

const projectOf = (issueKey) => String(issueKey || '').split('-')[0];

/** Action: triage one issue (GET). */
export async function triageIssue(payload) {
  const issue = await fetchIssue(payload.issueKey);
  const triage = scoreIssue(issue);
  const candidates = await searchIssues(
    `project = ${projectOf(issue.key)} AND key != ${issue.key} ORDER BY created DESC`, 50,
  ).catch(() => []);
  const similar = findSimilar(issue, candidates);
  return { issue: { key: issue.key, summary: issue.summary, status: issue.status }, triage, similar };
}

/** Action: find likely duplicates / related issues (GET). */
export async function findRelated(payload) {
  const issue = await fetchIssue(payload.issueKey);
  const candidates = await searchIssues(
    `project = ${projectOf(issue.key)} AND key != ${issue.key} ORDER BY created DESC`, 100,
  );
  return { issueKey: issue.key, similar: findSimilar(issue, candidates) };
}

/** Action: summarize a project's open queue (GET). */
export async function queueSummary(payload) {
  const project = String(payload.projectKey || '').replace(/[^A-Za-z0-9_]/g, '');
  const issues = await searchIssues(
    `project = ${project} AND statusCategory != Done ORDER BY created ASC`, 100,
  );
  return { projectKey: project, ...summarizeQueue(issues) };
}

/** Action: post the triage as a comment on the issue (CREATE). */
export async function postTriageComment(payload) {
  const { issue, triage, similar } = await triageIssue(payload);
  const body = buildTriageComment(issue, triage, similar);
  const res = await api.asApp().requestJira(
    route`/rest/api/3/issue/${payload.issueKey}/comment`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    },
  );
  if (!res.ok) throw new Error(`Comment failed for ${payload.issueKey}: ${res.status}`);
  const comment = await res.json();
  return { issueKey: payload.issueKey, commentId: comment.id, urgency: triage.urgency, score: triage.score };
}
