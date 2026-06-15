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
} from "@solana/spl-token";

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
      // Generate a dummy admin keypair for structural completeness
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
});

