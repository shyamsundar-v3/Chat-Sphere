import "dotenv/config";
import mongoose from "mongoose";
import {
  connect,
  User,
  Post,
  Follow,
  Reaction,
  Comment,
  Conversation,
  Message,
  tx,
} from "./infrastructure/database.js";
import { pair } from "./modules/messaging.js";
if (!process.argv.includes("--apply"))
  throw Error("Back up and stop V1, then run npm run migrate -- --apply");
await connect(process.env.MONGO_URI);
try {
  for await (const user of User.collection.find({
    $or: [{ following: { $exists: true } }, { followers: { $exists: true } }],
  })) {
    for (const [field, ids] of Object.entries({
      following: user.following,
      followers: user.followers,
    })) {
      for (const value of ids || []) {
        const key =
          field === "following"
            ? { followerId: user._id, followingId: value }
            : { followingId: user._id, followerId: value };
        await Follow.updateOne(
          key,
          { $setOnInsert: { pending: false } },
          { upsert: true },
        );
      }
    }
    await User.collection.updateOne(
      { _id: user._id },
      { $unset: { following: "", followers: "" } },
    );
  }
  for await (const post of Post.collection.find({
    $or: [{ likes: { $exists: true } }, { replies: { $exists: true } }],
  })) {
    const postId = post._id;
    for (const userId of post.likes || [])
      await Reaction.updateOne(
        { userId, postId },
        { $setOnInsert: { userId, postId } },
        { upsert: true },
      );
    for (const [i, c] of (post.replies || []).entries()) {
      const key = c._id
        ? { _id: c._id }
        : {
            postId,
            userId: c.userId,
            text: c.text,
            createdAt: new Date(+post.createdAt + i),
          };
      await Comment.updateOne(
        key,
        {
          $setOnInsert: {
            postId,
            userId: c.userId,
            text: c.text,
            createdAt: key.createdAt || c._id.getTimestamp(),
          },
        },
        { upsert: true, timestamps: false },
      );
    }
    const likeCount = await Reaction.countDocuments({ postId }),
      commentCount = await Comment.countDocuments({ postId });
    await Post.collection.updateOne(
      { _id: postId },
      {
        $unset: { likes: "", replies: "" },
        $set: {
          likeCount,
          commentCount,
          score: likeCount + 2 * commentCount,
          tags: Array.from(
            post.text?.toLowerCase().matchAll(/#([\p{L}\d_]+)/gu) || [],
            (m) => m[1],
          ),
        },
      },
    );
  }
  for await (const c of Conversation.find({
    pairKey: { $exists: false },
    participants: { $size: 2 },
  }).cursor()) {
    const pairKey = pair(...c.participants);
    await tx(async (session) => {
      const existing = await Conversation.findOne({ pairKey }).session(session);
      const target = existing || c;
      const messages = await Message.find({
        conversationId: { $in: [target._id, c._id] },
      })
        .sort({ createdAt: 1, _id: 1 })
        .session(session);
      await Message.updateMany(
        { conversationId: target._id },
        { $unset: { sequence: "" } },
        { session },
      );
      for (const [i, m] of messages.entries())
        await Message.updateOne(
          { _id: m._id },
          {
            conversationId: target._id,
            directPair: pairKey,
            sequence: i + 1,
            clientId: "legacy-" + m._id,
          },
          { session },
        );
      const last = messages.at(-1);
      await Conversation.updateOne(
        { _id: target._id },
        {
          pairKey,
          sequence: messages.length,
          lastMessage: { text: last?.text || "", sender: last?.sender },
        },
        { session },
      );
      if (existing) await Conversation.deleteOne({ _id: c._id }, { session });
    });
  }
} finally {
  await mongoose.disconnect();
}
