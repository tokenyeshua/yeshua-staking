use super::tier::*;
use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct StakingConfig {
    pub admin: Pubkey,       // Wallet / Multisig with authority to modify configuration
    pub yeshua_mint: Pubkey, // $YESHUA token Mint
    pub staking_vault: Pubkey, // PDA vault storing tokens in custody
    pub reward_vault: Pubkey, // PDA vault storing tokens for rewards
    pub early_unstake_penalty_pct: u16, // Early unstake penalty in basis points (e.g. 5000 for 50%)
    pub cooldown_period: i64, // Cooldown period in seconds (e.g. 7 days = 604800)
    pub is_paused: bool,     // Emergency switch (circuit breaker)
    #[max_len(4)]
    pub tier_list: Vec<Tier>,
    pub bump: u8,
}
