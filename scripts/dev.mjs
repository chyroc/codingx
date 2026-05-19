import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createConnection, createServer } from "node:net";
import { resolve } from "node:path";
import process from "node:process";

const cwd = process.cwd();
const node = process.env.npm_node_execpath || process.execPath;
const host = "127.0.0.1";
const vitePort = await findAvailablePort(parsePort(process.env.CODINGX_DEV_PORT, 5173));
const automationEnabled = process.env.CODINGX_AUTOMATION ?? "1";
const automationPort = automationEnabled === "1" && !process.env.CODINGX_AUTOMATION_PORT
  ? await findAvailablePort(47321)
  : process.env.CODINGX_AUTOMATION_PORT;
const instanceId = process.env.CODINGX_DEV_INSTANCE_ID || createInstanceId(cwd, vitePort);
const childEnv = {
  ...process.env,
  CODINGX_AUTOMATION: automationEnabled,
  CODINGX_DEV_INSTANCE_ID: instanceId,
  CODINGX_DEV_PORT: String(vitePort)
};

if (automationPort) {
  childEnv.CODINGX_AUTOMATION_PORT = String(automationPort);
}

console.log(`[dev] instance ${instanceId}`);
console.log(`[dev] renderer http://${host}:${vitePort}`);
if (childEnv.CODINGX_AUTOMATION === "1") {
  console.log(`[dev] automation http://${host}:${childEnv.CODINGX_AUTOMATION_PORT}`);
}

await run(node, [toolPath("typescript/bin/tsc"), "-p", "tsconfig.electron.json"]);

const children = new Set();
let shuttingDown = false;

const vite = spawnChild("renderer", node, [toolPath("vite/bin/vite.js"), "--host", host, "--port", String(vitePort), "--strictPort"], childEnv);

try {
  await waitForTcp(host, vitePort, 30_000);
} catch (error) {
  shutdown(1);
  throw error;
}

spawnChild("electron", node, [toolPath("electron/cli.js"), "."], {
  ...childEnv,
  VITE_DEV_SERVER_URL: `http://${host}:${vitePort}`
});

process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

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

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 100).unref();
}
