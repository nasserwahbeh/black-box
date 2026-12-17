import { ConsolePage } from './console/console-page';
import { IssuePanel } from './issue-panel/issue-panel';

/** Where Black Box is rendered: its own Jira page, or the panel on a work item. */
export type Surface = 'console' | 'issue-panel';

/** Picks the screen for the Forge module this iframe was opened for. */
export function BlackBoxApp({ surface }: { surface: Surface }) {
    return surface === 'issue-panel' ? <IssuePanel /> : <ConsolePage />;
}
