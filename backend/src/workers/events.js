import { Kafka } from "kafkajs";
import { kafkaConfig } from "../infrastructure/kafka.js";
import {
  Event,
  Processed,
  Stats,
  Feed,
  Post,
  Message,
  Comment,
  Reaction,
  Report,
  Follow,
  User,
  tx,
  event,
} from "../infrastructure/database.js";
import { log, cache, invalidate } from "../infrastructure/redis.js";
import { fanout, live } from "../modules/feed.js";
import { notify } from "../modules/notifications.js";
import { room } from "../modules/messaging.js";
import { cleanup } from "../modules/media.js";
import { scheduled } from "../modules/posts.js";
import { excluded } from "../modules/privacy.js";
const failures = new Map();
async function deliver({ kind, data, _id }) {
  const endpoint = process.env[kind + "_URL"];
  if (!endpoint) return;
  const state = failures.get(kind) || { count: 0 };
  if (state.until > Date.now()) throw Error("Channel paused");
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": String(_id),
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error("Channel unavailable");
    failures.delete(kind);
  } catch (e) {
    if (++state.count >= 3) state.until = Date.now() + 30000;
    failures.set(kind, state);
    throw e;
  }
}
async function project({ kind, data }) {
  const { postId, actor, userId } = data;
  if (kind === "USER_FOLLOWED") {
    if (
      !(await Follow.exists({
        followerId: actor,
        followingId: userId,
        pending: false,
      }))
    )
      return;
    const cursor = Post.find({ postedBy: userId, fanout: true, ...live() })
      .select("createdAt")
      .lean()
      .cursor();
    await cursor.eachAsync(
      (batch) =>
        Feed.bulkWrite(
          batch.map((p) => ({
            updateOne: {
              filter: { userId: actor, postId: p._id },
              update: {
                $setOnInsert: { createdAt: p.createdAt, author: userId },
              },
              timestamps: false,
              upsert: true,
            },
          })),
        ),
      { batchSize: 200 },
    );
    await invalidate("feed:" + actor);
  }
  if (kind === "POST_DELETED") {
    await Promise.all(
      [Feed, Reaction, Comment, Report].map((m) => m.deleteMany({ postId })),
    );
    await invalidate("post:" + postId);
    await cache((r) => r.zRem("trending:posts", String(postId)));
  }
  if (!postId || kind === "POST_DELETED") return;
  const post = await Post.findById(postId);
  if (!post) return;
  if (kind === "POST_CREATED") {
    const words = (process.env.MODERATED_TERMS || "")
      .toLowerCase()
      .split(",")
      .filter(Boolean);
    if (words.some((term) => post.text?.toLowerCase().includes(term)))
      await Post.updateOne({ _id: postId }, { hidden: true });
    await fanout(post);
  }
  if (!(await User.findById(post.postedBy))?.privateAccount) {
    await cache(async (r) => {
      await r.zAdd("trending:posts", {
        score: post.score,
        value: String(postId),
      });
      for (const tag of post.tags) {
        const score = await Post.countDocuments({ tags: tag, ...live() });
        await r.zAdd("trending:hashtags", { score, value: tag });
      }
    });
  }
}
export async function consume(row, io) {
  const { kind, data, _id: eventId } = row;
  if (row.version !== 1) throw Error("Unknown version");
  if (await Processed.exists({ eventId })) return;
  if (["EMAIL", "PUSH"].includes(kind)) await deliver(row);
  else await project(row);
  const notices = await tx(async (session) => {
    await Processed.create([{ eventId }], { session });
    if (data.actor)
      await Stats.updateOne(
        { userId: data.actor },
        { $inc: { ["events." + kind]: 1 } },
        { session, upsert: true },
      );
    const results = await notify(session, row);
    for (const { notice, channels } of results)
      for (const channel of channels)
        await event(session, channel.toUpperCase(), notice.toObject());
    return results;
  });
  for (const { notice } of notices) {
    await invalidate("unread:" + notice.userId);
    io.to(room(notice.userId)).emit("notification", notice);
  }
  if (kind === "MESSAGE_SENT") {
    if (await cache((r) => r.get("emitted:" + data.messageId))) return;
    const message = await Message.findById(data.messageId);
    const denied = (await excluded(String(data.actor))).map(String);
    if (message)
      io.to(
        [
          data.actor,
          ...data.recipients.filter((x) => !denied.includes(String(x))),
        ].map(room),
      ).emit("newMessage", message);
  }
}
const topic = "chat.events.v1";
async function broker(io) {
  const kafka = new Kafka(kafkaConfig());
  const producer = kafka.producer(),
    consumer = kafka.consumer({ groupId: "chat-projections-v1" });
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = await admin.listTopics();
    const missing = [topic, topic + ".dead"].filter(
      (name) => !existing.includes(name),
    );
    if (missing.length)
      await admin.createTopics({
        topics: missing.map((topic) => ({ topic, numPartitions: 2 })),
      });
  } finally {
    await admin.disconnect();
  }
  await producer.connect();
  await consumer.connect();
  await consumer.subscribe({ topic, fromBeginning: true });
  await consumer.run({
    eachMessage: async ({ message }) => {
      let row;
      try {
        row = JSON.parse(message.value.toString());
        if (!row?._id || !row.kind || !row.data)
          throw Error("Invalid envelope");
      } catch {
        await producer.send({
          topic: topic + ".dead",
          messages: [{ value: message.value || Buffer.from("null") }],
        });
        return;
      }
      for (let i = 0; i < 5; i++) {
        try {
          await consume(row, io);
          return;
        } catch (e) {
          log.warn(
            { event: row._id, attempt: i, code: e.code },
            "Consumer retry",
          );
          await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** i));
        }
      }
      await producer.send({
        topic: topic + ".dead",
        messages: [{ value: message.value }],
      });
      await Event.updateOne({ _id: row._id }, { state: "dead" });
    },
  });
  log.info("Kafka producer and consumer connected");
  return (row) =>
    producer.send({
      topic,
      messages: [
        {
          key: String(row.data.postId || row.data.subject || row._id),
          value: JSON.stringify(row),
        },
      ],
    });
}
export async function drain(publish) {
  const lease = crypto.randomUUID();
  const row = await Event.findOneAndUpdate(
    { state: "ready", due: { $lte: new Date() } },
    {
      $set: { lease, due: new Date(Date.now() + 60000) },
      $inc: { attempts: 1 },
    },
    { sort: { due: 1 }, returnDocument: "after" },
  );
  if (!row) return false;
  const filter = { _id: row._id, lease, state: "ready" };
  try {
    await publish(row);
    await Event.updateOne(filter, { state: "done" });
  } catch (e) {
    log.warn({ event: row._id, code: e.code }, "Event retry");
    await Event.updateOne(filter, {
      state: row.attempts >= 8 ? "dead" : "ready",
      due: new Date(Date.now() + 1000 * 2 ** row.attempts),
    });
  }
  return true;
}
export async function workers(io) {
  const publish = process.env.KAFKA_BROKERS
    ? await broker(io)
    : (row) => consume(row, io);
  async function tick() {
    let busy = false;
    try {
      busy = await drain(publish);
    } catch (e) {
      log.warn(e.name);
    }
    setTimeout(tick, busy ? 5 : 500).unref();
  }
  tick();
  setInterval(
    () => Promise.all([scheduled(), cleanup()]).catch((e) => log.warn(e.name)),
    5000,
  ).unref();
}
