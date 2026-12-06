export interface Assumption {
  id: string;
  target: "copilot" | "cursor" | "all";
  status: "verified" | "assumed";
  detail: string;
}

export const ASSUMPTIONS: readonly Assumption[] = [
  {
    id: "copilot-setup-network-open",
    target: "copilot",
    status: "verified",
    detail: "Copilot setup steps run before the firewall is enabled. Docs read 6 Dec 2026.",
  },
  {
    id: "copilot-setup-failure-skips",
    target: "copilot",
    status: "verified",
    detail: "A non-zero setup step skips the remaining setup steps and the agent still starts. Docs read 6 Dec 2026.",
  },
  {
    id: "copilot-recommended-list",
    target: "copilot",
    status: "verified",
    detail: "The recommended allowlist is the published Copilot cloud list snapshotted in data/copilot-recommended.json.",
  },
  {
    id: "copilot-always-on-github",
    target: "copilot",
    status: "assumed",
    detail:
      "Copilot always allows some GitHub hosts beyond the published recommended list. Those hosts are not listed, so this rehearsal does not invent them and may be stricter than production for github.com.",
  },
  {
    id: "cursor-default-allowlist-empty",
    target: "cursor",
    status: "assumed",
    detail:
      "Cursor describes a default allowlist shared with the desktop sandbox, but the host list was not in the docs read on 6 Dec 2026. The default list ships empty.",
  },
  {
    id: "cursor-setup-network-open",
    target: "cursor",
    status: "assumed",
    detail: "Network is assumed open while a Cursor Build runs the install script. The docs read on 6 Dec 2026 do not say.",
  },
  {
    id: "cursor-install-failure",
    target: "cursor",
    status: "assumed",
    detail: "A failing install is assumed to stop a new Build from becoming active. The docs read on 6 Dec 2026 do not say.",
  },
  {
    id: "cursor-always-reachable",
    target: "cursor",
    status: "assumed",
    detail:
      "github.com is treated as reachable in every Cursor network mode. The docs say some SCM hosts stay reachable, but the full list was not published.",
  },
  {
    id: "cursor-firewall-scope",
    target: "cursor",
    status: "assumed",
    detail: "Which Cursor processes the network policy applies to was not specified in the docs read on 6 Dec 2026.",
  },
  {
    id: "rehearse-user",
    target: "all",
    status: "assumed",
    detail: "The rehearsal user defaults to root. The sandbox user for Copilot and Cursor was not stated in the docs read on 6 Dec 2026.",
  },
  {
    id: "rehearse-image",
    target: "all",
    status: "assumed",
    detail: "The base image defaults to ubuntu:24.04. Vendor sandbox images were not stated in the docs read on 6 Dec 2026.",
  },
];
