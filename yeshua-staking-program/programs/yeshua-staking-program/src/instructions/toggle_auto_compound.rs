use crate::errors::ErrorCode;
use crate::state::*;
use anchor_lang::prelude::*;

pub fn toggle_auto_compound(ctx: Context<ToggleAutoCompound>, auto_compound: bool) -> Result<()> {
    require!(!ctx.accounts.staking_config.is_paused, ErrorCode::ProgramPaused);
    
    let stake_position = &mut ctx.accounts.stake_position;
    require!(stake_position.is_active, ErrorCode::PositionAlreadyInactive);
    
    stake_position.auto_compound = auto_compound;
    Ok(())
}

#[derive(Accounts)]
pub struct ToggleAutoCompound<'info> {
    #[account(mut)]
    pub investor: Signer<'info>,

    #[account(seeds = [b"staking_config"], bump = staking_config.bump)]
    pub staking_config: Account<'info, StakingConfig>,

    #[account(
        seeds = [b"user_position_counter", investor.key().as_ref()],
        bump
    )]
    pub user_position_counter: Account<'info, UserPositionCounter>,

    #[account(
        mut,
        has_one = investor,
        seeds = [b"stake_position", investor.key().as_ref(), &stake_position.index.to_le_bytes()],
        bump,
        constraint = stake_position.index < user_position_counter.count
    )]
    pub stake_position: Account<'info, StakePosition>,
}
