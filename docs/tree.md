# fcc-broadband-mcp-server - Directory Structure

Generated on: 2026-12-29 04:44:07

```text
fcc-broadband-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── assets/
│   └── providers-2021-06.json.gz
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   ├── 0.6.x/
│   ├── 0.7.x/
│   └── template.md
├── docs/
│   ├── design.md
│   └── idea.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-export/
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-provider/
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── fcc-bdc-index.ts
│   ├── fcc-mirror-init.ts
│   ├── fcc-mirror-verify.ts
│   ├── generate-provider-index.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── fcc-broadband-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   ├── prompts/
│   │   │   └── definitions/
│   │   │       ├── broadband-equity-analysis.prompt.ts
│   │   │       └── index.ts
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       ├── geography-summary.resource.ts
│   │   │       ├── index.ts
│   │   │       └── providers-list.resource.ts
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── compare-areas.tool.ts
│   │       │   ├── find-underserved.tool.ts
│   │       │   ├── geocode-block.tool.ts
│   │       │   ├── get-coverage-summary.tool.ts
│   │       │   ├── get-current-availability.tool.ts
│   │       │   ├── get-provider.tool.ts
│   │       │   ├── index.ts
│   │       │   ├── list-downloads.tool.ts
│   │       │   ├── list-filing-periods.tool.ts
│   │       │   ├── search-availability.tool.ts
│   │       │   ├── search-geographies.tool.ts
│   │       │   └── search-providers.tool.ts
│   │       ├── blank-as-unset.ts
│   │       └── page-limit.ts
│   ├── services/
│   │   ├── bdc-api/
│   │   │   ├── bdc-api-service.ts
│   │   │   └── types.ts
│   │   ├── geo-api/
│   │   │   ├── census-geocoder.ts
│   │   │   ├── geo-api-service.ts
│   │   │   └── types.ts
│   │   ├── open-data/
│   │   │   ├── mirror/
│   │   │   │   ├── csv.ts
│   │   │   │   ├── form477-mirror.ts
│   │   │   │   ├── ingest.ts
│   │   │   │   ├── provider-alias-repair.ts
│   │   │   │   ├── state-fips.ts
│   │   │   │   └── stores.ts
│   │   │   ├── area-filing-periods.ts
│   │   │   ├── area-filters.ts
│   │   │   ├── name-fold.ts
│   │   │   ├── name-lookup.ts
│   │   │   ├── open-data-service.ts
│   │   │   ├── provider-index.ts
│   │   │   └── types.ts
│   │   ├── current-availability.ts
│   │   └── fcc-deadline.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── server-config.test.ts
│   ├── prompts/
│   │   └── broadband-equity-analysis.prompt.test.ts
│   ├── resources/
│   │   ├── geography-summary.resource.test.ts
│   │   └── providers-list.resource.test.ts
│   ├── scripts/
│   │   ├── fcc-bdc-index.test.ts
│   │   └── fcc-mirror-verify.test.ts
│   ├── services/
│   │   ├── bdc-api/
│   │   │   └── bdc-api-service.test.ts
│   │   ├── geo-api/
│   │   │   └── geo-api-service.test.ts
│   │   ├── open-data/
│   │   │   ├── area-filters.test.ts
│   │   │   ├── form477-mirror.test.ts
│   │   │   ├── geography-search.test.ts
│   │   │   ├── mirror-helpers.test.ts
│   │   │   ├── mirror-ingest.test.ts
│   │   │   ├── name-fold.test.ts
│   │   │   ├── open-data-service-shutdown.test.ts
│   │   │   ├── open-data-service.test.ts
│   │   │   └── provider-summary-upgrade.test.ts
│   │   └── upstream-error-redaction.test.ts
│   ├── tools/
│   │   ├── area-filing-periods.test.ts
│   │   ├── bdc-deployment.test.ts
│   │   ├── bdc-manifest-contract.test.ts
│   │   ├── blank-as-unset.test.ts
│   │   ├── compare-areas.tool.test.ts
│   │   ├── fcc-deadline.test.ts
│   │   ├── find-underserved.tool.test.ts
│   │   ├── geocode-backend-contract.test.ts
│   │   ├── geocode-block.tool.test.ts
│   │   ├── get-coverage-summary.tool.test.ts
│   │   ├── get-current-availability.tool.test.ts
│   │   ├── get-provider.tool.test.ts
│   │   ├── input-pipeline.test.ts
│   │   ├── list-downloads.tool.test.ts
│   │   ├── list-filing-periods.tool.test.ts
│   │   ├── nation-geography.test.ts
│   │   ├── page-limit-modes.test.ts
│   │   ├── run-tool-contract.ts
│   │   ├── search-availability.tool.test.ts
│   │   ├── search-geographies.tool.test.ts
│   │   ├── search-providers.tool.test.ts
│   │   └── strict-inputs.test.ts
│   ├── index-env.test.ts
│   ├── index.test.ts
│   └── mcpb-agent-docs.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
