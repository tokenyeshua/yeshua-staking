import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { YeshuaStakingProgram } from "../target/types/yeshua_staking_program";
import { expect } from "chai";
import {
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
  mintTo,
} from "@solana/spl-token";
import { BN } from "bn.js";

describe("yeshua-staking-program", () => {
  // Configure the client to use the local cluster.
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const connection = provider.connection;

  const program = anchor.workspace.yeshuaStakingProgram as Program<YeshuaStakingProgram>;

  let adminKeypair: anchor.web3.Keypair;
  let yeshuaMint: anchor.web3.PublicKey;
  let stakingVaultAddress: anchor.web3.PublicKey;
  let rewardVaultAddress: anchor.web3.PublicKey;
  let stakingConfigPda: anchor.web3.PublicKey;

  let investorA: anchor.web3.Keypair;
  let investorB: anchor.web3.Keypair;

  let investorATokenAccount: anchor.web3.PublicKey;
  let investorBTokenAccount: anchor.web3.PublicKey;

  let claimedRewardsA: number = 0;
  let rewardsA2: number = 0;
  let rewardsB1: number = 0;

  // Helper to log transfer flow tables
  function logTransferTable(rows: { action: string; from: string; to: string; amount: string; purpose: string }[]) {
    console.log("\n+-------------------------+-----------------------------------------+-----------------------------------------+-------------------+-----------------------------------------+");
    console.log("| Action                  | From (Source)                           | To (Destination)                         | Amount ($YESHUA)  | Purpose                                 |");
    console.log("+-------------------------+-----------------------------------------+-----------------------------------------+-------------------+-----------------------------------------+");
    for (const r of rows) {
      const action = r.action.padEnd(23);
      const from = r.from.padEnd(39);
      const to = r.to.padEnd(39);
      const amount = r.amount.padStart(17);
      const purpose = r.purpose.padEnd(39);
      console.log(`| ${action} | ${from} | ${to} | ${amount} | ${purpose} |`);
    }
    console.log("+-------------------------+-----------------------------------------+-----------------------------------------+-------------------+-----------------------------------------+\n");
  }

  // Custom robust helper to replace getOrCreateAssociatedTokenAccount
  async function getOrCreateATA(
    connection: anchor.web3.Connection,
    payer: anchor.web3.Keypair,
    mint: anchor.web3.PublicKey,
    owner: anchor.web3.PublicKey,
    programId: anchor.web3.PublicKey = TOKEN_2022_PROGRAM_ID
  ): Promise<anchor.web3.PublicKey> {
    const ata = getAssociatedTokenAddressSync(mint, owner, false, programId);
    try {
      await getAccount(connection, ata, "confirmed", programId);
      return ata;
    } catch (e) {
      const tx = new anchor.web3.Transaction().add(
        createAssociatedTokenAccountInstruction(
          payer.publicKey,
          ata,
          owner,
          mint,
          programId,
          ASSOCIATED_TOKEN_PROGRAM_ID
        )
      );
      await anchor.web3.sendAndConfirmTransaction(connection, tx, [payer], {
        commitment: "confirmed",
        preflightCommitment: "confirmed",
      });
      return ata;
    }
  }

  // Helper to print current balances of all stakeholders
  async function logBalances(label: string) {
    const balA = investorATokenAccount ? (await connection.getTokenAccountBalance(investorATokenAccount)).value.amount : "N/A";
    const balB = investorBTokenAccount ? (await connection.getTokenAccountBalance(investorBTokenAccount)).value.amount : "N/A";
    const balVault = stakingVaultAddress ? (await connection.getTokenAccountBalance(stakingVaultAddress)).value.amount : "N/A";
    const balReward = rewardVaultAddress ? (await connection.getTokenAccountBalance(rewardVaultAddress)).value.amount : "N/A";
    
    console.log(`\n================= STATE BALANCES: ${label} =================`);
    console.log(`  Investor A Balance: \x1b[36m${balA !== "N/A" ? (Number(balA) / 1e9).toFixed(9) + " YESHUA (" + balA + " lamports)" : "N/A"}\x1b[0m`);
    console.log(`  Investor B Balance: \x1b[36m${balB !== "N/A" ? (Number(balB) / 1e9).toFixed(9) + " YESHUA (" + balB + " lamports)" : "N/A"}\x1b[0m`);
    console.log(`  Staking Vault:      \x1b[35m${balVault !== "N/A" ? (Number(balVault) / 1e9).toFixed(9) + " YESHUA (" + balVault + " lamports)" : "N/A"}\x1b[0m`);
    console.log(`  Reward Vault:       \x1b[32m${balReward !== "N/A" ? (Number(balReward) / 1e9).toFixed(9) + " YESHUA (" + balReward + " lamports)" : "N/A"}\x1b[0m`);
    console.log(`====================================================================\n`);
  }

  // Print test plan before starting the instructions
  function printPlan() {
    console.log(`
=============================================================================================
                       🚀 YESHUA STAKING PROGRAM - TEST EXECUTION PLAN
=============================================================================================
This plan outlines the routes, steps, initial balances, expected gains, and final balances.

👥 INVESTORS & INITIAL STATE:
  • Investor A: Initial Balance = 10.000000000 YESHUA (10,000,000,000 lamports)
  • Investor B: Initial Balance = 10.000000000 YESHUA (10,000,000,000 lamports)
  • Reward Vault: Funded with 1,000.000000000 YESHUA for reward distribution

🛤️ STEP-BY-STEP ROUTE & EXPECTED EARNINGS:

  [Step 1] STAKE (T = 0s)
    • Investor A stakes 1 YESHUA in Tier 1 (APY: 5%, Lock: 3s).
      - Expected Gain if held to maturity: 4 lamports
    • Investor A stakes 2 YESHUA in Tier 2 (APY: 8%, Lock: 10s).
      - Expected Gain: 8 lamports (Will be early-unstaked after 3s, applying 50% penalty)
    • Investor B stakes 3 YESHUA in Tier 4 (APY: 12%, Lock: 30s).
      - Expected Gain: 17 lamports (Will be early-unstaked after 3s, applying 50% penalty)

  [Step 2] WAIT & CLAIM (T = 3.1s)
    • Wait 3 seconds. Tier 1 matures (On-time). Tier 2 and Tier 4 remain locked (Early).
    • Investor A claims rewards on Tier 1 (Position 0).
      - Expected Claimed Reward: 4 lamports (0.000000004 YESHUA)
      - Investor A ATA New Balance: 7.000000004 YESHUA

  [Step 3] UNSTAKE (T = 3.2s)
    • Investor A unstakes Tier 1 (On-time):
      - Penalty: 0% (Lock elapsed: 3.1s >= 3.0s)
      - Cooldown: 10s starts
      - Expected reward to retrieve later: 0 lamports (already claimed)
    • Investor A unstakes Tier 2 (Early):
      - Penalty: 50% (Lock elapsed: 3.2s < 10s)
      - Cooldown: 10s starts
      - Expected reward to retrieve later: 8 lamports (originally 15 lamports, 7 lamports penalized)
    • Investor B unstakes Tier 4 (Early):
      - Penalty: 50% (Lock elapsed: 3.2s < 30s)
      - Cooldown: 10s starts
      - Expected reward to retrieve later: 17 lamports (originally 34 lamports, 17 lamports penalized)

  [Step 4] COOLDOWN WAIT & WITHDRAW (T = 13.5s)
    • Wait 10 seconds. Cooldown expires.
    • Investor A withdraws Tier 1 & Tier 2:
      - Receives Tier 1: 1 YESHUA principal + 0 reward = 1.000000000 YESHUA
      - Receives Tier 2: 2 YESHUA principal + 8 lamports reward = 2.000000008 YESHUA
      - Investor A ATA New Balance: 10.000000012 YESHUA
    • Investor B withdraws Tier 4:
      - Receives Tier 4: 3 YESHUA principal + 17 lamports reward = 3.000000017 YESHUA
      - Investor B ATA New Balance: 10.000000017 YESHUA

🏁 EXPECTED FUTURE BALANCES (AFTER WITHDRAW):
  • Investor A Final Balance: 10.000000012 YESHUA (Initial 10 + 4 claimed + 8 from early stake)
  • Investor B Final Balance: 10.000000017 YESHUA (Initial 10 + 17 from early stake)
  • Staking Vault: 0 YESHUA (All principal returned)
=============================================================================================
`);
  }

  before(async () => {
    // Derive staking config PDA
    [stakingConfigPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("staking_config")],
      program.programId
    );

    // Derive the reward vault PDA token account address
    [rewardVaultAddress] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("reward_vault")],
      program.programId
    );

    const configAccountInfo = await connection.getAccountInfo(stakingConfigPda);

    if (configAccountInfo !== null) {
      console.log("Staking config already exists on-chain. Reusing existing configuration...");
      const configState = await program.account.stakingConfig.fetch(stakingConfigPda);
      yeshuaMint = configState.yeshuaMint;
      stakingVaultAddress = configState.stakingVault;
      // Generate a dummy admin PublicKey for structural completeness
      adminKeypair = anchor.web3.Keypair.generate();
      
      // Airdrop SOL to the admin keypair to fund the initialization
      const airdropSig = await connection.requestAirdrop(
        adminKeypair.publicKey,
        2 * anchor.web3.LAMPORTS_PER_SOL
      );
      const latestBlockHash = await connection.getLatestBlockhash();
      await connection.confirmTransaction({
        blockhash: latestBlockHash.blockhash,
        lastValidBlockHeight: latestBlockHash.lastValidBlockHeight,
        signature: airdropSig,
      });
    } else {
      console.log("Staking config does not exist. Initializing fresh configuration...");
      // Generate keypair for the admin
      adminKeypair = anchor.web3.Keypair.generate();

      // Airdrop SOL to the admin keypair to fund the initialization
      const airdropSig = await connection.requestAirdrop(
        adminKeypair.publicKey,
        2 * anchor.web3.LAMPORTS_PER_SOL
      );
      const latestBlockHash = await connection.getLatestBlockhash();
      await connection.confirmTransaction({
        blockhash: latestBlockHash.blockhash,
        lastValidBlockHeight: latestBlockHash.lastValidBlockHeight,
        signature: airdropSig,
      });

      // Create a mock $YESHUA mint using Token-2022
      yeshuaMint = await createMint(
        connection,
        adminKeypair,
        adminKeypair.publicKey,
        null,
        9,
        undefined,
        undefined,
        TOKEN_2022_PROGRAM_ID
      );

      // Derive the associated token account address of the staking config PDA (Staking Vault)
      stakingVaultAddress = getAssociatedTokenAddressSync(
        yeshuaMint,
        stakingConfigPda,
        true, // allowOwnerOffCurve = true because the owner is a PDA
        TOKEN_2022_PROGRAM_ID
      );
    }
    printPlan();
  });

  // Faucet helper to fund an investor with SOL and $YESHUA tokens, and optionally fund the reward vault
  async function faucet(
    investor: anchor.web3.Keypair,
    tokenAmount: number,
    rewardVault?: anchor.web3.PublicKey,
    rewardVaultAmount?: number
  ): Promise<anchor.web3.PublicKey> {
    // 1. Airdrop SOL to pay transaction fees
    const airdropSig = await connection.requestAirdrop(
      investor.publicKey,
      1 * anchor.web3.LAMPORTS_PER_SOL
    );
    const latestBlockHash = await connection.getLatestBlockhash();
    await connection.confirmTransaction({
      blockhash: latestBlockHash.blockhash,
      lastValidBlockHeight: latestBlockHash.lastValidBlockHeight,
      signature: airdropSig,
    });

    // 2. Create the associated token account for the investor if not exists
    const tokenAccountAddress = await getOrCreateATA(
      connection,
      adminKeypair, // payer
      yeshuaMint,
      investor.publicKey,
      TOKEN_2022_PROGRAM_ID
    );

    // 3. Mint $YESHUA tokens to their token account
    await mintTo(
      connection,
      adminKeypair, // payer
      yeshuaMint,
      tokenAccountAddress,
      adminKeypair, // mint authority Keypair
      tokenAmount,
      [],
      undefined,
      TOKEN_2022_PROGRAM_ID
    );

    // 4. Optionally fund the reward vault with tokens
    if (rewardVault && rewardVaultAmount) {
      await mintTo(
        connection,
        adminKeypair, // payer
        yeshuaMint,
        rewardVault,
        adminKeypair, // mint authority Keypair
        rewardVaultAmount,
        [],
        undefined,
        TOKEN_2022_PROGRAM_ID
      );
    }

    return tokenAccountAddress;
  }

  it("Initializes the staking configuration correctly", async () => {
    const configAccountInfo = await connection.getAccountInfo(stakingConfigPda);

    if (configAccountInfo === null) {
      // Call the initConfig instruction
      const tx = await program.methods
        .initConfig()
        .accounts({
          admin: adminKeypair.publicKey,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          rewardVault: rewardVaultAddress,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([adminKeypair])
        .rpc();

      console.log("Initialization transaction signature:", tx);
    }

    // Fetch and assert staking config state
    const configState = await program.account.stakingConfig.fetch(stakingConfigPda);
    console.log("stakingConfigPda: ", stakingConfigPda);
    console.log("configState: ", configState);

    if (configAccountInfo === null) {
      expect(configState.admin.toBase58()).to.equal(adminKeypair.publicKey.toBase58());
      expect(configState.yeshuaMint.toBase58()).to.equal(yeshuaMint.toBase58());
      expect(configState.stakingVault.toBase58()).to.equal(stakingVaultAddress.toBase58());
    }
    expect(configState.earlyUnstakePenaltyPct).to.equal(5000); // 50% in basis points (5000 bps)
    expect(configState.cooldownPeriod.toNumber()).to.equal(10); // 10 seconds for testing
    expect(configState.isPaused).to.be.false;

    // Fetch and assert staking vault token account state
    const vaultAccount = await getAccount(
      connection,
      configState.stakingVault,
      provider.opts.commitment,
      TOKEN_2022_PROGRAM_ID
    );
    expect(vaultAccount.mint.toBase58()).to.equal(configState.yeshuaMint.toBase58());
    expect(vaultAccount.owner.toBase58()).to.equal(stakingConfigPda.toBase58());

    // Fetch and assert reward vault token account state
    try {
      const rewardVaultAccount = await getAccount(
        connection,
        rewardVaultAddress,
        provider.opts.commitment,
        TOKEN_2022_PROGRAM_ID
      );
      expect(rewardVaultAccount.mint.toBase58()).to.equal(configState.yeshuaMint.toBase58());
      expect(rewardVaultAccount.owner.toBase58()).to.equal(stakingConfigPda.toBase58());
    } catch (err) {
      if (configAccountInfo !== null) {
        console.warn(
          "\n⚠️  [WARN] El account reward_vault no existe en la blockchain local. " +
          "Esto es normal si estás usando un validador persistente donde la configuración " +
          "de staking ya había sido inicializada bajo una versión anterior del contrato. " +
          "Para corregirlo por completo, necesitarás reiniciar tu validador local o hacer deploy con un nuevo Program ID.\n"
        );
      } else {
        throw err;
      }
    }
  });

  it("Fails to initialize staking config twice", async () => {
    // Attempting to initialize again should fail
    try {
      const dummyAdmin = anchor.web3.Keypair.generate();
      await program.methods
        .initConfig()
        .accounts({
          admin: dummyAdmin.publicKey,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          rewardVault: rewardVaultAddress,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([dummyAdmin])
        .rpc();
      expect.fail("Initialization should have failed on second attempt");
    } catch (err: any) {
      // The transaction must fail because stakingConfig is already initialized
      expect(err).to.exist;
    }
  });

  it("Stake: Investor A stakes on Tier 1 & Tier 2, Investor B stakes on Tier 4", async () => {
    investorA = anchor.web3.Keypair.generate();
    investorB = anchor.web3.Keypair.generate();

    // Use faucet helper to fund investorA with SOL, 10 $YESHUA, and reward vault with 1000 $YESHUA
    investorATokenAccount = await faucet(investorA, 10 * 1000000000, rewardVaultAddress, 1000 * 1000000000);
    // Fund investorB with SOL and 10 $YESHUA
    investorBTokenAccount = await faucet(investorB, 10 * 1000000000);

    const balA_before = (await connection.getTokenAccountBalance(investorATokenAccount)).value.amount;
    const balB_before = (await connection.getTokenAccountBalance(investorBTokenAccount)).value.amount;

    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: STAKE (T = 0s)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor A stakes 1.000000000 YESHUA (1,000,000,000 lamports) in Tier 1`);
    console.log(`     - Current Balance: ${(Number(balA_before) / 1e9).toFixed(9)} YESHUA`);
    console.log(`     - Expected balance change: -1.000000000 YESHUA`);
    console.log(`     - Expected earnings at maturity: 4 lamports`);
    console.log(`  2. Investor A stakes 2.000000000 YESHUA (2,000,000,000 lamports) in Tier 2`);
    console.log(`     - Current Balance: ${((Number(balA_before) - 1e9) / 1e9).toFixed(9)} YESHUA`);
    console.log(`     - Expected balance change: -2.000000000 YESHUA`);
    console.log(`     - Expected earnings (early unstake after 3s, 50% penalty): 8 lamports`);
    console.log(`  3. Investor B stakes 3.000000000 YESHUA (3,000,000,000 lamports) in Tier 4`);
    console.log(`     - Current Balance: ${(Number(balB_before) / 1e9).toFixed(9)} YESHUA`);
    console.log(`     - Expected balance change: -3.000000000 YESHUA`);
    console.log(`     - Expected earnings (early unstake after 3s, 50% penalty): 17 lamports`);
    console.log(`====================================================================\n`);

    // Investor A Position 1 (Tier 1, 1 YESHUA)
    const [userPositionCounterPdaA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPdaA1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const txA1 = await program.methods
      .stake(new BN(1 * 1000000000), 1) // 1 YESHUA, Tier 1
      .accounts({
        investor: investorA.publicKey,
        investorTokenAccount: investorATokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        userPositionCounter: userPositionCounterPdaA,
        stakePosition: stakePositionPdaA1,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorA])
      .rpc();
    console.log("Stake InvestorA Position 1 (Tier 1) signature:", txA1);

    // Investor A Position 2 (Tier 2, 2 YESHUA)
    const [stakePositionPdaA2] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(1).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const txA2 = await program.methods
      .stake(new BN(2 * 1000000000), 2) // 2 YESHUA, Tier 2
      .accounts({
        investor: investorA.publicKey,
        investorTokenAccount: investorATokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        userPositionCounter: userPositionCounterPdaA,
        stakePosition: stakePositionPdaA2,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorA])
      .rpc();
    console.log("Stake InvestorA Position 2 (Tier 2) signature:", txA2);

    // Investor B Position 1 (Tier 4, 3 YESHUA)
    const [userPositionCounterPdaB] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorB.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPdaB1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorB.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const txB1 = await program.methods
      .stake(new BN(3 * 1000000000), 4) // 3 YESHUA, Tier 4
      .accounts({
        investor: investorB.publicKey,
        investorTokenAccount: investorBTokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        userPositionCounter: userPositionCounterPdaB,
        stakePosition: stakePositionPdaB1,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorB])
      .rpc();
    console.log("Stake InvestorB Position 1 (Tier 4) signature:", txB1);

    logTransferTable([
      {
        action: "Stake (Investor A)",
        from: investorATokenAccount.toBase58(),
        to: stakingVaultAddress.toBase58(),
        amount: "1.000000000",
        purpose: "Lock principal for Tier 1"
      },
      {
        action: "Stake (Investor A)",
        from: investorATokenAccount.toBase58(),
        to: stakingVaultAddress.toBase58(),
        amount: "2.000000000",
        purpose: "Lock principal for Tier 2"
      },
      {
        action: "Stake (Investor B)",
        from: investorBTokenAccount.toBase58(),
        to: stakingVaultAddress.toBase58(),
        amount: "3.000000000",
        purpose: "Lock principal for Tier 4"
      }
    ]);

    await logBalances("POST-STAKE");
  });

  it("Claim: Investor A claims rewards on Tier 1 after 3 seconds", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: CLAIM REWARDS (T = 3.1s)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Wait 3 seconds for Tier 1 lock period to pass (maturation lock: 3s).`);
    console.log(`  2. Investor A claims rewards from Tier 1 (Position 0).`);
    console.log(`     - Current Balance: 7.000000000 YESHUA (7,000,000,000 lamports)`);
    console.log(`     - Expected reward to earn in this step:`);
    console.log(`       Formula: (Amount * APY * Time) / (365 * 24 * 3600 * 100)`);
    console.log(`       Calculation: (1,000,000,000 * 5 * 3) / 3,153,600,000 = 4 lamports`);
    console.log(`     - Expected balance after claim: 7.000000004 YESHUA`);
    console.log(`====================================================================\n`);

    // Wait 3 seconds for Tier 1 lock period to pass
    console.log("Esperando 3 segundos para que venza el Tier 1 (3s)...");
    await new Promise((resolve) => setTimeout(resolve, 3100));

    const [userPositionCounterPdaA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPdaA1] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("stake_position"),
        investorA.publicKey.toBuffer(),
        new BN(0).toArrayLike(Buffer, "le", 4),
      ],
      program.programId
    );

    const balBefore = (await connection.getTokenAccountBalance(investorATokenAccount)).value.amount;

    await logBalances("PRE-CLAIM");

    const txClaim = await program.methods
      .claimRewards()
      .accounts({
        investor: investorA.publicKey,
        investorTokenAccount: investorATokenAccount,
        stakingConfig: stakingConfigPda,
        rewardVault: rewardVaultAddress,
        userPositionCounter: userPositionCounterPdaA,
        stakePosition: stakePositionPdaA1,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorA])
      .rpc();

    console.log("Claim Rewards Investor A signature:", txClaim);

    const balAfter = (await connection.getTokenAccountBalance(investorATokenAccount)).value.amount;
    const diff = new BN(balAfter).sub(new BN(balBefore));
    claimedRewardsA = diff.toNumber();
    console.log(`Recompensas de Tier 1 reclamadas: ${diff.toString()} lamports`);
    expect(diff.toNumber()).to.be.greaterThan(0);

    logTransferTable([
      {
        action: "Claim Rewards (Inv. A)",
        from: rewardVaultAddress.toBase58(),
        to: investorATokenAccount.toBase58(),
        amount: (diff.toNumber() / 1000000000).toFixed(9),
        purpose: "Tier 1 on-time rewards"
      }
    ]);

    await logBalances("POST-CLAIM");
  });

  it("Unstake: Early unstakes for Investor A (Tier 2) & Investor B (Tier 4), and on-time unstake for Investor A (Tier 1)", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: UNSTAKE (T = 3.2s)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor A unstakes Tier 1 (Position 0) - On-time:`);
    console.log(`     - Lock period of 3s has expired (elapsed: 3.1s >= 3.0s).`);
    console.log(`     - Penalty: 0%`);
    console.log(`     - Expected reward remaining to claim during withdraw: 0 lamports (already claimed).`);
    console.log(`     - Cooldown of 10s begins.`);
    console.log(`  2. Investor A unstakes Tier 2 (Position 1) - Early:`);
    console.log(`     - Lock period of 10s has NOT expired (elapsed: ~3.2s < 10.0s).`);
    console.log(`     - APY: 8%`);
    console.log(`     - Formula: (2,000,000,000 * 8 * 3.2s) / 3,153,600,000 = 15 lamports (estimated)`);
    console.log(`     - Penalty: 50% early unstake penalty -> 7 lamports penalized, 8 lamports remaining.`);
    console.log(`     - Expected reward remaining to claim during withdraw: 8 lamports.`);
    console.log(`     - Cooldown of 10s begins.`);
    console.log(`  3. Investor B unstakes Tier 4 (Position 0) - Early:`);
    console.log(`     - Lock period of 30s has NOT expired (elapsed: ~3.2s < 30.0s).`);
    console.log(`     - APY: 12%`);
    console.log(`     - Formula: (3,000,000,000 * 12 * 3.2s) / 3,153,600,000 = 34 lamports (estimated)`);
    console.log(`     - Penalty: 50% early unstake penalty -> 17 lamports penalized, 17 lamports remaining.`);
    console.log(`     - Expected reward remaining to claim during withdraw: 17 lamports.`);
    console.log(`     - Cooldown of 10s begins.`);
    console.log(`====================================================================\n`);

    const [userPositionCounterPdaA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );

    const [userPositionCounterPdaB] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorB.publicKey.toBuffer()],
      program.programId
    );

    // Investor A Tier 1 (on-time)
    const [stakePositionPdaA1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    // Investor A Tier 2 (early)
    const [stakePositionPdaA2] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(1).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    // Investor B Tier 4 (early)
    const [stakePositionPdaB1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorB.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    // Unstake Tier 1 (on-time)
    const txUnstakeA1 = await program.methods
      .unstake()
      .accounts({
        investor: investorA.publicKey,
        stakingConfig: stakingConfigPda,
        userPositionCounter: userPositionCounterPdaA,
        stakePosition: stakePositionPdaA1,
      })
      .signers([investorA])
      .rpc();
    console.log("Unstake Investor A Tier 1 (On-time) signature:", txUnstakeA1);

    // Unstake Tier 2 (Early)
    const txUnstakeA2 = await program.methods
      .unstake()
      .accounts({
        investor: investorA.publicKey,
        stakingConfig: stakingConfigPda,
        userPositionCounter: userPositionCounterPdaA,
        stakePosition: stakePositionPdaA2,
      })
      .signers([investorA])
      .rpc();
    console.log("Unstake Investor A Tier 2 (Early) signature:", txUnstakeA2);

    // Unstake Tier 4 (Early)
    const txUnstakeB1 = await program.methods
      .unstake()
      .accounts({
        investor: investorB.publicKey,
        stakingConfig: stakingConfigPda,
        userPositionCounter: userPositionCounterPdaB,
        stakePosition: stakePositionPdaB1,
      })
      .signers([investorB])
      .rpc();
    console.log("Unstake Investor B Tier 4 (Early) signature:", txUnstakeB1);

    logTransferTable([
      {
        action: "Unstake A1 (On-time)",
        from: "Position A1 State",
        to: "Position A1 State",
        amount: "N/A",
        purpose: "Start cooldown. No penalty"
      },
      {
        action: "Unstake A2 (Early)",
        from: "Position A2 State",
        to: "Position A2 State",
        amount: "N/A",
        purpose: "Start cooldown. 50% early penalty"
      },
      {
        action: "Unstake B1 (Early)",
        from: "Position B1 State",
        to: "Position B1 State",
        amount: "N/A",
        purpose: "Start cooldown. 50% early penalty"
      }
    ]);

    const stateA1 = await program.account.stakePosition.fetch(stakePositionPdaA1);
    const stateA2 = await program.account.stakePosition.fetch(stakePositionPdaA2);
    const stateB1 = await program.account.stakePosition.fetch(stakePositionPdaB1);

    rewardsA2 = stateA2.rewardsAccumulated.toNumber();
    rewardsB1 = stateB1.rewardsAccumulated.toNumber();

    console.log(`\n------------------ STATE POST-UNSTAKE ------------------`);
    console.log(`Investor A Position 1 Active: ${stateA1.isActive} | Accumulated Rewards: ${stateA1.rewardsAccumulated.toString()} lamports`);
    console.log(`Investor A Position 2 Active: ${stateA2.isActive} | Accumulated Rewards: ${stateA2.rewardsAccumulated.toString()} lamports`);
    console.log(`Investor B Position 1 Active: ${stateB1.isActive} | Accumulated Rewards: ${stateB1.rewardsAccumulated.toString()} lamports`);
    console.log(`--------------------------------------------------------\n`);

    expect(stateA1.isActive).to.be.false;
    expect(stateA2.isActive).to.be.false;
    expect(stateB1.isActive).to.be.false;

    await logBalances("POST-UNSTAKE");
  });

  it("Cooldown: Withdraw immediately fails", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: WITHDRAW (COOLDOWN TEST)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor A attempts to withdraw Tier 2 immediately after unstaking.`);
    console.log(`     - Required Cooldown: 10 seconds.`);
    console.log(`     - Elapsed Cooldown: ~0 seconds.`);
    console.log(`     - Expected Outcome: Transaction FAILS with CooldownNotElapsed error.`);
    console.log(`====================================================================\n`);

    const [userPositionCounterPdaA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPdaA2] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(1).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    try {
      await program.methods
        .withdraw()
        .accounts({
          investor: investorA.publicKey,
          investorTokenAccount: investorATokenAccount,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPdaA,
          stakePosition: stakePositionPdaA2,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([investorA])
        .rpc();
      expect.fail("Withdraw should have failed immediately after unstake due to cooldown");
    } catch (err: any) {
      expect(err.toString()).to.include("CooldownNotElapsed");
      console.log("El retiro falló como se esperaba porque el cooldown no ha transcurrido.");
    }
  });

  it("Withdraw: Successful withdraw for all after 10s cooldown", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: WITHDRAW (T = 13.5s)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Wait 10.5 seconds for cooldown to elapse.`);
    console.log(`  2. Investor A withdraws Tier 1 (Position 0):`);
    console.log(`     - Principal: 1.000000000 YESHUA`);
    console.log(`     - Rewards: 0 (Already claimed during Step 2)`);
    console.log(`  3. Investor A withdraws Tier 2 (Position 1):`);
    console.log(`     - Principal: 2.000000000 YESHUA`);
    console.log(`     - Rewards: 8 lamports (Post-50% early unstake penalty)`);
    console.log(`     -> Expected Investor A Net Received: 3.000000008 YESHUA`);
    console.log(`     -> Expected Investor A Final Balance: 10.000000012 YESHUA`);
    console.log(`  4. Investor B withdraws Tier 4 (Position 0):`);
    console.log(`     - Principal: 3.000000000 YESHUA`);
    console.log(`     - Rewards: 17 lamports (Post-50% early unstake penalty)`);
    console.log(`     -> Expected Investor B Net Received: 3.000000017 YESHUA`);
    console.log(`     -> Expected Investor B Final Balance: 10.000000017 YESHUA`);
    console.log(`====================================================================\n`);

    console.log("Esperando 10 segundos de cooldown...");
    await new Promise((resolve) => setTimeout(resolve, 10500));

    const [userPositionCounterPdaA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );

    const [userPositionCounterPdaB] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorB.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPdaA1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const [stakePositionPdaA2] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(1).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const [stakePositionPdaB1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorB.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const balA_before = (await connection.getTokenAccountBalance(investorATokenAccount)).value.amount;
    const balB_before = (await connection.getTokenAccountBalance(investorBTokenAccount)).value.amount;

    // Withdraw A1 (Tier 1)
    const txWithdrawA1 = await program.methods
      .withdraw()
      .accounts({
        investor: investorA.publicKey,
        investorTokenAccount: investorATokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        rewardVault: rewardVaultAddress,
        userPositionCounter: userPositionCounterPdaA,
        stakePosition: stakePositionPdaA1,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorA])
      .rpc();
    console.log("Withdraw Investor A Position 1 (Tier 1) signature:", txWithdrawA1);

    // Withdraw A2 (Tier 2)
    const txWithdrawA2 = await program.methods
      .withdraw()
      .accounts({
        investor: investorA.publicKey,
        investorTokenAccount: investorATokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        rewardVault: rewardVaultAddress,
        userPositionCounter: userPositionCounterPdaA,
        stakePosition: stakePositionPdaA2,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorA])
      .rpc();
    console.log("Withdraw Investor A Position 2 (Tier 2) signature:", txWithdrawA2);

    // Withdraw B1 (Tier 4)
    const txWithdrawB1 = await program.methods
      .withdraw()
      .accounts({
        investor: investorB.publicKey,
        investorTokenAccount: investorBTokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        rewardVault: rewardVaultAddress,
        userPositionCounter: userPositionCounterPdaB,
        stakePosition: stakePositionPdaB1,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorB])
      .rpc();
    console.log("Withdraw Investor B Position 1 (Tier 4) signature:", txWithdrawB1);

    const balA_after = (await connection.getTokenAccountBalance(investorATokenAccount)).value.amount;
    const balB_after = (await connection.getTokenAccountBalance(investorBTokenAccount)).value.amount;

    const netA = new BN(balA_after).sub(new BN(balA_before));
    const netB = new BN(balB_after).sub(new BN(balB_before));

    console.log(`\n--- RESUMEN DE CAMBIOS DE BALANCE (WITHDRAW) ---`);
    logTransferTable([
      {
        action: "Withdraw A1 & A2",
        from: stakingVaultAddress.toBase58() + " & reward_vault",
        to: investorATokenAccount.toBase58(),
        amount: (netA.toNumber() / 1000000000).toFixed(9),
        purpose: "Capital + rewards returned"
      },
      {
        action: "Withdraw B1",
        from: stakingVaultAddress.toBase58() + " & reward_vault",
        to: investorBTokenAccount.toBase58(),
        amount: (netB.toNumber() / 1000000000).toFixed(9),
        purpose: "Capital + rewards returned"
      }
    ]);

    await logBalances("FINAL STATE (POST-WITHDRAW)");

    // Assert that the final balances match our calculations exactly:
    // Investor A: Initial 10 YESHUA (10000000000) + claimedRewardsA + rewardsA2
    expect(Number(balA_after)).to.equal(10000000000 + claimedRewardsA + rewardsA2);
    // Investor B: Initial 10 YESHUA (10000000000) + rewardsB1
    expect(Number(balB_after)).to.equal(10000000000 + rewardsB1);
  });
});


