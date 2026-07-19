# Umami MCP

[![CI](https://github.com/upnorthmedia/umami-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/upnorthmedia/umami-mcp/actions/workflows/ci.yml)

A small, read-only [Model Context Protocol](https://modelcontextprotocol.io/) server for self-hosted [Umami](https://umami.is/) analytics.

Give it your Umami URL and either username/password credentials or a bearer token. It handles login, caches the session token, refreshes credential-based authentication after a `401`, and exposes a focused analytics toolset over stdio.

## Requirements

- Node.js 20 or newer
- An official self-hosted Umami v2 or v3 instance
- An Umami user with access to the websites you want to query

The shared v2/v3 read endpoints are supported. Umami forks or older releases may change their API contract; API errors are returned clearly instead of being hidden.

## Quick start

### Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.umami]
command = "npx"
args = ["-y", "github:upnorthmedia/umami-mcp"]

[mcp_servers.umami.env]
UMAMI_URL = "https://analytics.example.com"
UMAMI_USERNAME = "admin"
UMAMI_PASSWORD = "your-password"
```

Restart Codex, then use `/mcp` or `codex mcp list` to verify the server.

### Other stdio MCP clients

Use the equivalent MCP server configuration:

```json
{
  "mcpServers": {
    "umami": {
      "command": "npx",
      "args": ["-y", "github:upnorthmedia/umami-mcp"],
      "env": {
        "UMAMI_URL": "https://analytics.example.com",
        "UMAMI_USERNAME": "admin",
        "UMAMI_PASSWORD": "your-password"
      }
    }
  }
}
```

The exact settings-file location varies by MCP client.

## Authentication

Credential authentication is recommended because the server can log in again when an Umami session token expires:

```text
UMAMI_URL=https://analytics.example.com
UMAMI_USERNAME=admin
UMAMI_PASSWORD=your-password
```

You can instead provide an existing bearer token:

```text
UMAMI_URL=https://analytics.example.com
UMAMI_TOKEN=your-bearer-token
```

Choose one authentication method. The server rejects partial credentials or a token combined with username/password credentials.

`UMAMI_URL` can be the instance root, a base-path installation, or the API URL itself:

```text
https://analytics.example.com
https://example.com/analytics
https://analytics.example.com/api
```

## Tools

| Tool | Purpose |
| --- | --- |
| `list_websites` | List websites available to the authenticated user |
| `get_website` | Get one website's details |
| `get_active_visitors` | Get visitors active in the last five minutes |
| `get_stats` | Get summary pageviews, visitors, visits, bounces, and time |
| `get_pageviews` | Get pageview and session time series |
| `get_metrics` | Break down traffic by path, referrer, browser, device, country, event, or another supported metric |
| `get_events` | List pageview and custom-event details |
| `get_sessions` | List visitor sessions |
| `get_realtime` | Get activity from the last 30 minutes |

Every tool is marked read-only and non-destructive in its MCP annotations.

Date inputs accept either Unix timestamps in milliseconds or ISO 8601 date-times. Filters are passed through to Umami so the server can support version-specific fields. For example, Umami v3 calls its page filter `path`, while older v2 installations may use `url`.

## Local development

```bash
git clone https://github.com/upnorthmedia/umami-mcp.git
cd umami-mcp
npm install
npm run check
```

Build and run the stdio server:

```bash
npm run build
UMAMI_URL=https://analytics.example.com \
UMAMI_USERNAME=admin \
UMAMI_PASSWORD=your-password \
node dist/index.js
```

Tests use a real local HTTP server and the MCP SDK's linked in-memory transports. They do not contact your Umami instance.

## Security

- Credentials are read from environment variables and are never returned by tools.
- The server exposes analytics reads only; it has no create, update, delete, or reset tools.
- API errors include the status and Umami's error message without dumping request headers or credentials.

## License

[MIT](LICENSE)
