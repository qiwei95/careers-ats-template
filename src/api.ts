export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, any> = {}) {
    super(message);
  }
}

const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);

export function devIdentity() {
  if (!LOCAL) return null;
  try {
    const raw = localStorage.getItem("ats-dev");
    return raw ? (JSON.parse(raw) as { key: string; email: string }) : null;
  } catch {
    return null;
  }
}

export function setDevIdentity(v: { key: string; email: string } | null) {
  try {
    if (v) localStorage.setItem("ats-dev", JSON.stringify(v));
    else localStorage.removeItem("ats-dev");
  } catch {
    /* ignore */
  }
}

export const isLocalHost = LOCAL;

export function authHeaders(): Record<string, string> {
  const dev = devIdentity();
  return dev ? { "X-Local-Dev-Key": dev.key, "X-Local-Dev-User": dev.email } : {};
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { ...authHeaders(), ...(init.headers as Record<string, string>) };
  let body = init.body;
  if (init.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  const admin = path.startsWith("/api/admin/");
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, body, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "NETWORK", admin ? "Check your internet connection and try again." : "网络连接有问题，请检查后再试。");
  }
  const type = res.headers.get("Content-Type") || "";
  if (!type.includes("application/json")) {
    // Cloudflare Access may answer with its login page when the session expired.
    if (res.status === 200 || res.status === 302 || res.redirected) throw new ApiError(401, "LOGIN_REQUIRED", admin ? "Your session has expired. Reload the page to sign in." : "登录已过期，请重新载入页面登录。");
    throw new ApiError(res.status, "HTTP_" + res.status, admin ? "The server is unavailable. Please try again later." : "服务器暂时没有回应，请稍后再试。");
  }
  const data = (await res.json()) as any;
  if (!res.ok) {
    const { code, message, ...extra } = data.error || {};
    throw new ApiError(res.status, code || "ERROR", message || (admin ? "Something went wrong. Please try again." : "出错了，请再试一次。"), extra);
  }
  return data as T;
}
