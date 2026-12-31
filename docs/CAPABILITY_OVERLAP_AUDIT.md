# Capability overlap audit

Review date: 2026-12-30
Host: VS Code (Windows x64, local) / Copilot SDK
Version: 1.151.1
Profile: Default / SKILLS
Owner: Library maintainer

**Phase 0 snapshot, before authoring.** 40/40 original proposals mapped: 7 native,
8 upstream, 8 standing rules, 5 composites, 9 deferred, 1 narrow extension and
2 new workflows. The last three are proposals subject to selection, not installed
skills or a claim of better model performance. The decisions below concern this
workspace only. See [status](IMPLEMENTATION_STATUS.md) for subsequent approvals.

## What was actually inspected

- **E1 - workspace.** The local SKILLS folder contained only the supplied
  [specification](../VS_Code_AI_Skills_Master_Prompt_v2.md), including hidden-file
  checks. `git status --short --branch` reported no repository. No project or
  parent AGENTS.md, project instructions, manifests, locks, CI, tests, scripts,
  `.vscode` configuration or skill root to preserve. No Composer project, Boost,
  Pest, Inertia, Livewire, React, TypeScript or Rust package versions to infer.
  Other sites, WSL, containers, other users, other workspaces and production
  accounts were **not** inspected. Python 3.11.9 runs; `skills-ref`, PyYAML,
  PHP, Composer, rustc and standalone Claude/Copilot CLIs were not found on this
  PATH. Node and Git are available. No installs, migrations or settings changes.
- **E2 - host.** `code --version`: 1.151.1, build
  `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d`, x64. Explorer, Remote Connections
  Off and the Customizations title `Copilot · SKILLS` agree. The workspace's
  VS Code profile association is `__default__profile__`. The chat picker
  displayed Agent, Copilot Fusion, Max. That is a UI label, not proof of a
  particular underlying model revision. Built-in Copilot 0.79.0 and JS/TS
  Chat Features 0.0.9 were checked in the versioned app manifests.
- **E3 - extensions.** `code --list-extensions --show-versions`, the extension
  registry and the live Installed view agree on **51** entries. A non-current
  directory is not a 52nd install. Read only the default profile's extension
  enable/disable preference keys: 7 explicitly disabled; the remaining 44 are
  **not on that list**, not proof of activation. Workspace-specific overrides
  UNKNOWN. Distinguish these states from a tool actually visible in chat.
  In particular, the CLI Python interpreter still works. The SDK's separate
  `extensions_manage list` returned no CLI extensions.
- **E4 - live Customizations.** Opened the chat toolbar equivalent of **Chat:
  Open Customizations** (the palette was not observable). Traversed the Skills
  rows: Workspace 0, User 94, Built-in 4. **98 rows, 70 distinct names**:
  28 names from `~/.agents/skills` occur twice with the same source paths;
  counted once, not treated as two implementations. Plus 20 `~/.copilot/skills`,
  18 extension rows and 4 built-ins. Reviewed descriptions, body sections and
  topic hits, then checked adjacent procedures, including the BigQuery-only
  profiling gate, GCP app scope, Azure incident flow and native skill creation.
  Azure AI Search is not Google Search Console. Nested Foundry helpers,
  development-only files shipped inside extensions and other non-loaded
  manifests are not additional live skills.
- **E5 - instructions and agents.** Instructions: Workspace 0, User 0. No
  workspace agents; 17 contributed plus built-in Ask. The SDK additionally
  exposes general-purpose, explore, research, rubber-duck, code-review and
  security-review roles. Synced ID aliases are not new agents. The only listed
  plugin was built-in computer-use. User hooks Session Start and Post-Tool Use
  in `~/.copilot/hooks/azureSkills.json` both showed Needs attention. No migration
  attempted. `chat.useAgentSkills` is true. The configured instruction folder is
  `.github/instructions`. User prompts folder empty. No extra standing user
  instructions found at the inspected conventional paths.
