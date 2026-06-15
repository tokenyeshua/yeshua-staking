pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;
use instructions::*;
use state::*;
pub mod errors;

declare_id!("EzM882qdtv2yhFAqvjDMGVdLmjdk9jXJqG1hKgZ45Ke5");

#[program]
pub mod yeshua_staking_program {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>) -> Result<()> {
        instructions::init_config(ctx)
    }

    pub fn stake(ctx: Context<Stake>, amount: u64, tier_id: u8) -> Result<()> {
        instructions::stake(ctx, amount, tier_id)
    }

    // pub fn claim_rewards(ctx: Context<ClaimRewards>) -> Result<()> {
    //     instructions::claim_rewards(ctx)
    // }
}
