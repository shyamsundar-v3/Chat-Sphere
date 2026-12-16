import mongoose from "mongoose";
export const route = (fn) => (req, res, next) =>
  Promise.resolve()
    .then(() => fn(req, res, next))
    .catch(next);
export function check(ok, status = 400, message = "Invalid input") {
  if (!ok) throw Object.assign(new Error(message), { safeStatus: status });
}
export function id(value) {
  check(typeof value === "string" && /^[a-f\d]{24}$/i.test(value));
  return value.toLowerCase();
}
export function str(value, max = 500, min = 1) {
  check(
    typeof value === "string" &&
      value.trim().length >= min &&
      value.length <= max,
  );
  return value.trim();
}
export const oid = (value) => new mongoose.Types.ObjectId(value);
export function limit(q) {
  const n = Number(q.limit ?? 20);
  check(Number.isInteger(n) && n > 0 && n <= 50);
  return n;
}
export function after(cursor, rank = false) {
  if (!cursor) return {};
  const [score, time, key] = str(cursor, 100).split("_");
  const createdAt = new Date(Number(time));
  check(Number.isFinite(+score) && Number.isFinite(+createdAt));
  const range = {
    $or: [
      { createdAt: { $lt: createdAt } },
      { createdAt, _id: { $lt: oid(id(key)) } },
    ],
  };
  return rank
    ? { $or: [{ score: { $lt: +score } }, { score: +score, ...range }] }
    : range;
}
export function page(rows, n) {
  const items = rows.slice(0, n),
    p = items.at(-1);
  return {
    items,
    nextCursor:
      rows.length > n
        ? [p.score || 0, +new Date(p.createdAt), p._id].join("_")
        : null,
  };
}
