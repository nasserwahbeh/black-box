import type { FieldTransition } from './types';

/** How Black Box puts a field back. */
export type FieldStrategy =
    /**
     * Overwrite the field with the value it had before the session. `usesWikiMarkup` fields are read and
     * written through Jira's v2 API, which speaks the wiki markup the changelog records them in.
     */
    | { kind: 'scalar'; usesWikiMarkup: boolean; toPayload: (raw: string | null, display: string | null) => unknown }
    /** Apply the inverse of the session's net add/remove, leaving values others added untouched. */
    | {
          kind: 'set';
          parseMembers: (transition: FieldTransition, side: 'from' | 'to') => string[];
          toOperation: (member: string) => unknown;
      }
    /** Move the work item back through the workflow. */
    | { kind: 'status' };

const parseNumber = (display: string | null): number | null => {
    if (display === null || display.trim() === '') {
        return null;
    }

    const parsed = Number(display);

    return Number.isFinite(parsed) ? parsed : null;
};

const splitLabels = (transition: FieldTransition, side: 'from' | 'to'): string[] => {
    const display = side === 'from' ? transition.fromText : transition.toText;

    return (display ?? '').split(' ').filter((label) => label !== '');
};

const takeMemberId = (transition: FieldTransition, side: 'from' | 'to'): string[] => {
    const raw = side === 'from' ? transition.from : transition.to;

    return raw === null || raw === '' ? [] : [raw];
};

const STRATEGIES: ReadonlyMap<string, FieldStrategy> = new Map<string, FieldStrategy>([
    ['summary', { kind: 'scalar', usesWikiMarkup: false, toPayload: (_raw, display) => display ?? '' }],
    ['priority', { kind: 'scalar', usesWikiMarkup: false, toPayload: (raw) => (raw === null ? null : { id: raw }) }],
    ['assignee', { kind: 'scalar', usesWikiMarkup: false, toPayload: (raw) => (raw === null ? null : { accountId: raw }) }],
    ['reporter', { kind: 'scalar', usesWikiMarkup: false, toPayload: (raw) => (raw === null ? null : { accountId: raw }) }],
    ['duedate', { kind: 'scalar', usesWikiMarkup: false, toPayload: (raw) => raw }],
    ['description', { kind: 'scalar', usesWikiMarkup: true, toPayload: (_raw, display) => display ?? '' }],
    ['environment', { kind: 'scalar', usesWikiMarkup: true, toPayload: (_raw, display) => display ?? '' }],
    ['labels', { kind: 'set', parseMembers: splitLabels, toOperation: (member) => member }],
    ['components', { kind: 'set', parseMembers: takeMemberId, toOperation: (member) => ({ id: member }) }],
    ['fixVersions', { kind: 'set', parseMembers: takeMemberId, toOperation: (member) => ({ id: member }) }],
    ['versions', { kind: 'set', parseMembers: takeMemberId, toOperation: (member) => ({ id: member }) }],
    ['status', { kind: 'status' }],
]);

const NUMBER_STRATEGY: FieldStrategy = { kind: 'scalar', usesWikiMarkup: false, toPayload: (_raw, display) => parseNumber(display) };

/** Custom field ids whose values are plain numbers (story points, estimates), discovered from the site's field catalogue. */
export type NumericFieldIds = ReadonlySet<string>;

/** Returns how a field can be restored, or `null` when Black Box does not restore that field yet. */
export const findFieldStrategy = (fieldId: string, numericFieldIds: NumericFieldIds): FieldStrategy | null => {
    const builtIn = STRATEGIES.get(fieldId);

    if (builtIn !== undefined) {
        return builtIn;
    }

    return numericFieldIds.has(fieldId) ? NUMBER_STRATEGY : null;
};
