# Chat-Sphere V2

A React and Express social network with an indexed MongoDB feed, distributed chat and event-driven notifications. The original authors and screenshots are retained below.

## Start locally

Use Node 24 or newer, npm and Docker Compose. The commands below use PowerShell from the project root.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
docker compose up -d --wait mongo redis
```

In a new checkout, use [backend/.env.example](backend/.env.example) as a template. Set a random JWT_SECRET. The backend reads backend/.env when started from backend. Existing environments can point to a live database. For an isolated local run, these temporary environment variables override those database and broker settings.

```powershell
$env:MONGO_URI='mongodb://127.0.0.1:27028/chatdemo?replicaSet=rs0&directConnection=true'
$env:REDIS_URL='redis://127.0.0.1:6389'
$env:KAFKA_BROKERS=''
$env:JWT_SECRET=(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
npm.cmd --prefix backend start
```

In another terminal run `npm.cmd --prefix frontend run dev` and open http://localhost:3000. Use two browser profiles, create two accounts, visit the other profile, follow it and publish a post. The home feed shows followed accounts. Trending and search show public content. Set Cloudinary credentials to enable uploads.

### Existing V1 installations

**Back up MongoDB and rehearse the migration on a clone.** Stop all old writers and workers before making changes. The migration requires a replica set or Atlas. Confirm the intended MONGO_URI, then run `npm.cmd --prefix backend run migrate -- --apply`. This is an explicit data change. It moves legacy arrays to indexed collections, removes the old fields, merges duplicate direct threads and sequences messages. Missing reply timestamps are approximated. Large threads can exceed a transaction timeout. Compare counts, test old logins and inspect a sample of messages before switching traffic. Restore the backup for rollback. V1 sessions require a fresh login. This repository never runs the migration automatically.

## Three-instance demo

```powershell
docker compose build api1
docker compose up -d --no-build
$env:API_PROXY='http://localhost:8080'
npm.cmd --prefix frontend run dev
```

NGINX on port 8080 balances three API instances. WebSocket transport avoids sticky polling sessions. Check /health for instance names. Stop api2 with `docker compose stop api2`, repeat requests, then restart it with `docker compose start api2`. Prometheus listens on port 9090 and Grafana on 3001 with the Chat datasource provisioned. Try `sum by (status) (rate(http_duration_seconds_count[1m]))`. Configure OTEL_EXPORTER_OTLP_ENDPOINT for an external collector. The demo binds published ports to loopback. Its secret, single Kafka broker and single-member MongoDB replica set are for local experiments only. Docker does not copy backend/.env. For media, export Cloudinary variables to Compose explicitly. Stop with `docker compose down` to retain MongoDB data.

## Tests and measurements

- `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build` validate the client.
- `npm.cmd --prefix backend test` runs unit and request tests. Set TEST_REDIS_URL for Redis and two-server Socket.IO tests. Set TEST_MONGO_URI to a local replica set for integration tests. They create and drop a separate test_chat database. CI uses a temporary replica set.
- [ops/verify.ps1](ops/verify.ps1) starts local services, runs integration tests, builds the demo, verifies all three instances and runs k6. It leaves the services running. The load scenario creates disposable demo accounts and 12 posts. Run `docker compose --profile test run --rm load` to repeat. The script records output in ops/load-results.log. Do not target production.
- Local verification on 16 December 2026 passed frontend lint and build, HTTP rejection checks, cursor and normalization tests, both Redis algorithms and Socket.IO routing between two server instances in one Node process. Each limiter admitted 5 of 25 concurrent attempts at capacity 5. The socket test simulated contact lookups, used real Redis and verified a second device after disconnect. The service tests also exercise mocked feed merges, fan-out failures, media rejection and event retries. All 11 tests passed, including the MongoDB replica-set integration suite. The full feed load test remains pending.

### Measured Redis rate limit

On 16 December 2026, Docker Desktop k6 sent 100 requests from 10 virtual users to two independent Node processes on loopback ports 5187 and 5188. Both processes used the same Redis bucket with capacity 25 and an hourly refill. The servers admitted 25 requests and returned HTTP 429 for 75. All 100 checks passed. Median HTTP duration was 4.42 ms and p95 was 13.86 ms. These timings cover a short limiter probe, including rejections. The probe excludes MongoDB, authentication and feed generation.

Run `docker compose up -d redis` followed by `node backend/tests/rate-bench.js` from the repository root to repeat on Docker Desktop.

## Architecture and contracts

| Area | Behavior |
| --- | --- |
| Feed | GET /api/posts/feed accepts limit 1–50, cursor and rank chronological or engagement. Returns items and nextCursor. Like count plus twice comment count determines engagement. A changing score can move a post between pages. |
| Hybrid delivery | Up to 1,000 followers receive durable feed entries. Other posts are read on demand. First chronological pages cache IDs for 15 seconds in Redis. Visibility, counts and likes are rechecked in MongoDB. New follows backfill asynchronously. |
| Reactions | PUT or DELETE /api/posts/:postId/like. A unique reaction and transactional counters prevent duplicate likes. PUT /api/posts/reply/:id accepts text and optional parentId. GET /api/posts/:id/comments supports cursor and parent. |
| Discovery | GET /api/discover accepts search text or a URL-encoded hashtag. GET /api/trending lists hashtags. POST /api/posts/create accepts text, optional signed media ID in img, story and ISO publishAt. Stories expire after 24 hours. |
| Privacy | PUT or DELETE /api/users/follow/:id and /api/users/requests/:id manage private requests. PUT or DELETE /api/users/filter/:kind/:id handles block and mute. Private profiles restrict post access. Cloudinary delivery URLs remain public to anyone with the URL. |
| Moderation | POST /api/posts/:id/report accepts reason. MODERATOR_ID can GET /api/moderation and PUT /api/moderation/:id with a boolean hidden. MODERATED_TERMS is a comma-separated asynchronous filter. |
| Messaging | POST /api/messages or sendMessage with message, clientId and recipientId or conversationId. Reuse the same clientId on retry. GET /api/messages/:other accepts before and limit. Use the group ID and group=1 for groups. POST /api/messages/groups accepts title and up to 30 other member IDs. Read implies delivered. Reconnect loads missed messages and refreshes active history. |
| Notifications | GET /api/notifications returns grouped alerts and unread group count. PUT /api/notifications/:id/read accepts all. PUT /api/notifications/preferences replaces preferences. EMAIL_URL and PUSH_URL enable optional outbound JSON webhooks. Providers must resolve userId and deduplicate Idempotency-Key. |
| Media | POST /api/media/sign reserves an owner-specific Cloudinary public ID. The browser uploads directly. Server-side checks validate the resource before attaching it. Images allow 5 MiB and video 25 MiB. Configure provider upload limits too. Unused reservations are reclaimed after two hours. |
| Workers | Without KAFKA_BROKERS the MongoDB worker consumes leased outbox records locally. With Kafka it publishes chat.events.v1 and consumers deduplicate via processed_events. Mongo retries become state dead after eight attempts. Kafka failures go to chat.events.v1.dead after five tries. Inspect and fix the cause before replaying the original ID. |
| Operations | Rate limiting uses Redis Lua scripts and falls back to local limits when Redis is unavailable. Redis uses the native protocol with redis:// or rediss://. Set ORIGINS to exact browser origins. Use TRUST_PROXY=1 only behind one trusted proxy. Set NODE_ENV=production for secure cookies. Prefer same-origin proxying. For separate origins use VITE_API_URL and configure CROSS_SITE=true if required over HTTPS. Keep /metrics internal. |

The [CI workflow](.github/workflows/ci.yml) tests pull requests and builds the web artifact. Deployment hooks run on main only when RENDER_HOOK or NETLIFY_HOOK secrets are configured.

## V1 screenshots
### 🏠 Login Page

<img width="1600" height="800" alt="image" src="https://github.com/user-attachments/assets/acbec23f-f387-45e7-9ae8-5342cc5003dd" />


### 👤 User Profile

<img width="1600" height="781" alt="image" src="https://github.com/user-attachments/assets/8c1f1c18-fbd7-4363-9bf9-15f7bd4f9022" />


### 💬 Real-Time Chat

<img width="1600" height="785" alt="image" src="https://github.com/user-attachments/assets/f4986547-e3a4-4811-9503-093f60c8df52" />


---

## 👨‍💻 Authors

**Shyam Sundar**
https://github.com/shyamsundar-v3


---

## 📜 License

This project is licensed under the MIT License.

⭐ If you found this project useful, consider giving it a star on GitHub!



