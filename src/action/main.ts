import * as core from "@actions/core";
import * as github from "@actions/github";
import { executeAction, type Comment } from "./run.js";

async function main(): Promise<void> {
  const token = core.getInput("github-token");
  const octokit = token ? github.getOctokit(token) : null;
  const payload = github.context.payload as {
    pull_request?: { number?: number; head?: { repo?: { full_name?: string } } };
  };
  const pull = payload.pull_request?.number
    ? {
        number: payload.pull_request.number,
        headRepo: payload.pull_request.head?.repo?.full_name ?? null,
      }
    : null;
  await executeAction({
    cwd: process.cwd(),
    command: core.getInput("command") || "run",
    config: core.getInput("config") || ".github/sandcanary.yml",
    failOn: core.getInput("fail-on"),
    keep: core.getBooleanInput("keep"),
    offlineStub: core.getBooleanInput("offline-stub"),
    io: {
      info: (message) => core.info(message),
      warning: (message) => core.warning(message),
      setOutput: (name, value) => core.setOutput(name, value),
      setFailed: (message) => core.setFailed(message),
      summary: async (markdown) => {
        core.summary.addRaw(markdown);
        await core.summary.write();
      },
    },
    github: {
      eventName: github.context.eventName,
      owner: github.context.repo.owner,
      repo: github.context.repo.repo,
      token,
      pullRequest: pull,
      async listComments(number) {
        if (!octokit) return [];
        const response = await octokit.rest.issues.listComments({
          owner: github.context.repo.owner,
          repo: github.context.repo.repo,
          issue_number: number,
          per_page: 100,
        });
        return response.data.map((comment) => ({ id: comment.id, body: comment.body ?? "" })) satisfies Comment[];
      },
      async createComment(number, body) {
        if (!octokit) return;
        await octokit.rest.issues.createComment({
          owner: github.context.repo.owner,
          repo: github.context.repo.repo,
          issue_number: number,
          body,
        });
      },
      async updateComment(id, body) {
        if (!octokit) return;
        await octokit.rest.issues.updateComment({
          owner: github.context.repo.owner,
          repo: github.context.repo.repo,
          comment_id: id,
          body,
        });
      },
    },
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  core.setFailed(message);
});
