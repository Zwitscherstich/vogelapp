// Generates the secrets for .env: a database password, a JWT secret and the
// two API keys (anon + service_role) signed with that secret.
// Usage: node generate-keys.mjs >> .env   (then remove the empty lines above)
import { createHmac, randomBytes } from "node:crypto";

const b64url = (input) => Buffer.from(input).toString("base64url");

function signJwt(payload, secret) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${signature}`;
}

const jwtSecret = randomBytes(32).toString("hex");
const iat = Math.floor(Date.now() / 1000);
const exp = iat + 10 * 365 * 24 * 60 * 60; // 10 years, like Supabase's own keys

console.log(`POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`);
console.log(`JWT_SECRET=${jwtSecret}`);
console.log(`ANON_KEY=${signJwt({ role: "anon", iss: "supabase", iat, exp }, jwtSecret)}`);
console.log(`SERVICE_ROLE_KEY=${signJwt({ role: "service_role", iss: "supabase", iat, exp }, jwtSecret)}`);
