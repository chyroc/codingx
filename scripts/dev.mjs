import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createConnection, createServer } from "node:net";
import { resolve } from "node:path";
import process from "node:process";

const cwd = process.cwd();
const node = process.env.npm_node_execpath || process.execPath;
const host = "127.0.0.1";
const vitePort = await findAvailablePort(parsePort(process.env.CODINGX_DEV_PORT, 5173));
const automationEnabled = process.env.CODINGX_AUTOMATION ?? "1";
const automationAutoPort = automationEnabled === "1" && !process.env.CODINGX_AUTOMATION_PORT;
const automationPort = automationEnabled === "1"
  ? automationAutoPort
    ? await findAvailablePort(47321)
    : parsePort(process.env.CODINGX_AUTOMATION_PORT, 47321)
  : undefined;
const instanceId = process.env.CODINGX_DEV_INSTANCE_ID || createInstanceId(cwd, vitePort);
const rendererUrl = `http://${host}:${vitePort}`;
const childEnv = {
  ...process.env,
  CODINGX_AUTOMATION: automationEnabled,
  CODINGX_AUTOMATION_PORT_AUTO: automationAutoPort ? "1" : "0",
  CODINGX_DEV_INSTANCE_ID: instanceId,
  CODINGX_DEV_PORT: String(vitePort)
};

if (automationPort) {
  childEnv.CODINGX_AUTOMATION_PORT = String(automationPort);
}

console.log(`[dev] instance ${instanceId}`);
console.log(`[dev] cwd ${cwd}`);
console.log(`[dev] renderer ${rendererUrl}`);
if (childEnv.CODINGX_AUTOMATION === "1") {
  console.log(`[dev] automation requested http://${host}:${childEnv.CODINGX_AUTOMATION_PORT}${automationAutoPort ? " (auto)" : ""}`);
}

await run(node, [toolPath("typescript/bin/tsc"), "-p", "tsconfig.electron.json"]);

patchElectronApp();

const children = new Set();
let shuttingDown = false;

process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

const vite = spawnChild("renderer", node, [toolPath("vite/bin/vite.js"), "--host", host, "--port", String(vitePort), "--strictPort"], childEnv);

try {
  await waitForTcp(host, vitePort, 30_000);
} catch (error) {
  shutdown(1);
  throw error;
}

spawnChild("electron", node, [toolPath("electron/cli.js"), "."], {
  ...childEnv,
  VITE_DEV_SERVER_URL: rendererUrl
});

if (childEnv.CODINGX_AUTOMATION === "1") {
  try {
    const health = await waitForAutomationHealth({
      host,
      startPort: Number(childEnv.CODINGX_AUTOMATION_PORT),
      scanPorts: automationAutoPort,
      cwd,
      instanceId,
      rendererUrl,
      timeoutMs: 30_000
    });
    console.log(`[dev] automation ready http://${host}:${health.automationPort} pid=${health.pid} instance=${health.instanceId} cwd=${health.cwd}`);
  } catch (error) {
    console.error(`[dev] automation health check failed: ${error instanceof Error ? error.message : String(error)}`);
    shutdown(1);
    throw error;
  }
}

function toolPath(path) {
  return resolve(cwd, "node_modules", path);
}

function createInstanceId(path, port) {
  const digest = createHash("sha1").update(`${path}:${port}:${process.pid}`).digest("hex").slice(0, 8);
  return `dev-${digest}`;
}

function parsePort(value, fallback) {
  if (!value) return fallback;
  const parsed = Number(value);
  if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
  throw new Error(`Invalid port: ${value}`);
}

function findAvailablePort(startPort) {
  return new Promise((resolvePort, reject) => {
    const tryPort = (port) => {
      const server = createServer();
      server.once("error", (error) => {
        if (error.code === "EADDRINUSE" || error.code === "EACCES") {
          tryPort(port + 1);
          return;
        }
        reject(error);
      });
      server.listen(port, host, () => {
        const address = server.address();
        server.close(() => resolvePort(typeof address === "object" && address ? address.port : port));
      });
    };

    tryPort(startPort);
  });
}

function run(command, args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, env: process.env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolveRun();
        return;
      }
      reject(new Error(`${command} ${args.join(" ")} exited with ${signal || code}`));
    });
  });
}

