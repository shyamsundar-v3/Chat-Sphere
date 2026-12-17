import {
  Post,
  Reaction,
  Comment,
  Report,
  Media,
  User,
  tx,
  event,
} from "../infrastructure/database.js";
import { route, str, check, id, limit, page, after } from "../shared.js";
import { requireUser } from "./auth.js";
import { visible, decorate, recent } from "./feed.js";
import { verify, claim } from "./media.js";
import { cached } from "../infrastructure/redis.js";
import { room } from "./messaging.js";
export const hashtags = (text) => [
  ...new Set(
    Array.from(text.toLowerCase().matchAll(/#([\p{L}\d_]+)/gu), (m) => m[1]),
  ),
];
export async function removePost(filter) {
  return tx(async (session) => {
    const post = await Post.findOneAndDelete(filter, { session });
    if (!post) return false;
    if (post.mediaId)
      await Media.updateOne(
        { publicId: post.mediaId },
        { state: "discard" },
        { session },
      );
    await event(session, "POST_DELETED", {
      postId: post._id,
      actor: post.postedBy,
    });
    return true;
  });
}
export async function scheduled() {
  await tx(async (session) => {
    const post = await Post.findOneAndUpdate(
      { publishAt: { $lte: new Date() } },
      { $set: { publishAt: null, createdAt: new Date() } },
      { session, overwriteImmutable: true },
    );
    if (post)
      await event(session, "POST_CREATED", {
        postId: post._id,
        actor: post.postedBy,
      });
  });
  await removePost({ expiresAt: { $lte: new Date() } });
}
export function posts(app, io) {
  app.post(
    "/api/posts/create",
    requireUser,
    route(async ({ uid, body }, res) => {
      const text = str(body.text ?? "", 500, 0),
        asset = await verify(uid, body.img);
      check(text || asset.img);
      const publishAt = body.publishAt
        ? new Date(str(body.publishAt, 40))
        : null;
      check(!publishAt || publishAt > new Date());
      const expiresAt =
        body.story === true
          ? new Date(+(publishAt || new Date()) + 86400000)
          : null;
      const post = await tx(async (session) => {
        await claim(session, asset);
        const [post] = await Post.create(
          [
            {
              text,
              postedBy: uid,
              tags: hashtags(text),
              ...asset,
              publishAt,
              expiresAt,
            },
          ],
          { session },
        );
        if (!publishAt)
          await event(session, "POST_CREATED", {
            postId: post._id,
            actor: uid,
          });
        return post;
      });
      res.status(201).json({ ...post.toObject(), liked: false, replies: [] });
    }),
  );
  app.get(
    "/api/posts/:id",
    route(async ({ uid, params }, res) => {
      const post = await visible(uid, id(params.id));
      const content = await cached("post:" + post._id, () =>
        Post.findById(post._id).select("text img thumbnail -_id").lean(),
      );
      check(content, 404);
      res.json((await decorate([{ ...post, ...content }], uid, 20))[0]);
    }),
  );
  app.delete(
    "/api/posts/:id",
    requireUser,
    route(async ({ uid, params }, res) => {
      check(
        await removePost({ _id: id(params.id), postedBy: uid }),
        404,
        "Post unavailable",
      );
      res.json({ message: "Post deleted" });
    }),
  );
  const like = route(async ({ uid, params, method }, res) => {
    const postId = id(params.postId),
      wanted = method === "PUT",
      key = { postId, userId: uid };
    const post = await visible(uid, postId);
    const change = () =>
      tx(async (session) => {
        const changed = wanted
          ? (
              await Reaction.updateOne(
                key,
                { $setOnInsert: key },
                { upsert: true, session },
              )
            ).upsertedCount
          : (await Reaction.deleteOne(key, { session })).deletedCount;
        if (!changed) {
          const current = await Post.findById(postId).session(session);
          check(current, 404);
          return { row: current, changed: false };
        }
        const delta = wanted ? 1 : -1;
        const row = await Post.findByIdAndUpdate(
          postId,
          { $inc: { likeCount: delta, likeVersion: 1, score: delta } },
          { session, returnDocument: "after" },
        );
        check(row, 404);
        await event(session, wanted ? "POST_LIKED" : "POST_UNLIKED", {
          actor: uid,
          userId: post.postedBy,
          subject: postId,
          postId,
        });
        return { row, changed: true };
      });
    let result;
    try {
      result = await change();
    } catch (e) {
      if (e.code !== 11000) throw e;
      result = await change();
    }
    const { likeCount, likeVersion } = result.row;
    const counts = { postId, likeCount, likeVersion };
    if (result.changed) {
      // Never change another viewer's heart or expose the actor's identity.
      io.to("likes:" + postId).except(room(uid)).emit("likesChanged", counts);
      io.to(room(uid)).emit("likesChanged", { ...counts, liked: wanted });
    }
    res.json({ liked: wanted, likeCount, likeVersion });
  });
  app
    .route("/api/posts/:postId/like")
    .put(requireUser, like)
    .delete(requireUser, like);
  app.put(
    "/api/posts/reply/:id",
    requireUser,
    route(async ({ uid, params, body }, res) => {
      const postId = id(params.id),
        text = str(body.text),
        parentId = body.parentId ? id(body.parentId) : null;
      const post = await visible(uid, postId);
      if (parentId) check(await Comment.exists({ _id: parentId, postId }));
      const comment = await tx(async (session) => {
        const [c] = await Comment.create(
          [{ postId, userId: uid, parentId, text }],
          { session },
        );
        check(
          (
            await Post.updateOne(
              { _id: postId },
              { $inc: { commentCount: 1, score: 2 } },
              { session },
            )
          ).matchedCount,
          404,
        );
        await event(session, "COMMENT_CREATED", {
          actor: uid,
          userId: post.postedBy,
          subject: postId,
          postId,
        });
        return c;
      });
      const author = await User.findById(uid);
      res.json({
        ...comment.toObject(),
        username: author.username,
        userProfilePic: author.profilePic,
      });
    }),
  );
  app.get(
    "/api/posts/:id/comments",
    route(async ({ uid, params, query }, res) => {
      const postId = id(params.id),
        n = limit(query);
      await visible(uid, postId);
      const result = page(
        await Comment.find({
          postId,
          ...(query.parent && { parentId: id(query.parent) }),
          ...after(query.cursor),
        })
          .sort(recent)
          .limit(n + 1)
          .populate("userId", "username profilePic", "users")
          .lean(),
        n,
      );
      res.json({
        ...result,
        items: result.items.map((c) => ({
          ...c,
          userId: c.userId?._id,
          username: c.userId?.username,
          userProfilePic: c.userId?.profilePic,
        })),
      });
    }),
  );
  app.post(
    "/api/posts/:id/report",
    requireUser,
    route(async ({ uid, params, body }, res) => {
      const postId = id(params.id);
      await visible(uid, postId);
      await Report.updateOne(
        { postId, userId: uid },
        { reason: str(body.reason, 200) },
        { upsert: true },
      );
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/moderation",
    requireUser,
    route(async ({ uid }, res) => {
      check(uid === process.env.MODERATOR_ID, 403);
      res.json(await Report.find().sort(recent).limit(50));
    }),
  );
  app.put(
    "/api/moderation/:id",
    requireUser,
    route(async ({ uid, body, params }, res) => {
      check(uid === process.env.MODERATOR_ID, 403);
      check(typeof body.hidden === "boolean");
      await Post.updateOne({ _id: id(params.id) }, { hidden: body.hidden });
      res.json({ ok: true });
    }),
  );
}
