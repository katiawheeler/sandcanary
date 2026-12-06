# Safety

sandcanary runs the repo's install, build, and test commands. It adds containment around that run. It is not a sandbox for untrusted agents.

- The rehearsal container has no host mounts, no capability set, `no-new-privileges`, process and memory limits, and a closed stdin. The repo is copied in. Host environment variables and secrets are not passed through.
- The work container has no default route off its network. Outbound traffic goes to the proxy sidecar. The proxy does not intercept TLS. It sees the hostname from `CONNECT` and the path only for plain HTTP.
- Do not run the Action from `pull_request_target`. Use `pull_request`. Do not put secrets on the job. A fork's code would otherwise run with the parent repository's credentials.
- Declared secret names are matched against command output. Values are never provided to the rehearsal or written by the probe.
- Generated allowlists are paste-in files. v0.1 does not call a GitHub or Cursor settings API. Each suggested host is an exfiltration path for a prompt-injected agent. The generator prefers moving the download into setup, emits the observed host, and does not emit wildcards. `network.collapse_subdomains` widens a host to its parent domain and is off by default. `network.never_allow` is never written into a generated allowlist.
- Reports go to `outputs.dir`. `--write` copies vendor files into the repo. An existing file is left in place unless `--force` is set; the new text is written beside it as `.proposed` with a diff.
- Command output is truncated, stripped of control characters, and never copied into generated config.
- There is no telemetry and no hosted service. A report stays on the machine that produced it unless you upload it.
- Every report records its fidelity (`static` or `proxy`) and which profile facts are verified or assumed. `verified` is true for a target only when the verify pass ran and the commands that passed with the network open also passed with the suggested hosts allowed. A failed or skipped verify pass stays false, and the blocked-host findings remain.

## Non-goals

sandcanary does not apply vendor settings, fix failing tests, manage secrets, or run Windows, macOS, GPU, or Docker-in-Docker workloads. It does not claim the rehearsal container is the vendor's sandbox. Codex, Jules, a transparent gateway, and SARIF output are later versions.
