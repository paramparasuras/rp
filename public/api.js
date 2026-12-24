(() => {
  "use strict";

  let csrfToken = null;

  async function request(method, path, body = undefined) {
    const headers = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (csrfToken && method !== "GET" && method !== "HEAD") {
      headers["X-CSRF-Token"] = csrfToken;
    }
    const res = await fetch(path, {
      method,
      headers,
      credentials: "same-origin",
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    let data = {};
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      try { data = await res.json(); } catch { data = {}; }
    }
    if (data && data.csrfToken !== undefined) {
      csrfToken = data.csrfToken;
    }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.fields = data.fields || null;
      err.data = data;
      throw err;
    }
    return data;
  }

  window.SP_API = {
    setCsrf: (tok) => { csrfToken = tok || null; },
    getCsrf: () => csrfToken,
    get: (p) => request("GET", p),
    post: (p, b) => request("POST", p, b || {}),
    patch: (p, b) => request("PATCH", p, b || {}),
    del: (p) => request("DELETE", p)
  };
})();
