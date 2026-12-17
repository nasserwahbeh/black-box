import { z } from 'zod';

/** A Jira user as it appears on changelog authors, comment authors and user fields. */
export const JiraUserSchema = z.object({
    accountId: z.string(),
    displayName: z.string().optional(),
    accountType: z.string().optional(),
});

/** Jira's own representation of a user. */
export type JiraUser = z.infer<typeof JiraUserSchema>;

const NamedRefSchema = z.object({ id: z.string(), name: z.string().optional() });

const IssueLinkSchema = z.object({
    inwardIssue: z.object({ id: z.string() }).optional(),
    outwardIssue: z.object({ id: z.string() }).optional(),
});

const CommentSchema = z.object({
    id: z.string(),
    author: JiraUserSchema.optional(),
    created: z.string(),
});

/** The fields Black Box reads from every work item. Unknown custom fields pass through untyped. */
export const IssueFieldsSchema = z
    .object({
        summary: z.string().nullish(),
        created: z.string(),
        creator: JiraUserSchema.nullish(),
        project: z.object({ key: z.string() }),
        status: NamedRefSchema.nullish(),
        priority: NamedRefSchema.nullish(),
        assignee: JiraUserSchema.nullish(),
        reporter: JiraUserSchema.nullish(),
        duedate: z.string().nullish(),
        environment: z.unknown().optional(),
        labels: z.array(z.string()).nullish(),
        components: z.array(NamedRefSchema).nullish(),
        fixVersions: z.array(NamedRefSchema).nullish(),
        versions: z.array(NamedRefSchema).nullish(),
        parent: z.object({ id: z.string() }).nullish(),
        subtasks: z.array(z.object({ id: z.string() })).nullish(),
        issuelinks: z.array(IssueLinkSchema).nullish(),
        comment: z.object({ comments: z.array(CommentSchema) }).nullish(),
    })
    .catchall(z.unknown());

/** One work item from the JQL search, with the fields above. */
export const SearchIssueSchema = z.object({
    id: z.string(),
    key: z.string(),
    fields: IssueFieldsSchema,
});

/** A work item as Black Box reads it. */
export type SearchIssue = z.infer<typeof SearchIssueSchema>;

/** `POST /rest/api/3/search/jql`. */
export const SearchResponseSchema = z.object({
    issues: z.array(SearchIssueSchema),
    nextPageToken: z.string().nullish(),
});

/**
 * Jira leaves `toString` out of an item when the new value is empty, and a plain object would then hand the
 * validator `Object.prototype.toString`. Copying onto a null-prototype object makes only Jira's own keys visible.
 */
const withOwnKeysOnly = (raw: unknown): unknown => {
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.assign(Object.create(null), raw) : raw;
};

const ChangeItemSchema = z
    .preprocess(
        withOwnKeysOnly,
        z.object({
            field: z.string(),
            fieldId: z.string().nullish(),
            fieldtype: z.string().nullish(),
            from: z.string().nullish(),
            fromString: z.string().nullish(),
            to: z.string().nullish(),
            toString: z.string().nullish(),
        }),
    )
    .transform((item) => ({
        field: item.field,
        fieldId: item.fieldId ?? null,
        from: item.from ?? null,
        fromText: item.fromString ?? null,
        to: item.to ?? null,
        toText: Object.hasOwn(item, 'toString') ? (item.toString ?? null) : null,
    }));

/** One entry of a work item's history. */
export const ChangeHistorySchema = z.object({
    id: z.string(),
    author: JiraUserSchema.nullish(),
    created: z.union([z.string(), z.number()]),
    items: z.array(ChangeItemSchema),
    historyMetadata: z.object({ type: z.string().nullish() }).nullish(),
});

/** A history entry as Jira returns it. */
export type ChangeHistory = z.infer<typeof ChangeHistorySchema>;

/** `POST /rest/api/3/changelog/bulkfetch`. */
export const BulkChangelogResponseSchema = z.object({
    issueChangeLogs: z.array(z.object({ issueId: z.string(), changeHistories: z.array(ChangeHistorySchema) })),
    nextPageToken: z.string().nullish(),
});

/** `GET /rest/api/3/field`. */
export const FieldCatalogueSchema = z.array(
    z.object({
        id: z.string(),
        name: z.string(),
        custom: z.boolean(),
        schema: z.object({ type: z.string() }).optional(),
    }),
);

/** `GET /rest/api/3/myself`. */
export const MyselfSchema = JiraUserSchema;

/** `GET /rest/api/3/issue/{key}/transitions`. */
export const TransitionsSchema = z.object({
    transitions: z.array(z.object({ id: z.string(), name: z.string(), to: z.object({ id: z.string(), name: z.string() }) })),
});
