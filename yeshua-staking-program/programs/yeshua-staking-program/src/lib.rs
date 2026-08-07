pub mod instructions;
pub mod state;
pub mod utils;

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

    pub fn stake<'info>(ctx: Context<'_, '_, '_, 'info, Stake<'info>>, amount: u64, tier_id: u8) -> Result<()> {
        instructions::stake(ctx, amount, tier_id)
    }

    pub fn claim_rewards<'info>(ctx: Context<'_, '_, '_, 'info, ClaimRewards<'info>>) -> Result<()> {
        instructions::claim_rewards(ctx)
    }

    pub fn unstake(ctx: Context<Unstake>) -> Result<()> {
        instructions::unstake(ctx)
    }

    pub fn withdraw<'info>(ctx: Context<'_, '_, '_, 'info, Withdraw<'info>>) -> Result<()> {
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

    pub fn compound<'info>(ctx: Context<'_, '_, '_, 'info, Compound<'info>>) -> Result<()> {
        instructions::compound(ctx)
    }
}