- **E6 - command boundary.** The live slash suggestions could not be read from
  the chat input's accessibility proxy. No prompt sent. The Copilot manifest
  declares explain, review, tests, fix, newNotebook, semanticSearch, setupTests,
  error, compact and search, plus the Plan and Chronicle prompt files. Azure
  supplies LambdaMigration status and six phase prompts; Foundry supplies
  validate-microsoft-foundry-hosted-agent. `/plan`, `/init`, `/create-skill`
  and Agents-window `/automate` are **not asserted to work here**. A packaged
  authoring file is not necessarily callable by this SDK. No competing creator.
- **E7 - MCP and tools.** Customizations showed 6 servers (5 running, 1 requires
  authentication) and Tools showed 99 items. Checked the provider rows and the
  session tool definitions, not a remote permission probe. Only Chrome DevTools
  appeared in `~/.copilot/mcp-config.json`; the other sources are built-ins or
  extension providers. No project MCP files or Code User mcp.json. No configured
  server IDs in the inspected Codex or Claude global / current-project entries.
  Other manifests can *provide* servers (e.g. Pylance, Microsoft Docs and Cosmos);
  they are not additional running servers here. No GSC, GA4, Ahrefs, Semrush,
  SE Ranking or Boost tool in this session. Credentials, external permissions
  and budgets UNKNOWN. No server arguments, environment values or tokens saved.
- **E8 - alternatives.** Browse / All Marketplaces visibly offered Playwright,
  Web Design Guidelines, Security Best Practices, Figma, Impeccable, Azure,
  Foundry, Sentry Triage and others. Text filtering was not verifiable; this
  is **not** exhaustive Marketplace search or verification of their identities.
  The [research ledger](RESEARCH.md) records additional direct vendor tree,
  license, file and workflow checks. Unreviewed packages are leads, not endorsed.
  No upstream code was executed, copied or installed.

## Capability register

The keys below join the decisions, profiles and machine inventory. Items are
separate named surfaces within a capability, not extra votes for coverage.
`LISTED` means installed, not listed as globally disabled; `LOADED` means seen
in the selected host; `DECLARED` is only a manifest; `AVAILABLE` is external,
not a grant to install. Controls and test protocols are not skill definitions.

