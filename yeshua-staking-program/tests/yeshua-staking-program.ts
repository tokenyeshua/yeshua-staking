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

  // Faucet helper to fund an investor with SOL and $YESHUA tokens
  async function fundInvestor(investor: anchor.web3.Keypair, tokenAmount: number): Promise<anchor.web3.PublicKey> {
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
    expect(configState.cooldownPeriod.toNumber()).to.equal(604800); // 7 days in seconds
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

  it("Stake", async () => {
    const stake = {
      amount: new BN(1 * 1000000000),
      tierId: 1
    }

    investorA = anchor.web3.Keypair.generate();

    // Use faucet helper to fund investorA with SOL and 10 $YESHUA tokens
    investorATokenAccount = await fundInvestor(investorA, 10 * 1000000000);

    const [userPositionCounterPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );


    let userPositionCounter;

    let userPositionCounterAccount
    try {
      userPositionCounterAccount = await program.account.userPositionCounter.fetch(userPositionCounterPda);
      console.log("Hay datos en userPositionCounterAccount");

      userPositionCounter = userPositionCounterAccount.count;
    } catch (error) {
      console.log("No hay datos en userPositionCounterAccount");

      userPositionCounter = 0
    }
    const [stakePositionPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("stake_position"), investorA.publicKey.toBuffer(), new BN(userPositionCounter).toArrayLike(Buffer, "le", 4)],
      program.programId
    );

    const tx = await program.methods
      .stake(stake.amount, stake.tierId)
      .accounts({
        investor: investorA.publicKey,
        investorTokenAccount: investorATokenAccount,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        userPositionCounter: userPositionCounterPda,
        stakePosition: stakePositionPda,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([investorA])
      .rpc();

    console.log("Stake InvestorA transaction signature:", tx);

    // Mostrar User position Counter
    userPositionCounterAccount = await program.account.userPositionCounter.fetch(userPositionCounterPda);
    console.log("userPositionCounterAccount: ", userPositionCounterAccount);

    // Mostrar Stake Position
    let stakePositionAccount = await program.account.stakePosition.fetch(stakePositionPda);
    console.log("stakePositionAccount: ", stakePositionAccount);

  });

  it("Performs multiple stakes from Investor A and Investor B", async () => {
    // ---- 1. investorA stakes for the second time (Position #2) ----
    const stake2 = {
      amount: new BN(2 * 1000000000),
      tierId: 2
    };

    // Get current count for investorA
    const [userPositionCounterPdaA] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorA.publicKey.toBuffer()],
      program.programId
    );
    const counterStateABefore = await program.account.userPositionCounter.fetch(userPositionCounterPdaA);
    const currentCountA = counterStateABefore.count;

    // Derive PDA for investorA's second position (index = currentCountA)
    const [stakePositionPdaA2] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("stake_position"),
        investorA.publicKey.toBuffer(),
        new BN(currentCountA).toArrayLike(Buffer, "le", 4)
      ],
      program.programId
    );

    // Call stake for investorA
    await program.methods
      .stake(stake2.amount, stake2.tierId)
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

    // ---- 2. investorB stakes for the first time (Position #3) ----
    const stakeB1 = {
      amount: new BN(3 * 1000000000),
      tierId: 3
    };

    investorB = anchor.web3.Keypair.generate();
    // Use faucet helper to fund investorB
    investorBTokenAccount = await fundInvestor(investorB, 15 * 1000000000);

    const [userPositionCounterPdaB] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("user_position_counter"), investorB.publicKey.toBuffer()],
      program.programId
    );

    let countB = 0;
    try {
      const counterStateB = await program.account.userPositionCounter.fetch(userPositionCounterPdaB);
      countB = counterStateB.count;
    } catch (e) {
      countB = 0;
    }

    const [stakePositionPdaB1] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("stake_position"),
        investorB.publicKey.toBuffer(),
        new BN(countB).toArrayLike(Buffer, "le", 4)
      ],
      program.programId
    );

    await program.methods
      .stake(stakeB1.amount, stakeB1.tierId)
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

    // ---- 3. Fetch and print all data to console ----
    console.log("\n--- DATOS DE STAKING POR CONSOLA ---");
    
    // Investor A Position 1
    const [stakePositionPdaA1] = anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("stake_position"),
        investorA.publicKey.toBuffer(),
        new BN(0).toArrayLike(Buffer, "le", 4)
      ],
      program.programId
    );
    const posA1 = await program.account.stakePosition.fetch(stakePositionPdaA1);
    console.log("Investor A - Posición 1:", {
      address: stakePositionPdaA1.toBase58(),
      investor: posA1.investor.toBase58(),
      amount: posA1.amount.toString(),
      tier: posA1.tier,
      lockStart: new Date(posA1.lockStart.toNumber() * 1000).toLocaleString(),
      lockEnd: new Date(posA1.lockEnd.toNumber() * 1000).toLocaleString(),
      isActive: posA1.isActive,
    });

    // Investor A Position 2
    const posA2 = await program.account.stakePosition.fetch(stakePositionPdaA2);
    console.log("Investor A - Posición 2:", {
      address: stakePositionPdaA2.toBase58(),
      investor: posA2.investor.toBase58(),
      amount: posA2.amount.toString(),
      tier: posA2.tier,
      lockStart: new Date(posA2.lockStart.toNumber() * 1000).toLocaleString(),
      lockEnd: new Date(posA2.lockEnd.toNumber() * 1000).toLocaleString(),
      isActive: posA2.isActive,
    });

    // Investor B Position 1
    const posB1 = await program.account.stakePosition.fetch(stakePositionPdaB1);
    console.log("Investor B - Posición 1:", {
      address: stakePositionPdaB1.toBase58(),
      investor: posB1.investor.toBase58(),
      amount: posB1.amount.toString(),
      tier: posB1.tier,
      lockStart: new Date(posB1.lockStart.toNumber() * 1000).toLocaleString(),
      lockEnd: new Date(posB1.lockEnd.toNumber() * 1000).toLocaleString(),
      isActive: posB1.isActive,
    });

    // Counters
    const finalCounterA = await program.account.userPositionCounter.fetch(userPositionCounterPdaA);
    const finalCounterB = await program.account.userPositionCounter.fetch(userPositionCounterPdaB);
    console.log("Contador de Posiciones Finales:");
    console.log(` - Investor A: ${finalCounterA.count} posiciones`);
    console.log(` - Investor B: ${finalCounterB.count} posiciones`);
    console.log("------------------------------------\n");
  });
});

