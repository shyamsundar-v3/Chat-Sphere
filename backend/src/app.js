import express from "express";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import cors from "cors";
import { Server } from "socket.io";
import { register, collectDefaultMetrics, Histogram } from "prom-client";
import { auth } from "./modules/auth.js";
import { users } from "./modules/users.js";
import { posts } from "./modules/posts.js";
import { feeds } from "./modules/feed.js";
import { notifications } from "./modules/notifications.js";
import { media } from "./modules/media.js";
import { messaging } from "./modules/messaging.js";
import { connect, assertMigrated, Post } from "./infrastructure/database.js";
import { startRedis, limiter, log } from "./infrastructure/redis.js";
import { sockets } from "./infrastructure/websocket.js";
import { workers } from "./workers/events.js";
import { route } from "./shared.js";
import { live } from "./modules/feed.js";
collectDefaultMetrics();
const duration = new Histogram({
  name: "http_duration_seconds",
  help: "Request latency",
  labelNames: ["method", "route", "status"],
});
export function createApp() {
  const app = express(),
    server = createServer(app);
  const origins = (
    process.env.ORIGINS ||
    process.env.RENDER_EXTERNAL_URL ||
    "http://localhost:3000"
  )
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""));
  const allowed = (origin) => !origin || origins.includes(origin);
  const options = { origin: origins, credentials: true };
  const io = new Server(server, {
    cors: options,
    maxHttpBufferSize: 65536,
    transports: ["websocket"],
  });
  sockets(io, allowed);
  if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          imgSrc: ["'self'", "data:", "blob:", "https://res.cloudinary.com"],
          mediaSrc: ["'self'", "data:", "blob:", "https://res.cloudinary.com"],
          connectSrc: [
            "'self'",
            "https://api.cloudinary.com",
            ...origins.map((o) => o.replace(/^http/, "ws")),
          ],
        },
      },
    }),
    (req, res, next) => {
      if (
        (process.env.CROSS_SITE === "true" &&
          !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
          !req.headers.origin) ||
        !allowed(req.headers.origin)
      )
        return res.status(403).json({ error: "Origin denied" });
      const end = duration.startTimer();
      res.on("finish", () =>
        end({
          method: req.method,
          route: req.route?.path?.toString() || "other",
          status: res.statusCode,
        }),
      );
      next();
    },
    cors(options),
    cookieParser(),
    express.json({ limit: "64kb" }),
  );
  app.get("/health", (_, res) =>
    res.json({ ok: true, instance: process.env.HOSTNAME }),
  );
  if (process.env.METRICS === "true")
    app.get(
      "/metrics",
      route(async (_, res) =>
        res.type(register.contentType).send(await register.metrics()),
      ),
    );
  auth(app);
  app.use("/api", limiter("bucket", 180));
  users(app);
  feeds(app);
  posts(app, io);
  media(app);
  messaging(app, io);
  notifications(app);
  app.get(
    "/api/trending",
    route(async (req, res) => {
      res.json(
        await Post.aggregate([
          { $match: live() },
          {
            $lookup: {
              from: "users",
              localField: "postedBy",
              foreignField: "_id",
              as: "author",
            },
          },
          { $match: { "author.privateAccount": { $ne: true } } },
          { $unwind: "$tags" },
          { $sortByCount: "$tags" },
          { $limit: 10 },
        ]),
      );
    }),
  );
  if (process.env.SERVE_FRONTEND === "true") {
    const dist = fileURLToPath(
      new URL("../../frontend/dist/", import.meta.url),
    );
    app.use(express.static(dist, { index: false }));
    app.get(
      /^\/(?!api(?:\/|$)|metrics(?:\/|$)|socket\.io(?:\/|$)).*/,
      (req, res, next) => {
        if (!req.accepts("html")) return next();
        res.sendFile("index.html", { root: dist });
      },
    );
  }
  app.use((req, res) => res.status(404).json({ error: "Not found" }));
  app.use((e, req, res, next) => {
    const status =
      e.safeStatus ||
      (e.code === 11000
        ? 409
        : e.type === "entity.too.large"
          ? 413
          : e.type === "entity.parse.failed" ||
              ["CastError", "ValidationError"].includes(e.name)
            ? 400
            : 500);
    if (status === 500)
      log.error(
        { name: e.name, code: e.code, route: req.route?.path },
        "Request failed",
      );
    res.status(status).json({
      error: e.safeStatus
        ? e.message
        : {
            409: "Already exists",
            413: "Payload too large",
            400: "Invalid input",
          }[status] || "Request failed",
    });
  });
  return { app, io, server };
}
export async function start() {
  if (!process.env.JWT_SECRET || !process.env.MONGO_URI)
    throw Error("Configure JWT_SECRET and MONGO_URI");
  await connect(process.env.MONGO_URI, process.env.MONGO_DB_NAME);
  await assertMigrated();
  const { server, io } = createApp();
  await startRedis(io);
  await workers(io);
  server.listen(Number(process.env.PORT || 5000), () =>
    log.info("Chat-Sphere V2 listening"),
  );
}
