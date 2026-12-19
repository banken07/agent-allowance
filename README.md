# Agent Allowance

**A spending-policy vault for AI agents on Stellar.** An owner funds a Soroban
contract and sets the rules — daily budget, per-payment cap, merchant
allowlist. The agent holds only its own key and can move funds solely by
calling `pay`, and the contract itself rejects any payment that breaks the
policy. A compromised or hallucinating agent cannot drain the wallet, because
the limits live on-chain, not in the agent's prompt.

Built for **Stellar Hacks: Full Orbit** (agents got wallets in 2026: x402 and
MPP are live — this is the guardrail layer for them).

## Who it is for

Anyone giving an AI agent a wallet to pay for APIs, data, or services over
x402/MPP who wants hard limits: "at most 50 XLM a day, at most 10 per call,
only these merchants" — enforced by the contract, auditable by anyone.

## How it works

- `contract/` — Soroban contract (Rust): `init`, `allow_merchant`,
  `set_limits`, `pay`, `status`. Pays in any Stellar Asset Contract token
  (native XLM SAC in the demo).
- `agent/` — Node scripts: create/fund testnet accounts, deploy + initialize
  the vault, run agent payments through the policy, and a one-command demo
  (`demo.mjs`) showing an allowed payment plus all three policy rejects.

## How to run (testnet)

```bash
# 1. Build the contract
cd contract && cargo build --target wasm32v1-none --release

# 2. Create + fund testnet accounts (owner/agent/merchant via Friendbot)
cd ../agent && npm install
KEYS_OUT=./testnet-keys.json node setup-testnet.mjs

# 3. Deploy, set policy (50 XLM/day, 10 XLM per payment), fund vault,
#    and run one agent payment
KEYS_OUT=./testnet-keys.json \
WASM=../contract/target/wasm32v1-none/release/agent_allowance.wasm \
node deploy.mjs

# 4. Demo: live policy status, an allowed payment, and the three rejects
#    (over per-tx cap, non-allowlisted merchant, over daily budget)
KEYS_OUT=./testnet-keys.json CONTRACT_ID=<contract id from step 3> \
node demo.mjs
```

No secrets in the repo: keys are generated locally into `testnet-keys.json`
(gitignored). Testnet only in this demo; nothing here touches mainnet funds.

## Live testnet proof

Deployed and exercised on Stellar testnet on 2026-12-17:

- Contract: `CBE22TTKFVILRQ5ZEUG7XFBWZK2R6UU4RREMZEJ6V6G6MSJYIIZXL6X4`
- Deploy tx: `1da7611bcdd5044db219c4b0637b57d714590117d45edbf7317a090d57269290`
- Fund vault 100 XLM (native SAC transfer):
  `307cc9343de64d5c8715d7a79359450d73a921653b89ad5e7ec6773d8cc68510`
- Agent payment 5 XLM within policy, remaining budget 45 XLM:
  `5073a8e16f19cea3e394281908e8a46f966ebf094f98e97bd3cb3b668893068f`
- Demo run drained the 50 XLM daily budget in allowed payments, and the
  contract rejected all three violations by simulation: 11 XLM over the
  per-tx cap (error #4), payment to a non-allowlisted merchant (error #3),
  and 1 XLM over the daily budget (error #5).

## Status and honest limits

Working end to end on testnet: deploy, policy init, vault funding, allowed
payments, and all three policy rejects. Not yet built: a hosted dashboard and
a live x402 endpoint integration (the agent script pays a merchant address
directly today). Testnet only; no mainnet funds anywhere in this demo.