function spawnChild(name, command, args, env) {
  const child = spawn(command, args, { cwd, env, stdio: "inherit" });
  children.add(child);
  child.on("exit", (code, signal) => {
    children.delete(child);
    if (!shuttingDown) {
      console.log(`[dev] ${name} exited with ${signal || code}`);
      shutdown(code ?? (signal ? 1 : 0));
    }
  });
  child.on("error", (error) => {
    if (!shuttingDown) {
      console.error(`[dev] ${name} failed:`, error);
      shutdown(1);
    }
  });
  return child;
}

function waitForTcp(hostname, port, timeoutMs) {
  const startedAt = Date.now();

  return new Promise((resolveWait, reject) => {
    const attempt = () => {
      const socket = createConnection({ host: hostname, port });
      socket.once("connect", () => {
        socket.end();
        resolveWait();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error(`Timed out waiting for ${hostname}:${port}`));
          return;
        }
        setTimeout(attempt, 200);
      });
    };

    attempt();
  });
}

function waitForAutomationHealth({ host, startPort, scanPorts, cwd, instanceId, rendererUrl, timeoutMs }) {
  const startedAt = Date.now();
  const lastPort = scanPorts ? Math.min(startPort + 25, 65535) : startPort;

  return new Promise((resolveWait, reject) => {
    const attempt = async () => {
      for (let port = startPort; port <= lastPort; port += 1) {
        try {
          const health = await fetchAutomationHealth(host, port);
          if (matchesCurrentInstance(health, { port, cwd, instanceId, rendererUrl })) {
            resolveWait(health);
            return;
          }
        } catch {
          // Keep polling until the current Electron process exposes its health endpoint.
        }
      }

      if (Date.now() - startedAt > timeoutMs) {
        reject(new Error(`Timed out waiting for automation health for ${instanceId}`));
        return;
      }

      setTimeout(attempt, 200);
    };

    void attempt();
  });
}

function fetchAutomationHealth(hostname, port) {
  return new Promise((resolveHealth, reject) => {
    const req = request({ hostname, port, path: "/automation/health", method: "GET", timeout: 500 }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }

        try {
          resolveHealth(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
        } catch (error) {
          reject(error);
        }
      });
    });

    req.on("timeout", () => req.destroy(new Error("health request timed out")));
    req.on("error", reject);
    req.end();
  });
}

function matchesCurrentInstance(health, expected) {
  return health
    && health.status === "ok"
    && health.cwd === expected.cwd
    && health.instanceId === expected.instanceId
    && health.rendererUrl === expected.rendererUrl
    && health.automationPort === expected.port
    && Number.isInteger(health.pid)
    && health.pid > 0;
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 100).unref();
}

function patchElectronApp() {
  const electronApp = resolve(cwd, "node_modules/electron/dist/Electron.app");
  const codingxApp = resolve(cwd, "node_modules/electron/dist/CodingX.app");
  const targetApp = existsSync(codingxApp) ? codingxApp : electronApp;
  const plist = resolve(targetApp, "Contents/Info.plist");
  const icns = resolve(targetApp, "Contents/Resources/electron.icns");
  const customIcns = resolve(cwd, "assets/icon.icns");

  if (!existsSync(plist)) return;

  try {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", "Set :CFBundleName CodingX", plist]);
  } catch { /* already set or missing key */ }
  try {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", "Set :CFBundleDisplayName CodingX", plist]);
  } catch {
    try {
      execFileSync("/usr/libexec/PlistBuddy", ["-c", "Add :CFBundleDisplayName string CodingX", plist]);
    } catch { /* ignore */ }
  }

  if (existsSync(customIcns) && existsSync(icns)) {
    copyFileSync(customIcns, icns);
  }

  // Rename Electron.app to CodingX.app so macOS Dock shows the correct name
  if (existsSync(electronApp) && !existsSync(codingxApp)) {
    execFileSync("mv", [electronApp, codingxApp]);
    // Update electron's path.txt so its CLI can still find the binary
    const pathTxt = resolve(cwd, "node_modules/electron/path.txt");
    if (existsSync(pathTxt)) {
      writeFileSync(pathTxt, "CodingX.app/Contents/MacOS/Electron");
    }
  }

  // Re-register with Launch Services so macOS picks up the new name and icon
  const finalApp = existsSync(codingxApp) ? codingxApp : electronApp;
  try {
    execFileSync("/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister", [
      "-f", finalApp
    ]);
  } catch { /* ignore if lsregister is unavailable */ }
}
