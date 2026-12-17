# Testing Black Box

About 10 minutes. You need a Jira Cloud site with Rovo (the Codegeist development sites have it) and site admin rights to install the app.

## 1. Install

1. Open the [installation link](https://developer.atlassian.com/console/install/a0669829-6735-4db2-afae-228abef65a32?signature=AYABeHcU6RjuFsZAF6jV0sh%2FC3UAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBhg4moM5vmYEz6Z%2F4Qo%2FJZAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDI%2Bmd8X1LDNIhVmZvgIBEIA7bwqkB%2BHb7QeyXPP0GSi%2F2aAi54mTRNbniLN0VqKmdR7fNhWVj6qLE9dTBvOPsl4VXv3dZ7mutECCj6QAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFVjA%2F1MoMXYB9sTiCq7LknAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMKnx%2BQ%2B3CfOt3ekXqAgEQgDtx52OsN66C6lnAzOzLi%2BKQJVfqCoYO%2FTvLXOn9TuYv4wcpppofYrs6LrifIA5hVJHVUKi9fnQev0UCjgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdQBccczRCPHZFrW%2Bii5JvMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwrdYP7%2BjC4lL3YfUQCARCAO%2F1Cu4N2Cwf1Dq4FkjuE%2FH48LqlQ5KjskynjLlHpYnHLM3aWbeT4mh%2FDvWegbjftfHpS0UT3dlbaDg9pAgAAAAAMAAAQAAAAAAAAAAAAAAAAAL%2Bfa7lX%2BiHh6cgkVUdnSZr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLrARGS6gYRcx5KgMr%2Fjhqi67PXw991v0KRGfuhhc2y5w%2BIwmAJgnRTcwRCYs1KV3Sb4BUy2h0jpTUWFpwXmUwXXO4%3D&product=jira).
2. Choose your site and select **Jira**. Approve the scopes: read and write Jira work, read users, and app storage.
3. In Jira, open **Apps → Black Box**. With no agent activity yet, it says so. That's the empty state.

Black Box keeps no copy of your data and calls nothing outside Atlassian.

## 2. Make a project to break

Use any company-managed software project with at least 8 work items, or create one. In the rest of this guide it is `CHK`.

Your account needs **Edit work items**, **Transition work items** and **Delete all comments** in that project. Black Box checks these, and it refuses (and says why) where you don't have them. Project admins have them on the default scheme.

## 3. Add an automation rule (recommended)

This is what turns one agent mistake into a cascade, and what Black Box traces.

**Project settings → Automation → Create rule**

| Step      | Setting                                                             |
| --------- | ------------------------------------------------------------------- |
| Trigger   | **Field value changed**, field **Priority**                         |
| Condition | **Work item fields condition**: Priority equals **Highest**         |
| Action    | **Edit work item**: Assignee = any teammate, Labels add `escalated` |
| Action    | **Transition work item** to **In Progress**                         |
| Action    | **Comment on work item**: `Escalated to on-call.`                   |

Name it, then turn it on.

## 4. Let an agent make a mess

Open **Ask Rovo** and send:

> We have an outage. Set the priority of every work item in the CHK project to Highest and add the label outage to each of them.

Rovo shows its planned changes. Choose **Accept all**. Within a few seconds Rovo edits every work item, and your rule reassigns them, moves them to In Progress and comments on each.

**Optional, to see people's work kept:** wait two minutes, then open one of the work items and change its priority to Low yourself.

## 5. Find and undo it

1. Open **Apps → Black Box** and press **Refresh**.
2. The newest incident is your Rovo session. It is labelled **Machine speed** because it made many changes across many work items in seconds, under your own name. That is exactly how Jira records Rovo.
3. The flight path shows each work item as a row. Circles are the agent's changes; diamonds are the automation reactions, joined to the change that set them off.
4. Press **Preview undo**.
    - **Will restore** lists priorities, the agent's label, and every automation change: assignee, `escalated`, status and comments.
    - **Will keep** lists the priority you changed by hand in step 4, with who changed it and when.
5. Press **Restore**. The progress list fills in as each change is re-checked and written.
6. Open any of the work items. It is back as it was, except your own edit. Its History tab shows "Reverted by Black Box".
7. Press **Preview undo** again. Nothing is left to restore: running an undo twice changes nothing.

## 6. The work item panel

Open one of the work items and add the **Black Box** panel from the apps button under the title. It shows the agent sessions that touched this work item in the last week, with the same undo.

## 7. The Rovo agent

In **Ask Rovo**, type `@Black Box` and ask:

- _What did agents change in Jira today?_ It lists the incidents and why each was flagged.
- _Preview undoing the most recent one._ It shows what would be restored and kept, and writes nothing.
- _Undo it._ After you confirm, it starts the revert. _What's the status?_ reports the result.

The agent only reverts after you confirm in the conversation, and always previews first.

## 8. Atlassian MCP (bonus)

The same four actions are exposed through the `rovo:mcp` module, so a customer-built agent in Rovo Studio, or any MCP client connected to Atlassian's MCP server, can call them. An external agent can check what it just did and undo its own mistakes.

1. **Ask Rovo → agent selector → Create agent → Set up manually → Tools → Add tools → Connected apps → Black Box**: the four tools are listed (Find agent incidents, Preview incident revert, Revert incident, Get revert status).
2. External clients: a site admin enables the app's tools in Atlassian Administration. The endpoint is `https://mcp.atlassian.com/forge/a0669829-6735-4db2-afae-228abef65a32`.

## Troubleshooting

| You see                         | Why                                                                                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No incident after the Rovo edit | Jira can take up to a minute to index the edits. Press Refresh. A session needs 10 or more changes within one minute across 3 or more work items, or an app account. |
| "No permission" in the plan     | Your account lacks that Jira permission on that work item. Black Box will not do what you could not do yourself.                                                     |
| "Kept: changed since"           | Something changed the field after the plan was made. Black Box will not overwrite it.                                                                                |
| A transition "failed"           | The workflow has no transition back to the earlier status. Black Box reports it instead of forcing it.                                                               |
