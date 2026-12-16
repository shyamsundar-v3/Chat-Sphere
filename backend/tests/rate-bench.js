import express from "express";
import { Server } from "socket.io";
import { once } from "node:events";
import { fork, spawn } from "node:child_process";
import { startRedis, limiter } from "../src/infrastructure/redis.js";
if (process.send) {
  const [port, key] = process.argv.slice(2);
  process.env.REDIS_URL = "redis://127.0.0.1:6389";
  const app = express();
  const shutdown = await startRedis(new Server());
  app.get(
    "/probe",
    (req, res, next) => {
      req.uid = key;
      next();
    },
    limiter("bucket", 25, 3600000),
    (_, res) => res.send("ok"),
  );
  const server = app.listen(Number(port), "127.0.0.1");
  await once(server, "listening");
  process.on("disconnect", async () => {
    server.close();
    await shutdown();
  });
  process.send("ready");
} else {
  const key = "bench-" + crypto.randomUUID();
  const workers = [5187, 5188].map((port) =>
    fork(new URL(import.meta.url), [String(port), key]),
  );
  try {
    await Promise.all(
      workers.map((child) =>
        Promise.race([
          once(child, "message"),
          once(child, "exit").then(() => {
            throw Error("Server stopped");
          }),
        ]),
      ),
    );
    const k6 = spawn(
      "docker",
      [
        "compose",
        "--profile",
        "test",
        "run",
        "--rm",
        "--no-deps",
        "load",
        "run",
        "--quiet",
        "/scripts/rate.js",
      ],
      { stdio: "inherit" },
    );
    const [status] = await once(k6, "exit");
    process.exitCode = status ?? 1;
  } finally {
    for (const worker of workers) if (worker.connected) worker.disconnect();
  }
}
