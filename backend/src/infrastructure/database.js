import mongoose from "mongoose";
const { ObjectId: Id, Mixed } = mongoose.Schema.Types;
const required = () => ({ type: Id, required: true });
function model(name, fields, ...indexes) {
  const schema = new mongoose.Schema(fields, {
    timestamps: true,
    collection: name,
  });
  for (const index of indexes)
    Array.isArray(index) ? schema.index(...index) : schema.index(index);
  return mongoose.model(name, schema);
}
const unique = (keys) => [keys, { unique: true }];
const recent = { createdAt: -1, _id: -1 };
const zero = { type: Number, default: 0 };
export const User = model("users", {
  name: { type: String, required: true },
  username: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true, select: false },
  profilePic: String,
  avatarId: String,
  bio: String,
  privateAccount: Boolean,
  preferences: Mixed,
});
export const Follow = model(
  "follows",
  { followerId: required(), followingId: required(), pending: Boolean },
  unique({ followerId: 1, followingId: 1 }),
  { followingId: 1, pending: 1 },
);
export const Filter = model(
  "filters",
  { owner: Id, target: Id, kind: String },
  unique({ owner: 1, target: 1, kind: 1 }),
  { target: 1, kind: 1 },
);
export const Post = model(
  "posts",
  {
    postedBy: required(),
    text: { type: String, maxLength: 500 },
    img: String,
    thumbnail: String,
    mediaId: String,
    video: Boolean,
    tags: [String],
    likeCount: zero,
    likeVersion: zero,
    commentCount: zero,
    score: zero,
    hidden: Boolean,
    publishAt: Date,
    expiresAt: Date,
    fanout: Boolean,
  },
  { postedBy: 1, ...recent },
  { postedBy: 1, score: -1, ...recent },
  { text: "text" },
  { tags: 1, ...recent },
  { score: -1, ...recent },
  { publishAt: 1 },
  { expiresAt: 1 },
);
export const Reaction = model(
  "reactions",
  { postId: required(), userId: required() },
  unique({ postId: 1, userId: 1 }),
);
export const Comment = model(
  "comments",
  { postId: required(), userId: required(), parentId: Id, text: String },
  { postId: 1, ...recent },
  { postId: 1, parentId: 1, ...recent },
);
export const Feed = model(
  "feed_entries",
  { userId: required(), postId: required(), author: Id },
  unique({ userId: 1, postId: 1 }),
  { userId: 1, ...recent },
  { userId: 1, createdAt: -1, postId: -1 },
  { postId: 1 },
);
export const Conversation = model(
  "conversations",
  {
    participants: [{ type: Id, ref: "users" }],
    pairKey: String,
    title: String,
    sequence: zero,
    lastMessage: { text: String, sender: Id },
  },
  [{ pairKey: 1 }, { unique: true, sparse: true }],
  { participants: 1, updatedAt: -1 },
);
export const Message = model(
  "messages",
  {
    conversationId: required(),
    sender: required(),
    text: String,
    directPair: String,
    clientId: String,
    sequence: Number,
    delivered: [Id],
    read: [Id],
  },
  { conversationId: 1, ...recent },
  [
    { sender: 1, clientId: 1 },
    {
      unique: true,
      partialFilterExpression: { clientId: { $type: "string" } },
    },
  ],
  [
    { conversationId: 1, sequence: -1 },
    {
      unique: true,
      partialFilterExpression: { sequence: { $type: "number" } },
    },
  ],
);
export const Notice = model(
  "notifications",
  {
    userId: required(),
    actor: Id,
    kind: String,
    subject: Id,
    count: zero,
    read: Boolean,
  },
  { userId: 1, ...recent },
  [
    { userId: 1, kind: 1, subject: 1 },
    { unique: true, partialFilterExpression: { read: false } },
  ],
);
export const Event = model(
  "outbox_events",
  {
    kind: String,
    data: Mixed,
    version: { type: Number, default: 1 },
    attempts: zero,
    state: { type: String, default: "ready" },
    due: { type: Date, default: Date.now },
    lease: String,
  },
  { state: 1, due: 1 },
);
export const Processed = model("processed_events", {
  eventId: { type: Id, unique: true },
});
export const Report = model(
  "reports",
  { postId: Id, userId: Id, reason: String },
  unique({ postId: 1, userId: 1 }),
);
export const Media = model(
  "media",
  {
    owner: Id,
    publicId: { type: String, unique: true },
    video: Boolean,
    state: String,
  },
  { state: 1, createdAt: 1 },
);
export const Session = model(
  "sessions",
  { user: Id, hash: { type: String, unique: true }, expires: Date },
  [{ expires: 1 }, { expireAfterSeconds: 0 }],
);
export const Stats = model("analytics", {
  userId: { type: Id, unique: true },
  events: Mixed,
});
export const tx = (fn) => mongoose.connection.transaction(fn);
export const event = (session, kind, data) =>
  Event.create([{ kind, data }], { session });
export async function connect(uri, dbName) {
  await mongoose.connect(uri, dbName ? {dbName} : {});
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== "isdbgrid") {
    await mongoose.disconnect();
    throw Error(
      "Chat-Sphere requires MongoDB transactions. Use a replica set or a sharded cluster.",
    );
  }
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}
export async function assertMigrated() {
  const legacy = await Promise.all([
    User.collection.findOne(
      {
        $or: [
          { followers: { $exists: true } },
          { following: { $exists: true } },
        ],
      },
      { projection: { _id: 1 } },
    ),
    Post.collection.findOne(
      { $or: [{ likes: { $exists: true } }, { replies: { $exists: true } }] },
      { projection: { _id: 1 } },
    ),
    Conversation.exists({
      pairKey: { $exists: false },
      participants: { $size: 2 },
    }),
  ]);
  if (legacy.some(Boolean)) {
    await mongoose.disconnect();
    throw Error(
      "V1 records detected. Back up the database and follow the migration instructions in README.md.",
    );
  }
}
