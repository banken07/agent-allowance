// Deploys the Agent Allowance contract to Stellar testnet via Soroban RPC,
// initializes the policy, funds the vault, and runs one agent payment.
// Usage: KEYS_OUT=... WASM=../contract/target/wasm32v1-none/release/agent_allowance.wasm node deploy.mjs
import {
  Keypair, Networks, TransactionBuilder, Operation, Address, Asset,
  rpc, xdr, nativeToScVal, scValToNative, BASE_FEE,
} from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const RPC = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC);
const keys = JSON.parse(readFileSync(process.env.KEYS_OUT, "utf8"));
const owner = Keypair.fromSecret(keys.owner.secret);
const agent = Keypair.fromSecret(keys.agent.secret);
const merchant = keys.merchant.publicKey;
const wasm = readFileSync(process.env.WASM);
const wasmHash = createHash("sha256").update(wasm).digest();

async function submit(tx, signers) {
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(...signers);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(JSON.stringify(sent.errorResult));
  let got = await server.getTransaction(sent.hash);
  while (got.status === "NOT_FOUND") {
    await new Promise((r) => setTimeout(r, 2000));
    got = await server.getTransaction(sent.hash);
  }
  if (got.status !== "SUCCESS") throw new Error(`tx ${sent.hash} ${got.status}`);
  return { hash: sent.hash, result: got.returnValue };
}

async function invoke(source, contractId, method, args, signers) {
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE, networkPassphrase: Networks.TESTNET,
  }).addOperation(Operation.invokeContractFunction({
    contract: contractId, function: method, args,
  })).setTimeout(120).build();
  return submit(tx, signers);
}

// 1. Upload WASM
{
  const account = await server.getAccount(owner.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE, networkPassphrase: Networks.TESTNET,
  }).addOperation(Operation.uploadContractWasm({ wasm })).setTimeout(120).build();
  const r = await submit(tx, [owner]);
  console.log("upload wasm tx", r.hash);
}

// 2. Create contract instance
let contractId;
{
  const account = await server.getAccount(owner.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE, networkPassphrase: Networks.TESTNET,
  }).addOperation(Operation.createCustomContract({
    address: new Address(owner.publicKey()), wasmHash,
  })).setTimeout(120).build();
  const r = await submit(tx, [owner]);
  contractId = Address.fromScVal(r.result).toString();
  console.log("contract", contractId, "deploy tx", r.hash);
}

// Native XLM SAC id on testnet
const nativeSac = Asset.native().contractId(Networks.TESTNET);
const XLM = 10_000_000n; // stroops

// 3. Init: daily budget 50 XLM, per-tx cap 10 XLM
console.log("init tx", (await invoke(owner, contractId, "init", [
  new Address(owner.publicKey()).toScVal(),
  new Address(agent.publicKey()).toScVal(),
  new Address(nativeSac).toScVal(),
  nativeToScVal(50n * XLM, { type: "i128" }),
  nativeToScVal(10n * XLM, { type: "i128" }),
], [owner])).hash);

// 4. Allow merchant
console.log("allow tx", (await invoke(owner, contractId, "allow_merchant", [
  new Address(merchant).toScVal(),
], [owner])).hash);

// 5. Fund vault: owner -> contract 100 XLM via native SAC transfer
// (classic payments cannot target a contract address)
const fund = await invoke(owner, nativeSac, "transfer", [
  new Address(owner.publicKey()).toScVal(),
  new Address(contractId).toScVal(),
  nativeToScVal(100n * XLM, { type: "i128" }),
], [owner]);
console.log("fund vault tx", fund.hash);

// 6. Agent pays merchant 5 XLM through the policy
const pay = await invoke(agent, contractId, "pay", [
  new Address(merchant).toScVal(),
  nativeToScVal(5n * XLM, { type: "i128" }),
], [agent]);
console.log("agent pay tx", pay.hash,
  "remaining budget stroops", scValToNative(pay.result).toString());

writeFileSync(process.env.DEPLOY_OUT || "./deployment.json", JSON.stringify({
  network: "testnet", contractId, nativeSac,
  owner: owner.publicKey(), agent: agent.publicKey(), merchant,
  fundTx: fund.hash, payTx: pay.hash,
}, null, 2));
console.log("deployment saved");
