import cookieParser from "cookie-parser";
import { identity, socketIdentity } from "../modules/auth.js";
import { room, send, receipt, typing } from "../modules/messaging.js";
import { Conversation, Message, Post } from "./database.js";
import { visible } from "../modules/feed.js";
import { id, check, oid } from "../shared.js";
import { excluded } from "../modules/privacy.js";
import { cache, redis } from "./redis.js";
export function sockets(io, allowed) {
  io.use((socket, next) => {
    if (!allowed(socket.handshake.headers.origin))
      return next(new Error("Origin denied"));
    cookieParser()(socket.request, {}, () => {
      const ticket = socket.handshake.auth?.ticket;
      const user =
        ticket !== undefined
          ? socketIdentity(ticket)
          : identity(socket.request.cookies.jwt);
      if (!user) return next(new Error("Unauthorized"));
      socket.data.user = user;
      next();
    });
  });
  io.on("connection", (socket) => {
    const { sub: uid, exp } = socket.data.user;
    socket.join(room(uid));
    const expiry = setTimeout(
      () => socket.disconnect(true),
      Math.max(0, exp * 1000 - Date.now()),
    );
    const key = "presence:" + uid;
    async function update() {
      const now = Date.now();
      await cache((r) =>
        r
          .multi()
          .zRemRangeByScore(key, 0, now)
          .zAdd(key, { score: now + 35000, value: socket.id })
          .expire(key, 40)
          .exec(),
      );
      const denied = (await excluded(uid)).map(String);
      const users = (
        await Conversation.distinct("participants", { participants: uid })
      )
        .map(String)
        .filter((x) => x !== uid && !denied.includes(x))
        .slice(0, 200);
      const online = await Promise.all(
        users.map(async (x) =>
          (
            redis?.isReady
              ? await cache((r) => r.zCount("presence:" + x, now, "+inf"))
              : (await io.in(room(x)).allSockets()).size
          )
            ? x
            : null,
        ),
      );
      if (socket.connected)
        socket.emit("getOnlineUsers", online.filter(Boolean));
    }
    const refresh = () => update().catch(() => {});
    refresh();
    const timer = setInterval(refresh, 12000);
    socket.on("disconnect", () => {
      clearInterval(timer);
      clearTimeout(expiry);
      cache((r) => r.zRem(key, socket.id));
    });
    let windowStart = 0,
      count = 0;
    function on(name, handler) {
      socket.on(name, async (data, ack) => {
        if (Date.now() - windowStart > 10000) {
          windowStart = Date.now();
          count = 0;
        }
        const respond = typeof ack === "function" ? ack : () => {};
        if (++count > 100) return respond({ error: "Slow down" });
        try {
          respond(await handler(data));
        } catch (e) {
          respond({ error: e.safeStatus ? e.message : "Request failed" });
        }
      });
    }
    const watching = new Map();
    socket.on("unwatchLikes", (postId) => {
      if (watching.delete(postId)) socket.leave("likes:" + postId);
    });
    on("watchLikes", async (value) => {
      const postId = id(value);
      check(watching.size < 100 || watching.has(postId));
      const token = Symbol();
      watching.set(postId, token);
      try {
        await visible(uid, postId);
        if (watching.get(postId) !== token || !socket.connected) return;
        await socket.join("likes:" + postId);
        // Read after joining to close the gap between feed load and subscribe.
        const [post] = await Post.aggregate([
          { $match: { _id: oid(postId) } },
          {
            $lookup: {
              from: "reactions",
              localField: "_id",
              foreignField: "postId",
              pipeline: [{ $match: { userId: oid(uid) } }, { $limit: 1 }],
              as: "mine",
            },
          },
          { $project: { likeCount: 1, likeVersion: 1, mine: 1 } },
        ]);
        check(post, 404);
        return {
          postId,
          likeCount: post.likeCount,
          likeVersion: post.likeVersion ?? 0,
          liked: post.mine.length > 0,
        };
      } catch (error) {
        if (watching.get(postId) === token) {
          watching.delete(postId);
          socket.leave("likes:" + postId);
        }
        throw error;
      }
    });
    on("sendMessage", (body) => send(uid, body, io));
    on("receipt", (data) => receipt(io, uid, data.id, data.state));
    on("typing", (data) => typing(socket, uid, data));
    on("sync", async () => {
      const threads = await Conversation.distinct("_id", {
        participants: { $all: [uid], $nin: await excluded(uid) },
      });
      return Message.find({
        conversationId: { $in: threads },
        sender: { $ne: uid },
        delivered: { $ne: uid },
      })
        .sort({ createdAt: 1 })
        .limit(50);
    });
  });
}
