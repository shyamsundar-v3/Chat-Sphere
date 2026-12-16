import { Notice, User, Filter } from "../infrastructure/database.js";
import { cached, invalidate } from "../infrastructure/redis.js";
import { route, id, after, page, limit } from "../shared.js";
import { requireUser } from "./auth.js";
import { recent } from "./feed.js";
export const kinds = [
  "MESSAGE_SENT",
  "POST_LIKED",
  "COMMENT_CREATED",
  "USER_FOLLOWED",
  "FOLLOW_REQUEST",
];
export async function notify(session, { kind, data }) {
  if (!kinds.includes(kind)) return [];
  const results = [];
  for (const userId of data.recipients || [data.userId]) {
    const { actor, subject } = data;
    if (String(userId) === String(actor)) continue;
    const user = await User.findById(userId).session(session);
    if (!user || user.preferences?.[kind] === false) continue;
    if (
      await Filter.exists({
        $or: [
          { owner: userId, target: actor },
          { owner: actor, target: userId, kind: "block" },
        ],
      }).session(session)
    )
      continue;
    const notice = await Notice.findOneAndUpdate(
      { userId, subject, kind, read: false },
      { $set: { actor }, $inc: { count: 1 } },
      { returnDocument: "after", upsert: true, session },
    );
    results.push({
      notice,
      channels: ["email", "push"].filter((k) => user.preferences?.[k] === true),
    });
  }
  return results;
}
export function notifications(app) {
  app.use("/api/notifications", requireUser);
  app.get(
    "/api/notifications",
    route(async ({ uid, query }, res) => {
      const n = limit(query);
      const rows = await Notice.find({ userId: uid, ...after(query.cursor) })
        .populate("actor", "username", "users")
        .sort(recent)
        .limit(n + 1);
      const unread = await cached(
        "unread:" + uid,
        () => Notice.countDocuments({ userId: uid, read: false }),
        10,
      );
      res.json({
        ...page(rows, n),
        unread,
        channels: ["email", "push"].filter(
          (k) => process.env[k.toUpperCase() + "_URL"],
        ),
        preferences: (await User.findById(uid)).preferences || {},
      });
    }),
  );
  app.put(
    "/api/notifications/preferences",
    route(async ({ uid, body }, res) => {
      const preferences = {};
      for (const k of [...kinds, "email", "push"])
        if (typeof body[k] === "boolean") preferences[k] = body[k];
      await User.updateOne({ _id: uid }, { preferences });
      res.json(preferences);
    }),
  );
  app.put(
    "/api/notifications/:id/read",
    route(async ({ uid, params }, res) => {
      await Notice.updateMany(
        { userId: uid, ...(params.id !== "all" && { _id: id(params.id) }) },
        { read: true },
      );
      await invalidate("unread:" + uid);
      res.json({ ok: true });
    }),
  );
}
