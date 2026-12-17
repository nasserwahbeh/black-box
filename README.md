<p align="center"><img src="docs/assets/black-box-icon.png" width="88" alt="" /></p>

# Black Box

**The flight recorder for AI agents in Jira.** Black Box finds what an agent and the automation chain it set off changed, and undoes exactly that, keeping every edit people made afterwards.

Built on Atlassian Forge for Codegeist 2026 · Apps for Software Teams · Rovo agent and Atlassian MCP tools.

---

## The problem

Agents now edit Jira for real: Rovo, MCP clients such as Claude or Cursor, and computer-use agents that click through the UI the way a person does. When one gets it wrong, the damage is rarely one field:

1. The agent changes dozens of work items in seconds.
2. Jira Automation reacts to every change. It reassigns on-call, moves items to In Progress, adds labels and posts comments.
3. People keep working on top of the mess before anyone notices.

Jira has no undo for this. "Creating a mechanism to undo bulk changes" has 152 votes on Atlassian's tracker ([JRASERVER-68075](https://jira.atlassian.com/browse/JRASERVER-68075)), and the Cloud request is marked _Not Being Considered_ ([JRACLOUD-80262](https://jira.atlassian.com/browse/JRACLOUD-80262)). Today the clean-up is a person reading changelogs item by item and guessing what to put back.

Two things make it worse with agents:

- **Agents act as a person.** When Rovo edits a work item, Jira's history shows the person who asked, not the agent ([AUTO-2432](https://jira.atlassian.com/browse/AUTO-2432), open). MCP clients and computer-use agents work the same way. Jira's history cannot tell the agent's work from the person's.
- **A blind restore destroys real work.** Setting fields back to their old values also wipes out everything people did afterwards.

## What Black Box does

| Step                   | What happens                                                                                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Detect**             | Groups every change into sessions and flags the ones that are agents: any app account, plus bursts faster than a person can work (10+ changes a minute across 3+ work items). This catches agents that act as a person, which Jira itself cannot.       |
| **Trace**              | Follows each Automation for Jira change back to the session change that triggered it, across parent, subtask and linked work items, and through rules that trigger other rules.                                                                         |
| **Plan**               | Builds a field-by-field undo plan and shows it before anything is written: what will be restored, and what will be kept and why.                                                                                                                        |
| **Keep people's work** | A field a person edited after the agent is left alone. For list fields such as labels or components, only the agent's own additions and removals are reversed, so a label a person added survives.                                                      |
| **Undo safely**        | Each write re-reads the work item first and refuses to overwrite anything that changed since the plan (optimistic concurrency). Every write is tagged in Jira history as `blackbox:revert`, and Black Box never mistakes its own writes for an agent's. |

Black Box works in three places:

- **Black Box page** (Apps → Black Box): every agent incident in a time window, a flight-path timeline of each one, and the undo.
- **Work item panel**: on any work item, the agent sessions that touched it in the last week, with the same undo.
- **Rovo agent and MCP tools**: ask "What did agents change today?" or "Undo the last agent session" in Rovo chat, or call the same tools from any MCP client through the Atlassian MCP server.

## How it works

```mermaid
flowchart LR
    subgraph Jira
        CL[(Changelog)]
        WI[(Work items)]
    end
    subgraph Forge app
        UI[Custom UI<br/>page and panel] -->|invoke| R[Resolvers]
        RA[Rovo agent<br/>and MCP tools] --> A[Actions]
        R --> APP[Application layer]
        A --> APP
        APP --> SRC[Activity source]
        APP --> DOM[Domain engine<br/>sessions · cascade · plan]
        APP -->|queue| Q[Revert consumer]
        Q --> EX[Executor<br/>re-check, then write]
    end
    SRC -->|read as the person| CL
    SRC -->|read as the person| WI
    EX -->|write as Black Box| WI
```

