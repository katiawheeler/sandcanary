import { readFileSync, existsSync } from "node:fs";
import type { CommandSpec } from "../config/schema.js";
import type { CommandRun, ObservedHost } from "../model.js";
import type { ProxyEvent } from "./proxy.js";
import { execArgs, runRuntime } from "./docker.js";

export async function runCommandList(input: {
  runtime: string;
  container: string;
  commands: readonly CommandSpec[];
  phase: CommandRun["phase"];
  pass: CommandRun["pass"];
  target: string | null;
  commandTimeout: string;
  deadline: number;
  logPath: string;
  stopOnFailure: boolean;
}): Promise<CommandRun[]> {
  const results: CommandRun[] = [];
  for (let index = 0; index < input.commands.length; index += 1) {
    const command = input.commands[index];
    if (!command) continue;
    if (Date.now() > input.deadline) {
      results.push(emptyRun(command, input, true, "total timeout"));
      break;
    }
    const timeoutSeconds = seconds(command.timeout ?? input.commandTimeout);
    const start = Date.now();
    const before = eventCount(input.logPath);
    const exec = await runRuntime(
      input.runtime,
      execArgs(input.container, command.run, timeoutSeconds, "/work"),
      { timeoutMs: (timeoutSeconds + 20) * 1000 },
    );
    const end = Date.now();
    const timedOut = exec.code === 124 || exec.code === 137;
    const run: CommandRun = {
      phase: input.phase,
      pass: input.pass,
      target: input.target,
      name: command.name,
      run: command.run,
      exit: exec.code,
      inferred: command.inferred === true,
      duration_s: Math.round((end - start) / 100) / 10,
      timed_out: timedOut,
      output: `${exec.stdout}${exec.stderr ? `\n${exec.stderr}` : ""}`.slice(-100_000),
      optional: command.optional === true,
      hosts: hostsInWindow(readEvents(input.logPath).slice(before), 0, Number.POSITIVE_INFINITY),
      expect_exit: command.expect_exit,
    };
    results.push(run);
    const expected = command.expect_exit ?? 0;
    const failed = timedOut || run.exit !== expected;
    if (input.stopOnFailure && failed) {
      for (const skipped of input.commands.slice(index + 1)) {
        if (skipped) results.push(emptyRun(skipped, input, false, "skipped"));
      }
      break;
    }
  }
  return results;
}

function eventCount(path: string): number {
  if (!existsSync(path)) return 0;
  const text = readFileSync(path, "utf8");
  if (!text) return 0;
  return text.split("\n").filter((line) => line.trim()).length;
}

export function readEvents(path: string): ProxyEvent[] {
  if (!existsSync(path)) return [];
  const events: ProxyEvent[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line) as ProxyEvent);
    } catch {
      // Ignore a torn final line.
    }
  }
  return events;
}

export function hostsInWindow(events: readonly ProxyEvent[], start: number, end: number): ObservedHost[] {
  const groups = new Map<string, ObservedHost>();
  for (const event of events) {
    const ts = Date.parse(event.ts);
    if (!Number.isFinite(ts) || ts < start || ts > end) continue;
    const decision = event.decision === "denied" ? "denied" : "allowed";
    const key = `${event.host}\0${decision}`;
    const current = groups.get(key) ?? { host: event.host, port: event.port, count: 0, decision };
    current.count += 1;
    groups.set(key, current);
  }
  return [...groups.values()];
}

function seconds(value: string): number {
  const match = /^(\d+)\s*(ms|s|m|h)$/.exec(value.trim());
  if (!match) return 60;
  const amount = Number(match[1]);
  if (match[2] === "ms") return Math.max(1, Math.ceil(amount / 1000));
  if (match[2] === "s") return Math.max(1, amount);
  if (match[2] === "m") return amount * 60;
  return amount * 3600;
}

function emptyRun(command: CommandSpec, input: { phase: CommandRun["phase"]; pass: CommandRun["pass"]; target: string | null }, timedOut: boolean, output: string): CommandRun {
  return {
    phase: input.phase,
    pass: input.pass,
    target: input.target,
    name: command.name,
    run: command.run,
    exit: null,
    inferred: command.inferred === true,
    duration_s: 0,
    timed_out: timedOut,
    output,
    optional: command.optional === true,
    hosts: [],
    expect_exit: command.expect_exit,
  };
}
