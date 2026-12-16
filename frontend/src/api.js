const base = import.meta.env.VITE_API_URL || "";
let refreshing;
export function refresh() {
  return (refreshing ??= window
    .fetch(base + "/api/users/refresh", {
      credentials: "include",
      method: "POST",
    })
    .then((r) => r.ok)
    .finally(() => {
      refreshing = null;
    }));
}
export async function request(url, options = {}) {
  const send = () =>
    window.fetch(base + url, { ...options, credentials: "include" });
  let res = await send();
  if (res.status === 401 && !url.includes("/login")) {
    if (await refresh()) res = await send();
    else if (localStorage.getItem("user-chatsphere")) {
      localStorage.removeItem("user-chatsphere");
      window.location.assign("/auth");
    }
  }
  return res;
}
export async function api(path, method = "GET", body) {
  const res = await request("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "Request failed");
  return data;
}
export async function upload(file) {
  if (!file) return null;
  const { url, ...params } = await api("media/sign", "POST", {
    video: file.startsWith("data:video"),
  });
  const form = new FormData();
  for (const [k, v] of Object.entries(params)) form.append(k, v);
  form.append("file", file);
  const response = await window.fetch(url, { method: "POST", body: form });
  if (!response.ok) throw Error("Upload failed");
  return params.public_id;
}
