# Recording the demo video

Five short scenes, each recorded as its own clip with your voice. Total about 4 minutes 30 seconds; the limit is 5 minutes.

## Setup (once, 5 minutes)

1. **Nothing to start locally.** Black Box is already deployed and installed on the Codegeist site. You only need Chrome.
2. In Chrome, signed in to `one-atlas-zvje.atlassian.net`:
    - Hide the bookmarks bar: `Ctrl+Shift+B`
    - Zoom 100%: `Ctrl+0`
    - Close every other tab and maximize the window
3. Open these four tabs, in this order:
    1. CHK list: https://one-atlas-zvje.atlassian.net/jira/software/c/projects/CHK/list
    2. Black Box: https://one-atlas-zvje.atlassian.net/jira/apps/a0669829-6735-4db2-afae-228abef65a32/5e82ef27-1e9b-4b94-9b79-f2e26c4c834f
    3. CHK-1: https://one-atlas-zvje.atlassian.net/browse/CHK-1
    4. README: https://github.com/nasserwahbeh/black-box
4. Check the CHK list: priorities are mixed (Medium and Low), assignees are different people, everything is **To Do**. If not, tell Claude to reset it.
5. Turn on Windows **Do not disturb** so no notifications pop up.
6. **Recorder:** Xbox Game Bar. Press `Win+G` once, open Capture settings and switch the microphone on. Then `Win+Alt+R` starts and stops recording of the Chrome window. Clips are saved to `Videos\Captures`.

Read each line at a calm pace. If you stumble, stop and redo that scene; scenes are separate files.

---

## Scene A: the problem (about 30 s)

**Screen:** Tab 1, the CHK list. Start recording.

> "AI agents are editing Jira for real now. Rovo, coding agents connected over MCP, and computer-use agents that click through Jira the way you do. When one of them gets it wrong, Jira has no undo."

> "This is a checkout team's backlog: ten work items, each with its own priority and owner. The team has one automation rule: when something is raised to Highest, assign the on-call engineer, start work and leave a note."

**Action while you say the second line:** slowly move the mouse down the Priority and Assignee columns.

Stop recording.

## Scene B: an agent makes a mess (about 45 s)

**Screen:** Tab 1. Start recording.

1. Click **Ask Rovo** (top right).
2. Click the message box and type:
   `Payments are down. Set the priority of every work item in the CHK project to Highest and add the label payments-outage to each.`
3. Press Enter.

> "Someone asks Rovo to react to an outage. Rovo plans the change for all ten items."

4. When the list of 10 work items appears, scroll to the bottom of the Rovo panel and click **Accept all**.

> "One click, and Rovo edits every work item in about a second."

5. Wait 5 seconds, close the Rovo panel (✕ top right of the panel), and press `F5` to refresh the list.

> "And the automation fires on every one of them. Everything is now Highest, assigned to the on-call engineer and in progress. One request, ten work items and dozens of automatic changes."

Stop recording.

## Scene C: why Jira can't tell, and a person keeps working (about 30 s)

**Screen:** Tab 3, CHK-1. Start recording.

1. Scroll down to **Activity** and click **History**.

> "Here's the real problem. Jira's history says I made these changes. Nothing says an agent did it. Agents act as the person who asked."

2. Scroll back up. In the right-hand panel, click **Priority** and change it to **High**.

> "Meanwhile people keep working on top of it. A teammate decides this one should be High, not Highest."

Stop recording. **Wait two full minutes before Scene D.** That gap is what makes your edit a separate, human-paced session.

## Scene D: Black Box finds it and undoes it (about 1 min 45 s)

**Screen:** Tab 2, Black Box. Start recording.

1. Click **Refresh** (top right of the Black Box page). Wait until the newest card appears at the top of the list, without an "Undone" badge.

> "This is Black Box, a flight recorder for AI agents in Jira. It rebuilds what happened from Jira's own history, and it flagged this session as machine speed: twenty changes across ten work items in about three seconds, under a person's name."

2. Move the mouse over the timeline: hover one orange circle, then one purple diamond.

> "Each row is a work item. Orange circles are the agent's changes. Purple diamonds are the automation's reactions, each linked to the change that set it off, a second or two later."

3. Scroll down slowly through the change list, then back up.

> "Every change, with its before and after values."

4. Click **Preview undo**.

> "Nothing changes yet. First Black Box shows the plan."

5. Point at the **Will restore** list.

> "It puts back what the agent did, and everything the automation did because of it: priorities, labels, assignees, statuses and the automatic comments."

6. Point at **Will keep** (CHK-1, Priority, "Kept: edited by a person").

> "And it keeps people's work. My teammate changed CHK-1 after the agent, so Black Box leaves that alone and says who changed it and when."

7. Click the red **Restore** button. Let the progress list fill in.

> "Before every write, Black Box checks the work item again and won't overwrite anything that changed since the preview."

8. When it says **Revert finished**, switch to Tab 1 and press `F5`.

> "Everything is back the way it was, except my teammate's change."

Stop recording.

## Scene E: the agent, MCP, and close (about 1 min)

**Screen:** Tab 1. Start recording.

1. Click **Ask Rovo**. In the message box type `@Black`, click **Black Box (Jira)**, then type: `what did agents change today?` and press Enter.

> "Black Box is also a Rovo agent. You can ask what agents changed today, preview an undo and run it right in chat. It always shows the preview first and only reverts after you confirm."

2. When it answers, click the agent name at the top of the Rovo panel → **Create agent** → **Set up manually**. On the agent page click **Add tools**, scroll the left list to **Connected apps** and click **Black Box**.

> "The same tools are available through Atlassian's MCP server, so any agent, even the one that caused the mess, can check what it changed and undo it."

3. Click **Cancel**. Switch to Tab 4 (GitHub) and scroll slowly to the diagram.

> "It reads Jira as you, so you only see what you're allowed to see. It writes as its own app account, and only where you have permission. It keeps no copy of your data, and nothing leaves Atlassian."

4. Switch back to Tab 2, the Black Box page.

> "Black Box. Say yes to agents without betting your backlog on them."

Stop recording.

---

## After recording

Send Claude the five clips from `Videos\Captures`. Claude joins them, trims the silences, checks the total is under 5 minutes and exports one MP4 ready for YouTube.
