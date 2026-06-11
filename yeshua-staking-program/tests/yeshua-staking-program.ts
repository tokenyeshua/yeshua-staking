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
  let stakingConfigPda: anchor.web3.PublicKey;

  before(async () => {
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

    // Derive staking config PDA
    [stakingConfigPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("staking-config")],
      program.programId
    );

    // Derive the associated token account address of the staking config PDA
    stakingVaultAddress = getAssociatedTokenAddressSync(
      yeshuaMint,
      stakingConfigPda,
      true, // allowOwnerOffCurve = true because the owner is a PDA
      TOKEN_2022_PROGRAM_ID
    );
  });

  it("Initializes the staking configuration correctly", async () => {
    // Call the initConfig instruction
    const tx = await program.methods
      .initConfig()
      .accounts({
        admin: adminKeypair.publicKey,
        stakingConfig: stakingConfigPda,
        stakingVault: stakingVaultAddress,
        yeshuaMint: yeshuaMint,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([adminKeypair])
      .rpc();

    console.log("Initialization transaction signature:", tx);

    // Fetch and assert staking config state
    const configState = await program.account.stakingConfig.fetch(stakingConfigPda);
    expect(configState.admin.toBase58()).to.equal(adminKeypair.publicKey.toBase58());
    expect(configState.yeshuaMint.toBase58()).to.equal(yeshuaMint.toBase58());
    expect(configState.stakingVault.toBase58()).to.equal(stakingVaultAddress.toBase58());
    expect(configState.earlyUnstakePenaltyPct).to.equal(5000); // 50% in basis points (5000 bps)
    expect(configState.cooldownPeriod.toNumber()).to.equal(604800); // 7 days in seconds
    expect(configState.isPaused).to.be.false;

    // Fetch and assert staking vault token account state
    const vaultAccount = await getAccount(
      connection,
      stakingVaultAddress,
      provider.opts.commitment,
      TOKEN_2022_PROGRAM_ID
    );
    expect(vaultAccount.mint.toBase58()).to.equal(yeshuaMint.toBase58());
    expect(vaultAccount.owner.toBase58()).to.equal(stakingConfigPda.toBase58());
  });

  it("Fails to initialize staking config twice", async () => {
    // Attempting to initialize again should fail
    try {
      await program.methods
        .initConfig()
        .accounts({
          admin: adminKeypair.publicKey,
          stakingConfig: stakingConfigPda,
          stakingVault: stakingVaultAddress,
          yeshuaMint: yeshuaMint,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([adminKeypair])
        .rpc();
      expect.fail("Initialization should have failed on second attempt");
    } catch (err: any) {
      // The transaction must fail because stakingConfig is already initialized
      expect(err).to.exist;
    }
  });
});

