import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// On Windows, bare "bash" usually resolves to the WSL shim
// (%LOCALAPPDATA%\Microsoft\WindowsApps\bash.exe), which rewrites or drops
// Windows-style argv paths, so every [contextScript] invocation fails with
// "No such file or directory". Prefer Git for Windows explicitly.
const GIT_BASH_CANDIDATES = [
  ["ProgramFiles", "Git", "bin", "bash.exe"],
  ["ProgramFiles(x86)", "Git", "bin", "bash.exe"],
  ["LocalAppData", "Programs", "Git", "bin", "bash.exe"],
];

export function resolveBashExecutable() {
  if (process.platform !== "win32") return { command: "bash", scriptPath: (value) => value };
  const configured = process.env.CORTEX_BASH?.trim();
  if (configured && fs.existsSync(configured)) {
    return { command: configured, scriptPath: (value) => value.replace(/\\/g, "/") };
  }
  for (const [envKey, ...segments] of GIT_BASH_CANDIDATES) {
    const candidate = process.env[envKey];
    if (!candidate) continue;
    const executable = path.join(candidate, ...segments);
    if (fs.existsSync(executable)) {
      return { command: executable, scriptPath: (value) => value.replace(/\\/g, "/") };
    }
  }
  return { command: "bash", scriptPath: (value) => value.replace(/\\/g, "/") };
}

export function runCommand(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      env: process.env,
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} exited with code ${code ?? "unknown"}`));
      }
    });
  });
}

export function runCommandResult(command, args, cwd, stdio = "ignore") {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      resolve(result);
    };

    const child = spawn(command, args, {
      cwd,
      stdio,
      env: process.env,
    });

    child.on("error", (error) => finish({ ok: false, code: null, error }));
    child.on("exit", (code) => finish({ ok: code === 0, code, error: null }));
  });
}

export function toErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export async function commandExists(command, cwd) {
  const result = await runCommandResult(command, ["--version"], cwd, "ignore");
  return result.ok;
}
