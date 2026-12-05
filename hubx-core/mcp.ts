export const mcpHosts = {
  'codex-cli': 'Codex CLI', 'codex-desktop': 'Codex desktop',
  'claude-code': 'Claude Code', 'claude-desktop': 'Claude Desktop',
} as const;
export type McpHost = keyof typeof mcpHosts;
export const mcpTransports = { hosted: 'Hosted HTTP', local: 'Local HTTP', stdio: 'Local stdio' } as const;
export type McpTransport = keyof typeof mcpTransports;
export interface McpEntry {
  id: string; name: string; transport: McpTransport; package: string; runtime: string;
  credentials: string; permissions: string; license: string; docs: string; hosts: readonly McpHost[];
  url?: string; reviewedWrite?: true; route?: 'rea' | 'voicebox';
}
const cli = ['codex-cli', 'codex-desktop', 'claude-code'] as const;
const all = [...cli, 'claude-desktop'] as const;
const hosted = (id: string, name: string, docs: string, credentials: string, permissions: string,
  url?: string, reviewedWrite?: true, hosts: readonly McpHost[] = all): McpEntry => ({
  id, name, docs, credentials, permissions, hosts, transport: 'hosted', url, reviewedWrite,
  package: 'Remote endpoint; no local package', runtime: 'Internet access and a Streamable HTTP-capable host',
  license: 'Hosted service; publisher service terms apply',
});
const stdio = (id: string, name: string, pkg: string, runtime: string, permissions: string, license: string, docs: string,
  credentials = 'No server account for basic use', route?: 'rea'): McpEntry => ({
  id, name, package: pkg, runtime, permissions, license, docs, credentials, route, hosts: all, transport: 'stdio',
});
const ref = (id: string, name: string, pkg: string, path: string, permissions: string) => stdio(id, name,
  `@modelcontextprotocol/server-${pkg}`, 'Node.js 24+ for the reviewed package line', permissions,
  'Upstream project: MIT / Apache-2.0 transition; verify the chosen artifact’s notices', `https://github.com/modelcontextprotocol/servers/tree/main/src/${path}`);
const py = (id: string, name: string, permissions: string, runtime = 'Python 3.10+ and a compatible Python package runner') =>
  stdio(id, name, `mcp-server-${id}`, runtime, permissions, 'MIT (PyPI metadata for the reviewed release)', `https://pypi.org/project/mcp-server-${id}/`);

