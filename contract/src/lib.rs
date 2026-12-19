#![no_std]
//! Agent Allowance: an on-chain spending policy vault for AI agents.
//!
//! An owner funds this contract and sets a policy: a daily budget, a
//! per-payment cap, and a merchant allowlist. The agent (a separate key)
//! can only move funds by calling `pay`, and the contract itself rejects
//! any payment that breaks the policy. The agent never holds the funds,
//! so a compromised or hallucinating agent cannot drain the wallet.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    AlreadyInitialized = 2,
    MerchantNotAllowed = 3,
    OverPerTxCap = 4,
    OverDailyBudget = 5,
    InvalidAmount = 6,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Owner,
    Agent,
    Token,
    DailyBudget,
    PerTxCap,
    Allowlist,
    SpentDay,   // ledger day number (timestamp / 86400) of last spend window
    SpentToday, // i128 spent inside that window
}

#[contract]
pub struct AgentAllowance;

#[contractimpl]
impl AgentAllowance {
    /// One-time setup. `token` is the Stellar Asset Contract to pay in
    /// (native XLM SAC on testnet for the demo).
    pub fn init(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        daily_budget: i128,
        per_tx_cap: i128,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Owner) {
            return Err(Error::AlreadyInitialized);
        }
        owner.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::Owner, &owner);
        s.set(&DataKey::Agent, &agent);
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::DailyBudget, &daily_budget);
        s.set(&DataKey::PerTxCap, &per_tx_cap);
        s.set(&DataKey::Allowlist, &Vec::<Address>::new(&env));
        s.set(&DataKey::SpentDay, &0u64);
        s.set(&DataKey::SpentToday, &0i128);
        Ok(())
    }

    /// Owner adds a merchant the agent is allowed to pay.
    pub fn allow_merchant(env: Env, merchant: Address) -> Result<(), Error> {
        Self::owner(&env)?.require_auth();
        let mut list = Self::allowlist(&env);
        if !list.contains(&merchant) {
            list.push_back(merchant);
            env.storage().instance().set(&DataKey::Allowlist, &list);
        }
        Ok(())
    }

    /// Owner updates the policy limits.
    pub fn set_limits(env: Env, daily_budget: i128, per_tx_cap: i128) -> Result<(), Error> {
        Self::owner(&env)?.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::DailyBudget, &daily_budget);
        s.set(&DataKey::PerTxCap, &per_tx_cap);
        Ok(())
    }

    /// The agent pays an allowlisted merchant. The contract enforces the
    /// per-transaction cap and the rolling daily budget on-chain.
    pub fn pay(env: Env, merchant: Address, amount: i128) -> Result<i128, Error> {
        let agent = Self::agent(&env)?;
        agent.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if !Self::allowlist(&env).contains(&merchant) {
            return Err(Error::MerchantNotAllowed);
        }
        let s = env.storage().instance();
        let per_tx_cap: i128 = s.get(&DataKey::PerTxCap).unwrap();
        if amount > per_tx_cap {
            return Err(Error::OverPerTxCap);
        }
        let daily_budget: i128 = s.get(&DataKey::DailyBudget).unwrap();
        let today = env.ledger().timestamp() / 86_400;
        let spent_day: u64 = s.get(&DataKey::SpentDay).unwrap_or(0);
        let spent_today: i128 = if spent_day == today {
            s.get(&DataKey::SpentToday).unwrap_or(0)
        } else {
            0
        };
        if spent_today + amount > daily_budget {
            return Err(Error::OverDailyBudget);
        }

        let token_id: Address = s.get(&DataKey::Token).ok_or(Error::NotInitialized)?;
        let client = token::Client::new(&env, &token_id);
        client.transfer(&env.current_contract_address(), &merchant, &amount);

        let new_spent = spent_today + amount;
        s.set(&DataKey::SpentDay, &today);
        s.set(&DataKey::SpentToday, &new_spent);
        Ok(daily_budget - new_spent) // remaining budget today
    }

    /// Read-only policy + usage snapshot for dashboards and agents.
    pub fn status(env: Env) -> (Address, Address, i128, i128, i128, Vec<Address>) {
        let s = env.storage().instance();
        let today = env.ledger().timestamp() / 86_400;
        let spent_day: u64 = s.get(&DataKey::SpentDay).unwrap_or(0);
        let spent_today: i128 = if spent_day == today {
            s.get(&DataKey::SpentToday).unwrap_or(0)
        } else {
            0
        };
        (
            s.get(&DataKey::Owner).unwrap(),
            s.get(&DataKey::Agent).unwrap(),
            s.get(&DataKey::DailyBudget).unwrap_or(0),
            s.get(&DataKey::PerTxCap).unwrap_or(0),
            spent_today,
            Self::allowlist(&env),
        )
    }

    fn owner(env: &Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(Error::NotInitialized)
    }
    fn agent(env: &Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Agent)
            .ok_or(Error::NotInitialized)
    }
    fn allowlist(env: &Env) -> Vec<Address> {
        env.storage()
            .instance()
            .get(&DataKey::Allowlist)
            .unwrap_or(Vec::new(env))
    }
}
