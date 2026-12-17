# Devpost submission text

Copy each section into the matching field of the Codegeist 2026 submission form.

## Project name

Black Box

## Tagline

The flight recorder for AI agents in Jira: find what an agent and its automation chain changed, and undo exactly that.

## Category

Apps for Software Teams

**Why this category:** software teams are where agents now edit Jira most (Rovo, coding agents over MCP, computer-use assistants), and where one bad agent run fans out through automation into on-call pages, status changes and reassignments. Black Box gives those teams the context to trust agents with real work: what happened, what it set off, and a safe way back.

## Bonus prizes

- **Best Agents (Rovo/Assignable):** a `rovo:agent` ("Black Box") with four `action` modules: Find agent incidents (GET), Preview incident revert (GET), Revert incident (UPDATE), Get revert status (GET). The agent always previews before reverting and only reverts after the person confirms; Rovo adds its own confirmation for the UPDATE action on top.
- **Best app with Atlassian MCP:** the same four actions are exposed as tools through the `rovo:mcp` module, so customer-built agents in Rovo Studio and external MCP clients can call them. An external agent can check what it just did and undo its own mistakes.

## App ID

`ari:cloud:ecosystem::app/a0669829-6735-4db2-afae-228abef65a32`

## Installation link

See `docs/JUDGES.md` in the repository, or paste the link from the developer console's Distribution page.

## Repository

https://github.com/nasserwahbeh/black-box

## Inspiration

Agents now edit Jira for real, and they do it under the person's own name: when Rovo changes a work item, Jira's history shows the person who asked, with no sign an agent did it (Atlassian's own tracker, AUTO-2432). When an agent gets it wrong, Jira Automation multiplies the damage. One escalation can reassign on-call, move work to In Progress and post comments on every item it touched. Meanwhile people keep working on top. Jira has no undo for any of this; the Cloud request to "undo bulk changes" is marked _Not Being Considered_ (JRACLOUD-80262). I wanted a way to say yes to agents without betting the backlog on them.

## What it does

Black Box reads Jira's own change history and:

1. **Detects agent sessions.** Any app account, and any burst faster than a person can work (10+ changes a minute across 3+ work items). This catches agents that act as a person, which Jira itself cannot tell apart.
2. **Traces the cascade.** Every Automation for Jira change is linked to the session change that set it off, across parent, subtask and linked work items, and through chained rules.
3. **Plans the undo field by field.** Before anything changes, you see exactly what will be restored and what will be kept and why. A field a person edited after the agent is kept. On labels and components only the agent's own additions and removals are reversed, so a label a person added survives.
4. **Undoes it safely.** Each write re-reads the work item and refuses to overwrite anything that changed since the preview. Every write is tagged in Jira history as "Reverted by Black Box". Running an undo twice changes nothing.

It works in three places: the Black Box page with a flight-path timeline, a panel on every work item, and Rovo chat or any MCP client.

## How we built it

- **Forge** app on the Node.js 24 runtime with Custom UI (React 19, Vite, TanStack Query) styled with Atlassian design tokens, so it matches Jira in light and dark themes.
- **No copy of customer data:** every view is rebuilt from `/search/jql` and `/changelog/bulkfetch`, read as the signed-in person so Jira enforces what each person sees. The app has no egress and is eligible for Runs on Atlassian.
- **Writes as the app, authorized as the person:** reverts are written by the Black Box app account, but only on work items Jira confirms the person may edit, transition or delete comments on.
- **Queue-driven reverts:** the server re-plans from a fresh read (the browser only sends an incident id), stores the plan as a job in Forge storage, and a queue consumer applies it with per-write optimistic concurrency checks. Job ids are hashes, so double clicks queue one revert and redelivered messages resume where they stopped.
- **A pure domain engine** (session detection, cascade tracing, revert planning) with no Forge imports, covered by Vitest suites built on realistic incidents, plus schema tests for Jira's response shapes.
- Strict TypeScript, ESLint with type-aware rules, Prettier, and a GitHub Actions gate that runs typecheck, lint, format, tests and the UI build on every push.

## Challenges we ran into

- **Agents look like people.** Rovo writes as the person who asked, with no metadata. I confirmed this live on a Codegeist site and designed detection around behavior instead of identity.
- **Two shapes of the same changelog.** The per-item endpoint returns ISO timestamps, the bulk endpoint epoch milliseconds. Validating every response at the boundary caught it on the first real run.
- **A JavaScript trap in Jira's data.** When a value is cleared, Jira omits `toString` from the change item, and a naive reader then picks up `Object.prototype.toString`. Black Box validates change items as null-prototype objects, with a regression test for it.
- **Restoring rich text faithfully.** The changelog stores descriptions as wiki markup, so Black Box restores them through Jira's v2 API, which speaks the same format, and formatting survives.
- **Permission checks for another person are admin-only**, so Black Box reads as the person and checks their own permissions, which is also the stronger security model.

## Accomplishments that we're proud of

- On a live Jira Cloud site I asked Rovo to escalate all ten work items of a project. Black Box caught it as a machine-speed session under the person's own name, traced 34 automation reactions to it, and restored 44 changes with zero failures.
- In a mixed scenario it restored 28 changes while keeping a person's later priority edit and a label a person added after the agent.
- The same undo works end to end from Rovo chat: find, preview, confirm, revert, status.

## What we learned

The hard part of undo is not writing old values back. It's deciding, field by field, whose work a change was and whether anyone has built on it since. Agents make that question urgent, because they work at a speed and scale where "just fix it by hand" stops being an option.

## What's next for Black Box

- A live alert when a machine-speed session starts, so a team can stop an agent mid-run.
- Per-project policies: who may undo, thresholds per team, and a dry-run mode for new agents.
- More field types: sprints, parent links and Assets fields.
- A Marketplace listing.

## Built with

atlassian-forge, jira, rovo, atlassian-mcp, typescript, react, vite, tanstack-query, zod, vitest, forge-queues, forge-kvs

## AI tools used

Claude Code helped design and write the code, tests and documentation. Every behavior was tested on a live Jira Cloud site before submission.
