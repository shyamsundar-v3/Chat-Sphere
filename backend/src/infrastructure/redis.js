import { createClient } from "redis";
import { createAdapter } from "@socket.io/redis-adapter";
import { rateLimit } from "express-rate-limit";
import { route } from "../shared.js";
import pino from "pino";
export const log = pino();
export let redis;
export async function startRedis(io) {
  if (!process.env.REDIS_URL) return;
  redis = createClient({
    url: process.env.REDIS_URL,
    disableOfflineQueue: true,
  });
  const main = redis,
    pub = redis.duplicate(),
    sub = redis.duplicate();
  await Promise.all(
    [redis, pub, sub].map((client) =>
      client
        .on("error", (e) => log.warn(e.code || "Redis unavailable"))
        .connect(),
    ),
  );
  await Promise.all([main.ping(), pub.ping(), sub.ping()]);
  io.adapter(createAdapter(pub, sub));
  log.info("Redis cache and Socket.IO adapter connected");
  return async () => Promise.all([main, pub, sub].map((c) => c.quit()));
}
export async function cache(fn) {
  if (redis?.isReady)
    try {
      return await fn(redis);
    } catch {
      log.warn("Redis command failed");
    }
}
export async function cached(key, read, ttl = 30) {
  const hit = await cache((r) => r.get(key));
  if (hit) return JSON.parse(hit);
  const value = await read();
  if (value != null)
    await cache((r) => r.set(key, JSON.stringify(value), { EX: ttl }));
  return value;
}
export const invalidate = (...keys) => cache((r) => r.del(keys));
export const algorithms = {
  bucket: `
 local now=redis.call('TIME')
 local ms=now[1]*1000+math.floor(now[2]/1000)
 local old=redis.call('HMGET',KEYS[1],'tokens','last')
 local cap=tonumber(ARGV[1])
 local tokens=math.min(cap,(tonumber(old[1]) or cap)+(ms-(tonumber(old[2]) or ms))*cap/ARGV[2])
 if tokens<1 then return 0 end
 redis.call('HSET',KEYS[1],'tokens',tokens-1,'last',ms)
 redis.call('PEXPIRE',KEYS[1],ARGV[2])
 return 1`,
  sliding: `
 local now=redis.call('TIME')
 local ms=now[1]*1000+math.floor(now[2]/1000)
 redis.call('ZREMRANGEBYSCORE',KEYS[1],0,ms-ARGV[2])
 if redis.call('ZCARD',KEYS[1])>=tonumber(ARGV[1]) then return 0 end
 redis.call('ZADD',KEYS[1],ms,ARGV[3])
 redis.call('PEXPIRE',KEYS[1],ARGV[2])
 return 1`,
};
export function limiter(strategy, max, windowMs = 60000) {
  const message = { error: "Too many requests" };
  const fallback = rateLimit({ windowMs, max, message });
  return route(async (req, res, next) => {
    const ok = await cache((r) =>
      r.eval(algorithms[strategy], {
        keys: [
          "rate:" +
            strategy +
            ":" +
            (strategy === "sliding" ? req.ip : req.uid || req.ip),
        ],
        arguments: [String(max), String(windowMs), crypto.randomUUID()],
      }),
    );
    if (ok === undefined) return fallback(req, res, next);
    if (!ok) return res.status(429).json(message);
    next();
  });
}
