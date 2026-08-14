import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { UmamiApiError, type UmamiClient, type UmamiFilters } from './umami-client.js';

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const websiteIdSchema = z
  .string()
  .min(1)
  .describe('Website ID from list_websites');
const timestampSchema = z
  .union([z.number().int().nonnegative(), z.string().datetime({ offset: true })])
  .describe('Unix timestamp in milliseconds or an ISO 8601 date-time');
const filtersSchema = z
  .record(z.string(), z.union([z.string(), z.array(z.string())]))
  .optional()
  .describe(
    'Umami API filters. Keys match the metric names: path, referrer, title, query, browser, os, device, country, region, city, language, hostname, tag, event, distinctId, and the camelCase UTM fields (utmSource, utmMedium, utmCampaign, utmContent, utmTerm). Use keys supported by your Umami version.',
  );

/**
 * Values Umami accepts for a metric breakdown: its SESSION_COLUMNS,
 * EVENT_COLUMNS, and the special 'channel' (see Umami's src/lib/constants.ts
 * and its metrics route, which returns 400 for anything else).
 *
 * Enumerated rather than left as a free string because that rejection is an
 * opaque `{"message":"Bad request"}` carrying no hint, so a caller guessing a
 * plausible-but-wrong name gets nothing to correct against.
 *
 * This is the union across the v2 and v3 lines this server supports, because
 * the two renamed columns rather than adding them: a page is 'url' on v2 and
 * 'path' on v3, a host is 'host' on v2 and 'hostname' on v3. Sending a name
 * the connected version does not know still yields Umami's 400 -- the union
 * only guarantees that no supported version loses a column it accepts.
 */
const METRIC_TYPES = [
  // Pages and content. v3: path/fullPath/domain. v2: url/host.
  'path',
  'fullPath',
  'url',
  'entry',
  'exit',
  'referrer',
  'domain',
  'title',
  'query',
  'event',
  'tag',
  'hostname',
  'host',
  // UTM breakdowns (v3).
  'utmSource',
  'utmMedium',
  'utmCampaign',
  'utmContent',
  'utmTerm',
  // Session attributes.
  'browser',
  'os',
  'device',
  'screen',
  'language',
  'country',
  'city',
  'region',
  'distinctId',
  // Acquisition channel (v3).
  'channel',
] as const;
const dateRangeShape = {
  websiteId: websiteIdSchema,
  start: timestampSchema,
  end: timestampSchema,
  filters: filtersSchema,
};
const paginationShape = {
  query: z.string().min(1).optional(),
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(500).optional(),
  orderBy: z.string().min(1).optional(),
};

function toTimestamp(value: number | string): number {
  return typeof value === 'number' ? value : Date.parse(value);
}

function toDateRange(input: {
  start: number | string;
  end: number | string;
  filters?: UmamiFilters;
}): {
  startAt: number;
  endAt: number;
  filters?: UmamiFilters;
} {
  return {
    startAt: toTimestamp(input.start),
    endAt: toTimestamp(input.end),
    ...(input.filters ? { filters: input.filters } : {}),
  };
}

function toolSuccess(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data ?? null, null, 2),
      },
    ],
    structuredContent: { data },
  };
}

function toolFailure(error: unknown): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: error instanceof Error ? error.message : 'Unknown Umami error',
      },
    ],
    isError: true,
  };
}

async function runTool(operation: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return toolSuccess(await operation());
  } catch (error) {
    return toolFailure(error);
  }
}

/**
 * The v2 and v3 spelling of each column the two lines renamed. The enum spans
 * both, so a name valid on the other line reaches Umami and comes back as a
 * bare 400 -- indistinguishable, to the caller, from a bad date range.
 */
const METRIC_TYPE_OTHER_LINE: Partial<Record<(typeof METRIC_TYPES)[number], string>> = {
  url: 'path',
  path: 'url',
  host: 'hostname',
  hostname: 'host',
};

/**
 * Runs a metric breakdown, turning Umami's contentless 400 into something the
 * caller can act on. Version is not discoverable up front -- the API exposes
 * no version endpoint -- so the correction has to come from the failure.
 */
async function runMetricsTool(
  type: (typeof METRIC_TYPES)[number],
  operation: () => Promise<unknown>,
): Promise<CallToolResult> {
  try {
    return toolSuccess(await operation());
  } catch (error) {
    const otherLine = METRIC_TYPE_OTHER_LINE[type];
    if (error instanceof UmamiApiError && error.status === 400 && otherLine) {
      return toolFailure(
        new UmamiApiError(
          `${error.message}. This Umami instance does not accept type '${type}'; it is the other release line's name for this breakdown, so retry with '${otherLine}'.`,
          error.status,
        ),
      );
    }
    return toolFailure(error);
  }
}

