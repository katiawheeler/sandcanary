import { finding, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";

export function notIdempotent(input: { ran: boolean; failed: boolean; changed: boolean; output: string } | null): Finding[] {
  if (!input?.ran || (!input.failed && !input.changed)) return [];
  return [
    finding({
      code: "ENV007",
      name: "install-not-idempotent",
      severity: "warning",
      target: null,
      command: "setup",
      host: null,
      evidence: sanitizeEvidence(
        input.failed
          ? `The setup commands failed on a second run.\n${input.output}`
          : `The second setup run changed tracked files.\n${input.output}`,
      ),
      fix: [{ kind: "make_idempotent", detail: "Make install safe to rerun. Cursor requires an idempotent install script." }],
    }),
  ];
}
