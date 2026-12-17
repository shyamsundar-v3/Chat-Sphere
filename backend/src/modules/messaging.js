import {
  Conversation,
  Message,
  User,
  tx,
  event,
} from "../infrastructure/database.js";
import { route, id, str, check, limit } from "../shared.js";
import { contact, excluded } from "./privacy.js";
import { cache } from "../infrastructure/redis.js";
import { requireUser } from "./auth.js";
export const pair = (a, b) => [String(a), String(b)].sort().join(":");
export const room = (uid) => "user:" + uid;
async function members(uid, others) {
  check(Array.isArray(others) && others.length >= 1 && others.length <= 30);
  const ids = [...new Set([uid, ...others.map(id)])];
  check(ids.length === others.length + 1);
  const [count] = await Promise.all([
    User.countDocuments({ _id: { $in: ids } }),
    contact(uid, others),
  ]);
  check(count === ids.length);
  return ids;
}
async function conversation(uid, value) {
  const row = await Conversation.findOne({ _id: id(value), participants: uid });
  check(row, 404, "Unknown conversation");
  await contact(uid, row.participants);
  return row;
}
export async function send(uid, body, io) {
  const text = str(body.message, 4000),
    clientId = str(body.clientId, 100);
  let filter, participants;
  if (body.conversationId) {
    const row = await conversation(uid, body.conversationId);
    participants = row.participants;
    filter = { _id: row._id };
  } else {
    participants = await members(uid, [id(body.recipientId)]);
    filter = { pairKey: pair(...participants) };
  }
  const save = () =>
    tx(async (session) => {
      const existing = await Message.findOne({ sender: uid, clientId }).session(
        session,
      );
      if (existing) {
        check(
          existing.text === text &&
            (await Conversation.exists({
              $and: [filter, { _id: existing.conversationId }],
            }).session(session)),
          409,
          "Message ID already used",
        );
        return { msg: existing, fresh: false };
      }
      const thread = await Conversation.findOneAndUpdate(
        filter,
        {
          $setOnInsert: { participants },
          $inc: { sequence: 1 },
          $set: { lastMessage: { text, sender: uid } },
        },
        { session, returnDocument: "after", upsert: !!filter.pairKey },
      );
      const [msg] = await Message.create(
        [
          {
            sender: uid,
            conversationId: thread._id,
            text,
            sequence: thread.sequence,
            clientId,
            directPair: thread.pairKey,
          },
        ],
        { session },
      );
      await event(session, "MESSAGE_SENT", {
        messageId: msg._id,
        subject: thread._id,
        actor: uid,
        recipients: participants.map(String).filter((x) => x !== uid),
      });
      return { msg, fresh: true };
    });
  let saved;
  try {
    saved = await save();
  } catch (e) {
    if (e.code !== 11000) throw e;
    saved = await save();
  }
  // Publish only after commit. The outbox can still deliver after a crash.
  if (saved.fresh && io) {
    io.to(participants.map(room)).emit("newMessage", saved.msg);
    void cache((r) => r.set("emitted:" + saved.msg._id, "1", { EX: 300 }));
  }
  return saved.msg;
}
export async function receipt(io, uid, key, state) {
  check(["delivered", "read"].includes(state));
  const msg = await Message.findById(id(key));
  check(msg, 404);
  const thread = await conversation(uid, String(msg.conversationId));
  check(String(msg.sender) !== uid);
  const updated = await Message.findByIdAndUpdate(
    key,
    { $addToSet: { delivered: uid, ...(state === "read" && { read: uid }) } },
    { returnDocument: "after" },
  );
  io.to(thread.participants.map(room)).emit("receipt", updated);
  return updated;
}
export function messaging(app, io) {
  app.use("/api/messages", requireUser);
  app.post(
    "/api/messages",
    route(async ({ uid, body }, res) => res.json(await send(uid, body, io))),
  );
  app.post(
    "/api/messages/groups",
    route(async ({ uid, body }, res) => {
      const participants = await members(uid, body.members);
      check(participants.length > 2);
      res.json(
        await Conversation.create({
          participants,
          title: str(body.title, 80),
          lastMessage: { text: "" },
        }),
      );
    }),
  );
  app.get(
    "/api/messages/conversations",
    route(async ({ uid }, res) => {
      const denied = await excluded(uid);
      const rows = await Conversation.find({
        participants: { $all: [uid], $nin: denied },
      })
        .sort({ updatedAt: -1 })
        .limit(100)
        .populate("participants", "username profilePic")
        .lean();
      res.json(
        rows
          .map((c) => ({
            ...c,
            participants: c.participants.filter((p) => String(p._id) !== uid),
          }))
          .filter((c) => c.participants.length),
      );
    }),
  );
  app.put(
    "/api/messages/:id/:state",
    route(async ({ uid, params }, res) =>
      res.json(await receipt(io, uid, params.id, params.state)),
    ),
  );
  app.get(
    "/api/messages/:other",
    route(async ({ uid, params, query }, res) => {
      const n = limit(query),
        before = Number(query.before || Number.MAX_SAFE_INTEGER);
      check(Number.isSafeInteger(before) && before > 0);
      const thread = query.group
        ? await conversation(uid, params.other)
        : await Conversation.findOne({ pairKey: pair(uid, id(params.other)) });
      if (!thread) return res.json({ items: [], nextCursor: null });
      await contact(uid, thread.participants);
      const rows = await Message.find({
        conversationId: thread._id,
        sequence: { $lt: before },
      })
        .sort({ sequence: -1 })
        .limit(n + 1);
      const items = rows.slice(0, n).reverse();
      res.json({
        items,
        nextCursor: rows.length > n ? items[0].sequence : null,
      });
    }),
  );
}
export async function typing(socket, uid, data) {
  if (data?.conversationId) {
    const thread = await conversation(uid, data.conversationId);
    socket
      .to(thread.participants.map(room).filter((r) => r !== room(uid)))
      .emit("typing", { uid, conversationId: thread._id });
  } else {
    const target = id(data?.recipientId);
    await contact(uid, [target]);
    socket.to(room(target)).emit("typing", { uid });
  }
}
