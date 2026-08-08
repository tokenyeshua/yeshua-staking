use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("Requested tier does not exist.")]
    InvalidTier,
    #[msg("Stake amount must be greater than zero.")]
    InvalidAmount,
    #[msg("Math overflow in counter.")]
    MathOverflow,
    #[msg("Position is already inactive.")]
    PositionAlreadyInactive,
    #[msg("Position is still active, unstake is required first.")]
    PositionStillActive,
    #[msg("Position does not have auto-compound active.")]
    PositionCompoundInactive,
    #[msg("The 7-day cooldown period has not elapsed.")]
    CooldownNotElapsed,
    #[msg("Staking program is currently paused.")]
    ProgramPaused,
    #[msg("Unauthorized to perform this action.")]
    Unauthorized,
    #[msg("Only authorized admin can perform this action.")]
    UnauthorizedAdmin,
    #[msg("Invalid token mint provided.")]
    WrongYeshuaMint,
    #[msg("Invalid staking vault provided.")]
    UnauthorizedStakingVault,
    #[msg("Freeze authority not revoked")]
    FreezeAuthorityNotRevoked,
    #[msg("Unsupported mint extension")]
    UnsupportedMintExtension,
    #[msg("Invalid transfer hook")]
    InvalidTransferHook,
    #[msg("Insufficient balance in reward vault.")]
    InsufficientRewardVaultBalance,
    #[msg("Staking position is still locked.")]
    PositionStillLocked,
}