export const mcpCatalog: readonly McpEntry[] = [
  hosted('microsoft-learn', 'Microsoft Learn', 'https://learn.microsoft.com/en-us/training/support/mcp-developer-reference', 'No account or key', 'Search and retrieve public Microsoft technical documentation. Queries leave your device.', 'https://learn.microsoft.com/api/mcp', true),
  hosted('cloudflare-docs', 'Cloudflare Docs', 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/', 'No Cloudflare account or key for Docs', 'Read public docs only; not the Cloudflare account-management server.', 'https://docs.mcp.cloudflare.com/mcp', true),
  hosted('notion', 'Notion', 'https://developers.notion.com/guides/mcp/get-started-with-mcp', 'Notion account and host-side OAuth; workspace policy applies', 'Read or change Notion content as allowed by the connected account. Review the workspace and tool prompts.', 'https://mcp.notion.com/mcp', true),
  hosted('linear', 'Linear · read-only endpoint', 'https://linear.app/docs/mcp', 'Linear account and host-side OAuth', 'Read issues and other permitted workspace data. This uses the publisher’s read-only endpoint.', 'https://mcp.linear.app/mcp/readonly', true),
  hosted('figma-cloud', 'Figma · remote', 'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/', 'Figma account, OAuth and an eligible seat/client; usage limits apply', 'Can read permitted design context. Some clients and plans support write tools; review host permissions.', 'https://mcp.figma.com/mcp', true),
  {id:'figma-local', name:'Figma · desktop loopback', transport:'local', package:'MCP server built into Figma desktop', runtime:'Figma desktop running with the server enabled; compatible same-device agent', credentials:'Figma sign-in and eligible seat; no HubX secret entry', permissions:'Reads design context from Figma. Keep the listener bound to loopback and turn it off when done.', license:'Bundled proprietary component; Figma terms apply', docs:'https://developers.figma.com/docs/figma-mcp-server/local-server-installation/', url:'http://127.0.0.1:3845/mcp', hosts:cli},
  {id:'voicebox', name:'Voicebox · xfactor21 fork', transport:'local', package:'Existing xfactor21/voicebox app with the MCP feature', runtime:'Start your existing Voicebox installation and enable MCP in Settings; verify your build matches the fork docs', credentials:'Local service; if your build enables authentication, configure it only in the client', permissions:'Voice generation, transcription and access to local voice data. Record or clone voices only with consent.', license:'MIT (fork source); model and dependency terms may differ', docs:'https://github.com/xfactor21/voicebox', url:'http://127.0.0.1:17493/mcp', hosts:cli, route:'voicebox'},
  hosted('github', 'GitHub', 'https://github.com/github/github-mcp-server', 'GitHub account; OAuth on supported clients or a scoped token managed outside HubX', 'Repository, project and organization access depends on credentials and enabled toolsets. Prefer read-only and restrict repositories.'),
  hosted('sentry', 'Sentry', 'https://docs.sentry.io/product/sentry-mcp/', 'Sentry account and OAuth; choose the organization/project as supported', 'Issues, events and diagnostic context can contain customer data. Restrict projects and review tools before granting access.'),
  hosted('stripe', 'Stripe', 'https://docs.stripe.com/mcp', 'Stripe sandbox or live account and OAuth; vendor docs explain other auth paths', 'Some tools write billing/payment data. Begin in a sandbox with least privilege and approve actions in the host.'),
  hosted('supabase', 'Supabase', 'https://supabase.com/docs/guides/ai-tools/mcp', 'Supabase account and host-side authorization', 'Can access data and change projects. Follow the publisher’s project-scoped, read-only setup in a non-production project.'),
  hosted('vercel', 'Vercel', 'https://vercel.com/docs/agent-resources/vercel-mcp', 'Vercel login and OAuth; team policy/client eligibility apply', 'Can expose project, deployment and log data. Restrict the team/project and review tools.'),
  hosted('atlassian', 'Atlassian Rovo', 'https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/', 'Atlassian Cloud account, OAuth and organization approval where required', 'Can access and modify permitted work items and documents. Use the vendor-selected domain and scope.'),
  hosted('asana', 'Asana · v2', 'https://developers.asana.com/docs/connecting-mcp-clients-to-asanas-v2-server', 'Asana account; publisher’s custom-client OAuth app registration may require an ID and secret', 'Can read or update permitted task/workspace data. Favor limited OAuth scopes and do not paste credentials into HubX.', undefined, undefined, cli),
  hosted('context7', 'Context7', 'https://github.com/upstash/context7', 'Follow publisher instructions for API key and plan/rate limits', 'Retrieves library documentation and examples. Do not submit proprietary source or secrets as queries.'),
  hosted('aws-knowledge', 'AWS Knowledge', 'https://awslabs.github.io/mcp/servers/aws-knowledge-mcp-server', 'Check the current AWS access instructions for your client', 'Public AWS reference material and service availability, not access to your AWS resources.'),
  hosted('google-knowledge', 'Google Developer Knowledge', 'https://developers.google.com/knowledge/mcp', 'Google Cloud project and enabled API; restricted API key or supported application credentials', 'Searches public developer docs. Configure authentication following the publisher’s client guide.', undefined, undefined, cli),
  hosted('hugging-face', 'Hugging Face Hub', 'https://huggingface.co/docs/hub/en/agents-mcp', 'Hub account and supported sign-in/token flow for account-specific tools', 'Search can expose prompts to the provider; inspect enabled tools and their data access.'),
  hosted('neon', 'Neon', 'https://neon.com/docs/ai/neon-mcp-server', 'Neon account and host-side auth', 'Database and project operations may write or delete resources. Use a disposable development branch.'),
  hosted('n8n', 'n8n · instance access', 'https://docs.n8n.io/connect/connect-to-n8n-mcp-server/', 'Your compatible n8n Cloud or self-managed instance and instance-side authorization', 'Only expose workflows you intend to let the agent run. Workflow execution can produce external side effects.', undefined, undefined, cli),
  stdio('shopify-dev', 'Shopify Dev MCP', '@shopify/dev-mcp', 'Compatible Node.js and npm; see publisher guide', 'Developer documentation and validation tools; not merchant account access.', 'ISC (npm package)', 'https://shopify.dev/docs/api/ai-toolkit'),
  stdio('shadcn', 'shadcn Registry', 'shadcn (MCP subcommand)', 'Node.js 20.18.1+ for the reviewed package line and a supported package runner', 'Looks up registry items; independently review third-party registries and any proposed code changes.', 'MIT (upstream source)', 'https://ui.shadcn.com/docs/mcp', 'Public registry needs no account; private registries may require registry-side credentials'),
  stdio('docker-hub', 'Docker Hub · stdio', 'docker/hub-mcp publisher source build', 'Node.js plus publisher build prerequisites; Docker Desktop Toolkit is a separate setup path', 'Public image metadata, or private repository access/management with authenticated permissions.', 'Apache-2.0 (upstream source)', 'https://docs.docker.com/docker-hub/mcp-server/', 'No token for documented public access; Docker Hub user and scoped PAT for private access'),
  ref('filesystem', 'Filesystem reference', 'filesystem', 'filesystem', 'Reads and writes allowed directories. Use a dedicated sandbox folder; never grant the whole home directory.'),
  ref('memory', 'Memory reference', 'memory', 'memory', 'Stores a local knowledge graph. Use synthetic content until you confirm the graph’s storage and host privacy settings.'),
  ref('sequential-thinking', 'Sequential Thinking reference', 'sequential-thinking', 'sequentialthinking', 'Processes reasoning supplied by the host. Review stdout/stderr and host logging policies.'),
  ref('everything', 'Everything reference', 'everything', 'everything', 'Protocol demonstration only; use synthetic inputs in an isolated test client, not production.'),
  py('time', 'Time reference', 'Time and time-zone conversion; no project access needed.'),
  py('git', 'Git reference', 'Reads and can modify local repositories. Limit the host to a disposable checkout and review write tools.', 'Python 3.10+, compatible Python package runner and Git'),
  stdio('rea', 'REA · existing setup', 'rea-agents@6.7.0 (existing HubX walkthrough)', 'Supported Node.js, npm and a compatible host; check prerequisites in the existing walkthrough', 'Local analysis access depends on selected providers. Keep files and permissions limited to authorized projects.', 'MIT (pinned npm archive)', 'https://github.com/morluto/rea', 'No general account for the local setup; provider requirements vary', 'rea'),
];

export const mcpHostDocs: Record<McpHost, string> = {
  'codex-cli': 'https://developers.openai.com/codex/mcp/', 'codex-desktop': 'https://developers.openai.com/codex/mcp/',
  'claude-code': 'https://code.claude.com/docs/en/mcp',
  'claude-desktop': 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp',
};
export const claudeDesktopStdioDocs = 'https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop';
export const mcpLinks = () => [...mcpCatalog.map(s => s.docs), ...Object.values(mcpHostDocs), claudeDesktopStdioDocs];
export const mcpById = (id: unknown) => mcpCatalog.find(s => s.id === id);
export const canReviewMcp = (entry: McpEntry, host: McpHost) => entry.reviewedWrite === true && host !== 'claude-desktop' && entry.hosts.includes(host);
export type McpWriteHost = Exclude<McpHost, 'claude-desktop'>;
export interface McpReview {
  status: 'ready' | 'managed' | 'conflict' | 'changed'; target: string; snippet: string;
  hasBackup: boolean; token?: string;
}
