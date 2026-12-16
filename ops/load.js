import http from "k6/http";
import { sleep, check } from "k6";
export const options = {
  vus: 3,
  duration: "15s",
  thresholds: { checks: ["rate>0.99"], http_req_failed: ["rate<0.01"] },
};
const base = "http://proxy/api/";
function signup(username) {
  const response = http.post(
    base + "users/signup",
    JSON.stringify({
      username,
      name: username,
      email: username + "@example.org",
      password: "loadtest-only",
    }),
    { headers: { "Content-Type": "application/json" } },
  );
  if (response.status !== 200)
    throw Error("Fixture signup failed " + response.status);
  return response.json("_id");
}
export function setup() {
  const seed = "load" + Date.now();
  const author = signup(seed);
  for (let i = 0; i < 12; i++) {
    const post = http.post(
      base + "posts/create",
      JSON.stringify({ text: "Demo " + i + " #sample" }),
      { headers: { "Content-Type": "application/json" } },
    );
    if (post.status !== 201) throw Error("Fixture post failed");
  }
  signup(seed + "reader");
  if (http.put(base + "users/follow/" + author, null).status !== 200)
    throw Error("Fixture follow failed");
  sleep(4);
  return http.cookieJar().cookiesForURL(base).jwt[0];
}
export default function (token) {
  const response = http.get(base + "posts/feed", { cookies: { jwt: token } });
  check(response, {
    "12 visible posts": (r) =>
      r.status === 200 && r.json("items").length === 12,
  });
  sleep(0.5);
}
