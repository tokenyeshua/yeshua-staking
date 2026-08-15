use crate::errors::ErrorCode;
use crate::state::*;
use anchor_lang::prelude::*;

pub fn unstake(ctx: Context<Unstake>) -> Result<()> {
    require!(
        !ctx.accounts.staking_config.is_paused,
        ErrorCode::ProgramPaused
    );

    let current_time = Clock::get()?.unix_timestamp;
    let stake_position = &mut ctx.accounts.stake_position;

    // 1. Verify that the position is active
    require!(stake_position.is_active, ErrorCode::PositionAlreadyInactive);

    // 2. Find the tier's APY
    let tier_selected = ctx
        .accounts
        .staking_config
        .tier_list
        .iter()
        .find(|t| t.id == stake_position.tier)
        .ok_or(error!(ErrorCode::InvalidTier))?;

    // 3. Calculate pending rewards
    let pending_rewards =
        stake_position.calculate_pending_rewards(current_time, tier_selected.apy)?;

    // 4. Update rewards and apply early unstake penalty if applicable
    let total_rewards = stake_position
        .rewards_accumulated
        .checked_add(pending_rewards)
        .ok_or(error!(ErrorCode::MathOverflow))?;

    if current_time < stake_position.lock_end {
        // Early Unstake: Apply early_unstake_penalty_pct (in Basis Points, e.g. 5000 = 50%)
        let penalty_pct = ctx.accounts.staking_config.early_unstake_penalty_pct as u128;
        let penalty = (total_rewards as u128)
            .checked_mul(penalty_pct)
            .ok_or(error!(ErrorCode::MathOverflow))?
            .checked_div(10000)
            .ok_or(error!(ErrorCode::MathOverflow))? as u64;

        let remaining_rewards = total_rewards
            .checked_sub(penalty)
            .ok_or(error!(ErrorCode::MathOverflow))?;

        stake_position.rewards_accumulated = remaining_rewards;
    } else {
        // Normal Unstake: Full rewards
        stake_position.rewards_accumulated = total_rewards;
    }

    // 5. Deactivate position and start cooldown
    stake_position.is_active = false;
    stake_position.unstake_requested_at = current_time;
    stake_position.last_claimed_at = std::cmp::min(current_time, stake_position.lock_end);

    Ok(())
}

#[derive(Accounts)]
pub struct Unstake<'info> {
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

    pub system_program: Program<'info, System>,
}
