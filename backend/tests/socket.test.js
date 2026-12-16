import { test, expect, vi } from "vitest";
import { io as client } from "socket.io-client";
import { once } from "node:events";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { startRedis } from "../src/infrastructure/redis.js";
import { Filter, Conversation } from "../src/infrastructure/database.js";
import { room } from "../src/modules/messaging.js";
test.runIf(process.env.TEST_REDIS_URL)(
  "verified multi-device rooms span two servers and reject query impersonation",
  async () => {
    process.env.REDIS_URL = process.env.TEST_REDIS_URL;
    process.env.JWT_SECRET = crypto.randomUUID();
    vi.spyOn(Filter, "find").mockResolvedValue([]);
    vi.spyOn(Conversation, "distinct").mockResolvedValue([]);
    const apps = [createApp(), createApp()],
      clients = [],
      close = [];
    try {
      for (const app of apps) {
        close.push(await startRedis(app.io));
        app.server.listen(0, "127.0.0.1");
        await once(app.server, "listening");
      }
      const uid = "000000000000000000000123";
      const token = jwt.sign({ sub: uid }, process.env.JWT_SECRET, {
        audience: "chat-v2",
        expiresIn: 60,
      });
      function open(i, auth = true) {
        const c = client("http://127.0.0.1:" + apps[i].server.address().port, {
          forceNew: true,
          reconnection: false,
          transports: ["websocket"],
          query: { userId: "spoof" },
          extraHeaders: auth ? { Cookie: "jwt=" + token } : {},
        });
        clients.push(c);
        return c;
      }
      const [err] = await once(open(0, false), "connect_error");
      expect(err.message).toBe("Unauthorized");
      const first = open(0),
        second = open(1);
      await Promise.all([once(first, "connect"), once(second, "connect")]);
      const received = Promise.all([
        once(first, "probe"),
        once(second, "probe"),
      ]);
      apps[0].io.to(room(uid)).emit("probe", "delivered");
      expect(await received).toEqual([["delivered"], ["delivered"]]);
      first.close();
      const last = once(second, "probe");
      apps[0].io.to(room(uid)).emit("probe", "still online");
      expect(await last).toEqual(["still online"]);
    } finally {
      clients.forEach((c) => c.close());
      await Promise.all(apps.map((app) => app.io.close()));
      await Promise.all(close.map((fn) => fn()));
      vi.restoreAllMocks();
    }
  },
  15000,
);
