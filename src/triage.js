// triage.js — pure triage logic for Triage Copilot (zero dependencies).
// No Forge imports here: this module is unit-tested locally and reused by
// the Forge action handlers in src/index.js.

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'with',
  'when', 'is', 'are', 'not', 'no', 'it', 'this', 'that', 'after', 'before',
  'user', 'users', 'page', 'app', 'error', 'issue', 'bug',
]);

const KEYWORD_RULES = [
  { id: 'outage', label: 'Service outage / down', points: 30, patterns: [/\b(outage|down|unavailable|offline|503|500 error)\b/i] },
  { id: 'data-loss', label: 'Data loss or corruption', points: 30, patterns: [/\b(data loss|lost data|corrupt|deleted|disappeared)\b/i] },
  { id: 'security', label: 'Security concern', points: 28, patterns: [/\b(security|vulnerab|breach|unauthori[sz]ed|permission leak|xss|injection)\b/i] },
  { id: 'payment', label: 'Payments blocked', points: 26, patterns: [/\b(payment|checkout|billing|invoice|charge)\b.*\b(fail|blocked|broken|error)\b/i, /\b(can(not|'t) pay|payment failed)\b/i] },
  { id: 'crash', label: 'Crash', points: 22, patterns: [/\b(crash|crashes|crashed|freeze|frozen|hangs)\b/i] },
  { id: 'blocked', label: 'Users blocked', points: 18, patterns: [/\b(blocked|blocking|can(not|'t) (log ?in|access|save|submit|work))\b/i] },
  { id: 'regression', label: 'Regression', points: 14, patterns: [/\b(regression|worked before|since (the )?update|broke in)\b/i] },
  { id: 'performance', label: 'Performance problem', points: 10, patterns: [/\b(slow|timeout|timing out|latency|takes (forever|\d+ ?(s|sec|seconds|minutes)))\b/i] },
  { id: 'cosmetic', label: 'Cosmetic only', points: -18, patterns: [/\b(typo|cosmetic|alignment|spacing|color|colour|nice to have|minor visual)\b/i] },
];

const LABEL_RULES = [
  { label: 'security', pattern: /\b(security|vulnerab|breach|unauthori[sz]ed|xss|injection|permission)\b/i },
  { label: 'performance', pattern: /\b(slow|timeout|latency|performance|memory leak)\b/i },
  { label: 'payments', pattern: /\b(payment|checkout|billing|invoice)\b/i },
  { label: 'frontend', pattern: /\b(button|ui|css|layout|screen|modal|dropdown|render)\b/i },
  { label: 'backend', pattern: /\b(api|database|server|endpoint|query|migration)\b/i },
  { label: 'data', pattern: /\b(data loss|corrupt|export|import|sync)\b/i },
  { label: 'mobile', pattern: /\b(ios|android|mobile app)\b/i },
];

const PRIORITY_POINTS = { highest: 20, high: 14, medium: 6, low: 0, lowest: -6 };

/**
 * Convert Jira Atlassian Document Format (or a plain string) to plain text.
 * @param {*} adfOrString
 * @returns {string}
 */
export function extractText(adfOrString) {
  if (!adfOrString) return '';
  if (typeof adfOrString === 'string') return adfOrString;
  const parts = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.text === 'string') parts.push(node.text);
    if (Array.isArray(node.content)) node.content.forEach(walk);
    if (node.type === 'paragraph' || node.type === 'heading') parts.push('\n');
  };
  walk(adfOrString);
  return parts.join(' ').replace(/[ \t]+/g, ' ').replace(/\n +/g, '\n').trim();
}

function ageDays(iso, now) {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((now.getTime() - t) / 86400000));
}

function urgencyFor(score) {
  if (score >= 70) return 'critical';
  if (score >= 45) return 'high';
  if (score >= 22) return 'medium';
  return 'low';
}

/**
 * Score one Jira issue for triage urgency. Deterministic, rule-based.
 * @param {object} issue normalized issue (see README)
 * @param {Date} [now]
 * @returns {{score:number, urgency:string, signals:object[], suggestedLabels:string[], missingInfo:string[]}}
 */
export function scoreIssue(issue, now = new Date()) {
  const safe = issue || {};
  const summary = safe.summary || '';
  const description = extractText(safe.description);
  const text = `${summary}\n${description}`;
  const signals = [];
  let score = 10; // base: an open issue deserves a look

  for (const rule of KEYWORD_RULES) {
    if (rule.patterns.some((p) => p.test(text))) {
      score += rule.points;
      signals.push({ id: rule.id, label: rule.label, points: rule.points, detail: `Matched in summary/description` });
    }
  }

  const prio = String(safe.priority || '').toLowerCase();
  if (prio in PRIORITY_POINTS) {
    score += PRIORITY_POINTS[prio];
    signals.push({ id: 'priority', label: `Priority: ${safe.priority}`, points: PRIORITY_POINTS[prio], detail: 'Jira priority field' });
  }

  const type = String(safe.issueType || '').toLowerCase();
  if (type === 'bug' || type === 'incident') {
    score += 10;
    signals.push({ id: 'type', label: `Issue type: ${safe.issueType}`, points: 10, detail: 'Defect/incident work' });
  }

  const age = ageDays(safe.created, now);
  if (!safe.assignee && age >= 3) {
    const pts = Math.min(15, age);
    score += pts;
    signals.push({ id: 'stale-unassigned', label: `Unassigned for ${age} days`, points: pts, detail: 'Nobody owns this yet' });
  }
  if ((safe.commentCount || 0) >= 5) {
    score += 8;
    signals.push({ id: 'attention', label: `${safe.commentCount} comments`, points: 8, detail: 'Active discussion / user pressure' });
  }
  if ((safe.linkedIssueCount || 0) >= 3) {
    score += 6;
    signals.push({ id: 'linked', label: `${safe.linkedIssueCount} linked issues`, points: 6, detail: 'May block or duplicate other work' });
  }

  const missingInfo = [];
  if (description.length < 40) missingInfo.push('Description is missing or too short to reproduce');
  if (!/\b(steps? to reproduce|expected|actual|environment|version)\b/i.test(description) && type === 'bug') {
    missingInfo.push('No reproduction steps / expected-vs-actual for a bug');
  }
  if (!safe.labels || safe.labels.length === 0) missingInfo.push('No labels');
  if (!safe.components || safe.components.length === 0) missingInfo.push('No component — ownership unclear');
  if (!safe.priority) missingInfo.push('Priority not set');

  const suggestedLabels = LABEL_RULES.filter((r) => r.pattern.test(text)).map((r) => r.label);

  score = Math.max(0, Math.min(100, Math.round(score)));
  signals.sort((a, b) => b.points - a.points);
  return { score, urgency: urgencyFor(score), signals, suggestedLabels, missingInfo };
}

function tokenize(s) {
  return new Set(
    String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w)),
  );
}

/**
 * Rank candidate issues by summary similarity (Jaccard over tokens).
 * @param {object} issue
 * @param {object[]} candidates
 * @returns {object[]} top 5, similarity > 0.15
 */
export function findSimilar(issue, candidates) {
  const base = tokenize(issue && issue.summary);
  if (base.size === 0 || !Array.isArray(candidates)) return [];
  return candidates
    .filter((c) => c && c.key !== (issue && issue.key))
    .map((c) => {
      const toks = tokenize(c.summary);
      const inter = [...base].filter((w) => toks.has(w)).length;
      const union = new Set([...base, ...toks]).size;
      const similarity = union === 0 ? 0 : inter / union;
      return {
        key: c.key, summary: c.summary, status: c.status || null,
        similarity: Math.round(similarity * 100) / 100,
        likelyDuplicate: similarity >= 0.5,
      };
    })
    .filter((c) => c.similarity > 0.15)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5);
}

const para = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const bulletList = (items) => ({
  type: 'bulletList',
  content: items.map((t) => ({ type: 'listItem', content: [para(t)] })),
});

/**
 * Build an ADF comment body summarizing the triage.
 */
export function buildTriageComment(issue, triage, similar = []) {
  const content = [
    { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Triage Copilot' }] },
    para(`${issue.key}: urgency ${triage.urgency.toUpperCase()} (score ${triage.score}/100).`),
  ];
  if (triage.signals.length) {
    content.push(para('Why:'));
    content.push(bulletList(triage.signals.map((s) => `${s.label} (${s.points > 0 ? '+' : ''}${s.points})`)));
  }
  if (triage.suggestedLabels.length) {
    content.push(para(`Suggested labels: ${triage.suggestedLabels.join(', ')}`));
  }
  if (triage.missingInfo.length) {
    content.push(para('Missing information:'));
    content.push(bulletList(triage.missingInfo));
  }
  if (similar.length) {
    content.push(para('Possibly related issues:'));
    content.push(bulletList(similar.map(
      (s) => `${s.key} — ${s.summary} (similarity ${s.similarity}${s.likelyDuplicate ? ', likely duplicate' : ''})`,
    )));
  }
  content.push(para('Generated by Triage Copilot (Rovo agent). A human makes the final call.'));
  return { version: 1, type: 'doc', content };
}

/**
 * Summarize a queue of issues (e.g. a project's open backlog).
 */
export function summarizeQueue(issues, now = new Date()) {
  const list = Array.isArray(issues) ? issues : [];
  const scored = list.map((i) => ({ issue: i, triage: scoreIssue(i, now) }));
  const byUrgency = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const s of scored) byUrgency[s.triage.urgency] += 1;
  const unassigned = scored.filter((s) => !s.issue.assignee);
  let oldestUnassigned = null;
  for (const s of unassigned) {
    const age = ageDays(s.issue.created, now);
    if (!oldestUnassigned || age > oldestUnassigned.ageDays) {
      oldestUnassigned = { key: s.issue.key, ageDays: age };
    }
  }
  const topPriority = [...scored]
    .sort((a, b) => b.triage.score - a.triage.score)
    .slice(0, 5)
    .map((s) => ({ key: s.issue.key, score: s.triage.score, urgency: s.triage.urgency }));
  return { total: list.length, unassigned: unassigned.length, byUrgency, oldestUnassigned, topPriority };
}
