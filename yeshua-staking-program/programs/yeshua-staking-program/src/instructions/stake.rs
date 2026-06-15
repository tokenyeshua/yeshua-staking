use crate::state::*;
use crate::errors::ErrorCode;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{Mint, TokenAccount},
};

pub fn stake(ctx: Context<Stake>, amount: u64, tier_id: u8) -> Result<()> {
    //1. Select tier
    let tier_selected = ctx.accounts.staking_config.tier_list.iter().find(|tier| tier.id == tier_id).ok_or(error!(ErrorCode::InvalidTier));

    //2. Init or increment user_position_counter
        
    //3. Create new position
    
    //4. Transfer tokens

    Ok(())
}

#[derive(Accounts)]
pub struct Stake<'info> {
    #[account(mut)]
    pub investor: Signer<'info>,
    #[account(mut, seeds = [b"staking_config"], bump )]
    pub staking_config: Account<'info, StakingConfig>,
    #[account(
        mut,
        associated_token::mint = yeshua_mint,
        associated_token::authority = staking_config,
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
        init_if_needed,
        payer = investor,
        space = UserPositionCounter::INIT_SPACE,
        seeds = [b"user_position_counter"],                                                                                                                                                         
        bump                                                                                                                                                                               
    )]                                                                                                                                                                                     
    pub user_position_counter: Account<'info, UserPositionCounter>,
    #[account(                                                                                                                                                                             
        init_if_needed,                                                                                                                                                                    
        payer = investor,
        space = StakePosition::INIT_SPACE,                                                                                                                                            
        seeds = [b"stake_position", investor.key().as_ref(), &user_position_counter.count.to_le_bytes()],                                                                                                                                                         
        bump                                                                                                                                                                               
    )]                                                                                                                                                                                     
    pub stake_position: Account<'info, StakePosition>,
    pub yeshua_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