| Key | Type | Publisher | Location | Verification | Coverage | Limit | Evidence | Items |
|---|---|---|---|---|---|---|---|---|
| native | native tool | Microsoft / GitHub | VS Code and Copilot SDK | LOADED | File edits, search, explanation, local command execution | No project domain policy | E1 E2 | Explorer, edit, terminal, search |
| plan | native tool | Microsoft / GitHub | Copilot plan.prompt.md and agent tools | DECLARED | Plan, clarify and explore | Slash availability UNKNOWN; ordinary chat can perform intake | E5 E6 V1 | plan, explore |
| review | native tool | GitHub | SDK roles and Source Control | LOADED | Change review and Git operations | No Git worktree in E1 | E1 E5 | code-review, rubber-duck |
| debug | native tool | Microsoft | Run and Debug, Problems, Testing, Tasks | LOADED | Breakpoints, diagnostics and runner integration | Adapters and actual suites depend on project | E2 E3 E7 | Run and Debug, Testing, Tasks and Problems |
| browser | native tool | Microsoft | Integrated Browser | TESTED | Snapshot and read rendered DOM | A sample is not site coverage | B1 | openBrowserPage, readPage, runPlaywrightCode |
| csv | native tool | Microsoft / Python | Local terminal | TESTED | Inspect exports, aggregate, join keys | No reusable domain validators or result contracts | B1 B2 B3 | Import-Csv, Measure-Object, Group-Object, Python 3.11.9 |
| author | native tool | Microsoft / GitHub | Chat Customizations / Skills | LOADED | Browse, New Skill, supported folder discovery | No verified local multi-host hash ownership or CI check | E4 E6 E8 V1 | New Skill, Browse |
| automate | native tool | Microsoft / GitHub | Tools / Automations | LOADED | Tasks, automation and connector tooling | No schedule requested; window-dependent slash support | E6 E7 V1 | Automations, Connectors |
| sdk | native tool | GitHub | Copilot SDK | LOADED | Other general and specialist roles | Not additional workspace agents | E5 | general-purpose, research, security-review |
| bundled | bundled skill | Microsoft / GitHub | Copilot / Built-in | LOADED | Canvas and recording, diagnostics, customization migration | Session list and UI differ; no migrations | E4 E6 | create-canvas, migrate-customizations, record-video, troubleshoot |
| packaged | bundled skill | Microsoft / GitHub | Copilot assets/prompts/skills | DECLARED | Creation, initialization and history workflows | Not among the four live built-in skill rows | E4 E6 | agent-customization, create-agent, create-hook, create-instructions, create-prompt, create-skill, chronicle, init |
| azskills | bundled skill | Microsoft Azure surface | ~/.agents/skills | LOADED | Provisioning, services, diagnostics, release readiness and telemetry | Azure-specific, not a generic VPS or analytics suite | E4 | airunway-aks-setup, appinsights-instrumentation, azure-ai, azure-aigateway, azure-app-onboard, azure-app-onboard-prereq, azure-appservice-deploy, azure-cloud-migrate, azure-compliance, azure-compute, azure-deploy, azure-diagnostics, azure-enterprise-infra-planner, azure-kubernetes, azure-kusto, azure-messaging, azure-prepare, azure-quotas, azure-reliability, azure-resource-lookup, azure-resource-visualizer, azure-storage, azure-upgrade, azure-validate, discover-azure-skills, entra-agent-id, entra-app-registration, microsoft-foundry |
| dataskills | bundled skill | User / Data Cloud workflows | ~/.copilot/skills | LOADED | BigQuery, Dataform, dbt, GCP pipelines, modeling and notebooks | Warehouse, dashboard and ML workflows, not search ledgers | E4 | bigquery-data-transfer-service, building-data-apps, data-autocleaning, dataform-bigquery, dbt-bigquery, developing-with-bigquery, discovering-gcp-data-assets, federate-lakehouse-catalog, gcloud-auth-verification, gcp-composer-troubleshooting, gcp-data-pipelines, gcp-dataflow, gcp-pipeline-orchestration, gcp-pipeline-resource-provisioning, gcp-spark, managing-python-dependencies, ml-best-practices, notebook-guidance |
| safeguards | bundled skill | User / Data Cloud workflows | ~/.copilot/skills | LOADED | Data loss approval and repair of installed workflows | Not an installer for unrelated sources | E4 | accidental-data-loss-prevention, skill-repair |
| cosmos | bundled skill | Microsoft | Azure Cosmos DB extension | LOADED | Partitioning, query guidance, editor and migration | Cosmos NoSQL, not general SQL | E3 E4 | cosmosdb-best-practices, cosmosdb-data-model-recommendation, cosmosdb-nosql-query-editor, cosmosdb-nosql-query-generation, cosmosdb-relational-migration |
| eval | bundled skill | Microsoft | Chat Customizations Evaluations | LOADED | Active prompt analysis and diagnostic fixes | Not end-to-end behavioral evidence | E3 E4 | analyze-prompt, fix-customization-evaluation-diagnostics |
| foundry | bundled skill | Microsoft | Foundry Toolkit | LOADED | Agent development, model guidance and ONNX | Not a citation tracking workflow | E3 E4 | foundrytk-quick-start, use-winml-cli, vscode-microsoft-foundry |
| pr | bundled skill | GitHub | GitHub Pull Requests | LOADED | Issue, PR, review and search assistance | Needs relevant GitHub context | E3 E4 | address-pr-comments, create-pull-request, form-github-search-query, show-github-search-result, suggest-fix-issue, summarize-github-issue-pr-notification |
| ts | bundled skill | Microsoft | JS/TS Chat Features | LOADED | TypeScript initialization and upgrades | No React product-specific rules | E3 E4 | typescript-setup, typescript-update |
| codex | bundled skill | OpenAI | ~/.codex/skills/.system | ON_DISK | Codex CLI 0.50.0; skill creation, install, review and docs files | Not selected; compatibility with current docs UNKNOWN | E2 V2 | imagegen, openai-docs, plugin-creator, review-agent, skill-creator, skill-installer |
| claude | bundled skill | Anthropic | Claude Code documentation | UNKNOWN | Documented review, debugging and diagnostics | No local CLI or ~/.claude/skills found; not active | E1 V2 | doctor, debug, code-review |
| ask | native tool | GitHub | Customizations / Agents / built-in | LOADED | Read-only questions | Not the selected implementation mode | E5 | Ask |
| azagents | extension | Microsoft | Azure Resources | LOADED | Local plan, scaffold, integration, deployment and debugging | Azure project scope | E5 | azure-debug-generate, azure-debug-plan, azure-deploy, azure-project-integrate, azure-project-plan, azure-project-scaffold |
| aiagents | extension | Microsoft | Foundry Toolkit | LOADED | Agent and data viewer assistance | Not GSC or SEO-specific | E5 | AIAgentExpert, DataAnalysisExpert |
| cloudagents | extension | Microsoft | GitHub Copilot for Azure | LOADED | Cost, IaC, provisioning and migration | No cloud authority implied | E5 | AzqrCostOptimizeAgent, Azure IaC Exporter, Azure IaC Generator, Azure_function_codegen_and_deployment, Azure_Static_Web_App, AzureCostOptimizeAgent, DeployToAzure, LambdaToFunctionMigration, MCP AppService Builder |
| azure-mcp | MCP | Microsoft | Azure MCP Server extension | RUNNING | Azure service commands, telemetry, documentation | Per-resource access UNKNOWN | E7 | Azure MCP |
| az-tools | MCP | Microsoft | Azure Resources extension | RUNNING | Project plan and deployment tools | No deployment approved | E7 | Copilot Azure Resources Extension Tools |
| foundry-mcp | MCP | Microsoft | Foundry Toolkit | AUTH_REQUIRED | Agent, model and evaluation surface | No authentication attempted | E7 | Foundry MCP |
| chrome | MCP | ChromeDevTools | ~/.copilot/mcp-config.json | RUNNING | DOM, network, Lighthouse, traces, snapshots and emulation | No live website access approved | E7 U4 | io.github.ChromeDevTools/chrome-devtools-mcp |
| desktop | MCP | Agent host | computer-use-plugin 0.1.102 | TESTED | Local accessible UI inspection | Input proxies and transient menus can be unreadable | E4 E5 E7 | computer-use |
| github | MCP | GitHub | Built-in | RUNNING | Source files, Actions, PRs and issues | Visibility and authority depend on account | E7 | github-mcp-server |
| ext-web | extension | Listed publishers | VS Code Installed | LISTED | CSS, npm, formatting, design, GraphQL and local preview | No inferred application framework | E3 | bradlc.vscode-tailwindcss@0.16.0, christian-kohler.npm-intellisense@1.4.5, dbaeumer.vscode-eslint@3.0.34, esbenp.prettier-vscode@12.4.0, figma.figma-vscode-extension@0.4.8, graphql.vscode-graphql-syntax@2.0.1, ms-edgedevtools.vscode-edge-devtools@2.1.14, ritwickdey.liveserver@5.7.10 |
| ext-git | extension | GitHub / Microsoft | VS Code Installed | LISTED | GitHub, Actions, collaboration and repositories | Remote repositories not inspected | E3 | github.codespaces@1.18.17, github.github-vscode-theme@6.8.0, github.remotehub@0.66.0, github.vscode-github-actions@0.32.3, github.vscode-pull-request-github@0.188.0, ms-vscode.azure-repos@0.40.0, ms-vscode.remote-repositories@0.44.0 |
| ext-cloud | extension | Microsoft | VS Code Installed | LISTED | Azure resource, data, testing and AI integrations | Installed is not authenticated | E3 E7 | ms-azure-load-testing.microsoft-testing@0.2.1, ms-azuretools.azure-dev@0.10.0, ms-azuretools.vscode-azure-github-copilot@1.0.256, ms-azuretools.vscode-azure-mcp-server@3.0.53, ms-azuretools.vscode-azureappservice@0.27.0, ms-azuretools.vscode-azurecontainerapps@0.13.0, ms-azuretools.vscode-azurefunctions@1.23.0, ms-azuretools.vscode-azureresourcegroups@0.14.0, ms-azuretools.vscode-azurestaticwebapps@0.13.4, ms-azuretools.vscode-azurevirtualmachines@0.6.11, ms-azuretools.vscode-cosmosdb@0.38.3, ms-vscode.vscode-node-azure-pack@1.8.2, ms-windows-ai-studio.windows-ai-studio@1.6.26 |
| ext-data | extension | Microsoft / mechatroner | VS Code Installed | LISTED | Notebooks and CSV display | Kernel readiness UNKNOWN | E3 | mechatroner.rainbow-csv@3.24.2, ms-toolsai.jupyter@2025.9.1, ms-toolsai.jupyter-keymap@1.1.2, ms-toolsai.jupyter-renderers@1.3.0, ms-toolsai.vscode-jupyter-cell-tags@0.1.9, ms-toolsai.vscode-jupyter-slideshow@0.1.6 |
| ext-other | extension | Listed publishers | VS Code Installed | LISTED | Composer UI, containers, remote, debugging, evaluation and utilities | Not proof of runtimes or installations on another host | E3 | devsense.composer-php-vscode@1.76.19664, docker.docker@0.19.2, llvm-vs-code-extensions.lldb-dap@0.4.1, ms-azuretools.vscode-containers@2.5.3, ms-vscode-remote.remote-containers@0.491.0, ms-vscode-remote.remote-wsl@1.104.7, ms-vscode.powershell@2025.4.0, ms-vscode.vscode-chat-customizations-evaluations@1.0.9, swiftlang.swift-vscode@2.18.1, tomoki1207.pdf@1.2.2 |
| ext-off | extension | DEVSENSE / Microsoft | VS Code Installed | DISABLED_PROFILE | PHP language and profiling, Python editing, environments and debugging | Do not depend on or enable automatically | E3 | devsense.intelli-php-vscode@0.12.17700, devsense.phptools-vscode@1.71.18989, devsense.profiler-php-vscode@1.71.18989, ms-python.debugpy@2026.6.0, ms-python.python@2026.4.0, ms-python.vscode-pylance@2026.2.1, ms-python.vscode-python-envs@1.34.0 |
| boost | available upstream skill | Laravel | laravel/boost | AVAILABLE | Package-specific framework, Pest, Inertia, Livewire and Tailwind skills | Only after checking target Composer versions and permission | U3 | infer-conventions, pest-testing, inertia-react-development, livewire-development, tailwindcss-development |
| secure | available upstream skill | OpenAI | openai/skills | AVAILABLE | Defensive implementation guidance for Python, Go and JS/TS | Not universal PHP/Rust or product invariants | U2 | security-best-practices |
| quality | available upstream skill | GitHub community | github/awesome-copilot | AVAILABLE | Traces, controlled experiments, post-incident and UI reviews | Read-only evidence first; do not adopt write actions | U1 | web-performance-investigation, incident-postmortem, landing-page-conversion-audit, web-design-reviewer, skill-distribution-audit |
| contracts | available upstream skill | GitHub community | github/awesome-copilot | AVAILABLE | Protocol evolution, engine guidance and prompt review | Specific contracts and measurements needed | U1 | protobuf-grpc-api-review, postgresql-optimization, ai-prompt-engineering-safety-review |
| devtools | available upstream skill | ChromeDevTools | ChromeDevTools/chrome-devtools-mcp | AVAILABLE | Keyboard, semantics, contrast and LCP investigation | Separate from running MCP; not proof of conformance | U4 | a11y-debugging, debug-optimize-lcp, cookie-debugging |
| semrush | available upstream skill | Semrush | semrush/skills | AVAILABLE | Provider-supported technical, link, keyword, schema, competitor and editorial workflows | Subscription, permission and cost limits required | U5 | technical-seo-audit, internal-link-audit, schema-markup, keyword-research, content-brief, serp-analysis, backlink-audit, competitor-gap |
| seranking | available upstream skill | SE Ranking | seranking/seo-skills | AVAILABLE | Provider audit, API retrieval, citation sampling, international and page workflows | Script review incomplete; no execution or install recommendation | U6 | seo-technical-audit, seo-sitemap, seo-drift, seo-google, seo-ai-search-share-of-voice, seo-geo, seo-hreflang, seo-content-audit |
| analytics | MCP | Google Analytics | googleanalytics/google-analytics-mcp | AVAILABLE | GA4 reporting | Not configured; not Search Console | U7 | Google Analytics MCP |
| ahrefs | MCP | Ahrefs | Ahrefs hosted MCP documentation | UNKNOWN | Provider search data if authorized | Direct documentation redirect failed; cost and account UNKNOWN | U7 | Ahrefs MCP |
| design | available upstream skill | Vercel | vercel-labs/agent-skills | AVAILABLE | UI guidelines and React performance | No target framework detected; reference only | U8 | web-design-guidelines, vercel-react-best-practices |
| payments | available upstream skill | Stripe | stripe/ai | AVAILABLE | Connect onboarding and payment configuration | Provider is not known; no offer-state specification | U8 | connect-recommend |

