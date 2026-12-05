// `npm run dev`: starts the eKYC face-match service (port 8000) and then `next dev`.
// Ctrl+C stops both. If something already answers on :8000/health it is reused,
// so running start-server.cmd yourself first does not cause a port clash.
//
// Which eKYC folder runs, first match wins:
//   1. EKYC_DIR env var
//   2. the working "ekyc deepseek" folder (also serves its own HTML demo on :8000)
//   3. this repo's ekyc/ (API only, same checks and models)
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const EKYC_URL = process.env.EKYC_URL || "http://127.0.0.1:8000";

const ekycDir = [
  process.env.EKYC_DIR,
  "C:\\Users\\leong\\work\\Final Year Semester Assignment\\ekyc deepseek",
  path.resolve(here, "../../ekyc"),
].find((d) => d && existsSync(path.join(d, "server.py")));

// Same interpreter choice as start-server.cmd.
const dshPython = "C:\\Users\\leong\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe";
const python = process.env.EKYC_PYTHON || (existsSync(dshPython) ? dshPython : process.platform === "win32" ? "python" : "python3");

async function ekycUp() {
  try {
    const r = await fetch(`${EKYC_URL}/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

const children = [];
function run(label, cmd, args, opts) {
  const child = spawn(cmd, args, { stdio: "inherit", ...opts });
  child.on("error", (e) => console.error(`[${label}] could not start: ${e.message}`));
  children.push(child);
  return child;
}

if (await ekycUp()) {
  console.log(`[ekyc] already running at ${EKYC_URL}, reusing it`);
} else if (!ekycDir) {
  console.warn("[ekyc] no eKYC folder found (set EKYC_DIR); starting Next.js without it");
} else {
  console.log(`[ekyc] starting ${path.join(ekycDir, "server.py")} with ${python}`);
  const ekyc = run("ekyc", python, ["server.py"], { cwd: ekycDir });
  ekyc.on("exit", (code) => code && console.error(`[ekyc] exited with code ${code}. Run start-server.cmd in ${ekycDir} to see why.`));
}

const next = run("next", process.execPath, [path.resolve(here, "../node_modules/next/dist/bin/next"), "dev", ...process.argv.slice(2)], {
  cwd: path.resolve(here, ".."),
});

function stopAll() {
  for (const c of children) if (c.exitCode === null) c.kill();
}
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
process.on("exit", stopAll);
next.on("exit", (code) => {
  stopAll();
  process.exit(code ?? 0);
});
