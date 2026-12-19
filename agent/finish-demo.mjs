// Funds the vault via SAC transfer and runs agent payments (incl. policy rejects).
import {
  Keypair, Networks, TransactionBuilder, Operation, Address, Asset,
  rpc, nativeToScVal, scValToNative, BASE_FEE,
} from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync } from "node:fs";

const server = new rpc.Server("https://soroban-testnet.stellar.org");
const keys = JSON.parse(readFileSync(process.env.KEYS_OUT, "utf8"));
const owner = Keypair.fromSecret(keys.owner.secret);
const agent = Keypair.fromSecret(keys.agent.secret);
const merchant = keys.merchant.publicKey;
const contractId = process.env.CONTRACT_ID;
const nativeSac = Asset.native().contractId(Networks.TESTNET);
const XLM = 10_000_000n;

async function invoke(source, contract, method, args, signers) {
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE, networkPassphrase: Networks.TESTNET,
  }).addOperation(Operation.invokeContractFunction({
    contract, function: method, args,
  })).setTimeout(120).build();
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

// Fund vault 100 XLM: owner -> contract via native SAC transfer
const fund = await invoke(owner, nativeSac, "transfer", [
  new Address(owner.publicKey()).toScVal(),
  new Address(contractId).toScVal(),
  nativeToScVal(100n * XLM, { type: "i128" }),
], [owner]);
console.log("fund vault tx", fund.hash, fund.status);

// Agent pays merchant 5 XLM (within policy)
const pay = await invoke(agent, contractId, "pay", [
  new Address(merchant).toScVal(),
  nativeToScVal(5n * XLM, { type: "i128" }),
], [agent]);
console.log("agent pay 5 XLM tx", pay.hash, pay.status,
  "remaining budget stroops",
  pay.result ? scValToNative(pay.result).toString() : "(none)");

writeFileSync(process.env.DEPLOY_OUT || "./deployment.json", JSON.stringify({
  network: "testnet", contractId, nativeSac,
  owner: owner.publicKey(), agent: agent.publicKey(), merchant,
  fundTx: fund.hash, payTx: pay.hash,
}, null, 2));
console.log("deployment saved");
