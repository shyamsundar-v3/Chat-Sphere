import { Follow, Filter, User } from "../infrastructure/database.js";
import { check } from "../shared.js";
export async function excluded(uid, mute = false) {
  if (!uid) return [];
  const filters = await Filter.find({
    $or: [
      { owner: uid, ...(!mute && { kind: "block" }) },
      { target: uid, kind: "block" },
    ],
  });
  return filters.map((f) => (String(f.owner) === uid ? f.target : f.owner));
}
export async function audience(uid, author) {
  if (uid === String(author)) return true;
  if ((await excluded(uid)).some((x) => String(x) === String(author)))
    return false;
  const user = await User.findById(author).select("privateAccount");
  return (
    !!user &&
    (!user.privateAccount ||
      !!(
        uid &&
        (await Follow.exists({
          followerId: uid,
          followingId: author,
          pending: false,
        }))
      ))
  );
}
export async function contact(uid, ids) {
  const denied = (await excluded(uid)).map(String);
  check(
    ids.every((x) => !denied.includes(String(x))),
    403,
    "Contact unavailable",
  );
}