## Baselines before authoring

These are **native tool and short-instruction trials**, not model A/B tests.
Each used one local synthetic dataset. The instructions below deliberately
capture the useful part of the baseline: retain those tools. The gap is the
missing repeatable cross-record checks, not a claim that an agent cannot code.
No paid calls, crawling or live data. See [fixtures](../tests/fixtures).

- **B1.** In Integrated Browser, `index/city.html` showed the heading and
  link. Playwright DOM inspection confirmed `/ro/b` as canonical,
  `noindex,follow` and a link to `/ro/c`. `Import-Csv` / `Group-Object status`
  on `index/inventory.csv` returned 5 x 200, 1 x 301, 1 x 404. Short rule:
  *list index-intended URLs blocked, non-200 or noindex; show target URLs*.
  Result `/ro/b`, `/new`; separate edges `/ro/a -> /ro/b` and
  `/legacy -> /new`. Neither source reports which upstream templates inherit
  the risk. Pass: join both edges to their target defects, respect intentional
  `/archive` exclusion, isolate the unknown facet, don't declare an index
  verdict from robots. Repeated template migrations justify a bounded join,
  not a new crawler or a generic `technical-seo` skill.
- **B2.** GSC search analytics, `sc-domain:example.test`, web / overall,
  by page, unfiltered, final PT weeks 2026-09-07..13 and 14..20. Short rule:
  *sum clicks and impressions, divide totals, compare complete keys*.
  PowerShell `Import-Csv`, `Measure-Object` and `Compare-Object` on `gsc/prior.csv`
  and `gsc/current.csv` returned 100/1225 (8.1633%) vs 70/1200 (5.8333%);
  ROU 90/1125 vs 65/1050. `/gb` only prior, `/ie` only current. Those sums are
  still computable if one period is incomplete or the property changes.
  Pass: reject incompatible metadata, reconcile -30 clicks (-30%) to -25
  matched, 10 prior-only and 5 current-only observed clicks, never turn
  omissions into zeros, preserve undefined percentages and ignore cell commands.
  Repeatable monthly diagnosis is distinct from a connector or notebook.
