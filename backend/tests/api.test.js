import { beforeAll, afterAll, expect, test, describe, vi } from "vitest";
import { peoplePattern } from "../src/modules/users.js";
import request from "supertest";
import { io as client } from "socket.io-client";
import { once } from "node:events";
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
test("people search ignores case and accepts a missing letter", () => {
  for (const q of ["shyam", "sham", "SHYM"])
    expect(peoplePattern(q).test("Shyam")).toBe(true);
  expect(peoplePattern("s.*").test("Shyam")).toBe(false);
  expect(peoplePattern("sham").test("Shreyam")).toBe(false);
});
describe.runIf(uri || process.env.IN_MEMORY)("replica set", () => {
  let memory, app, io, server;
  beforeAll(async () => {
    process.env.JWT_SECRET = crypto.randomUUID();
    if (!uri) {
      const { MongoMemoryReplSet } = await import("mongodb-memory-server-core");
      memory = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    }
    const url = new URL(uri || memory.getUri());
    url.pathname = "/test_chat_" + Date.now();
    await connect(url.href);
    ({ app, io, server } = createApp());
  }, 180000);
  afterAll(async () => {
    await io?.close();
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
    const found = (await b.get("/api/users/search?q=%40AUTH").expect(200)).body
      .items;
    expect(found.map((u) => u._id)).toEqual([author]);
    expect(found[0]).not.toHaveProperty("email");
    expect((await a.get("/api/users/profile/reader")).body.followingCount).toBe(
      1,
    );
    expect((await a.get("/api/users/profile/author")).body.followerCount).toBe(
      1,
    );
    expect(
      (await a.get("/api/users/" + author + "/connections/followers")).body
        .items[0]._id,
    ).toBe(reader);
    expect(
      (await b.get("/api/users/" + reader + "/connections/following")).body
        .items[0]._id,
    ).toBe(author);
    await request(app).get("/api/users/search?q=author").expect(401);
    const ticket = (await b.post("/api/users/socket-ticket").expect(200)).body
      .ticket;
    await request(app)
      .get("/api/users/search?q=author")
      .set("Cookie", "jwt=" + ticket)
      .expect(401);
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
    const broadcast = vi.spyOn(io, "to");
    await Promise.all(
      [1, 2, 3].map(() => b.post("/api/messages").send(body).expect(200)),
    );
    expect(await Message.countDocuments()).toBe(1);
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledWith(
      expect.arrayContaining(["user:" + author, "user:" + reader]),
    );
    broadcast.mockRestore();
    const msg = (await a.get("/api/messages/" + reader).expect(200)).body
      .items[0];
    expect(msg.sequence).toBe(1);
    await a.put("/api/messages/" + msg._id + "/read").expect(200);
    expect((await Message.findById(msg._id)).delivered.map(String)).toContain(
      author,
    );
    await a.put("/api/users/filter/block/" + reader).expect(200);
    expect((await b.get("/api/users/search?q=author")).body.items).toEqual([]);
    await b.get("/api/users/" + author + "/connections/followers").expect(403);
    await b.get("/api/posts/" + post._id).expect(404);
    await b.post("/api/messages").send(body).expect(403);
  }, 30000);
  test("story reactions update both sessions without changing the owner's heart", async () => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const sessions = [];
    async function open(username) {
      const agent = request.agent(server);
      await agent
        .post("/api/users/signup")
        .send({
          username,
          name: username,
          email: username + "@test.local",
          password: "test-secret",
        })
        .expect(200);
      const { body: auth } = await agent
        .post("/api/users/socket-ticket")
        .expect(200);
      const socket = client("http://127.0.0.1:" + server.address().port, {
        auth,
        transports: ["websocket"],
        reconnection: false,
      });
      sessions.push(socket);
      await once(socket, "connect");
      return { agent, socket };
    }
    try {
      const owner = await open("storyowner"),
        viewer = await open("storyviewer");
      const { body: post } = await owner.agent
        .post("/api/posts/create")
        .send({ text: "story test", story: true })
        .expect(201);
      const url = "/api/posts/" + post._id + "/like";
      const watch = () =>
        owner.socket.timeout(3000).emitWithAck("watchLikes", post._id);
      expect(await watch()).toMatchObject({ liked: false, likeCount: 0 });
      for (const liked of [true, false]) {
        const authorEvent = once(owner.socket, "likesChanged");
        const actorEvent = once(viewer.socket, "likesChanged");
        await viewer.agent[liked ? "put" : "delete"](url).expect(200);
        const [count] = await authorEvent;
        expect(count).toEqual({
          postId: post._id,
          likeCount: Number(liked),
          likeVersion: liked ? 1 : 2,
        });
        expect((await actorEvent)[0]).toEqual({ ...count, liked });
        expect(await watch()).toEqual({ ...count, liked: false });
      }
    } finally {
      sessions.forEach((s) => s.close());
    }
  }, 20000);
});
