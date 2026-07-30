use crate::errors::ErrorCode;
use crate::state::*;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{self, Mint, TokenAccount, TransferChecked},
};

pub fn compound(ctx: Context<Compound>) -> Result<()> {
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

    // 1. Obtener APY del tier
    let tier_selected = ctx
        .accounts
        .staking_config
        .tier_list
        .iter()
        .find(|t| t.id == stake_position.tier)
        .ok_or(error!(ErrorCode::InvalidTier))?;

    // 2. Calcular rewards acumulados
    let pending_rewards =
        stake_position.calculate_pending_rewards(current_time, tier_selected.apy)?;
    let total_to_compound = stake_position
        .rewards_accumulated
        .checked_add(pending_rewards)
        .ok_or(error!(ErrorCode::MathOverflow))?;

    if total_to_compound == 0 {
        return Ok(());
    }

    // 3. Modificar la posición (sumar rewards al principal y resetear acumulador)
    stake_position.amount = stake_position
        .amount
        .checked_add(total_to_compound)
        .ok_or(error!(ErrorCode::MathOverflow))?;
    stake_position.rewards_accumulated = 0;
    stake_position.last_claimed_at = std::cmp::min(current_time, stake_position.lock_end);

    // 4. Transferir tokens de recompensa del reward_vault al staking_vault
    let transfer_accounts = TransferChecked {
        from: ctx.accounts.reward_vault.to_account_info(),
        mint: ctx.accounts.yeshua_mint.to_account_info(),
        to: ctx.accounts.staking_vault.to_account_info(),
        authority: ctx.accounts.staking_config.to_account_info(),
    };
    let cpi_program = ctx.accounts.token_program.to_account_info();

    let staking_config_bump = ctx.accounts.staking_config.bump;
    let signer_seeds: &[&[&[u8]]] = &[&[b"staking_config", &[staking_config_bump]]];

    let cpi_ctx = CpiContext::new_with_signer(cpi_program, transfer_accounts, signer_seeds);
    token_interface::transfer_checked(
        cpi_ctx,
        total_to_compound,
        ctx.accounts.yeshua_mint.decimals,
    )?;

    Ok(())
}

#[derive(Accounts)]
pub struct Compound<'info> {
    #[account(mut)]
    pub investor: Signer<'info>, // El inversor siempre firma y paga la transacción

    #[account(seeds = [b"staking_config"], bump = staking_config.bump)]
    pub staking_config: Account<'info, StakingConfig>,

    #[account(
        mut,
        associated_token::mint = yeshua_mint,
        associated_token::authority = staking_config,
        associated_token::token_program = token_program,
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
        constraint = stake_position.index < user_position_counter.count
    )]
    pub stake_position: Account<'info, StakePosition>,

    pub yeshua_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
