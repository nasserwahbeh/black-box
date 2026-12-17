import { describe, expect, it } from 'vitest';

import { BulkChangelogResponseSchema } from '../src/infra/jira-schemas';

const bulkResponse = (item: Record<string, unknown>) => ({
    issueChangeLogs: [{ issueId: '66402', changeHistories: [{ id: '1', created: 1797493616574, items: [item] }] }],
});

describe('changelog schema', () => {
    it('reads an item whose new value is empty, where Jira leaves toString out entirely', () => {
        const parsed = BulkChangelogResponseSchema.parse(
            bulkResponse({ field: 'labels', fieldId: 'labels', fromString: 'checkout-outage' }),
        );
        const item = parsed.issueChangeLogs[0]?.changeHistories[0]?.items[0];

        expect(item).toEqual({ field: 'labels', fieldId: 'labels', from: null, fromText: 'checkout-outage', to: null, toText: null });
    });

    it('accepts both epoch and ISO timestamps, because the bulk and per-item endpoints differ', () => {
        const epoch = BulkChangelogResponseSchema.parse(bulkResponse({ field: 'summary' }));
        const iso = BulkChangelogResponseSchema.parse({
            issueChangeLogs: [{ issueId: '1', changeHistories: [{ id: '2', created: '2026-12-17T02:35:38.197-0500', items: [] }] }],
        });

        expect(epoch.issueChangeLogs[0]?.changeHistories[0]?.created).toBe(1797493616574);
        expect(iso.issueChangeLogs[0]?.changeHistories[0]?.created).toBe('2026-12-17T02:35:38.197-0500');
    });
});
