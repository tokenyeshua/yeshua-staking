use crate::state::*;
use crate::errors::ErrorCode;
use anchor_lang::prelude::*;

pub fn toggle_pause(ctx: Context<TogglePause>, paused: bool) -> Result<()> {
    let staking_config = &mut ctx.accounts.staking_config;
    staking_config.is_paused = paused;
    msg!("Staking pause status updated to: {}", paused);
    Ok(())
}

#[derive(Accounts)]
pub struct TogglePause<'info> {
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [b"staking_config"],
        bump = staking_config.bump,
        constraint = staking_config.admin == admin.key() @ ErrorCode::Unauthorized
    )]
    pub staking_config: Account<'info, StakingConfig>,
}
