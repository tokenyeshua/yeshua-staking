use crate::state::*;

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{Mint, TokenAccount},
};

pub fn init_config(ctx: Context<InitConfig>) -> Result<()> {
    //1. Init staking config
    let staking_config = &mut ctx.accounts.staking_config;
    staking_config.admin = ctx.accounts.admin.key();
    staking_config.yeshua_mint = ctx.accounts.yeshua_mint.key();
    staking_config.staking_vault = ctx.accounts.staking_vault.key();
    staking_config.early_unstake_penalty_pct = 5000;
    staking_config.cooldown_period = 604800;
    staking_config.is_paused = false;

    Ok(())
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + StakingConfig::INIT_SPACE, seeds = [b"staking-config"], bump )]
    pub staking_config: Account<'info, StakingConfig>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = yeshua_mint,
        associated_token::authority = staking_config,
    )]
    pub staking_vault: InterfaceAccount<'info, TokenAccount>,
    pub yeshua_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
