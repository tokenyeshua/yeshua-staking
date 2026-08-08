use crate::errors::ErrorCode;
use crate::state::*;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{Mint, TokenAccount},
};

pub fn compound<'info>(ctx: Context<'_, '_, '_, 'info, Compound<'info>>) -> Result<()> {
    require!(
        !ctx.accounts.staking_config.is_paused,
        ErrorCode::ProgramPaused
    );

    let current_time = Clock::get()?.unix_timestamp;
    let stake_position = &mut ctx.accounts.stake_position;
    require!(stake_position.is_active, ErrorCode::PositionAlreadyInactive);
    require!(
        stake_position.auto_compound,
        ErrorCode::PositionCompoundInactive
    );

    require!(
        current_time > stake_position.lock_end,
        ErrorCode::PositionStillLocked
    );

    // 1. Get tier APY
    let tier_selected = ctx
        .accounts
        .staking_config
        .tier_list
        .iter()
        .find(|t| t.id == stake_position.tier)
        .ok_or(error!(ErrorCode::InvalidTier))?;

    // 2. Calculate accumulated rewards
    let pending_rewards =
        stake_position.calculate_pending_rewards(current_time, tier_selected.apy)?;
    let total_to_compound = stake_position
        .rewards_accumulated
        .checked_add(pending_rewards)
        .ok_or(error!(ErrorCode::MathOverflow))?;

    if total_to_compound == 0 {
        return Ok(());
    }

    // 3. Modify position (add rewards to principal and reset accumulator)
    stake_position.amount = stake_position
        .amount
        .checked_add(total_to_compound)
        .ok_or(error!(ErrorCode::MathOverflow))?;

    stake_position.rewards_accumulated = 0;
    stake_position.last_claimed_at = std::cmp::min(current_time, stake_position.lock_end);

    // 4. Transfer reward tokens from reward_vault to staking_vault
    let staking_config_bump = ctx.accounts.staking_config.bump;
    let signer_seeds: &[&[&[u8]]] = &[&[b"staking_config", &[staking_config_bump]]];

    crate::utils::invoke_transfer_checked_with_remaining_accounts(
        &ctx.accounts.token_program.to_account_info(),
        &ctx.accounts.reward_vault.to_account_info(),
        &ctx.accounts.yeshua_mint.to_account_info(),
        &ctx.accounts.staking_vault.to_account_info(),
        &ctx.accounts.staking_config.to_account_info(),
        signer_seeds,
        total_to_compound,
        ctx.accounts.yeshua_mint.decimals,
        ctx.remaining_accounts,
    )?;

    Ok(())
}

#[derive(Accounts)]
pub struct Compound<'info> {
    #[account(mut)]
    pub investor: Signer<'info>, // Investor always signs and pays transaction fee

    #[account(
        seeds = [b"staking_config"], bump = staking_config.bump, 
        has_one = yeshua_mint @ ErrorCode::WrongYeshuaMint,
        has_one = staking_vault @ ErrorCode::UnauthorizedStakingVault,
    )]
    pub staking_config: Account<'info, StakingConfig>,

    #[account(
        mut,
        associated_token::mint = yeshua_mint,
        associated_token::authority = staking_config,
        associated_token::token_program = token_program,
        address = staking_config.staking_vault @ ErrorCode::UnauthorizedStakingVault,
    )]
    pub staking_vault: InterfaceAccount<'info, TokenAccount>,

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
