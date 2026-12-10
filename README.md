# Triage Copilot — a Rovo agent that triages Jira issues

**Your backlog has 200 open issues. Which five matter today?**
Triage Copilot is an Atlassian Forge app that adds a **Rovo agent** to Jira.
Ask it to triage an issue and it answers with an urgency score *and the
reasons*, likely duplicates, missing information, and one concrete next step.
Ask about the queue and it summarizes backlog health. Ask it to comment, and
it posts the triage on the issue as a formatted ADF comment.

Built for **Codegeist 2026** — category *Apps for Software Teams*, bonus
track *Best Agents (Rovo / Assignable agents)*.

## Why deterministic scoring inside an AI agent?

LLMs are great at conversation and bad at consistency: the same issue can be
"critical" on Monday and "medium" on Tuesday. Triage Copilot splits the job:

- **Rovo (the LLM)** handles the conversation, decides which action to call,
  and explains the result.
- **Forge actions (plain code)** compute the score deterministically from
  issue data: keyword signals (outage, data loss, security, payments
  blocked, crash, regression…), Jira priority, issue type, staleness,
  comment pressure, linked issues. Same issue in → same score out, every
  time, with named signals a human can audit or dispute.

Duplicate detection is token-similarity over summaries within the project —
simple, explainable, no embeddings required. Missing-info checks flag thin
bugs (no description, no reproduction steps, no labels/component/priority)
*before* they bounce between reporter and assignee.

## Agent actions

| Action | Verb | What it does |
|---|---|---|
| `triage-issue` | GET | Score + signals + suggested labels + missing info + similar issues for one issue |
| `find-related` | GET | Likely duplicates / related issues by summary similarity |
| `queue-summary` | GET | Project queue health: urgency counts, unassigned, oldest unassigned, top 5 |
| `post-triage-comment` | CREATE | Post the triage as an ADF comment (only when the user asks) |

Scopes: `read:jira-work`, `write:jira-work`. No external egress, no Forge
LLM calls, no data leaves Atlassian.

## Project structure

```
manifest.yml        Forge manifest: rovo:agent + 4 actions + 4 functions
src/index.js        Forge handlers (@forge/api, Jira REST v3)
src/triage.js       Pure logic: scoring, similarity, ADF comment, queue summary
tests/triage.test.js  14 unit tests (node:test, zero dependencies)
demo/run-demo.js    Local demo harness — same logic, fixture issues
```

## Run the tests and local demo (no Forge account needed)

```bash
npm test          # 14/14
npm run demo      # simulated agent conversation over fixture issues
```

## Deploy to a Jira site (Forge)

Requires a free Atlassian developer account and a Jira Cloud site with Rovo
activated, plus Forge CLI ≥ 10.8 (`npm install -g @forge/cli`, Node ≥ 22).

```bash
forge login                 # Atlassian account + API token
forge register              # registers the app, writes app.id into manifest.yml
npm install                 # @forge/api
forge deploy                # deploy to development environment
forge install               # install on your Jira site (pick the site)
```

Then open Rovo Chat in Jira and pick **Triage Copilot**, or assign it where
assignable agents are supported. Try: “Triage issue PAY-123”.

### Installation link for judges

After `forge deploy -e production`, share the app from the
[developer console](https://developer.atlassian.com/console/myapps/)
(*Distribution → Share*) to get an installation link judges can use on their
own Jira site. The link is generated per-app under the developer's account,
so it cannot be committed to this repo.

## Judge test instructions

1. Install the app via the installation link on a Jira Cloud site with Rovo.
2. Create (or pick) a bug with an urgent summary, e.g.
   “Checkout outage: payment failed for all users”, priority Highest.
3. In Rovo Chat, choose **Triage Copilot** and ask: “Triage issue <KEY>”.
   Expect a CRITICAL score with named signals and a next step.
4. Create a second issue with a near-identical summary and ask
   “Is <KEY> a duplicate?” — expect the first issue flagged as related.
5. Ask “How healthy is the <PROJECT> queue?” for urgency counts and the
   oldest unassigned issue.
6. Ask “Post the triage as a comment on <KEY>” and check the issue comments.

No installation handy? `npm test` and `npm run demo` exercise the exact
scoring/similarity code the agent actions call.

## Built with

Atlassian Forge · Rovo `rovo:agent` + actions · Jira REST API v3 ·
Node.js 22 · Muse + DeepSeek (AI pair programmers)

## License

MIT
