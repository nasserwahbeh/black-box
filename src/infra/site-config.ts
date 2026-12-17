import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { z } from 'zod';

import { AUTOMATION_ACCOUNT_ID, type KnownAccounts } from '../domain/sessions';
import { fetchJira } from './jira-client';
import { FieldCatalogueSchema, JiraUserSchema, MyselfSchema } from './jira-schemas';

const CONFIG_KEY = 'site-config:v2';

const AUTOMATION_NAME_PREFIX = 'Automation for';

const UserListSchema = z.array(JiraUserSchema);

const CONFIG_TTL_MS = 6 * 60 * 60 * 1000;

const SiteConfigSchema = z.object({
    blackBoxAccountId: z.string(),
    automationAccountIds: z.array(z.string()),
    numericFieldIds: z.array(z.string()),
    fieldNames: z.record(z.string(), z.string()),
    loadedAt: z.number(),
});

/** Facts about the site that change rarely: Black Box's own account and the custom fields it can restore. */
export interface SiteConfig {
    accounts: KnownAccounts;
    numericFieldIds: ReadonlySet<string>;
    fieldNames: ReadonlyMap<string, string>;
}

const loadFromJira = async (): Promise<z.infer<typeof SiteConfigSchema>> => {
    const [myself, fields, automationUsers] = await Promise.all([
        fetchJira(route`/rest/api/3/myself`, MyselfSchema),
        fetchJira(route`/rest/api/3/field`, FieldCatalogueSchema),
        fetchJira(route`/rest/api/3/user/search?query=${AUTOMATION_NAME_PREFIX}&maxResults=50`, UserListSchema),
    ]);

    return {
        blackBoxAccountId: myself.accountId,
        automationAccountIds: automationUsers
            .filter((user) => user.accountType === 'app' && (user.displayName ?? '').startsWith(AUTOMATION_NAME_PREFIX))
            .map((user) => user.accountId),
        numericFieldIds: fields.filter((field) => field.custom && field.schema?.type === 'number').map((field) => field.id),
        fieldNames: Object.fromEntries(fields.map((field) => [field.id, field.name])),
        loadedAt: Date.now(),
    };
};

/** Reads the cached site facts, refreshing them from Jira every few hours. */
export const getSiteConfig = async (): Promise<SiteConfig> => {
    const cached = SiteConfigSchema.safeParse(await kvs.get(CONFIG_KEY));
    const isFresh = cached.success && Date.now() - cached.data.loadedAt < CONFIG_TTL_MS;
    const config = isFresh ? cached.data : await loadFromJira();

    if (!isFresh) {
        await kvs.set(CONFIG_KEY, config);
    }

    return {
        accounts: {
            automationAccountIds: new Set([AUTOMATION_ACCOUNT_ID, ...config.automationAccountIds]),
            blackBoxAccountId: config.blackBoxAccountId,
        },
        numericFieldIds: new Set(config.numericFieldIds),
        fieldNames: new Map(Object.entries(config.fieldNames)),
    };
};
