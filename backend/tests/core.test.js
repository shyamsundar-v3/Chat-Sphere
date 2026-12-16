import { test, expect } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { pair } from "../src/modules/messaging.js";
import { hashtags } from "../src/modules/posts.js";
import { after, limit, page, oid } from "../src/shared.js";
import { algorithms } from "../src/infrastructure/redis.js";
import { createClient } from "redis";
const { app } = createApp();
test("cursor uses score, time and ObjectId as stable tie breakers", () => {
  const post = { score: 4, createdAt: new Date(), _id: oid() };
  const cursor = page([post, post], 1).nextCursor;
  expect(after(cursor, true).$or[1].$or[1]._id.$lt).toEqual(post._id);
  expect(after(cursor, true).$or[0].score.$lt).toBe(4);
  expect(() => after("bad")).toThrow();
  expect(() => limit({ limit: 500 })).toThrow();
});
test("canonical pair and normalized hashtags", () => {
  expect(pair("b", "a")).toBe(pair("a", "b"));
  expect(hashtags("#One #one #café")).toEqual(["one", "café"]);
});
test("reject anonymous writes, spoofed origins and oversized bodies", async () => {
  await request(app).put("/api/posts/abc/like").expect(401);
  await request(app)
    .get("/health")
    .set("Origin", "https://untrusted.example")
    .expect(403);
  await request(app)
    .post("/api/users/signup")
    .send({ name: "x".repeat(66000) })
    .expect(413);
  await request(app)
    .post("/api/users/login")
    .send({ username: { $ne: null } })
    .expect(400);
});
test.runIf(process.env.TEST_REDIS_URL)(
  "redis strategies enforce atomic burst bounds",
  async () => {
    const client = createClient({
      url: process.env.TEST_REDIS_URL,
      socket: { reconnectStrategy: false },
    });
    await client.connect();
    try {
      for (const script of Object.values(algorithms)) {
        const key = "test:" + crypto.randomUUID();
        const results = await Promise.all(
          Array.from({ length: 25 }, () =>
            client.eval(script, {
              keys: [key],
              arguments: ["5", "60000", crypto.randomUUID()],
            }),
          ),
        );
        expect(results.filter(Boolean)).toHaveLength(5);
      }
    } finally {
      await client.quit();
    }
  },
);
