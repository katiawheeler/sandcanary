import { appendFileSync, readFileSync } from "node:fs";
import { startProxy, type ProxyControl } from "./proxy.js";

const controlPath = process.env.SANDCANARY_CONTROL ?? "/var/log/sandcanary/control.json";
const logPath = process.env.SANDCANARY_LOG ?? "/var/log/sandcanary/events.jsonl";
const port = Number(process.env.SANDCANARY_PORT ?? "8877");

function readControl(): ProxyControl {
  try {
    return JSON.parse(readFileSync(controlPath, "utf8")) as ProxyControl;
  } catch {
    return { mode: "enforce", entries: [], never: [], recommended: [], offlineStub: false };
  }
}

startProxy({
  host: "0.0.0.0",
  port,
  readControl,
  writeEvent: (event) => {
    appendFileSync(logPath, `${JSON.stringify(event)}\n`);
  },
})
  .then((handle) => {
    process.stdout.write(`sandcanary-proxy ${handle.port}\n`);
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
