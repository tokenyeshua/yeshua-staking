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
  getOrCreateAssociatedTokenAccount,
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
    const tokenAccount = await getOrCreateAssociatedTokenAccount(
      connection,
      adminKeypair, // payer
      yeshuaMint,
      investor.publicKey,
      false, // allowOwnerOffCurve
      "confirmed",
      undefined,
      TOKEN_2022_PROGRAM_ID
    );

    // 3. Mint $YESHUA tokens to their token account
    await mintTo(
      connection,
      adminKeypair, // payer
      yeshuaMint,
      tokenAccount.address,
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

    return tokenAccount.address;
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

    console.log(`\n--- BALANCES ANTES DEL STAKE ---`);
    console.log(`Investor A Token Account Balance: ${new BN(balA_before).toString()} lamports`);
    console.log(`Investor B Token Account Balance: ${new BN(balB_before).toString()} lamports`);
    console.log(`--------------------------------\n`);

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
  });

  it("Claim: Investor A claims rewards on Tier 1 after 3 seconds", async () => {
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
  });

  it("Unstake: Early unstakes for Investor A (Tier 2) & Investor B (Tier 4), and on-time unstake for Investor A (Tier 1)", async () => {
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

    expect(stateA1.isActive).to.be.false;
    expect(stateA2.isActive).to.be.false;
    expect(stateB1.isActive).to.be.false;
  });

  it("Cooldown: Withdraw immediately fails", async () => {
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
  });
});