- **No copy of your data.** Black Box rebuilds the record from Jira's own changelog every time you open it (`/search/jql`, `/changelog/bulkfetch`). Nothing about your work items is stored by the app, nothing leaves Atlassian, and it works on history from before it was installed. The app is eligible for _Runs on Atlassian_.
- **Reads run as the signed-in person.** Jira enforces what each person may see. Writes run as the Black Box app account, and are allowed only on work items Jira confirms the person may edit, transition or delete comments on.
- **The plan is never trusted from the browser.** Starting a revert sends only the incident id. The server re-plans from a fresh read and stores the plan as a job, and a queue consumer applies it.
- **Idempotent.** A job id is a hash of incident, person and plan size, so pressing Undo twice queues one revert. A redelivered queue message resumes after the last saved result. Each write re-checks Jira first, so running a plan again changes nothing.

### Telling the agent from the person

An agent that acts as a person shares that person's account, so Black Box separates the two by pace:

- A run on a person's account ends at a pause longer than 25 seconds, or up to 45 seconds if the run itself is slow. An agent that thinks for 10 to 20 seconds between tool calls stays in one piece.
- Up to three changes at the start or end of a run, set apart by a pause of more than 8 seconds that is also over four times the run's usual gap, are treated as the person's own work. So are later changes made at a clearly slower pace after such a pause.
- Those changes are never undone. They are listed under "Will keep", they block restoring the field (or the label) they touched, and automation that reacted to them is not counted as part of the incident.

This is a heuristic and it leans towards keeping. An agent's own last edit after a long think may be left in place, and an agent that stalls for longer than the limit is split into separate runs, a small one of which may not be flagged. In the other direction, an edit a person makes by hand in the middle of the agent's run, or within seconds of it, looks identical in Jira's history and is undone with the run. Check the plan before pressing Undo. App accounts are never split this way.

### Code layout

```
src/
  domain/        Pure TypeScript, no Forge imports: session detection, cascade tracing, revert planning
  infra/         Jira REST client (timeouts, retries, schema-validated responses), activity source,
                 permission checks, revert executor, site config cache, structured logger
  app/           Use cases: overview, incident lookup, plan, start and run revert jobs
  handlers/      Forge entry points: UI resolvers, queue consumer, Rovo actions
  contract.ts    The typed contract between resolvers and UI
static/console/  React 19 + Vite + TanStack Query Custom UI, styled with Atlassian design tokens
test/            Vitest suites for the engine and the Jira response schemas
```

### Supported changes

| Restored                                                                                 | How                                                                                            |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Summary, priority, assignee, reporter, due date, number fields (story points, estimates) | Set back to the value before the session                                                       |
| Description, environment                                                                 | Set back through Jira's v2 API in the wiki markup the changelog stores, so formatting survives |
| Labels, components, fix versions, affected versions                                      | Only the session's own additions and removals are reversed                                     |
| Status                                                                                   | Moved back through the workflow; reported clearly if the workflow has no way back              |
| Comments the agent or its automation added                                               | Deleted                                                                                        |
| Work items the agent created                                                             | Deleted only on request, and only if nobody else touched them                                  |

Other fields are listed as "not restorable yet" rather than guessed at.

### Limits

|                                     | Ceiling                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| Work items read per scan            | 500 most recently updated in the window (the UI says when the limit is reached) |
| Look-back window                    | 7 days                                                                          |
| Operations per revert               | 400, applied in one queue job (900 s timeout)                                   |
| Scan time measured on the demo site | about 1 s for 11 work items and 115 changes                                     |

## Try it

The fastest path for judges is [docs/JUDGES.md](docs/JUDGES.md). It has the installation link, a 5-minute script that creates a realistic agent incident on your own site, and what you should see.

## Develop

Requires Node.js 24.22+, pnpm 10 and the Forge CLI 16.

```bash
pnpm install
pnpm verify          # typecheck, lint, format check, tests, UI build
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

## Codegeist 2026

- **Category:** Apps for Software Teams.
- **Bonus prizes:** Best Agents (a `rovo:agent` with four `action` modules) and Best app with Atlassian MCP (the same actions exposed through `rovo:mcp`).
- **Platform:** Forge (Node.js 24 runtime), Jira REST API, Forge queues, Forge KVS, Custom UI.
- **AI tools:** Claude Code helped design and write this project. Every behavior was tested on a live Jira Cloud site before submission.

## License

[MIT](LICENSE)
