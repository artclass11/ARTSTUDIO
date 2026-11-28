# ARTSTUDIO

**A simple, personalized content engine for every business.**

ARTSTUDIO helps a business describe its brand once, connect the AI model and tools it already uses, create on-brand content, and move that content into a publishing workflow.

Contact: [@amormagics](https://www.instagram.com/amormagics/)

## Product principles

- **Easy for non-technical owners:** explain the business in normal language; ARTSTUDIO turns that into a reusable brand profile.
- **Personalized by default:** content uses the business, audience, location, offer, tone, language and call-to-action.
- **Model-choice freedom:** connect OpenAI-compatible APIs, Anthropic, Google Gemini or a local Ollama endpoint. Add another adapter without rebuilding the product.
- **MCP-ready:** connect remote Model Context Protocol servers over Streamable HTTP and discover/call their tools.
- **Create once, adapt per channel:** posts, Reels/Shorts scripts, carousels, Stories and promotional copy.
- **Publishing is verified:** a post is only marked sent when the configured publishing bridge returns \`status: "sent"\` with confirmation data.

## Current starter features

- Brand profile editor with industry, audience, language, tone, goal and CTA.
- AI provider connection screen; API secrets are encrypted at rest with AES-256-GCM.
- Remote MCP server connection, tool discovery and explicit tool invocation.
- AI content generation with a structured content payload.
- Draft history, schedule queue and publish-now workflow.
- Generic publishing bridge webhook so a business can connect a platform adapter without the app hard-coding every social network.

## Run locally

Requirements: Node.js 22+, npm, and a supported AI API key or local Ollama model.

\`\`\`bash
npm install
cp .env.example .env
\`\`\`

Generate a 32-byte encryption key and put the result in \`APP_ENCRYPTION_KEY\`:

\`\`\`bash
openssl rand -hex 32
\`\`\`

Then run:

\`\`\`bash
npm run dev
\`\`\`

Open http://localhost:3000.

## Connect an AI model

In **AI & tools**, choose the provider type, enter the model name, API endpoint when required, and your API key. The application stores the API key encrypted; it never sends it to the browser again.

Provider types:
- **OpenAI-compatible:** OpenAI, OpenRouter, DeepSeek, Groq, Together, vLLM and compatible gateways.
- **Anthropic:** Anthropic Messages API.
- **Google Gemini:** Gemini generateContent API.
- **Ollama:** local Ollama OpenAI-compatible endpoint (default \`http://127.0.0.1:11434/v1\`).

The provider adapter layer is intentionally isolated in \`server.ts\` so more model vendors can be added independently.

## Connect an MCP server

In **AI & tools**, add a remote MCP endpoint using Streamable HTTP, for example \`https://your-mcp-host.example.com/mcp\`. ARTSTUDIO uses the official TypeScript MCP client to negotiate the connection, list tools and invoke an explicitly selected tool. Protected MCP endpoints can use a bearer token.

MCP is an integration surface, not an instruction source: tool output is treated as untrusted data. Only invoke tools the workspace owner has chosen.

## Publishing bridge

Social platforms require different account permissions, OAuth flows, media formats and app reviews. Rather than pretending one token can publish everywhere, ARTSTUDIO uses a small adapter contract.

Set:

- \`SOCIAL_PUBLISH_WEBHOOK_URL\` — HTTPS endpoint for your publishing bridge (for example, your own n8n workflow or hosted connector).
- \`SOCIAL_PUBLISH_WEBHOOK_TOKEN\` — optional bearer token sent to that endpoint.

ARTSTUDIO sends the selected platform, format, brand profile and content payload. The bridge should respond with JSON similar to:

\`\`\`json
{
  "status": "sent",
  "platformPostId": "platform-generated-id",
  "platformUrl": "https://social.example/post/123"
}
\`\`\`

A 2xx response alone is **not** treated as proof of publication. If the bridge returns \`queued\`, \`pending\` or no explicit \`sent\` confirmation, ARTSTUDIO keeps the item in an awaiting-confirmation state.

Scheduled items are checked once per minute by the server process. For reliable production scheduling, run the server as a persistent service or move the queue worker to a dedicated worker process.

## Environment

See \`.env.example\`. Never commit \`.env\`, API keys, OAuth tokens, or database files.

## Important productization notes

This repository is an early working starter, not yet a production SaaS ready to sell to the public. Before onboarding paying customers, add:
1. Tenant-aware authentication, workspace isolation and roles.
2. Managed secret storage/KMS and OAuth account connection flows for each social platform.
3. Billing, usage metering, plan limits, audit logs and data export/deletion.
4. A persistent job queue, media storage, observability, rate limiting and security testing.
5. Platform-specific publisher adapters and the required platform approvals.

The local starter uses a single workspace database. Do not expose it publicly with customer data until tenant authentication and isolation are implemented.

## License

MIT
