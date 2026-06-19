use crate::state::*;

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{Mint, TokenAccount},
};

pub const TIER_LIST: &[Tier] = &[
    Tier {
        id: 1,
        lock_period: 30 * 24 * 60 * 60, // 30 días en segundos (2,592,000)
        apy: 5,
    },
    Tier {
        id: 2,
        lock_period: 90 * 24 * 60 * 60, // 90 días en segundos (7,776,000)
        apy: 8,
    },
    Tier {
        id: 3,
        lock_period: 180 * 24 * 60 * 60, // 180 días en segundos (15,552,000)
        apy: 10,
    },
    Tier {
        id: 4,
        lock_period: 365 * 24 * 60 * 60, // 365 días en segundos (31,536,000)
        apy: 12,
    },
];

pub fn init_config(ctx: Context<InitConfig>) -> Result<()> {
    //1. Init staking config
    let staking_config = &mut ctx.accounts.staking_config;
    staking_config.admin = ctx.accounts.admin.key();
    staking_config.yeshua_mint = ctx.accounts.yeshua_mint.key();
    staking_config.staking_vault = ctx.accounts.staking_vault.key();
    staking_config.early_unstake_penalty_pct = 5000;
    staking_config.cooldown_period = 7 * 24 * 60 * 60; // 7 días en segundos (604,800)
    staking_config.is_paused = false;
    staking_config.tier_list = TIER_LIST.to_vec();
    staking_config.bump = ctx.bumps.staking_config;
    Ok(())
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + StakingConfig::INIT_SPACE, seeds = [b"staking_config"], bump )]
    pub staking_config: Account<'info, StakingConfig>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = yeshua_mint,
        associated_token::authority = staking_config,
        associated_token::token_program = token_program,
    )]
    pub staking_vault: InterfaceAccount<'info, TokenAccount>,
    #[account(                                                                                                                                                                             
        init_if_needed,                                                                                                                                                                    
        payer = admin,                                                                                                                                                                     
        token::mint = yeshua_mint,                                                                                                                                                         
        token::authority = staking_config,                                                                                                                                                 
        token::token_program = token_program,                                                                                                                                              
        seeds = [b"reward_vault"],                                                                                                                                                         
        bump                                                                                                                                                                               
    )]                                                                                                                                                                                     
    pub reward_vault: InterfaceAccount<'info, TokenAccount>,
    pub yeshua_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
