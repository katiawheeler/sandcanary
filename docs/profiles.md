# Profiles

A profile says how one vendor's sandbox behaves. Facts below were read on 6 Dec 2026. Anything the docs do not state is implemented as a configurable assumption and marked `assumed` in every report.

| Aspect | Copilot | Cursor | Basis |
| --- | --- | --- | --- |
| Setup network | Open. Setup steps run before the firewall. | Assumed open while a Build runs `install`. | [Copilot environment](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/customize-the-agent-environment) states the setup-before-firewall order. Cursor's [setup](https://cursor.com/docs/cloud-agent/setup) docs do not say whether install has network. |
| Setup failure | A non-zero step skips the rest. The agent still starts. | Assumed: a failing install does not become the active Build. | Copilot docs. Cursor docs do not say. |
| Agent network | Firewall on. Recommended allowlist plus a custom allowlist. A domain covers its subdomains. A URL can limit scheme and path. | `allow-all`, `default+allowlist`, or `allowlist-only`. Some SCM hosts stay reachable in every mode. | Both described in the docs above and in the [Copilot allowlist reference](https://docs.github.com/en/copilot/reference/copilot-allowlist-reference). |
| Firewall scope | The agent's shell and the built-in Playwright MCP. Not setup steps, and not other MCP servers. | Not specified. | Copilot docs. Cursor unknown. |
| Default hosts | The published cloud recommended list, snapshotted in `data/copilot-recommended.json`. | Described as the desktop default allowlist. That list was not in the docs, so `data/cursor-default.json` ships empty. | Copilot list fetched 6 Dec 2026. Cursor gap. |
| Config location | `copilot-setup-steps.yml` on the default branch. The firewall allowlist is UI-only. | `.cursor/environment.json` can be committed. A saved environment reads it only when its location points at the file. The allowlist is dashboard-only. | Both in the docs above. |
| Install | A GitHub Actions job named `copilot-setup-steps`, `contents: read`. | `install` runs from the project root and must be idempotent. Disk state is snapshotted. | Both in the docs above. |
| Where it applies | Setup-steps customization applies when Copilot runs on GitHub Actions, not in every cloud sandbox session. | Managed cloud agents. Self-hosted machines do not read `environment.json`. | Both in the docs above. |

## Configurable assumptions

- `profiles.cursor.default_allowlist` replaces the empty default list when you have one.
- `profiles.cursor.always_reachable` defaults to `github.com`.
- `profiles.cursor.network_mode` defaults to `allowlist-only`.
- `profiles.copilot.recommended_allowlist` defaults to true. The snapshot warns when it is older than 90 days. Refresh it with `npm run update-allowlist`.
- `rehearse.image` defaults to `ubuntu:24.04` and `rehearse.user` defaults to `root`. Neither vendor stated the image or user in the docs read on 6 Dec 2026.
- The published Copilot recommended list does not include every host Copilot may always allow, including `github.com`. The rehearsal does not invent those hosts, so it can be stricter than production.

## Fidelity

| Level | What it does | Ships |
| --- | --- | --- |
| static | Lints config and registry files. No containers. | v0.1, `sandcanary check` |
| proxy | Internal network and an allowlist proxy. Hosts come from `CONNECT` and from plain HTTP. | v0.1, `sandcanary run` |
| transparent | A gateway that does not need proxy variables. | not in v0.1 |

Proxy fidelity misses tools that open a raw socket and ignore `HTTP_PROXY`. Those fail the connection instead of being classified. That gap is documented here rather than reported as a finding in v0.1.

## botfault

[botfault](https://github.com/katiawheeler/botfault) explains an agent pull request after it fails. sandcanary is upstream of that: it rehearses the environment first. Each finding carries a `botfault` cause so the two reports use the same words.

| Code | botfault |
| --- | --- |
| ENV001, ENV002, ENV008 | setup / network |
| ENV003 | setup / missing_tool |
| ENV004 | setup / secret_unavailable |
| ENV005 | setup / setup_step_failed |
| ENV006 | infra / hang |
| ENV007 | setup / install_not_idempotent |
| ENV009 | setup / config_invalid |
| ENV011 | unknown / baseline_failing |

ENV011 is excluded from the verdict. A command that fails with the network open is not blamed on the sandbox, except a missing tool (exit 127) and a hang.
