pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;
use instructions::*;
pub mod constants;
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

    pub fn claim_rewards(ctx: Context<ClaimRewards>) -> Result<()> {
        instructions::claim_rewards(ctx)
    }

    pub fn unstake(ctx: Context<Unstake>) -> Result<()> {
        instructions::unstake(ctx)
    }

    pub fn withdraw(ctx: Context<Withdraw>) -> Result<()> {
        instructions::withdraw(ctx)
    }

    pub fn toggle_pause(ctx: Context<TogglePause>, paused: bool) -> Result<()> {
        instructions::toggle_pause(ctx, paused)
    }

    pub fn toggle_auto_compound(
        ctx: Context<ToggleAutoCompound>,
        auto_compound: bool,
    ) -> Result<()> {
        instructions::toggle_auto_compound(ctx, auto_compound)
    }

    pub fn compound(ctx: Context<Compound>) -> Result<()> {
        instructions::compound(ctx)
    }
}
