# YESHUA Staking Protocol

This repository contains the smart contracts for the **Custom Staking Program** of the **Project Yeshua** ecosystem, developed by **Project Yeshua** on the high-performance **Solana** blockchain.

The protocol is designed to offer a secure, transparent, and non-inflationary staking model with fixed annual yields (Fixed APY) tiered by lock periods, funded through a dedicated community pool of 368,000,000 $YESHUA.

---

## 📖 Table of Contents
1. [Ecosystem Overview](#-ecosystem-overview)
2. [Business Requirements (Tokenomics)](#-business-requirements-tokenomics)
3. [Staking Specifications & Rules](#-staking-specifications--rules)
4. [System Architecture](#-system-architecture)
5. [Project Structure](#-project-structure)
6. [Development & Verification Commands](#-development--verification-commands)
7. [Test Execution Plan & Metrics (Integration Tests)](#-test-execution-plan--metrics-integration-tests)
8. [Security & Technical Standards](#-security--technical-standards)

---

## 🌟 Ecosystem Overview

**YESHUA** is a utility and governance token with a fixed, immutable supply of **2,300,000,000 tokens** (symbolizing every Christian in the world). The token's philosophy is **anti-speculative** and focused on **social impact and community development**.

### Technical Token Parameters
*   **Ticker:** $YESHUA
*   **Decimals:** 9 (maximum granularity on Solana/SPL).
*   **Standard:** SPL Token / Token-2022 standard.
*   **Authorities:** Mint Authority and Freeze Authority are irrevocably revoked after initial token creation to guarantee decentralization.

---

## 📊 Business Requirements (Tokenomics)

### Community Distribution
From the **Community + Ecosystem (32% of total)** allocation, staking rewards are non-inflationarily funded:
*   **Staking Rewards Pool:** 368,000,000 $YESHUA.
*   **Distribution:** Scheduled linearly over 48 months (~7.67M tokens/month).

---

## 🔒 Staking Specifications & Rules

The smart contract strictly complies with the following business rules from the *Whitepaper*:

### 1. Fixed APY Tiers
Unlike variable return models, YESHUA offers guaranteed returns based on the lock period selected by the user:

| Tier | Lock Period | Fixed APY | Purpose / User Profile |
| :--- | :---: | :---: | :--- |
| **Tier 1** | 30 days | **2.777%** | Flexible, new users |
| **Tier 2** | 90 days | **3.6101%** | Short-term contributors |
| **Tier 3** | 180 days | **4.1655%** | Medium-term active members |
| **Tier 4** | 365 days | **4.9986%** | Long-term protocol advocates (Absolute Ceiling) |

### 2. Early Unstake Penalty
*   If a user withdraws deposited tokens **before** their Tier's lock period ends, a **50% penalty is applied to rewards accumulated to date**.
*   Penalized tokens are **neither burned nor transferred to the team**; instead, they are **recycled back into the staking rewards pool**, extending the economic sustainability of the pool.

### 3. Cooldown / Unbonding Period
*   Once the user requests an unstake, tokens enter an **unbonding state for 7 days**.
*   During this 7-day period, tokens **do not earn rewards** and **cannot be transferred** or withdrawn from the vault.
*   This mechanism mitigates unexpected mass withdrawals and sudden market volatility (*flash unstake-dump*).

### 4. Optional Auto-compounding
*   A function is provided in the contract to enable on-chain auto-compounding, automatically reinvesting accrued rewards back into the same staking position.

### 5. Wallet Cap Rule (2% of Supply)
*   **Maximum Limit:** No single wallet may hold more than **46,000,000 $YESHUA (2% of total supply)**.
*   The staking contract (PDA vault) is excluded from this limit to allow community deposits to accumulate.

---

## 📐 System Architecture

### User Staking Flow

```mermaid
graph TD
    A[Staker: Holds $YESHUA] -->|1. Stake Tokens| B(Initialize Stake Position)
    B -->|Transfers tokens| C[(Staking PDA Vault)]
    
    C --> D{Meets Lock Period?}
    
    D -->|YES: Completed| E[Unstake with 100% Rewards]
    D -->|NO: Early Unstake| F[Early Unstake: 50% Reward Penalty]
    
    F -->|50% Penalized Rewards| G[(Recycled to Staking Pool)]
    F -->|Remaining 50% + Principal| H[Cooldown Period: 7 days]
    E -->|Principal + 100% Rewards| H
    
    H -->|After 7 days| I[Withdraw Completed to Wallet]
```

### Account Model & Derived Addresses (PDAs)

The program is structured on Solana using the **Anchor** framework to model on-chain state.

1.  **Staking Vault (PDA):**
    *   Solana SPL token vault holding staked tokens.
    *   Seed: `[b"yeshua-staking-vault"]`
2.  **Stake Position Account (PDA):**
    *   Represents an individual user's staking position for a specific deposit.
    *   Seed: `[b"stake-position", staker_pubkey.as_ref(), position_index.to_le_bytes()]`
3.  **User Position Counter (PDA):**
    *   Account tracking total active/created positions for a user to derive unique sequential seeds.
    *   Seed: `[b"user-position-counter", staker_pubkey.as_ref()]`

```mermaid
classDiagram
    class StakePosition {
        +Pubkey staker
        +u64 amount
        +i64 lock_start
        +i64 lock_end
        +u8 tier
        +u64 rewards_accumulated
        +bool is_active
    }
    class UserPositionCounter {
        +u32 count
    }
    class StakingVault {
        +Pubkey Authority
    }
```

---

## 📁 Project Structure

The smart contract development is organized using standard modular Anchor structure:

```text
yeshua-staking/
├── Anchor.toml             # Anchor environment configuration
├── Cargo.toml              # Rust workspace metadata
├── package.json            # npm scripts and TS test dependencies
├── programs/
│   └── yeshua-staking/     # Main smart contract
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs          # Main entry point and instruction routing
│           ├── errors.rs       # Protocol custom error codes
│           ├── instructions/   # Detailed instruction logic per action
│           │   ├── mod.rs
│           │   ├── initialize.rs # Program and vault initialization
│           │   ├── stake.rs      # Stake position opening
│           │   ├── unstake.rs    # Unstake / Closure with penalty calculation
│           │   └── claim.rs      # Claim accumulated rewards
│           └── state/          # State account definitions (structs)
│               ├── mod.rs
│               ├── position.rs
│               └── counter.rs
└── tests/
    └── yeshua-staking.ts   # Automated TypeScript test suite
```

---

## 🛠️ Development & Verification Commands

To work on this repository, ensure you have **Rust**, **Solana CLI**, and **Anchor** installed.

### 1. Clone & Install Dependencies
Ensure you are in the `yeshua-staking-program/` directory:
```bash
cd yeshua-staking-program
yarn install
```

### 2. Build the Program
Ensure you are in the `yeshua-staking-program/` directory (where `Anchor.toml` is located). To verify compilation and generate TypeScript types (IDL):
```bash
anchor build
```

### 3. Run Automated Tests
From the `yeshua-staking-program/` directory, execute the Mocha/TypeScript test suite:
```bash
anchor test
```

### 4. Generate Codama Client

The project uses **Codama** (formerly Kinobi) to generate lightweight JavaScript/TypeScript clients tailored to Solana Web3.js v2.0.

To generate the client, execute the following command from the `yeshua-staking-program` directory:
```bash
source ~/.nvm/nvm.sh && npx ts-node scripts/create-codama-client.ts
```
*(Note: If `node` and `ts-node` are in your global `PATH`, you can skip `source ~/.nvm/nvm.sh` and run `npx ts-node scripts/create-codama-client.ts` directly).*

#### 🚨 Troubleshooting Common Build Issues

If you encounter compilation errors when running the Codama client script such as:
- **`Cannot find module 'path' or its corresponding type declarations`** / **`Cannot find module 'fs'`**
- **`Top-level 'await' expressions are only allowed when...`**
- **`error TS2578: Unused '@ts-expect-error' directive.`**

Follow these steps to resolve them:

1. **Install Node types**:
   Ensure Node types are installed as a development dependency:
   ```bash
   yarn add -D @types/node
   ```

2. **Enable Node types in `tsconfig.json`**:
   Open [tsconfig.json](./yeshua-staking-program/tsconfig.json) and add `"node"` to the `"types"` array inside `compilerOptions`:
   ```json
   "compilerOptions": {
     "types": [
       "mocha",
       "chai",
       "node"
     ]
   }
   ```

3. **Wrap execution in an async function (`main`)**:
   To avoid Top-level await support issues in CommonJS environments (standard in Anchor), [create-codama-client.ts](./yeshua-staking-program/scripts/create-codama-client.ts) should wrap its async calls inside a `main` function:
   ```typescript
   const main = async () => {
       const idl = await loadAnchorIDL();
       const codama = createFromRoot(rootNodeFromAnchor(idl));
       const generatedPath = path.join("dist", "js-client");
       codama.accept(renderVisitor(generatedPath));
   };

   main().catch((error) => {
       console.error(error);
       process.exit(1);
   });
   ```

4. **Remove redundant `@ts-expect-error` directives**:
   Once TypeScript has access to correct type declarations and compiles cleanly, remove any `// @ts-expect-error` comments to avoid `TS2578` errors.

---

## 🧪 Test Execution Plan & Metrics (Integration Tests)

The repository includes an automated TypeScript integration test suite ([yeshua-staking-program.ts](yeshua-staking-program/tests/yeshua-staking-program.ts)) simulating the staking lifecycle for two independent investors on a local cluster.

Below are the exact metrics and execution flows tested:

### 👥 Initial Account State
*   **Investor A:** Initial Balance = `10.000000000 YESHUA` (10,000,000,000 lamports)
*   **Investor B:** Initial Balance = `10.000000000 YESHUA` (10,000,000,000 lamports)
*   **Reward Vault:** Funded with `1,000.000000000 YESHUA`

---

### 🛤️ Step-by-Step Flow & Expected Metrics

#### [Step 1] STAKE (T = 0s)
*   **Investor A** stakes **`1.000000000 YESHUA`** in **Tier 1** (Fixed APY: 2.777%, Lock: 30 days).
    *   *Expected yield at maturity (30 days):* `2,282,465 lamports`
*   **Investor B** stakes **`3.000000000 YESHUA`** in **Tier 4** (Fixed APY: 4.9986%, Lock: 365 days).
    *   *Expected yield when early unstaking (at 3s, with 50% penalty):* `7 lamports`
*   **Post-Stake Balances:**
    *   *Investor A:* `9.000000000 YESHUA`
    *   *Investor B:* `7.000000000 YESHUA`
    *   *Staking Vault:* `4.000000000 YESHUA`

#### [Step 2] WAIT & CLAIM (T = 3.1s)
*   A 3-second pause occurs (Tier 1 & 4 lock periods have not expired).
*   **Investor A** claims accumulated rewards for Tier 1 position (Index 0):
    *   *Expected Minimum Reward (3s):* `2 lamports` (may rise to `3 lamports` due to block time latency).
    *   *Post-Claim Balance:* `~9.000000002` to `9.000000003 YESHUA`
*   **Investor B** claims accumulated rewards for Tier 4 position (Index 0):
    *   *Expected Minimum Reward (3s):* `14 lamports` (may rise to `19 lamports` due to block time latency).
    *   *Post-Claim Balance:* `~7.000000014` to `7.000000019 YESHUA`

#### [Step 3] UNSTAKE (T = 3.2s)
*   **Investor A** unstakes position (early withdrawal before 30 days):
    *   **50% penalty** applied to newly accrued rewards since last claim.
    *   Position deactivated and **7-day cooldown** begins.
*   **Investor B** unstakes position (early withdrawal before 365 days):
    *   **50% penalty** applied to newly accrued rewards since last claim.
    *   Position deactivated and **7-day cooldown** begins.

#### [Step 4] COOLDOWN WAIT & WITHDRAW (T = 13.5s)
*   The test attempts immediate withdrawal post-unstake, which **fails with `CooldownNotElapsed`** error because 7 days have not elapsed.
*   In production or long test environments, once 7 days pass, investors successfully withdraw deposited principal plus unpenalized accumulated rewards.

### ⚡ Fast Test Configuration (`staking-fast` branch)

To facilitate rapid functional testing of the full cycle (including successful withdrawal of capital and rewards), the `staking-fast` development branch is provided.

#### 🕒 Time Reduction
On this branch, contract time configuration parameters (`init_config.rs`) are modified to simulate short periods instead of production times:

| Parameter | Production Time (`dev`) | Fast Test Time (`staking-fast`) |
| :--- | :---: | :---: |
| **Tier 1 Lock** | 30 days | **3 seconds** |
| **Tier 2 Lock** | 90 days | **10 seconds** |
| **Tier 3 Lock** | 180 days | **20 seconds** |
| **Tier 4 Lock** | 365 days | **30 seconds** |
| **Cooldown Period** | 7 days | **10 seconds** |

#### 🛣️ Behavior & Metrics in `staking-fast`

When running the test suite under the `staking-fast` branch, the flow behaves as follows with **100% passing tests (0 failures)**:

*   **Step 1 (Stake):** Investors deposit 1 YESHUA (A) and 3 YESHUA (B).
*   **Step 2 (Wait & Claim - T = 3.1s):**
    *   The 3.1s pause is greater than Tier 1 lock (3s). Investor A deposit has matured (*on-time*). Investor B Tier 4 (30s) remains locked (*early*).
    *   **Investor A** claims **2 lamports** (rewards stop accruing upon reaching 3s maturity).
    *   **Investor B** claims **14 lamports** (or **19 lamports** if 4 full seconds elapse due to latency).
*   **Step 3 (Unstake - T = 3.2s):**
    *   **Investor A** unstakes matured position (Tier 1). Processed with 0% penalty. 10-second cooldown starts.
    *   **Investor B** unstakes locked position (Tier 4). Processed with 50% penalty on rewards accumulated since previous step. 10-second cooldown starts.
*   **Step 4 (Withdraw - T = 13.7s):**
    *   Test pauses 10.5 seconds in Node.js.
    *   Since `staking-fast` cooldown is 10 seconds, time has successfully expired.
    *   `withdraw` calls for both users **execute successfully** and test suite passes cleanly.
    *   **Expected Final Balances:**
        *   *Investor A:* `10.000000002` (or `10.000000003`) YESHUA (recovers 1 YESHUA principal + 2/3 lamports reward).
        *   *Investor B:* `10.000000014` (or `10.000000016`) YESHUA (recovers 3 YESHUA principal + 14 lamports previously claimed + 0/2 lamports remaining reward).

> [!NOTE]
> Final reward variations (e.g. 10.000000034 vs 10.000000040) are normal on Solana depending on whether a new block occurred between Claim and Unstake transactions. If processed in the same block, remaining accrued rewards are 0 lamports.

---

## 🛡️ Security & Technical Standards

To ensure the integrity and security of the staking protocol on the Solana Virtual Machine (SVM), the following standards are strictly applied:

1.  **Checked Math Protection:**
    *   All calculations for elapsed time, fixed APY rewards, 50% penalties, and balance additions/subtractions strictly use safe Rust operations (`checked_add`, `checked_sub`, `checked_mul`, `checked_div`).
2.  **Account Validation (Constraint Checks):**
    *   Strict use of Anchor validators and macros (`#[account(mut, has_one = ...)]`, `seeds = [...]`, `bump`) to prevent Account Substitution attacks.
3.  **Reentrancy & Double Initialization Prevention:**
    *   Logic structured following the *Checks-Effects-Interactions* pattern.
    *   Native Anchor account discriminators to prevent duplicate account initialization.
4.  **Emergency Pause Circuit:**
    *   Includes `toggle_pause(paused)` instruction enabling global admin (Multisig 3/5 or DAO) to pause the protocol.
    *   When paused (`is_paused = true`), staking operations (`stake`, `unstake`, `claim_rewards`, `withdraw`) are disabled immediately.
5.  **Safe Withdrawal Mechanism (Protected Principal):**
    *   `withdraw` logic checks available liquidity in `reward_vault`. If underfunded, it pays coverable rewards but **transfers 100% of user principal and closes the account successfully**, preventing capital lockup due to reward pool insolvency.
6.  **Code Audit:**
    *   Code will undergo a top-tier external audit prior to Mainnet deployment.
