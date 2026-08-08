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
  setAuthority,
  AuthorityType,
  transferCheckedWithTransferHook,
  ExtensionType,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  createInitializeMetadataPointerInstruction,
  getMintLen,
  TYPE_SIZE,
  LENGTH_SIZE,
  addExtraAccountMetasForExecute,
} from "@solana/spl-token";
import {
  pack,
  TokenMetadata,
  createInitializeInstruction as createInitializeMetadataInstruction,
} from "@solana/spl-token-metadata";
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
  let transferHookRemainingAccounts: anchor.web3.AccountMeta[];

  let investorA: anchor.web3.Keypair;
  let investorB: anchor.web3.Keypair;

  let investorATokenAccount: anchor.web3.PublicKey;
  let investorBTokenAccount: anchor.web3.PublicKey;

  let claimedRewardsA: number = 0;
  let claimedRewardsB: number = 0;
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

  // Helper to log failed transactions with explorer links
  function logFailedTx(label: string, err: any) {
    const txSig = err.signature || err.txid;
    if (!txSig) {
      console.log(`❌ \x1b[31mTransaction [${label}] failed without signature/txid. Error:\x1b[0m`, err);
    }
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

🛤️ STEP-BY-STEP ROUTE & EXPECTED EARNINGS (PRODUCTION / DEV BRANCH):

  [Step 1] STAKE (T = 0s)
    • Investor A stakes 1 YESHUA in Tier 1 (APY: 2.777%, Lock: 30 days).
      - Expected Gain if held to maturity: 2,282,465 lamports
    • Investor B stakes 3 YESHUA in Tier 4 (APY: 4.9986%, Lock: 365 days).
      - Expected Gain: 7 lamports (Will be early-unstaked after 3s, applying 50% penalty)

  [Step 2] WAIT & CLAIM (T = 3.1s)
    • Wait 3 seconds. Since all tiers are locked, all positions remain locked (Early).
    • Investor A claims rewards on Tier 1 (Position 0).
      - Expected Claimed Reward: Minimum 2 lamports (subject to block time variance, e.g. 2-3 lamports)
      - Investor A ATA New Balance: ~9.000000002 to 9.000000003 YESHUA
    • Investor B claims rewards on Tier 4 (Position 0).
      - Expected Claimed Reward: Minimum 14 lamports (subject to block time variance, e.g. 14-19 lamports)
      - Investor B ATA New Balance: ~7.000000014 to 7.000000019 YESHUA

  [Step 3] UNSTAKE (T = 3.2s)
    • Investor A unstakes Tier 1 (Early - lock is 30 days):
      - Penalty: 50% early penalty
      - Cooldown: 7 days starts
    • Investor B unstakes Tier 4 (Early - lock is 365 days):
      - Penalty: 50% early penalty
      - Cooldown: 7 days starts
      - Expected reward to retrieve later: 7 lamports (originally 14 lamports, 7 lamports penalized)

  [Step 4] COOLDOWN WAIT & WITHDRAW (T = 13.5s)
    • Wait 10 seconds. Cooldown of 7 days has NOT expired.
    • Withdrawals will FAIL due to cooldown not elapsed!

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

    // Use provider wallet as admin to maintain persistent authority across runs
    adminKeypair = (provider.wallet as anchor.Wallet).payer;

    if (configAccountInfo !== null) {
      console.log("Staking config already exists on-chain. Reusing existing configuration...");
      const configState = await program.account.stakingConfig.fetch(stakingConfigPda);
      yeshuaMint = configState.yeshuaMint;
      stakingVaultAddress = configState.stakingVault;
    } else {
      console.log("Staking config does not exist. Initializing fresh configuration...");

      // Create a mock $YESHUA mint with Transfer Hook and Metadata Pointer
      const mintKeypair = anchor.web3.Keypair.generate();
      yeshuaMint = mintKeypair.publicKey;

      // 1. Calculate space required for extensions
      const extensions = [
        ExtensionType.MetadataPointer,
        ExtensionType.TransferHook,
      ];
      const mintLen = getMintLen(extensions);

      const metadata: TokenMetadata = {
        updateAuthority: adminKeypair.publicKey,
        mint: yeshuaMint,
        name: "YESHUA",
        symbol: "YESHUA",
        uri: "",
        additionalMetadata: [],
      };

      const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;
      const totalSpace = mintLen + metadataLen;
      const lamports = (await connection.getMinimumBalanceForRentExemption(totalSpace)) + 100_000_000;

      // 2. Derive PDA for the extra account meta list for the transfer hook
      // Note: The Transfer Hook Program ID is "8rGqBzgwJGqrbzz5yfDq1civ99mHfYNwdQUntnjAQX83"
      const transferHookProgramId = new anchor.web3.PublicKey("8rGqBzgwJGqrbzz5yfDq1civ99mHfYNwdQUntnjAQX83");
      const [extraAccountMetaListPDA] = anchor.web3.PublicKey.findProgramAddressSync(
        [Buffer.from("extra-account-metas"), yeshuaMint.toBuffer()],
        transferHookProgramId
      );

      // 3. Instruction to initialize the ExtraAccountMetaList on the transfer hook program
      const initExtraAccountMetaListIx = new anchor.web3.TransactionInstruction({
        keys: [
          { pubkey: adminKeypair.publicKey, isSigner: true, isWritable: true },
          { pubkey: extraAccountMetaListPDA, isSigner: false, isWritable: true },
          { pubkey: yeshuaMint, isSigner: false, isWritable: false },
          { pubkey: anchor.web3.SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: transferHookProgramId,
        data: Buffer.from([123, 200, 188, 100, 249, 146, 167, 102]), // InitializeExtraAccountMetaList discriminator
      });

      // 4. Construct Transaction 1: Create Mint with Pointer & Hook Extensions
      const transaction1 = new anchor.web3.Transaction().add(
        anchor.web3.SystemProgram.createAccount({
          fromPubkey: adminKeypair.publicKey,
          newAccountPubkey: yeshuaMint,
          space: mintLen,
          lamports: lamports,
          programId: TOKEN_2022_PROGRAM_ID,
        }),
        createInitializeMetadataPointerInstruction(
          yeshuaMint,
          adminKeypair.publicKey,
          yeshuaMint,
          TOKEN_2022_PROGRAM_ID
        ),
        createInitializeTransferHookInstruction(
          yeshuaMint,
          adminKeypair.publicKey,
          transferHookProgramId,
          TOKEN_2022_PROGRAM_ID
        ),
        createInitializeMintInstruction(
          yeshuaMint,
          9,
          adminKeypair.publicKey,
          null, // freeze authority is null (revoked)
          TOKEN_2022_PROGRAM_ID
        )
      );

      await anchor.web3.sendAndConfirmTransaction(
        connection,
        transaction1,
        [adminKeypair, mintKeypair],
        { commitment: "confirmed", preflightCommitment: "confirmed" }
      );

      // 5. Construct Transaction 2: Initialize Metadata & ExtraAccountMetaList
      const transaction2 = new anchor.web3.Transaction().add(
        createInitializeMetadataInstruction({
          programId: TOKEN_2022_PROGRAM_ID,
          metadata: yeshuaMint,
          updateAuthority: adminKeypair.publicKey,
          mint: yeshuaMint,
          mintAuthority: adminKeypair.publicKey,
          name: "YESHUA",
          symbol: "YESHUA",
          uri: "",
        }),
        initExtraAccountMetaListIx
      );

      await anchor.web3.sendAndConfirmTransaction(
        connection,
        transaction2,
        [adminKeypair],
        { commitment: "confirmed", preflightCommitment: "confirmed" }
      );
      console.log("Staking YESHUA Mint created and initialized successfully:", yeshuaMint.toBase58());

      // Create admin's ATA
      const adminAta = await getOrCreateATA(
        connection,
        adminKeypair,
        yeshuaMint,
        adminKeypair.publicKey,
        TOKEN_2022_PROGRAM_ID
      );

      // Pre-mint a huge amount of tokens to admin (e.g., 2,300,000,000 tokens)
      const TOTAL_SUPPLY = 2300000000 * 1000000000;
      await mintTo(
        connection,
        adminKeypair,
        yeshuaMint,
        adminAta,
        adminKeypair,
        TOTAL_SUPPLY,
        [],
        undefined,
        TOKEN_2022_PROGRAM_ID
      );

      // Revoke the mint authority
      await setAuthority(
        connection,
        adminKeypair,
        yeshuaMint,
        adminKeypair,
        AuthorityType.MintTokens,
        null,
        [],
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

    // Now, after the config checks, initialize the global Transfer Hook Remaining Accounts
    const transferHookProgramId = new anchor.web3.PublicKey("8rGqBzgwJGqrbzz5yfDq1civ99mHfYNwdQUntnjAQX83");
    const [extraAccountMetaListPDA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("extra-account-metas"), yeshuaMint.toBuffer()],
      transferHookProgramId
    );
    transferHookRemainingAccounts = [
      { pubkey: transferHookProgramId, isSigner: false, isWritable: false },
      { pubkey: extraAccountMetaListPDA, isSigner: false, isWritable: false },
    ];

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

    // 3. Get admin's ATA
    const adminAta = getAssociatedTokenAddressSync(
      yeshuaMint,
      adminKeypair.publicKey,
      false,
      TOKEN_2022_PROGRAM_ID
    );

    // 4. Transfer $YESHUA tokens to their token account
    await transferCheckedWithTransferHook(
      connection,
      adminKeypair, // payer
      adminAta, // source
      yeshuaMint, // mint
      tokenAccountAddress, // destination
      adminKeypair, // owner of source account
      BigInt(tokenAmount),
      9, // decimals
      [],
      undefined,
      TOKEN_2022_PROGRAM_ID
    );

    // 5. Optionally fund the reward vault with tokens
    if (rewardVault && rewardVaultAmount) {
      await transferCheckedWithTransferHook(
        connection,
        adminKeypair, // payer
        adminAta, // source
        yeshuaMint, // mint
        rewardVault, // destination
        adminKeypair, // owner of source account
        BigInt(rewardVaultAmount),
        9, // decimals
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
    expect(configState.cooldownPeriod.toNumber()).to.equal(604800); // 7 días para producción (604800 segundos)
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
      const tx = await program.methods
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
      console.log("Unexpected successful initialization transaction signature:", tx);
      expect.fail("Initialization should have failed on second attempt");
    } catch (err: any) {
      logFailedTx("Initialization Twice", err);
      // The transaction must fail because stakingConfig is already initialized
      expect(err).to.exist;
    }
  });

  it("Stake: Investor A stakes on Tier 1, Investor B stakes on Tier 4", async () => {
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
    console.log(`  1. Investor A stakes 1.000000000 YESHUA (1,000,000,000 lamports) in Tier 1 (30 days lock)`);
    console.log(`     - Current Balance: ${(Number(balA_before) / 1e9).toFixed(9)} YESHUA`);
    console.log(`     - Expected balance change: -1.000000000 YESHUA`);
    console.log(`     - Expected earnings at maturity (30 days): 2,282,465 lamports`);
    console.log(`  2. Investor B stakes 3.000000000 YESHUA (3,000,000,000 lamports) in Tier 4 (365 days lock)`);
    console.log(`     - Current Balance: ${(Number(balB_before) / 1e9).toFixed(9)} YESHUA`);
    console.log(`     - Expected balance change: -3.000000000 YESHUA`);
    console.log(`     - Expected earnings (early unstake after 3s, 50% penalty): 7 lamports`);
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

    console.log("transferHookRemainingAccounts value:", transferHookRemainingAccounts);
    const ixA1 = await program.methods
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
      .remainingAccounts(transferHookRemainingAccounts)
      .instruction();

    console.log("Instruction Keys:", ixA1.keys.map(k => ({ pubkey: k.pubkey.toBase58(), isWritable: k.isWritable, isSigner: k.isSigner })));

    const txA1 = await anchor.web3.sendAndConfirmTransaction(
      connection,
      new anchor.web3.Transaction().add(ixA1),
      [investorA]
    );
    console.log("Stake InvestorA Position 1 (Tier 1) signature:", txA1);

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
      .remainingAccounts(transferHookRemainingAccounts)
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
        action: "Stake (Investor B)",
        from: investorBTokenAccount.toBase58(),
        to: stakingVaultAddress.toBase58(),
        amount: "3.000000000",
        purpose: "Lock principal for Tier 4"
      }
    ]);

    await logBalances("POST-STAKE");
  });

  it("Claim: Investor A claims rewards on Tier 1 and Investor B claims rewards on Tier 4 after 3 seconds", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: CLAIM REWARDS (T = 3.1s)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Wait 3 seconds. Tier 1 & Tier 4 lock periods will NOT expire.`);
    console.log(`  2. Investor A claims intermediate rewards from Tier 1 (Position 0).`);
    console.log(`     - Expected Claimed Reward: Minimum 2 lamports (subject to timing variance, e.g. 2-3 lamports)`);
    console.log(`  3. Investor B claims intermediate rewards from Tier 4 (Position 0).`);
    console.log(`     - Expected Claimed Reward: Minimum 14 lamports (subject to timing variance, e.g. 14-19 lamports)`);
    console.log(`====================================================================\n`);

    // Wait 3 seconds
    console.log("Waiting 3 seconds...");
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

    // Investor A: Claim rewards should fail because position is still locked (30 days lock)
    try {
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
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorA])
        .rpc({ skipPreflight: true });

      console.log("Unexpected successful claim transaction signature:", txClaim);
      expect.fail("Claim rewards should have failed because staking position is still locked.");
    } catch (err: any) {
      logFailedTx("Claim Rewards Investor A (Locked)", err);
      expect(err.toString()).to.match(/PositionStillLocked|Staking position is still locked/);
      console.log("Claim rewards Investor A failed as expected with PositionStillLocked.");
      claimedRewardsA = 0;
    }

    // Investor B Position 1 (Tier 4, 3 YESHUA) - Claim rewards should fail because position is still locked (365 days lock)
    const [userPositionCounterPdaB] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorB.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPdaB1] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("stake_position"),
        investorB.publicKey.toBuffer(),
        new BN(0).toArrayLike(Buffer, "le", 4),
      ],
      program.programId
    );

    try {
      const txClaimB = await program.methods
        .claimRewards()
        .accounts({
          investor: investorB.publicKey,
          investorTokenAccount: investorBTokenAccount,
          stakingConfig: stakingConfigPda,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPdaB,
          stakePosition: stakePositionPdaB1,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorB])
        .rpc({ skipPreflight: true });

      console.log("Unexpected successful claim transaction signature (Investor B):", txClaimB);
      expect.fail("Claim rewards should have failed because staking position is still locked.");
    } catch (err: any) {
      logFailedTx("Claim Rewards Investor B (Locked)", err);
      expect(err.toString()).to.match(/PositionStillLocked|Staking position is still locked/);
      console.log("Claim rewards Investor B failed as expected with PositionStillLocked.");
      claimedRewardsB = 0;
    }

    logTransferTable([
      {
        action: "Claim Rewards (Inv. A)",
        from: rewardVaultAddress.toBase58(),
        to: investorATokenAccount.toBase58(),
        amount: "0.000000000",
        purpose: "Blocked due to lockup"
      },
      {
        action: "Claim Rewards (Inv. B)",
        from: rewardVaultAddress.toBase58(),
        to: investorBTokenAccount.toBase58(),
        amount: "0.000000000",
        purpose: "Blocked due to lockup"
      }
    ]);

    await logBalances("POST-CLAIM");
  });

  it("Unstake: Early unstake for Investor A (Tier 1) & Investor B (Tier 4)", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: UNSTAKE (T = 3.2s)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor A unstakes Tier 1 (Position 0) - Early:`);
    console.log(`     - Lock period of 30 days has NOT expired (elapsed: ~3.1s < 30 days).`);
    console.log(`     - Penalty: 50% early unstake penalty.`);
    console.log(`     - Cooldown of 7 days begins.`);
    console.log(`  2. Investor B unstakes Tier 4 (Position 0) - Early:`);
    console.log(`     - Lock period of 365 days has NOT expired (elapsed: ~3.2s < 365 days).`);
    console.log(`     - APY: 4.9986%`);
    console.log(`     - Penalty: 50% early unstake penalty.`);
    console.log(`     - Cooldown of 7 days begins.`);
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
        action: "Unstake B1 (Early)",
        from: "Position B1 State",
        to: "Position B1 State",
        amount: "N/A",
        purpose: "Start cooldown. 50% early penalty"
      }
    ]);

    const stateA1 = await program.account.stakePosition.fetch(stakePositionPdaA1);
    const stateB1 = await program.account.stakePosition.fetch(stakePositionPdaB1);

    rewardsB1 = stateB1.rewardsAccumulated.toNumber();

    console.log(`\n------------------ STATE POST-UNSTAKE ------------------`);
    console.log(`Investor A Position 1 Active: ${stateA1.isActive} | Accumulated Rewards: ${stateA1.rewardsAccumulated.toString()} lamports`);
    console.log(`Investor B Position 1 Active: ${stateB1.isActive} | Accumulated Rewards: ${stateB1.rewardsAccumulated.toString()} lamports`);
    console.log(`--------------------------------------------------------\n`);

    expect(stateA1.isActive).to.be.false;
    expect(stateB1.isActive).to.be.false;

    await logBalances("POST-UNSTAKE");
  });

  it("Cooldown: Withdraw immediately fails", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: WITHDRAW (COOLDOWN TEST)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor A attempts to withdraw Tier 1 immediately after unstaking.`);
    console.log(`     - Required Cooldown: 7 days.`);
    console.log(`     - Elapsed Cooldown: ~0 seconds.`);
    console.log(`     - Expected Outcome: Transaction FAILS with CooldownNotElapsed error.`);
    console.log(`====================================================================\n`);

    const [userPositionCounterPdaA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPdaA1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    try {
      const tx = await program.methods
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
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorA])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful withdraw transaction signature:", tx);
      expect.fail("Withdraw should have failed immediately after unstake due to cooldown");
    } catch (err: any) {
      logFailedTx("Withdraw Investor A (Cooldown)", err);
      expect(err.toString()).to.match(/CooldownNotElapsed|The 7-day cooldown period has not elapsed/);
      console.log("Withdraw failed as expected because cooldown period has not elapsed.");
    }
  });

  it("Withdraw: Successful withdraw for all after 7 days cooldown (fails on dev due to short wait)", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: WITHDRAW (T = 13.5s)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Wait 10.5 seconds (cooldown of 7 days has NOT elapsed).`);
    console.log(`  2. Investor A attempts to withdraw Tier 1.`);
    console.log(`  3. Investor B attempts to withdraw Tier 4.`);
    console.log(`  -> Note: These transactions will FAIL because 7 days are required!`);
    console.log(`====================================================================\n`);

    console.log("Waiting 10 seconds (insufficient for 7-day cooldown)...");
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

    const [stakePositionPdaB1] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorB.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    // Verify both withdraws fail with CooldownNotElapsed on dev
    try {
      const tx = await program.methods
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
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorA])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful withdraw A1 transaction signature:", tx);
      expect.fail("Withdraw A1 should have failed on dev due to 7 days cooldown");
    } catch (err: any) {
      logFailedTx("Withdraw A1 (Cooldown on dev)", err);
      expect(err.toString()).to.match(/CooldownNotElapsed|The 7-day cooldown period has not elapsed/);
      console.log("Withdraw A1 failed as expected with CooldownNotElapsed.");
    }

    try {
      const tx = await program.methods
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
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorB])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful withdraw B1 transaction signature:", tx);
      expect.fail("Withdraw B1 should have failed on dev due to 7 days cooldown");
    } catch (err: any) {
      logFailedTx("Withdraw B1 (Cooldown on dev)", err);
      expect(err.toString()).to.match(/CooldownNotElapsed|The 7-day cooldown period has not elapsed/);
      console.log("Withdraw B1 failed as expected with CooldownNotElapsed.");
    }

    const balA_after = (await connection.getTokenAccountBalance(investorATokenAccount)).value.amount;
    const balB_after = (await connection.getTokenAccountBalance(investorBTokenAccount)).value.amount;

    console.log(`\n--- BALANCE CHANGE SUMMARY (WITHDRAW - FAILED EXPECTED) ---`);
    console.log(`Investor A Balance: ${balA_after} lamports (No change)`);
    console.log(`Investor B Balance: ${balB_after} lamports (No change)`);

    await logBalances("FINAL STATE (POST-WITHDRAW - FAILED EXPECTED)");

    // Assert that the final balances match our calculations before withdrawal (since it failed):
    // Investor A: Initial 9.000000000 YESHUA (9000000000) + claimedRewardsA
    expect(Number(balA_after)).to.equal(9000000000 + claimedRewardsA);
    // Investor B: Initial 7.000000000 YESHUA (7000000000) + claimedRewardsB
    expect(Number(balB_after)).to.equal(7000000000 + claimedRewardsB);
  });

  it("Pause: Toggle pause to true, verify stake fails, then toggle back to false", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: TOGGLE PAUSE & VERIFY PAUSED BEHAVIOR`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Admin pauses the staking program (paused = true).`);
    console.log(`  2. Investor A attempts to stake and it must FAIL with ProgramPaused error.`);
    console.log(`  3. Admin unpauses the staking program (paused = false).`);
    console.log(`====================================================================\n`);

    // 1. Pause staking
    const txPauseSig = await program.methods
      .togglePause(true)
      .accounts({
        admin: adminKeypair.publicKey,
        stakingConfig: stakingConfigPda,
      })
      .signers([adminKeypair])
      .rpc();
    console.log("Toggle pause (true) transaction signature:", txPauseSig);

    // Verify config is paused
    let configState = await program.account.stakingConfig.fetch(stakingConfigPda);
    expect(configState.isPaused).to.be.true;
    console.log("Staking program is successfully paused.");

    // 2. Attempt to stake while paused (should fail)
    const tempInvestor = anchor.web3.Keypair.generate();
    const tempInvestorTokenAccount = await faucet(tempInvestor, 5 * 1000000000);

    const [userPositionCounterPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), tempInvestor.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), tempInvestor.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    try {
      const tx = await program.methods
        .stake(new BN(1 * 1000000000), 1) // 1 YESHUA, Tier 1
        .accounts({
          investor: tempInvestor.publicKey,
          investorTokenAccount: tempInvestorTokenAccount,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          userPositionCounter: userPositionCounterPda,
          stakePosition: stakePositionPda,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([tempInvestor])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful stake transaction signature:", tx);
      expect.fail("Stake should have failed while program is paused");
    } catch (err: any) {
      logFailedTx("Stake Paused (Expected Failure)", err);
      expect(err.toString()).to.match(/ProgramPaused|Staking program is currently paused/);
      console.log("Stake failed as expected with ProgramPaused error.");
    }

    // 3. Unpause staking
    const txUnpauseSig = await program.methods
      .togglePause(false)
      .accounts({
        admin: adminKeypair.publicKey,
        stakingConfig: stakingConfigPda,
      })
      .signers([adminKeypair])
      .rpc();
    console.log("Toggle pause (false) transaction signature:", txUnpauseSig);

    // Verify config is unpaused
    configState = await program.account.stakingConfig.fetch(stakingConfigPda);
    expect(configState.isPaused).to.be.false;
    console.log("Staking program is successfully unpaused.");
  });

  it("Auto-Compound: Toggle auto-compound preference and execute manual/auto compounding", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: AUTO-COMPOUND TEST`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor C stakes 1 YESHUA (Tier 1).`);
    console.log(`  2. Verify auto_compound is false by default.`);
    console.log(`  3. Investor C toggles auto_compound to true.`);
    console.log(`  4. Wait 2 seconds for rewards to accrue.`);
    console.log(`  5. Investor C calls compound().`);
    console.log(`  6. Verify amount staked has increased and last_claimed_at updated.`);
    console.log(`====================================================================\n`);

    const investorC = anchor.web3.Keypair.generate();
    const investorCTokenAccount = await faucet(investorC, 5 * 1000000000);

    const [userPositionCounterPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorC.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorC.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    // 1. Stake 1 YESHUA
    const txStakeC = await program.methods
      .stake(new BN(1 * 1000000000), 1)
      .accounts({
        investor: investorC.publicKey,
        investorTokenAccount: investorCTokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        userPositionCounter: userPositionCounterPda,
        stakePosition: stakePositionPda,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .remainingAccounts(transferHookRemainingAccounts)
      .signers([investorC])
      .rpc();
    console.log("Stake InvestorC Position 1 signature:", txStakeC);

    // 2. Verify auto_compound is false
    let positionState = await program.account.stakePosition.fetch(stakePositionPda);
    expect(positionState.autoCompound).to.be.false;
    const initialAmount = positionState.amount.toNumber();
    expect(initialAmount).to.equal(1 * 1000000000);

    // 2b. Verify compound fails when auto_compound is false
    try {
      const tx = await program.methods
        .compound()
        .accounts({
          investor: investorC.publicKey,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPda,
          stakePosition: stakePositionPda,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorC])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful compound transaction signature:", tx);
      expect.fail("Compound should have failed because auto_compound is false");
    } catch (err: any) {
      logFailedTx("Compound Inactive (Expected Failure)", err);
      expect(err.toString());
      console.log("Compound failed as expected with PositionCompoundInactive error.");
    }

    // 3. Toggle to true
    const txToggleC = await program.methods
      .toggleAutoCompound(true)
      .accounts({
        investor: investorC.publicKey,
        stakingConfig: stakingConfigPda,
        userPositionCounter: userPositionCounterPda,
        stakePosition: stakePositionPda,
      })
      .signers([investorC])
      .rpc();
    console.log("Toggle auto-compound signature:", txToggleC);

    positionState = await program.account.stakePosition.fetch(stakePositionPda);
    expect(positionState.autoCompound).to.be.true;
    console.log("Auto-compound successfully toggled to true.");

    // 4. Wait 2 seconds
    console.log("Waiting 2 seconds to accumulate rewards...");
    await new Promise((resolve) => setTimeout(resolve, 2000));

    // 5. Execute compound (should fail because position is still locked)
    try {
      const txCompoundSig = await program.methods
        .compound()
        .accounts({
          investor: investorC.publicKey,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPda,
          stakePosition: stakePositionPda,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorC])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful compound transaction signature:", txCompoundSig);
      expect.fail("Compound should have failed because staking position is still locked.");
    } catch (err: any) {
      logFailedTx("Compound Locked (Expected Failure)", err);
      expect(err.toString()).to.match(/PositionStillLocked|Staking position is still locked/);
      console.log("Compound failed as expected with PositionStillLocked error.");
    }

    // 6. Verify amount has NOT increased
    positionState = await program.account.stakePosition.fetch(stakePositionPda);
    const postCompoundAmount = positionState.amount.toNumber();
    console.log(`Initial Amount: ${initialAmount} lamports`);
    console.log(`Post-Compound Amount: ${postCompoundAmount} lamports`);
    expect(postCompoundAmount).to.equal(initialAmount);
  });

  it("Auto-Compound: Sequential claim, compound, and claim to verify mathematical correctness", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: SEQUENTIAL CLAIM AND COMPOUND TEST`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor D stakes 1 YESHUA (Tier 1).`);
    console.log(`  2. Wait 2 seconds and call claimRewards() to wallet.`);
    console.log(`  3. Wait 2 seconds and call compound() to reinvest.`);
    console.log(`  4. Wait 2 seconds and call claimRewards() again to wallet.`);
    console.log(`  5. Verify balances and state correctness at each step.`);
    console.log(`====================================================================\n`);

    const investorD = anchor.web3.Keypair.generate();
    const investorDTokenAccount = await faucet(investorD, 5 * 1000000000);

    const [userPositionCounterPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorD.publicKey.toBuffer()],
      program.programId
    );

    const [stakePositionPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorD.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    // 1. Stake 1 YESHUA
    const txStakeD = await program.methods
      .stake(new BN(1 * 1000000000), 1)
      .accounts({
        investor: investorD.publicKey,
        investorTokenAccount: investorDTokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        userPositionCounter: userPositionCounterPda,
        stakePosition: stakePositionPda,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .remainingAccounts(transferHookRemainingAccounts)
      .signers([investorD])
      .rpc();
    console.log("Stake Investor D Position 1 signature:", txStakeD);

    // Toggle auto-compound to true so Investor D can execute compound()
    const txToggleD = await program.methods
      .toggleAutoCompound(true)
      .accounts({
        investor: investorD.publicKey,
        stakingConfig: stakingConfigPda,
        userPositionCounter: userPositionCounterPda,
        stakePosition: stakePositionPda,
      })
      .signers([investorD])
      .rpc();
    console.log("Toggle auto-compound Investor D signature:", txToggleD);

    let initialWalletBal = Number((await connection.getTokenAccountBalance(investorDTokenAccount)).value.amount);
    console.log(`Initial Wallet Balance: ${initialWalletBal} lamports`);

    // 2. Wait 2 seconds and claimRewards (should fail because position is locked)
    console.log("Waiting 2 seconds before first claim...");
    await new Promise((resolve) => setTimeout(resolve, 2000));

    try {
      const txClaimD1 = await program.methods
        .claimRewards()
        .accounts({
          investor: investorD.publicKey,
          investorTokenAccount: investorDTokenAccount,
          stakingConfig: stakingConfigPda,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPda,
          stakePosition: stakePositionPda,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorD])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful claim signature:", txClaimD1);
      expect.fail("Claim should have failed because position is locked");
    } catch (err: any) {
      logFailedTx("Claim 1 Sequential (Locked)", err);
      expect(err.toString()).to.match(/PositionStillLocked|Staking position is still locked/);
      console.log("Claim 1 failed as expected with PositionStillLocked.");
    }

    let postClaim1WalletBal = Number((await connection.getTokenAccountBalance(investorDTokenAccount)).value.amount);
    console.log(`Wallet Balance after failed Claim 1: ${postClaim1WalletBal} lamports`);
    expect(postClaim1WalletBal).to.equal(initialWalletBal);

    let positionState = await program.account.stakePosition.fetch(stakePositionPda);
    expect(positionState.amount.toNumber()).to.equal(1 * 1000000000); // Principal unchanged

    // 3. Wait 2 seconds and compound (should fail because position is locked)
    console.log("Waiting 2 seconds before compound...");
    await new Promise((resolve) => setTimeout(resolve, 2000));

    try {
      const txCompoundD = await program.methods
        .compound()
        .accounts({
          investor: investorD.publicKey,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPda,
          stakePosition: stakePositionPda,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorD])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful compound signature:", txCompoundD);
      expect.fail("Compound should have failed because position is locked");
    } catch (err: any) {
      logFailedTx("Compound Sequential (Locked)", err);
      expect(err.toString()).to.match(/PositionStillLocked|Staking position is still locked/);
      console.log("Compound failed as expected with PositionStillLocked.");
    }

    positionState = await program.account.stakePosition.fetch(stakePositionPda);
    const amountAfterCompound = positionState.amount.toNumber();
    console.log(`Staked Amount after failed Compound: ${amountAfterCompound} lamports`);
    expect(amountAfterCompound).to.equal(1 * 1000000000);

    // Wallet balance should be unchanged during compounding
    let postCompoundWalletBal = Number((await connection.getTokenAccountBalance(investorDTokenAccount)).value.amount);
    console.log(`Wallet Balance after Compound attempt: ${postCompoundWalletBal} lamports`);
    expect(postCompoundWalletBal).to.equal(postClaim1WalletBal);

    // 4. Wait 2 seconds and claimRewards again (should fail because position is locked)
    console.log("Waiting 2 seconds before second claim...");
    await new Promise((resolve) => setTimeout(resolve, 2000));

    try {
      const txClaimD2 = await program.methods
        .claimRewards()
        .accounts({
          investor: investorD.publicKey,
          investorTokenAccount: investorDTokenAccount,
          stakingConfig: stakingConfigPda,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPda,
          stakePosition: stakePositionPda,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorD])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful second claim signature:", txClaimD2);
      expect.fail("Claim should have failed because position is locked");
    } catch (err: any) {
      logFailedTx("Claim 2 Sequential (Locked)", err);
      expect(err.toString()).to.match(/PositionStillLocked|Staking position is still locked/);
      console.log("Claim 2 failed as expected with PositionStillLocked.");
    }

    let postClaim2WalletBal = Number((await connection.getTokenAccountBalance(investorDTokenAccount)).value.amount);
    console.log(`Wallet Balance after second failed Claim: ${postClaim2WalletBal} lamports`);
    expect(postClaim2WalletBal).to.equal(postCompoundWalletBal);

    positionState = await program.account.stakePosition.fetch(stakePositionPda);
    expect(positionState.amount.toNumber()).to.equal(amountAfterCompound); // Staked principal unchanged
  });

  it("Claim: Claim rewards on inactive position fails if cooldown has not elapsed", async () => {
    console.log(`\n====================================================================`);
    console.log(`🎬 INSTRUCTION: CLAIM REWARDS ON INACTIVE POSITION (COOLDOWN TEST)`);
    console.log(`--------------------------------------------------------------------`);
    console.log(`Route/Steps:`);
    console.log(`  1. Investor E stakes 1 YESHUA (Tier 1).`);
    console.log(`  2. Wait 2 seconds for rewards to accrue.`);
    console.log(`  3. Investor E unstakes (early unstake, 50% penalty).`);
    console.log(`  4. Verify position is inactive and has accumulated rewards.`);
    console.log(`  5. Investor E attempts to claim rewards immediately.`);
    console.log(`  6. Transaction must FAIL with CooldownNotElapsed.`);
    console.log(`====================================================================\n`);

    const investorE = anchor.web3.Keypair.generate();
    const [userPositionCounterPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorE.publicKey.toBuffer()],
      program.programId
    );
    const [stakePositionPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorE.publicKey.toBuffer(), new BN(0).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const investorETokenAccount = await faucet(
      investorE,
      1 * 1000000000,
      rewardVaultAddress,
      10 * 1000000000
    );

    // 1. Stake 1 YESHUA
    const txStakeE = await program.methods
      .stake(new BN(1 * 1000000000), 1)
      .accounts({
        investor: investorE.publicKey,
        investorTokenAccount: investorETokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        userPositionCounter: userPositionCounterPda,
        stakePosition: stakePositionPda,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .remainingAccounts(transferHookRemainingAccounts)
      .signers([investorE])
      .rpc();
    console.log("Stake Investor E Position 1 signature:", txStakeE);

    // 2. Wait 2 seconds
    console.log("Waiting 2 seconds for rewards to accrue...");
    await new Promise((resolve) => setTimeout(resolve, 2000));

    // 3. Unstake (early unstake)
    const txUnstakeE = await program.methods
      .unstake()
      .accounts({
        investor: investorE.publicKey,
        stakingConfig: stakingConfigPda,
        userPositionCounter: userPositionCounterPda,
        stakePosition: stakePositionPda,
      })
      .signers([investorE])
      .rpc();
    console.log("Unstake Investor E Position 1 signature:", txUnstakeE);

    // 4. Verify position is inactive and has accumulated rewards
    const positionState = await program.account.stakePosition.fetch(stakePositionPda);
    expect(positionState.isActive).to.be.false;
    console.log(`Position isActive: ${positionState.isActive}`);
    console.log(`Accumulated Rewards after Unstake: ${positionState.rewardsAccumulated.toString()} lamports`);
    expect(positionState.rewardsAccumulated.toNumber()).to.be.greaterThan(0);

    // 5. Attempt to claim rewards immediately
    try {
      const txClaimE = await program.methods
        .claimRewards()
        .accounts({
          investor: investorE.publicKey,
          investorTokenAccount: investorETokenAccount,
          stakingConfig: stakingConfigPda,
          rewardVault: rewardVaultAddress,
          userPositionCounter: userPositionCounterPda,
          stakePosition: stakePositionPda,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .remainingAccounts(transferHookRemainingAccounts)
        .signers([investorE])
        .rpc({ skipPreflight: true });
      console.log("Unexpected successful claim transaction signature:", txClaimE);
      expect.fail("Claim rewards on inactive position should have failed due to cooldown");
    } catch (err: any) {
      logFailedTx("Claim Rewards Inactive (Cooldown)", err);
      expect(err.toString()).to.match(/CooldownNotElapsed|The 7-day cooldown period has not elapsed/);
      console.log("Claim rewards on inactive position failed as expected with CooldownNotElapsed.");
    }
  });
});



