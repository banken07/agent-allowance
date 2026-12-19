// Creates and funds owner/agent/merchant testnet accounts via Friendbot.
// Keys are written to the path in KEYS_OUT (never commit that file).
import { Keypair } from "@stellar/stellar-sdk";
import { writeFileSync, existsSync, readFileSync } from "node:fs";

const out = process.env.KEYS_OUT || "./testnet-keys.json";
if (existsSync(out)) {
  const k = JSON.parse(readFileSync(out, "utf8"));
  console.log("keys already exist:", Object.fromEntries(
    Object.entries(k).map(([n, v]) => [n, v.publicKey])));
  process.exit(0);
}

const roles = ["owner", "agent", "merchant"];
const keys = {};
for (const role of roles) {
  const kp = Keypair.random();
  const res = await fetch(
    `https://friendbot.stellar.org?addr=${encodeURIComponent(kp.publicKey())}`);
  if (!res.ok) throw new Error(`friendbot failed for ${role}: ${res.status}`);
  const body = await res.json();
  keys[role] = { publicKey: kp.publicKey(), secret: kp.secret(),
                 fundingTx: body.hash || null };
  console.log(role, kp.publicKey(), "funding tx", body.hash || "(none)");
}
writeFileSync(out, JSON.stringify(keys, null, 2), { mode: 0o600 });
console.log("saved to", out);
