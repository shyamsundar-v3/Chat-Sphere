import {
  User,
  Follow,
  Filter,
  Stats,
  Media,
  event,
  tx,
} from "../infrastructure/database.js";
import { route, check, str, id, limit } from "../shared.js";
import { requireUser, fields, password, account } from "./auth.js";
import { audience, contact, excluded } from "./privacy.js";
import { cached, invalidate } from "../infrastructure/redis.js";
import { verify, claim } from "./media.js";
const publicFields = "name username bio profilePic privateAccount";
export function peoplePattern(term) {
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A bounded, single missing character in a handle, e.g. sham → Shyam.
  if (!/^[a-z0-9_]{3,40}$/i.test(term)) return new RegExp(literal, "i");
  const variants = Array.from(
    { length: term.length - 1 },
    (_, i) => term.slice(0, i + 1) + "[a-z0-9_.-]" + term.slice(i + 1),
  );
  return new RegExp(literal + "|^(?:" + variants.join("|") + ")$", "i");
}
export function users(app) {
  app.get(
    "/api/users/search",
    requireUser,
    route(async ({ uid, query }, res) => {
      const q = str(query.q, 80).replace(/^@/, "");
      check(q.length > 0);
      const match = peoplePattern(q);
      const size = limit(query);
      const rows = await User.find({
        _id: {
          $nin: await excluded(uid),
          ...(query.cursor && { $lt: id(query.cursor) }),
        },
        $or: [{ username: match }, { name: match }],
      })
        .select(publicFields)
        .sort({ _id: -1 })
        .limit(size + 1)
        .lean();
      res.json({
        items: rows.slice(0, size),
        next: rows.length > size ? rows[size - 1]._id : null,
      });
    }),
  );
  app.get(
    "/api/users/:id/connections/:kind",
    requireUser,
    route(async ({ uid, params, query }, res) => {
      const owner = id(params.id);
      check(["followers", "following"].includes(params.kind));
      check(
        await audience(uid, owner),
        403,
        "Follow this private account to see connections",
      );
      const [key, peer] =
        params.kind === "followers"
          ? ["followingId", "followerId"]
          : ["followerId", "followingId"];
      const size = limit(query);
      const rows = await Follow.find({
        [key]: owner,
        pending: false,
        [peer]: { $nin: await excluded(uid) },
        ...(query.cursor && { _id: { $lt: id(query.cursor) } }),
      })
        .sort({ _id: -1 })
        .limit(size + 1)
        .populate(peer, publicFields, "users")
        .lean();
      res.json({
        items: rows
          .slice(0, size)
          .map((row) => row[peer])
          .filter(Boolean),
        next: rows.length > size ? rows[size - 1]._id : null,
      });
    }),
  );
  app.get(
    "/api/users/profile/:query",
    route(async ({ params, uid }, res) => {
      const value = str(params.query, 80);
      const user = await cached("profile:" + value, () =>
        User.findOne(
          /^[a-f\d]{24}$/i.test(value) ? { _id: value } : { username: value },
        )
          .select(publicFields)
          .lean(),
      );
      check(user, 404, "User not found");
      if (uid) await contact(uid, [user._id]);
      const relation =
        uid &&
        (await Follow.findOne({ followerId: uid, followingId: user._id }));
      res.json({
        ...user,
        following: !!relation,
        pending: relation?.pending,
        followingCount: await Follow.countDocuments({
          followerId: user._id,
          pending: false,
        }),
        followerCount: await Follow.countDocuments({
          followingId: user._id,
          pending: false,
        }),
      });
    }),
  );
  app.put(
    "/api/users/update/:id",
    requireUser,
    route(async ({ uid, params, body }, res) => {
      check(uid === id(params.id), 403);
      const update = fields(body);
      update.bio = str(body.bio ?? "", 500, 0);
      if (typeof body.privateAccount === "boolean")
        update.privateAccount = body.privateAccount;
      if (body.password) update.password = await password(body.password);
      const asset = await verify(uid, body.profilePic, true);
      if (asset.img)
        Object.assign(update, {
          profilePic: asset.img,
          avatarId: asset.mediaId,
        });
      const old = await tx(async (session) => {
        await claim(session, asset);
        const previous = await User.findByIdAndUpdate(uid, update, { session });
        if (asset.img && previous.avatarId)
          await Media.updateOne(
            { publicId: previous.avatarId },
            { state: "discard" },
            { session },
          );
        return previous;
      });
      await invalidate(
        "profile:" + uid,
        "profile:" + old.username,
        "profile:" + update.username,
      );
      res.json(account(await User.findById(uid)));
    }),
  );
  app.get(
    "/api/users/requests",
    requireUser,
    route(async ({ uid }, res) =>
      res.json(
        await Follow.find({ followingId: uid, pending: true })
          .limit(50)
          .populate("followerId", publicFields, "users"),
      ),
    ),
  );
  app.all(
    ["/api/users/follow/:id", "/api/users/requests/:id"],
    requireUser,
    route(async (req, res) => {
      const { uid, method } = req,
        other = id(req.params.id),
        approve = req.path.includes("/requests/");
      check(other !== uid && ["PUT", "DELETE"].includes(method));
      const followerId = approve ? other : uid,
        followingId = approve ? uid : other;
      const pair = { followerId, followingId };
      const target = await User.findById(followingId);
      check(target, 404);
      await contact(uid, [other]);
      const relation = await tx(async (session) => {
        if (method === "DELETE") {
          await Follow.deleteOne(
            { ...pair, ...(approve && { pending: true }) },
            { session },
          );
          return null;
        }
        let row = await Follow.findOne(pair).session(session);
        if (approve) {
          check(row, 404);
          if (!row.pending) return row;
          row.pending = false;
          await row.save({ session });
        } else {
          if (row) return row;
          [row] = await Follow.create(
            [{ ...pair, pending: !!target.privateAccount }],
            { session },
          );
        }
        await event(session, row.pending ? "FOLLOW_REQUEST" : "USER_FOLLOWED", {
          actor: followerId,
          userId: followingId,
          subject: followerId,
        });
        return row;
      });
      await invalidate("feed:" + followerId);
      res.json({
        following: !!relation,
        pending: !!relation?.pending,
        followerCount: await Follow.countDocuments({
          followingId,
          pending: false,
        }),
      });
    }),
  );
  app.all(
    "/api/users/filter/:kind/:id",
    requireUser,
    route(async ({ uid, params, method }, res) => {
      const target = id(params.id),
        kind = params.kind;
      check(
        target !== uid &&
          ["block", "mute"].includes(kind) &&
          ["PUT", "DELETE"].includes(method),
      );
      const key = { owner: uid, target, kind };
      await tx(async (session) => {
        if (method === "DELETE") return Filter.deleteOne(key, { session });
        await Filter.updateOne(key, { $set: key }, { session, upsert: true });
        if (kind === "block")
          await Follow.deleteMany(
            {
              $or: [
                { followerId: uid, followingId: target },
                { followerId: target, followingId: uid },
              ],
            },
            { session },
          );
      });
      await invalidate("feed:" + uid, "feed:" + target);
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/users/filters",
    requireUser,
    route(async ({ uid }, res) =>
      res.json(
        await Filter.find({ owner: uid })
          .populate("target", "username", "users")
          .limit(100),
      ),
    ),
  );
  app.get(
    "/api/users/recommendations",
    requireUser,
    route(async ({ uid }, res) => {
      const friends = await Follow.distinct("followingId", { followerId: uid });
      const skip = [uid, ...friends, ...(await excluded(uid, true))];
      const mutual = await Follow.distinct("followingId", {
        followerId: { $in: friends },
        pending: false,
        followingId: { $nin: skip },
      });
      res.json(
        await User.find({
          _id: mutual.length ? { $in: mutual } : { $nin: skip },
        })
          .select(publicFields)
          .limit(10),
      );
    }),
  );
  app.get(
    "/api/users/analytics",
    requireUser,
    route(async ({ uid }, res) =>
      res.json((await Stats.findOne({ userId: uid }))?.events || {}),
    ),
  );
}
