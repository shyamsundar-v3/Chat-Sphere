import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";
import exec from "k6/execution";
const allowed = new Counter("admitted"),
  blocked = new Counter("limited");
http.setResponseCallback(http.expectedStatuses(200, 429));
export const options = {
  vus: 10,
  iterations: 100,
  thresholds: {
    checks: ["rate==1"],
    admitted: ["count==25"],
    limited: ["count==75"],
  },
};
export default function () {
  const port = exec.scenario.iterationInTest % 2 ? 5187 : 5188;
  const res = http.get("http://host.docker.internal:" + port + "/probe");
  check(res, {
    "handled by Redis limiter": (r) => [200, 429].includes(r.status),
  });
  if (res.status === 200) allowed.add(1);
  if (res.status === 429) blocked.add(1);
}
