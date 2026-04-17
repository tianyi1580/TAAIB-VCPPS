const express = require("express");
const path = require("path");

const app = express();
const PORT = 80;
const VCPPS_API_URL = (process.env.VCPPS_API_URL || "http://vcpps-api:5000").replace(/\/+$/, "");
const API_KEY = process.env.API_KEY || "";

function decodeJwtPayload(token) {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const json = Buffer.from(padded, "base64").toString("utf8");
    return JSON.parse(json);
  } catch (_err) {
    return null;
  }
}

app.get("/api/session", async (req, res) => {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const payload = token ? decodeJwtPayload(token) : null;

  const userId = payload?.sub || req.headers["x-forwarded-user"] || null;
  const email = payload?.email || req.headers["x-forwarded-email"] || null;

  let tenantId = null;
  let tenantName = null;
  let userName = null;
  let tenantSource = "none";

  // Preferred source: vcpps-api tenant context (backed by MongoDB)
  if (API_KEY && (userId || email)) {
    try {
      const query = new URLSearchParams();
      if (userId) query.set("userId", String(userId));
      if (email) query.set("email", String(email));
      const response = await fetch(`${VCPPS_API_URL}/user-context?${query.toString()}`, {
        headers: { "X-API-Key": API_KEY },
      });
      if (response.ok) {
        const data = await response.json();
        if (data?.user_name) {
          userName = String(data.user_name);
        }
        if (data?.company_id) {
          tenantId = String(data.company_id);
          if (data?.company_name) {
            tenantName = String(data.company_name);
          }
          tenantSource = "vcpps_api";
        }
      } else {
        tenantSource = "vcpps_api_not_found";
      }
    } catch (_err) {
      tenantSource = "vcpps_api_error";
    }
  }

  // Fallback: claim in token if Mongo path is unavailable
  if (!tenantId) {
    tenantId =
      payload?.tenantId ||
      payload?.tenant_id ||
      payload?.companyID ||
      payload?.company_id ||
      null;
    if (tenantId) tenantSource = "token_claim";
  }

  res.json({
    authenticated: Boolean(userId),
    userId,
    userName,
    tenantId,
    tenantName,
    tenantSource,
    email,
    claimsAvailable: Boolean(payload),
  });
});

app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`Intelligence layer listening on ${PORT}`);
});
