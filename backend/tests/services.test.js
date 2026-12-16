import { afterEach, expect, test, vi } from "vitest";
import { oid } from "../src/shared.js";
import {
  Feed,
  Filter,
  Follow,
  Event,
  Post,
  Media,
} from "../src/infrastructure/database.js";
import { fanout, FeedService, rankings } from "../src/modules/feed.js";
import { verify } from "../src/modules/media.js";
import { v2 as cloud } from "cloudinary";
import { consume, drain } from "../src/workers/events.js";
import { log } from "../src/infrastructure/redis.js";
afterEach(() => vi.restoreAllMocks());
function query(rows) {
  return {
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(rows),
  };
}
test("hybrid merge orders by time, removes duplicates and returns a cursor", async () => {
  const older = { _id: oid(), createdAt: new Date(1) };
  const newer = { _id: oid(), createdAt: new Date(2) };
  const newest = { _id: oid(), createdAt: new Date(3) };
  vi.spyOn(Filter, "find").mockResolvedValue([]);
  vi.spyOn(Follow, "distinct").mockResolvedValue([oid()]);
  vi.spyOn(Feed, "aggregate").mockResolvedValue([newer, older]);
  const repository = { find: vi.fn(() => query([newest, newer])) };
  const result = await new FeedService(repository, rankings.chronological).read(
    String(oid()),
    { limit: 2 },
  );
  expect(result.items).toEqual([newest, newer]);
  expect(result.nextCursor).toContain(String(newer._id));
  expect(repository.find.mock.calls[0][0].fanout).toEqual({ $ne: true });
});
test("high follower counts skip write fanout", async () => {
  vi.spyOn(Follow, "find").mockReturnValue(query(Array(1001).fill({})));
  const bulk = vi.spyOn(Feed, "bulkWrite").mockResolvedValue({});
  await fanout({ _id: oid(), postedBy: oid() });
  expect(bulk).not.toHaveBeenCalled();
});
test("a failed projection leaves the post eligible for on-demand reads", async () => {
  vi.spyOn(Follow, "find").mockReturnValue(query([{ followerId: oid() }]));
  vi.spyOn(Feed, "bulkWrite").mockRejectedValue(Error("unavailable"));
  const mark = vi.spyOn(Post, "updateOne").mockResolvedValue({});
  await expect(fanout({ _id: oid(), postedBy: oid() })).rejects.toThrow(
    "unavailable",
  );
  expect(mark).not.toHaveBeenCalled();
});
test("outbox backs off and dead-letters failed publishes, with lease fencing", async () => {
  const key = oid();
  vi.spyOn(log, "warn").mockImplementation(() => {});
  vi.spyOn(Event, "findOneAndUpdate")
    .mockResolvedValueOnce({ _id: key, attempts: 1 })
    .mockResolvedValueOnce({ _id: key, attempts: 8 });
  const update = vi.spyOn(Event, "updateOne").mockResolvedValue({});
  const fail = async () => {
    throw Error("offline");
  };
  await drain(fail);
  await drain(fail);
  const [[filter, first], [other, last]] = update.mock.calls;
  expect(filter.lease).not.toEqual(other.lease);
  expect(first.state).toEqual("ready");
  expect(first.due.getTime()).toBeGreaterThan(Date.now());
  expect(last.state).toEqual("dead");
  await expect(consume({ version: 2 })).rejects.toThrow("Unknown version");
});
test("reject foreign reservations and oversized Cloudinary resources", async () => {
  vi.spyOn(Media, "findOne")
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ video: false });
  const resource = vi
    .spyOn(cloud.api, "resource")
    .mockResolvedValue({
      format: "png",
      resource_type: "image",
      bytes: 6000000,
    });
  await expect(verify("owner", "foreign")).rejects.toThrow();
  expect(resource).not.toHaveBeenCalled();
  await expect(verify("owner", "large")).rejects.toThrow("oversized");
});