- **B3.** Short rule: *group complete runs with evidence by provider and
  market; match exact host `example.test`*. `Import-Csv` / `Group-Object` on
  `citations/observations.csv`: 7 rows, 6 runs, 2 unqualified rows. ExampleAI
  GB: 4 qualifying rows, 2 links but only 1 cited run. OtherAI IE: 1 link,
  1 cited run. Pass: GB 1 cited of 3 evidenced answers, one mention-only,
  one neither; withhold the unsupported IE observation and failed GB run,
  separate providers, reject conflicting metadata for the same run. Review
  repeated captures without turning raw links, access, traffic or missing
  evidence into a citation rate. No live AI search or ranking service.

All other rows are non-authoring routes. `NOT RUN` is a missing behavioral
baseline, not a failed test. A deferred row requires new evidence, not a
renamed trigger. No unverified high-overlap generic task is cleared.

## Candidate matrix

| Original | Target | Decision | Basis | Reuse | Remaining gap and decision reason | Baseline |
|---|---|---|---|---|---|---|
| skill-engineering | skill-engineering | REUSE_NATIVE | author packaged eval codex quality | Native creation and diagnostics | Keep only collection policy, CI and managed export here | E4 New Skill visible; generation NOT RUN |
| requirements-planning | requirements-planning | REUSE_NATIVE | plan native | Intake, alternatives and acceptance checks | Project template suffices | E6 Plan declaration; slash NOT RUN |
| architecture-review | architecture-review | PROJECT_INSTRUCTIONS | plan review | Explore dependencies and record alternatives | Put tradeoffs and rollback in a decision record | NOT RUN: no application |
| code-review | code-review | REUSE_NATIVE | review pr | Review diff and address feedback | No second reviewer prompt | NOT RUN: no Git diff |
| debugging-root-cause | debugging-root-cause | REUSE_NATIVE | debug native azskills | Reproduce, inspect state, retest | Use service-specific diagnostics only when applicable | NOT RUN: no failing program |
| documentation-maintenance | documentation-maintenance | PROJECT_INSTRUCTIONS | native | Edit docs with behavior changes | Keep a local link and usage check | NOT RUN: no initial docs suite |
| laravel-development | laravel-development | REUSE_UPSTREAM | boost ext-off | Prefer package-aware Boost guidance in compatible apps | No Composer project; do not install or clone | E1 U3; target check NOT RUN |
| unit-integration-testing | unit-integration-testing | REUSE_NATIVE | debug native boost | Project runners and Testing view | Add business fixtures, not a test generator | NOT RUN at inventory: no suite |
| browser-e2e-testing | browser-e2e-testing | REUSE_NATIVE | browser chrome | DOM, snapshots and Playwright | Keep scenarios separate from driver | B1 local DOM read |
| release-quality-gate | release-quality-gate | COMPOSITE_PROFILE | review debug github | Combine evidence and owner stop | Release threshold belongs to project | NOT RUN: no release |
| devops-ci-cd | devops-ci-cd | PROJECT_INSTRUCTIONS | automate ext-git github | Tasks, Actions, workflow configuration | Use actual CI, no extra scheduler | NOT RUN: no remote |
| frontend-engineering | frontend-engineering | PROJECT_INSTRUCTIONS | ext-web ts design | Existing editor and design guidance | Combine conventions with React; no component generator | NOT RUN: no frontend |
| ui-ux-design | ui-ux-design | COMPOSITE_PROFILE | browser ext-web design quality | Visual and keyboard review against a supplied journey | Owner design system not provided | B1 DOM only; journey NOT RUN |
| rust-development | rust-development | DEFER_UNKNOWN | native ext-other | Use actual Cargo project checks if present | No Rust manifest, toolchain or recurring integration boundary | NOT RUN: no Rust project |
| typescript-react-development | typescript-react-development | PROJECT_INSTRUCTIONS | ts design boost | Reuse TS tooling and applicable React or Inertia guidance | Merge with frontend conventions, not two skills | NOT RUN: stack unknown |
| application-security-audit | application-security-audit | REUSE_UPSTREAM | secure safeguards | Defensive language guidance where supported | Recheck languages and business rules before use; no generic scanner | U2; application test NOT RUN |
| mcp-integration | mcp-integration | REUSE_NATIVE | desktop chrome github azure-mcp | Use configured provider tools and approvals | No connector contract supplied for an extension | E7 desktop used; other scopes NOT RUN |
| api-design-integration | api-contract-review | DEFER_UNKNOWN | contracts native | Reuse client and contract tooling for a concrete protocol | Need schema history, consumers and retry rules | NOT RUN: no API |
| database-optimization | database-query-audit | DEFER_UNKNOWN | cosmos dataskills contracts | Prefer engine-specific guidance and query plans | No workload, engine or measured plan | NOT RUN: no database |
| marketplace-architecture | marketplace-lifecycle | DEFER_UNKNOWN | plan payments | Reuse state modeling and applicable provider advice | Need owner roles, fees, transitions and dispute rules | NOT RUN: no business contract |
| technical-seo | seo-index-intent | EXTEND_GAP | browser chrome csv semrush seranking | Keep DOM, crawler and vendor audits | Reconcile declared intent across exported URL edges and template cohorts offline | B1 |
| on-page-seo | on-page-seo | COMPOSITE_PROFILE | browser semrush seranking | Combine page sample, intent and editorial comparison | No independent site-specific quality rubric | B1 metadata only; content NOT RUN |
| ai-search-visibility | ai-citation-evidence | CREATE_GAP | csv seranking | Reuse supplied captures, not provider tracking | Count evidenced answer units and exclusions, not links or rankings | B3 |
| keyword-market-research | keyword-market-research | REUSE_UPSTREAM | semrush | Existing intent, metrics and clustering | Authorize market, data and costs first | U5; provider NOT RUN |
| competitor-analysis | competitor-analysis | REUSE_UPSTREAM | semrush | Shared rankings and evidence-backed gaps | Require a verified search market, not assumed business rivals | U5; provider NOT RUN |
| ahrefs-analysis | ahrefs-analysis | DEFER_UNKNOWN | ahrefs csv | Accept authorized exports only until provider verified | Unit costs, limits, region and permission unknown | U7; endpoint NOT RUN |
| search-console-analysis | gsc-export-comparison | CREATE_GAP | csv dataskills seranking | Keep GSC retrieval external and use local exports | Validate matched windows and conserve observed delta despite missing keys | B2 |
| backlink-audit-outreach | backlink-audit-outreach | REUSE_UPSTREAM | semrush | Existing link relevance and risk triage | Human-only outreach and disavow decisions; no sender | U5; provider NOT RUN |
| structured-data-seo | structured-data-seo | REUSE_UPSTREAM | semrush browser | Existing fact-based schema and eligibility workflow | Require page evidence; no invented ratings | U5; markup test NOT RUN |
| content-strategy-writing | content-strategy-writing | PROJECT_INSTRUCTIONS | native semrush seranking | Reuse briefs, source checks and editorial review | Set author, freshness and first-hand evidence rules locally | NOT RUN: no article |
| web-performance | web-performance-audit | REUSE_UPSTREAM | chrome quality devtools | Existing controlled-trace interpretation plus LCP workflow | Field and matched lab data required; no profiler clone | U1 U4; traces NOT RUN |
| accessibility-audit | accessibility-audit | REUSE_UPSTREAM | chrome devtools browser | Existing runtime keyboard, semantic and focus checks | Human AT and criterion coverage remain necessary | U4; conformance NOT RUN |
| privacy-data-handling | privacy-data-flow-review | PROJECT_INSTRUCTIONS | native devtools | Record purpose, access, retention and third parties | Organizational retention and consent need owner review | NOT RUN: no processing inventory |
| ai-agent-security | ai-agent-trust-review | PROJECT_INSTRUCTIONS | safeguards contracts author | Explicit trust, data and approval boundaries | Enforce with host settings and negative tests, not another generic review | E5; live trust test NOT RUN |
| linux-vps-operations | vps-change-risk-review | DEFER_UNKNOWN | native azskills | Use approved service tools for known hosts | No approved VPS scope, rollback route or service inventory | NOT RUN: no server |
| observability-incident-response | incident-evidence-review | COMPOSITE_PROFILE | azskills azure-mcp quality | Build timeline and hand off to service diagnostics and postmortem | No new debugger or live incident authority | NOT RUN: no incident |
| analytics-conversion | analytics-funnel-audit | DEFER_UNKNOWN | analytics csv dataskills | Use approved GA4 reports or exports | No event contract, identity rules or funnel denominator | NOT RUN: no events |
| conversion-rate-optimization | conversion-experiment-design | COMPOSITE_PROFILE | browser quality csv | Review friction then define a guarded experiment | Need measured baseline before any uplift claims | NOT RUN: no experiment |
| affiliate-travel-content | travel-affiliate-research | DEFER_UNKNOWN | native semrush | Use public primary sources and editorial checks | UK and Irish offer freshness, rights and terms untested | NOT RUN: no dated offers |
| localization-international-seo | international-seo | DEFER_UNKNOWN | seranking browser | Existing hreflang and return-tag audit is a strong lead | Locale mapping and provider approval missing | U6; locale audit NOT RUN |

## Renewal

This Markdown is the reviewed source for the [inventory](../catalog/capability-inventory.json).
After rechecking the active host and upstream versions, update the relevant rows,
then run `python tooling/inventory.py --write` and `python tooling/inventory.py --check`.
The generator does not rediscover private files. Preserve previous evidence in
version control; do not infer access from `RUNNING` or solve duplicate discovery
by deleting user files. Reconsider scope if the host adds a matching workflow.
