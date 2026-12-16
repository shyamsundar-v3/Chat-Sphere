import { beforeAll, afterAll, expect, test, describe } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import {
  connect,
  Event,
  Message,
  Notice,
  Reaction,
  Post,
  Feed,
} from "../src/infrastructure/database.js";
import { consume, drain } from "../src/workers/events.js";
const uri = process.env.TEST_MONGO_URI;
describe.runIf(uri || process.env.IN_MEMORY)("replica set", () => {
  let memory, app, io;
  beforeAll(async () => {
    process.env.JWT_SECRET = crypto.randomUUID();
    if (!uri) {
      const { MongoMemoryReplSet } = await import("mongodb-memory-server-core");
      memory = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    }
    const url = new URL(uri || memory.getUri());
    url.pathname = "/test_chat_" + Date.now();
    await connect(url.href);
    ({ app, io } = createApp());
  }, 180000);
  afterAll(async () => {
    if (mongoose.connection.name?.startsWith("test_chat_"))
      await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await memory?.stop();
  });
  test("social graph, feed, idempotency, notifications, privacy, receipts", async () => {
    const a = request.agent(app),
      b = request.agent(app);
    const signup = async (agent, username) =>
      (
        await agent
          .post("/api/users/signup")
          .send({
            name: username,
            username,
            email: username + "@test.local",
            password: "test-secret",
          })
          .expect(200)
      ).body._id;
    const author = await signup(a, "author"),
      reader = await signup(b, "reader");
    const flush = async () => {
      while (await drain((row) => consume(row, io))) {}
      expect(await Event.countDocuments({ state: { $ne: "done" } })).toBe(0);
    };
    await b.put("/api/users/follow/" + author).expect(200);
    const post = (
      await a
        .post("/api/posts/create")
        .send({ text: "hello #Chat" })
        .expect(201)
    ).body;
    await flush();
    expect(await Feed.countDocuments()).toBe(1);
    expect((await b.get("/api/posts/feed").expect(200)).body.items[0]._id).toBe(
      post._id,
    );
    const url = "/api/posts/" + post._id + "/like";
    await Promise.all(Array.from({ length: 5 }, () => b.put(url).expect(200)));
    expect(await Reaction.countDocuments()).toBe(1);
    expect((await Post.findById(post._id)).likeCount).toBe(1);
    await flush();
    await consume(await Event.findOne({ kind: "POST_LIKED" }), io);
    expect((await Notice.findOne({ kind: "POST_LIKED" })).count).toBe(1);
    await b.delete(url).expect(200);
    await b.delete(url).expect(200);
    expect((await Post.findById(post._id)).likeCount).toBe(0);
    const body = { recipientId: author, message: "hello", clientId: "test" };
    await Promise.all(
      [1, 2, 3].map(() => b.post("/api/messages").send(body).expect(200)),
    );
    expect(await Message.countDocuments()).toBe(1);
    const msg = (await a.get("/api/messages/" + reader).expect(200)).body
      .items[0];
    expect(msg.sequence).toBe(1);
    await a.put("/api/messages/" + msg._id + "/read").expect(200);
    expect((await Message.findById(msg._id)).delivered.map(String)).toContain(
      author,
    );
    await a.put("/api/users/filter/block/" + reader).expect(200);
    await b.get("/api/posts/" + post._id).expect(404);
    await b.post("/api/messages").send(body).expect(403);
  }, 30000);
});