export function createUmamiMcpServer(client: UmamiClient): McpServer {
  const server = new McpServer({ name: 'umami-mcp', version: '0.1.0' });

  server.registerTool(
    'list_websites',
    {
      title: 'List Umami websites',
      description: 'List websites accessible to the authenticated Umami user.',
      inputSchema: z.object(paginationShape),
      annotations: readOnlyAnnotations,
    },
    (input) => runTool(() => client.listWebsites(input)),
  );

  server.registerTool(
    'get_website',
    {
      title: 'Get an Umami website',
      description: 'Get configuration and ownership details for one website.',
      inputSchema: z.object({ websiteId: websiteIdSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ websiteId }) => runTool(() => client.getWebsite(websiteId)),
  );

  server.registerTool(
    'get_active_visitors',
    {
      title: 'Get active Umami visitors',
      description: 'Get the number of visitors active in the last five minutes.',
      inputSchema: z.object({ websiteId: websiteIdSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ websiteId }) => runTool(() => client.getActiveVisitors(websiteId)),
  );

  server.registerTool(
    'get_stats',
    {
      title: 'Get Umami summary statistics',
      description:
        'Get pageviews, visitors, visits, bounces, and total time for a date range.',
      inputSchema: z.object(dateRangeShape),
      annotations: readOnlyAnnotations,
    },
    (input) =>
      runTool(() => client.getStats(input.websiteId, toDateRange(input))),
  );

  server.registerTool(
    'get_pageviews',
    {
      title: 'Get Umami pageview time series',
      description: 'Get pageviews and sessions bucketed over a date range.',
      inputSchema: z.object({
        ...dateRangeShape,
        unit: z.enum(['minute', 'hour', 'day', 'month', 'year']).default('day'),
        timezone: z.string().min(1).default('UTC'),
        compare: z.enum(['prev', 'yoy']).optional(),
      }),
      annotations: readOnlyAnnotations,
    },
    (input) =>
      runTool(() =>
        client.getPageviews(input.websiteId, {
          ...toDateRange(input),
          unit: input.unit,
          timezone: input.timezone,
          ...(input.compare ? { compare: input.compare } : {}),
        }),
      ),
  );

  server.registerTool(
    'get_metrics',
    {
      title: 'Get an Umami metric breakdown',
      description:
        'Break down analytics by a metric such as the page, referrer, channel, browser, OS, device, country, event, or a UTM field.',
      inputSchema: z.object({
        ...dateRangeShape,
        type: z
          .enum(METRIC_TYPES)
          .describe(
            "Metric to break down by. Umami renamed two of these between releases: for pages use 'path' on v3 and 'url' on v2, and for hosts use 'hostname' on v3 and 'host' on v2. The UTM breakdowns, 'domain', 'fullPath', 'distinctId', and 'channel' are v3 only.",
          ),
        limit: z.number().int().positive().max(500).optional(),
        offset: z.number().int().nonnegative().optional(),
      }),
      annotations: readOnlyAnnotations,
    },
    (input) =>
      runMetricsTool(input.type, () =>
        client.getMetrics(input.websiteId, {
          ...toDateRange(input),
          type: input.type,
          ...(input.limit ? { limit: input.limit } : {}),
          ...(input.offset !== undefined ? { offset: input.offset } : {}),
        }),
      ),
  );

  server.registerTool(
    'get_events',
    {
      title: 'Get Umami events',
      description: 'List pageview and custom-event details for a date range.',
      inputSchema: z.object({ ...dateRangeShape, ...paginationShape }),
      annotations: readOnlyAnnotations,
    },
    (input) =>
      runTool(() =>
        client.getEvents(input.websiteId, {
          ...toDateRange(input),
          ...(input.query ? { query: input.query } : {}),
          ...(input.page ? { page: input.page } : {}),
          ...(input.pageSize ? { pageSize: input.pageSize } : {}),
          ...(input.orderBy ? { orderBy: input.orderBy } : {}),
        }),
      ),
  );

  server.registerTool(
    'get_sessions',
    {
      title: 'Get Umami sessions',
      description: 'List visitor sessions for a date range.',
      inputSchema: z.object({ ...dateRangeShape, ...paginationShape }),
      annotations: readOnlyAnnotations,
    },
    (input) =>
      runTool(() =>
        client.getSessions(input.websiteId, {
          ...toDateRange(input),
          ...(input.query ? { query: input.query } : {}),
          ...(input.page ? { page: input.page } : {}),
          ...(input.pageSize ? { pageSize: input.pageSize } : {}),
          ...(input.orderBy ? { orderBy: input.orderBy } : {}),
        }),
      ),
  );

  server.registerTool(
    'get_realtime',
    {
      title: 'Get Umami realtime activity',
      description: 'Get realtime analytics activity from the last 30 minutes.',
      inputSchema: z.object({ websiteId: websiteIdSchema }),
      annotations: readOnlyAnnotations,
    },
    ({ websiteId }) => runTool(() => client.getRealtime(websiteId)),
  );

  return server;
}
