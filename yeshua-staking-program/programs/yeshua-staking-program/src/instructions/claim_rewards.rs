use crate::errors::ErrorCode;
use crate::state::*;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{Mint, TokenAccount},
};

pub fn claim_rewards<'info>(ctx: Context<'_, '_, '_, 'info, ClaimRewards<'info>>) -> Result<()> {
    require!(
        !ctx.accounts.staking_config.is_paused,
        ErrorCode::ProgramPaused
    );

    let current_time = Clock::get()?.unix_timestamp;

    // 1. Check if the position is active or inactive and enforce correct validations
    let stake_position = &mut ctx.accounts.stake_position;

    let pending_rewards = if stake_position.is_active {
        // Active position: must be past lock_end
        require!(
            current_time > stake_position.lock_end,
            ErrorCode::PositionStillLocked
        );

        // Find the tier's APY
        let tier_selected = ctx
            .accounts
            .staking_config
            .tier_list
            .iter()
            .find(|t| t.id == stake_position.tier)
            .ok_or(error!(ErrorCode::InvalidTier))?;

        // Calculate pending rewards
        stake_position.calculate_pending_rewards(current_time, tier_selected.apy)?
    } else {
        // Inactive position: no new rewards accumulate after unstake.
        // But we must ensure the cooldown period has elapsed.
        let elapsed = current_time
            .checked_sub(stake_position.unstake_requested_at)
            .ok_or(error!(ErrorCode::MathOverflow))?;

        require!(
            elapsed >= ctx.accounts.staking_config.cooldown_period,
            ErrorCode::CooldownNotElapsed
        );

        0
    };

    // Total rewards to claim is any previously accumulated + the new pending rewards
    let total_to_claim = stake_position
        .rewards_accumulated
        .checked_add(pending_rewards)
        .ok_or(error!(ErrorCode::MathOverflow))?;

    // If there's nothing to claim, we can just return early
    if total_to_claim == 0 {
        return Ok(());
    }

    // 4. Reset position's reward states
    stake_position.rewards_accumulated = 0;
    stake_position.last_claimed_at = std::cmp::min(current_time, stake_position.lock_end);

    // 5. Transfer rewards to investor
    let staking_config_bump = ctx.accounts.staking_config.bump;
    let signer_seeds: &[&[&[u8]]] = &[&[b"staking_config", &[staking_config_bump]]];

    crate::utils::invoke_transfer_checked_with_remaining_accounts(
        &ctx.accounts.token_program.to_account_info(),
        &ctx.accounts.reward_vault.to_account_info(),
        &ctx.accounts.yeshua_mint.to_account_info(),
        &ctx.accounts.investor_token_account.to_account_info(),
        &ctx.accounts.staking_config.to_account_info(),
        signer_seeds,
        total_to_claim,
        ctx.accounts.yeshua_mint.decimals,
        ctx.remaining_accounts,
    )?;

    Ok(())
}

#[derive(Accounts)]
pub struct ClaimRewards<'info> {
    #[account(mut)]
    pub investor: Signer<'info>,

    #[account(
        mut,
        associated_token::mint = yeshua_mint,
        associated_token::authority = investor,
        associated_token::token_program = token_program,
    )]
    pub investor_token_account: InterfaceAccount<'info, TokenAccount>,

    #[account(seeds = [b"staking_config"], bump = staking_config.bump)]
    pub staking_config: Account<'info, StakingConfig>,

    #[account(
        mut,
        token::mint = yeshua_mint,
        token::authority = staking_config,
        token::token_program = token_program,
        seeds = [b"reward_vault"],
        address = staking_config.reward_vault,
        bump
    )]
    pub reward_vault: InterfaceAccount<'info, TokenAccount>,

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

    #[account(address = staking_config.yeshua_mint @ ErrorCode::WrongYeshuaMint)]
    pub yeshua_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
