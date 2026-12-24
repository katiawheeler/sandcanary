# sandcanary

sandcanary rehearses a repository's install, build, and test commands inside a locked-down copy of an agent sandbox, before an agent has to run them. It reports which hosts and steps would fail, and it writes the config each vendor asks for.

v0.1 covers GitHub Copilot's coding agent and Cursor's cloud agents. It is upstream of [botfault](https://github.com/katiawheeler/botfault): botfault explains a failed agent pull request, and sandcanary tries to keep the environment from being the reason.

This is not the vendor's sandbox. Every report says whether it is a static check or a proxy rehearsal, and which profile facts were read in the vendor docs versus assumed. See [docs/profiles.md](docs/profiles.md) and [docs/safety.md](docs/safety.md).

## Five-minute quickstart

Requires Node 20 and, for `run`, Docker or Podman.

```bash
npm install -g sandcanary   # or node dist/cli/index.js from a checkout
cd your-repo
sandcanary init             # writes .github/sandcanary.yml and marks inferred commands
sandcanary check            # no Docker: lint the config you already have
sandcanary run              # rehearse. Writes .sandcanary/out/
sandcanary generate --write # copy vendor files into the repo; refuses to overwrite without --force
```

Open `.sandcanary/out/report.md`. Paste `.sandcanary/out/copilot-allowlist.txt` into the Copilot custom allowlist. Review `copilot-setup-steps.yml` and `.cursor/environment.json` before you commit them. The Cursor network list is in `cursor-network.md` because that allowlist lives in the Cursor dashboard, not in the repo.

A command that fails while the network is still open is reported as `ENV011` and does not fail the verdict. A host that is blocked only after the firewall is on is `ENV001`, or `ENV002` when it matches a known downloader (corepack, Playwright, wp-env, Flutter, .NET) and should move into setup.

## CLI

```text
sandcanary init
sandcanary check
sandcanary run [--target copilot,cursor] [--keep]
sandcanary generate [--write] [--force] [--collapse-subdomains]
sandcanary probe [--emit-script .sandcanary/probe.mjs] [--out probe.json]
sandcanary compare report.json probe.json
sandcanary probe-prompt
```

| Flag | Meaning |
| --- | --- |
| `--config` | Config path. Default `.github/sandcanary.yml`. |
| `--target` | Comma-separated `copilot` and `cursor`. |
| `--keep` | Leave the containers and network in place. |
| `--fail-on` | `error` (default), `warning`, or `never`. |
| `--write` | Copy generated files into the repo. Existing files get a `.proposed` copy and a diff unless `--force`. |
| `--collapse-subdomains` | Suggest the parent domain once three labels were seen. Off by default. Never emits `*.` wildcards. |
| `--emit-script` | Write the zero-dependency probe script. |

Exit codes: `0` clean, `1` findings at or above `fail_on`, `2` usage or config, `3` container runtime unavailable. `sandcanary check` does not need a runtime.

`probe` prints JSON with tool versions, environment variable names, and DNS plus HTTPS reachability. It does not read variable values or send the JSON anywhere. `probe-prompt` prints a task you can hand to an agent. Cursor's GitHub mention is `@cursor` before 7 Dec 2026 and `@build` on and after that date; the prompt uses whichever is current. Run the probe as an agent task, not during Copilot setup, because setup runs before the firewall.

`compare` exits `1` when the probe and the rehearsal disagree on tools, hosts, user, or proxy variables.

## GitHub Action

```yaml
name: sandcanary
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  sandcanary:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: katiawheeler/sandcanary@v0.1.0
        with:
          command: check
          github-token: ${{ github.token }}
```

Use `pull_request`. Do not use `pull_request_target`. `command` is `check`, `run`, or `generate`. `check` does not need Docker. `run` uses the runner's Docker.

Outputs are `report-path`, `verdict` (`copilot=fail,cursor=pass`), and `blocked-host-count`. The Action writes a job summary and updates one sticky pull request comment. The comment is skipped when the token is empty, the event is not a pull request, or the head repository is a fork. Upload `.sandcanary/out` yourself if you want to keep the files.

This repository's [dogfood workflow](.github/workflows/sandcanary.yml) runs `check` on pull requests. A full rehearsal is `workflow_dispatch` with `command: run`.

## What a run does

1. Setup commands run with the proxy in record mode. The first non-zero setup step stops the rest (`ENV005`). The agent phase still runs, because Copilot starts the agent anyway.
2. The container is snapshotted once. If every setup command succeeded, they run a second time from that snapshot (`ENV007` when the second run fails or changes tracked files).
3. Agent commands run once with the network open, then once per target with that target's allowlist enforced.
4. When `rehearse.verify` is true (the default) and setup succeeded, the agent commands run again with the suggested hosts added. `verified` is true only if every agent command that passed in the open pass also passes there. The original `ENV001` findings stay, so the verdict stays fail until those hosts are in `network.allowlist` or the download moves to setup.

The work container drops all capabilities, sets `no-new-privileges`, applies the configured cpu, memory, and pid limits, copies the repo instead of mounting it, and receives only the proxy variables plus `CI=1`. It is removed on success, failure, and SIGINT unless `--keep` is set.

## Fidelity

| Level | Mechanism | Catches | Misses | Version |
| --- | --- | --- | --- | --- |
| static | Parse config and registry files. No containers. | Wrong `copilot-setup-steps` job name, more than one job, broken `environment.json`, a missing Dockerfile path, a registry host no allowlist covers (`ENV008`). | Anything that only happens when a command runs. | v0.1 |
| proxy | Internal network, allowlist proxy, proxy environment variables. | Package managers, git over HTTPS, curl, and other tools that honor the proxy. | Tools that ignore proxy variables, raw TCP, and DNS-only checks. | v0.1 |
| transparent | Gateway without proxy variables. | Tools that bypass the proxy. | Vendor sandbox quirks. | not in v0.1 |

## Findings

| Code | Severity | Meaning |
| --- | --- | --- |
| ENV001 | error | Host allowed while the network was open and denied for a target. Optional commands are warnings. |
| ENV002 | warning | ENV001 for a known downloader. Prefer a setup pre-warm step. |
| ENV003 | error | Exit 127, command not found, or a Node major version that does not match the repo. Optional commands are warnings. |
| ENV004 | error | A declared secret name, or a registry 401/403, appears only in the enforced pass. |
| ENV005 | error | A setup step failed. Later setup steps would be skipped. |
| ENV006 | error | The command timed out with stdin closed, or it printed an interactive prompt. |
| ENV007 | warning | Setup failed or changed the tree on a second run. |
| ENV008 | warning | A registry host in `.npmrc`, `.yarnrc`, `.yarnrc.yml`, `pip.conf`, or `pip.ini` is not covered. |
| ENV009 | error | Invalid workflow or `environment.json`. Unknown `environment.json` keys are warnings. A missing `copilot-setup-steps.yml` is reported only when `profiles.copilot.require_setup_file` is true. |
| ENV011 | info | The command also failed with the network open. Excluded from the verdict. |

`codex` and `jules` are rejected in v0.1. ENV010 and ENV012 are not implemented.

## Config

`.github/sandcanary.yml`, version 1. Unknown keys are an error. With no commands, `init` infers Node (npm, pnpm, yarn), Python, Go, and Rust and marks those commands with `inferred: true`.

```yaml
version: 1
targets: [copilot, cursor]
commands:
  setup:
    - name: install
      run: pnpm install --frozen-lockfile
  agent:
    - name: test
      run: pnpm test
network:
  allowlist: []        # hosts you already allow; not suggested again
  never_allow: []      # never written into a generated allowlist
profiles:
  cursor:
    network_mode: allowlist-only
    always_reachable: [github.com]
```

Defaults: image `ubuntu:24.04`, user `root`, 2 cpus, 4g memory, 1024 pids, 10 minutes per command, 40 minutes total, verify on, `fail_on: error`, outputs in `.sandcanary/out`.

## Vendor facts

Read on 6 Dec 2026. The full table, including what is assumed, is in [docs/profiles.md](docs/profiles.md).

- Copilot setup steps run before the firewall, and a failed step skips the rest. Source: [customize the agent environment](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/customize-cloud-agent/customize-the-agent-environment).
- The Copilot recommended allowlist is the published cloud list. Source: [allowlist reference](https://docs.github.com/en/copilot/reference/copilot-allowlist-reference). The snapshot in `data/copilot-recommended.json` was fetched the same day. `github.com` itself is not on that list. The rehearsal does not invent unpublished always-on hosts, so it can be stricter than Copilot for those names.
- Cursor can commit `.cursor/environment.json`. The network allowlist is dashboard-only, and the default allowlist was not published in the docs read that day, so it ships empty. Source: [Cursor cloud agent setup](https://cursor.com/docs/cloud-agent/setup). `profiles.cursor.default_allowlist` and `always_reachable` override the assumption.
- There is no settings API for either allowlist in v0.1. Both files are for a person to review and paste.

## Safety

The short version is in [docs/safety.md](docs/safety.md). The rehearsal runs repository code, so keep it on `pull_request`, give it no secrets, and read an allowlist before you paste it. Each suggested host is a path a prompt-injected agent could use to send data out. Prefer moving the download into setup.

## Development

```bash
npm ci
npm test
npm run lint
npm run typecheck
npm run build          # ncc bundles for the Action, the CLI, and the proxy sidecar
npm run test:integration
```

The Action entry is `dist/index.js`. The CLI is `dist/cli/index.js`. The proxy sidecar is `dist/proxy/index.js`. CI fails if a rebuild changes `dist/`.

## License

MIT. Copyright (c) 2026 Katia Wheeler.
