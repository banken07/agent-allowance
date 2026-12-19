// Agent Allowance demo: policy status, one allowed payment, three rejects.
// Usage: KEYS_OUT=... CONTRACT_ID=C... node demo.mjs
import {
  Keypair, Networks, TransactionBuilder, Operation, Address,
  rpc, nativeToScVal, scValToNative, BASE_FEE,
} from "@stellar/stellar-sdk";
import { readFileSync } from "node:fs";

const server = new rpc.Server("https://soroban-testnet.stellar.org");
const keys = JSON.parse(readFileSync(process.env.KEYS_OUT, "utf8"));
const agent = Keypair.fromSecret(keys.agent.secret);
const merchant = keys.merchant.publicKey;
const contractId = process.env.CONTRACT_ID;
const XLM = 10_000_000n;
const fmt = (s) => `${Number(BigInt(s)) / 1e7} XLM`;

async function buildTx(source, method, args) {
  const account = await server.getAccount(source.publicKey());
  return new TransactionBuilder(account, {
    fee: BASE_FEE, networkPassphrase: Networks.TESTNET,
  }).addOperation(Operation.invokeContractFunction({
    contract: contractId, function: method, args,
  })).setTimeout(120).build();
}

async function call(source, method, args, signers) {
  const tx = await buildTx(source, method, args);
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(...signers);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(JSON.stringify(sent.errorResult));
  let got = await server.getTransaction(sent.hash);
  while (got.status === "NOT_FOUND") {
    await new Promise((r) => setTimeout(r, 2000));
    got = await server.getTransaction(sent.hash);
  }
  return { hash: sent.hash, status: got.status, result: got.returnValue };
}

// Simulate a pay that must be rejected; returns the contract error.
async function expectReject(label, to, amountXlm) {
  const tx = await buildTx(agent, "pay", [
    new Address(to).toScVal(),
    nativeToScVal(BigInt(amountXlm) * XLM, { type: "i128" }),
  ]);
  const sim = await server.simulateTransaction(tx);
  const err = sim.error || JSON.stringify(sim);
  const code = /Error\(Contract, #(\d+)\)/.exec(err)?.[1];
  console.log(`REJECTED ${label}: contract error #${code ?? "?"} (${err.slice(0, 120)})`);
  return code;
}

const statusTx = await buildTx(agent, "status", []);
const sim = await server.simulateTransaction(statusTx);
const [owner, agentAddr, budget, cap, spent, allowlist] =
  scValToNative(sim.result.retval);
console.log("== Agent Allowance policy ==");
console.log("contract   ", contractId);
console.log("owner      ", owner);
console.log("agent      ", agentAddr);
console.log("daily budget", fmt(budget), "| per-tx cap", fmt(cap),
  "| spent today", fmt(spent));
console.log("allowlist  ", allowlist.join(", "));

console.log("\n== Allowed payment ==");
const pay = await call(agent, "pay", [
  new Address(merchant).toScVal(),
  nativeToScVal(5n * XLM, { type: "i128" }),
], [agent]);
console.log(`agent paid merchant 5 XLM tx ${pay.hash} ${pay.status}`,
  "| remaining budget", fmt(scValToNative(pay.result)));

console.log("\n== Policy rejects (simulated, no funds move) ==");
await expectReject("11 XLM over per-tx cap 10", merchant, 11);
const stranger = Keypair.random().publicKey();
await expectReject("5 XLM to non-allowlisted merchant", stranger, 5);
// Drain the rest of today's budget in cap-sized payments, then one more.
let remaining = Number(scValToNative(pay.result)) / 1e7;
while (remaining >= 10) {
  const p = await call(agent, "pay", [
    new Address(merchant).toScVal(),
    nativeToScVal(10n * XLM, { type: "i128" }),
  ], [agent]);
  remaining = Number(scValToNative(p.result)) / 1e7;
  console.log(`agent paid merchant 10 XLM tx ${p.hash} | remaining ${remaining} XLM`);
}
if (remaining > 0) {
  const p = await call(agent, "pay", [
    new Address(merchant).toScVal(),
    nativeToScVal(BigInt(Math.round(remaining * 1e7)), { type: "i128" }),
  ], [agent]);
  console.log(`agent paid merchant ${remaining} XLM tx ${p.hash} | remaining 0 XLM`);
}
await expectReject("1 XLM over daily budget", merchant, 1);
console.log("\nDemo done: policy enforced by the contract, not the agent.");
