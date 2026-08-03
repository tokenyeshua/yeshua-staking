use crate::errors::ErrorCode;
use crate::state::*;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{self, Mint, TokenAccount, TransferChecked},
};

pub fn withdraw(ctx: Context<Withdraw>) -> Result<()> {
    require!(
        !ctx.accounts.staking_config.is_paused,
        ErrorCode::ProgramPaused
    );

    let current_time = Clock::get()?.unix_timestamp;
    let stake_position = &ctx.accounts.stake_position;

    // 1. Verify that the position is inactive (unstake has been requested)
    require!(!stake_position.is_active, ErrorCode::PositionStillActive);

    // 2. Verify that the cooldown period has passed
    let elapsed = current_time
        .checked_sub(stake_position.unstake_requested_at)
        .ok_or(error!(ErrorCode::MathOverflow))?;

    require!(
        elapsed >= ctx.accounts.staking_config.cooldown_period,
        ErrorCode::CooldownNotElapsed
    );

    let staking_config_bump = ctx.accounts.staking_config.bump;
    let signer_seeds: &[&[&[u8]]] = &[&[b"staking_config", &[staking_config_bump]]];

    // 3. Transfer principal amount from staking_vault to investor
    let transfer_principal_accounts = TransferChecked {
        from: ctx.accounts.staking_vault.to_account_info(),
        mint: ctx.accounts.yeshua_mint.to_account_info(),
        to: ctx.accounts.investor_token_account.to_account_info(),
        authority: ctx.accounts.staking_config.to_account_info(),
    };
    let cpi_program = ctx.accounts.token_program.to_account_info();
    let cpi_ctx_principal = CpiContext::new_with_signer(
        cpi_program.clone(),
        transfer_principal_accounts,
        signer_seeds,
    );
    token_interface::transfer_checked(
        cpi_ctx_principal,
        stake_position.amount,
        ctx.accounts.yeshua_mint.decimals,
    )?;

    // 4. Transfer accumulated rewards from reward_vault to investor if any (with safe check for principal protection)
    if stake_position.rewards_accumulated > 0 {
        let reward_vault_balance = ctx.accounts.reward_vault.amount;
        let rewards_to_transfer =
            std::cmp::min(stake_position.rewards_accumulated, reward_vault_balance);

        if rewards_to_transfer < stake_position.rewards_accumulated {
            msg!(
                "WARNING: Reward vault is underfunded! Requested rewards: {}, paid: {}",
                stake_position.rewards_accumulated,
                rewards_to_transfer
            );
        }

        if rewards_to_transfer > 0 {
            let transfer_rewards_accounts = TransferChecked {
                from: ctx.accounts.reward_vault.to_account_info(),
                mint: ctx.accounts.yeshua_mint.to_account_info(),
                to: ctx.accounts.investor_token_account.to_account_info(),
                authority: ctx.accounts.staking_config.to_account_info(),
            };
            let cpi_ctx_rewards =
                CpiContext::new_with_signer(cpi_program, transfer_rewards_accounts, signer_seeds);
            token_interface::transfer_checked(
                cpi_ctx_rewards,
                rewards_to_transfer,
                ctx.accounts.yeshua_mint.decimals,
            )?;
        }
    }

    Ok(())
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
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
        close = investor,
        constraint = stake_position.index < user_position_counter.count
    )]
    pub stake_position: Account<'info, StakePosition>,
    #[account(address = staking_config.yeshua_mint @ ErrorCode::WrongYeshuaMint)]
    pub yeshua_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
