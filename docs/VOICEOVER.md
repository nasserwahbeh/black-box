# Voiceover script

Read this as one recording. Claude builds the video around it.

**The one rule:** pause for a full **2 seconds** between paragraphs (count "one Mississippi, two Mississippi" in your head). Claude can't hear the audio, so it splits the recording at those pauses and puts the matching footage under each paragraph. Inside a paragraph, speak normally; short breaths are fine.

- Don't read the numbers out loud.
- If you mess up a paragraph, pause 2 seconds and read the whole paragraph again. When you send the file, say which paragraph numbers you repeated (for example "redid 7 and 12"), and Claude will use the second take.
- Any recorder works: phone voice memo or Windows Sound Recorder. Quiet room, phone about 20 cm from your mouth.
- Target length: about 4 minutes.

---

**1.** AI agents are editing Jira for real now. Rovo, coding agents connected over MCP, and computer-use agents that click through Jira the way you do. When one of them gets it wrong, Jira has no undo.

**2.** This is a checkout team's backlog: ten work items, each with its own priority and owner. The team has one automation rule: when something is raised to Highest, assign the on-call engineer, start work, and leave a note.

**3.** Someone asks Rovo to react to an outage. Rovo plans the change for all ten items.

**4.** One click, and Rovo edits every work item in about a second.

**5.** And the automation fires on every one of them. Everything is now Highest, assigned to the on-call engineer, and in progress. One request, ten work items, and dozens of automatic changes.

**6.** Here's the real problem. Jira's history says I made these changes. Nothing says an agent did it. Agents act as the person who asked.

**7.** Meanwhile, people keep working on top of it. A teammate decides this one should be High, not Highest.

**8.** This is Black Box, a flight recorder for AI agents in Jira. It rebuilds what happened from Jira's own history, and it flagged this session as machine speed: twenty changes across ten work items in about three seconds, under a person's name.

**9.** Each row is a work item. Orange circles are the agent's changes. Purple diamonds are the automation's reactions, each linked to the change that set it off, a second or two later.

**10.** Every change, with its before and after values.

**11.** Nothing changes yet. First, Black Box shows the plan.

**12.** It puts back what the agent did, and everything the automation did because of it: priorities, labels, assignees, statuses, and the automatic comments.

**13.** And it keeps people's work. My teammate changed this one after the agent, so Black Box leaves it alone, and says who changed it and when.

**14.** Before every write, Black Box checks the work item again, and won't overwrite anything that changed since the preview.

**15.** Everything is back the way it was, except my teammate's change. And every undo is recorded in Jira's history under Black Box's own name.

**16.** Black Box is also a Rovo agent. You can ask what agents changed today, preview an undo, and run it right in chat. It always shows the preview first, and only reverts after you confirm.

**17.** The same tools are available through Atlassian's MCP server, so any agent, even the one that caused the mess, can check what it changed and undo it.

**18.** It reads Jira as you, so you only see what you're allowed to see. It writes as its own app account, and only where you have permission. It keeps no copy of your data, and nothing leaves Atlassian.

**19.** Black Box. Say yes to agents, without betting your backlog on them.

---

When you're done, put the file anywhere in the `Atlassian Hackathon` folder and send Claude the path.
