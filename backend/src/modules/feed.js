import {
  Post,
  Follow,
  Feed,
  Reaction,
  User,
} from "../infrastructure/database.js";
import { cache, invalidate } from "../infrastructure/redis.js";
import { oid, after, limit, page, route, check, str } from "../shared.js";
import { excluded, audience } from "./privacy.js";
import { requireUser } from "./auth.js";
export const recent = { createdAt: -1, _id: -1 };
export const rankings = {
  chronological: recent,
  engagement: { score: -1, ...recent },
};
export const live = () => ({
  hidden: { $ne: true },
  publishAt: null,
  $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
});
export async function visible(uid, key) {
  const post = await Post.findOne({ _id: key, ...live() })
    .select("-text -img -thumbnail")
    .lean();
  check(post && (await audience(uid, post.postedBy)), 404, "Post unavailable");
  return post;
}
export async function decorate(rows, uid, size = 3) {
  const ids = rows.map((p) => p._id);
  const likes = uid
    ? await Reaction.distinct("postId", { userId: uid, postId: { $in: ids } })
    : [];
  // A bounded indexed lookup per post keeps viral comment threads out of application memory.
  const groups = await Post.aggregate([
    { $match: { _id: { $in: ids.map((value) => oid(value)) } } },
    { $project: { _id: 1 } },
    {
      $lookup: {
        from: "comments",
        localField: "_id",
        foreignField: "postId",
        pipeline: [{ $sort: recent }, { $limit: size }],
        as: "preview",
      },
    },
  ]);
  const previews = new Map(groups.map((g) => [String(g._id), g.preview]));
  const authors = await User.find({
    _id: {
      $in: [
        ...rows.map((p) => p.postedBy),
        ...groups.flatMap((g) => g.preview.map((c) => c.userId)),
      ],
    },
  })
    .select("username profilePic name")
    .lean();
  const byId = new Map(authors.map((a) => [String(a._id), a]));
  return rows.map((p) => ({
    ...p,
    author: byId.get(String(p.postedBy)),
    liked: likes.some((x) => String(x) === String(p._id)),
    replies: (previews.get(String(p._id)) || []).map((c) => ({
      ...c,
      username: byId.get(String(c.userId))?.username,
      userProfilePic: byId.get(String(c.userId))?.profilePic,
    })),
  }));
}
export async function fanout(post) {
  const followers = await Follow.find({
    followingId: post.postedBy,
    pending: false,
  })
    .limit(1001)
    .lean();
  if (followers.length > 1000 || !followers.length) return;
  await Feed.bulkWrite(
    followers.map((f) => ({
      updateOne: {
        filter: { userId: f.followerId, postId: post._id },
        update: {
          $setOnInsert: { author: post.postedBy, createdAt: post.createdAt },
        },
        upsert: true,
        timestamps: false,
      },
    })),
  );
  // Reconcile follows committed while this batch was being materialized.
  const result = await Post.updateOne({ _id: post._id }, { fanout: true });
  if (!result.matchedCount) {
    await Feed.deleteMany({ postId: post._id });
    return;
  }
  const missed = await Follow.find({
    followingId: post.postedBy,
    pending: false,
    followerId: { $nin: followers.map((f) => f.followerId) },
  })
    .limit(1001)
    .lean();
  if (missed.length > 1000)
    await Post.updateOne({ _id: post._id }, { fanout: false });
  else if (missed.length)
    await Feed.bulkWrite(
      missed.map((f) => ({
        updateOne: {
          filter: { userId: f.followerId, postId: post._id },
          update: {
            $setOnInsert: { author: post.postedBy, createdAt: post.createdAt },
          },
          upsert: true,
          timestamps: false,
        },
      })),
    );
  await invalidate(
    ...[...followers, ...missed].map((f) => "feed:" + f.followerId),
  );
}
export class FeedService {
  constructor(repository, sort) {
    this.repository = repository;
    this.sort = sort;
  }
  async read(uid, q) {
    const n = limit(q),
      rank = !!this.sort.score,
      range = after(q.cursor, rank);
    const denied = await excluded(uid, true);
    const authors = await Follow.distinct("followingId", {
      followerId: uid,
      pending: false,
      followingId: { $nin: denied },
    });
    const base = { postedBy: { $in: authors }, $and: [live(), range] };
    const generate = async () => {
      if (rank)
        return this.repository
          .find(base)
          .sort(this.sort)
          .limit(n + 1)
          .lean();
      const pull = this.repository
        .find({ ...base, fanout: { $ne: true } })
        .sort(recent)
        .limit(n + 1)
        .lean();
      const match = { userId: uid, author: { $in: authors } };
      if (range.$or)
        match.$or = range.$or.map(({ _id, ...rest }) =>
          _id ? { ...rest, postId: _id } : rest,
        );
      const push = await Feed.aggregate([
        { $match: { ...match, userId: oid(uid) } },
        { $sort: { createdAt: -1, postId: -1 } },
        {
          $lookup: {
            from: "posts",
            localField: "postId",
            foreignField: "_id",
            as: "post",
          },
        },
        { $unwind: "$post" },
        { $replaceWith: "$post" },
        { $match: live() },
        { $limit: n + 1 },
      ]);
      const combined = [...push, ...(await pull)].sort(
        (a, b) =>
          b.createdAt - a.createdAt ||
          String(b._id).localeCompare(String(a._id)),
      );
      return [
        ...new Map(combined.map((p) => [String(p._id), p])).values(),
      ].slice(0, n + 1);
    };
    if (!rank && !q.cursor && n === 20) {
      const key = "feed:" + uid;
      const ids = await cache((r) => r.zRange(key, 0, 20));
      if (!ids?.length) {
        const rows = await generate();
        if (rows.length)
          await cache((r) =>
            r
              .multi()
              .del(key)
              .zAdd(
                key,
                rows.map((p, score) => ({ score, value: String(p._id) })),
              )
              .expire(key, 15)
              .exec(),
          );
        return page(rows, n);
      }
      const result = await this.repository
        .find({ ...base, _id: { $in: ids } })
        .sort(recent)
        .lean();
      if (result.length === ids.length) return page(result, n);
    }
    return page(await generate(), n);
  }
}
export function feeds(app) {
  app.get(
    "/api/posts/feed",
    requireUser,
    route(async ({ uid, query }, res) => {
      const key = query.rank || "chronological";
      check(Object.hasOwn(rankings, key));
      const result = await new FeedService(Post, rankings[key]).read(
        uid,
        query,
      );
      res.json({ ...result, items: await decorate(result.items, uid) });
    }),
  );
  app.get(
    "/api/posts/user/:username",
    route(async ({ params, uid, query }, res) => {
      const user = await User.findOne({ username: params.username });
      check(
        user && (await audience(uid, user._id)),
        403,
        "This profile is private",
      );
      const n = limit(query);
      const result = page(
        await Post.find({
          postedBy: user._id,
          $and: [live(), after(query.cursor)],
        })
          .sort(recent)
          .limit(n + 1)
          .lean(),
        n,
      );
      res.json({ ...result, items: await decorate(result.items, uid) });
    }),
  );
  app.get(
    "/api/discover",
    requireUser,
    route(async ({ uid, query: q }, res) => {
      const n = limit(q),
        denied = await excluded(uid, true);
      const filter = {
        postedBy: { $nin: denied },
        $and: [live(), after(q.cursor, true)],
      };
      if (q.search) {
        const term = str(q.search, 80);
        if (term.startsWith("#")) filter.tags = term.slice(1).toLowerCase();
        else filter.$text = { $search: term };
      }
      if (q.stories === "1") filter.expiresAt = { $gt: new Date() };
      const rows = await Post.aggregate([
        { $match: filter },
        { $sort: rankings.engagement },
        {
          $lookup: {
            from: "users",
            localField: "postedBy",
            foreignField: "_id",
            as: "author",
          },
        },
        { $match: { "author.privateAccount": { $ne: true } } },
        { $project: { author: 0 } },
        { $limit: n + 1 },
      ]);
      const result = page(rows, n);
      res.json({ ...result, items: await decorate(result.items, uid) });
    }),
  );
}
