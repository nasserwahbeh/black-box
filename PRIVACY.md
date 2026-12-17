# Black Box privacy policy

Last updated: December 17, 2026

Black Box is an Atlassian Forge app for Jira Cloud, published by Nasser Wahbeh.

## What the app reads

To show agent incidents and undo them, Black Box reads from your Jira site, as the signed-in person:

- work items updated in the time window you choose, with their current field values
- their change history (changelog) and comments
- the permissions that person holds on those work items

Black Box reads these each time you open it. It does not keep a copy.

## What the app stores

In Forge storage, inside Atlassian's infrastructure, Black Box keeps:

- revert jobs you start: the incident id, your Atlassian account id, each change to make (including the earlier field values it puts back, such as a previous summary or description) and the result of each change
- a cache of site facts: Black Box's own account id, the ids of automation accounts, and the names of number fields

It keeps the 50 most recent revert jobs as a record of what it changed. It stores no comment text and no history beyond what a revert job needs.

## What leaves Atlassian

Nothing. Black Box has no external egress and runs entirely on Atlassian Forge. It is eligible for Atlassian's _Runs on Atlassian_ program.

## Who can see what

Reads run with the signed-in person's own Jira permissions, so each person only sees what Jira already lets them see. Changes are written by the Black Box app account, and only on work items Jira confirms that person may change.

## Deletion

Uninstalling Black Box deletes everything it stored, through Forge's standard data deletion.

## Contact

Open an issue at https://github.com/nasserwahbeh/black-box/issues
