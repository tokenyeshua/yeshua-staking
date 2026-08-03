use crate::state::*;
use crate::errors::ErrorCode;
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{self, Mint, TokenAccount, TransferChecked},
};

pub fn stake(ctx: Context<Stake>, amount: u64, tier_id: u8) -> Result<()> {
    require!(!ctx.accounts.staking_config.is_paused, ErrorCode::ProgramPaused);

    //1. Select tier
    let tier_selected = ctx.accounts.staking_config.tier_list.iter().find(|tier| tier.id == tier_id).ok_or(error!(ErrorCode::InvalidTier))?;

    //2. Init or increment user_position_counter
    let counter = &mut ctx.accounts.user_position_counter;
    let current_index = counter.count;
    counter.count = counter.count.checked_add(1).ok_or(error!(ErrorCode::MathOverflow))?;
    //3. Create new position
    let clock = Clock::get()?;
    let timestamp = clock.unix_timestamp;

    let stake_position = &mut ctx.accounts.stake_position;
    stake_position.investor = ctx.accounts.investor.key();
    stake_position.amount = amount;
    stake_position.is_active = true;
    stake_position.lock_start = timestamp;
    stake_position.lock_end = timestamp
        .checked_add(tier_selected.lock_period as i64)
        .ok_or(error!(ErrorCode::MathOverflow))?;
    stake_position.rewards_accumulated = 0;
    stake_position.tier = tier_selected.id;
    stake_position.last_claimed_at = timestamp;
    stake_position.unstake_requested_at = 0;
    stake_position.index = current_index;
    stake_position.auto_compound = false;

    //4. Transfer tokens
    let transfer_accounts = TransferChecked {
        from: ctx.accounts.investor_token_account.to_account_info(),
        mint: ctx.accounts.yeshua_mint.to_account_info(),
        to: ctx.accounts.staking_vault.to_account_info(),
        authority: ctx.accounts.investor.to_account_info(),
    };

    let cpi_program = ctx.accounts.token_program.to_account_info();

    let cpi_ctx = CpiContext::new(cpi_program, transfer_accounts);
    
    token_interface::transfer_checked(cpi_ctx, amount, ctx.accounts.yeshua_mint.decimals)?;

    Ok(())
}

#[derive(Accounts)]
pub struct Stake<'info> {
    #[account(mut)]
    pub investor: Signer<'info>,
    #[account(
        mut,
        associated_token::mint = yeshua_mint,
        associated_token::authority = investor,
        associated_token::token_program = token_program,
    )]
    pub investor_token_account: InterfaceAccount<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"staking_config"],
        bump,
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
        init_if_needed,
        payer = investor,
        space = 8 + UserPositionCounter::INIT_SPACE,
        seeds = [b"user_position_counter", investor.key().as_ref()],                                                                                                                                                         
        bump                                                                                                                                                                               
    )]                                                                                                                                                                                     
    pub user_position_counter: Account<'info, UserPositionCounter>,
    #[account(                                                                                                                                                                             
        init_if_needed,                                                                                                                                                                    
        payer = investor,
        space = 8 + StakePosition::INIT_SPACE,                                                                                                                                            
        seeds = [b"stake_position", investor.key().as_ref(), &user_position_counter.count.to_le_bytes()],                                                                                                                                                         
        bump                                                                                                                                                                               
    )]                                                                                                                                                                                     
    pub stake_position: Account<'info, StakePosition>,
    #[account(address = staking_config.yeshua_mint @ ErrorCode::WrongYeshuaMint)]
    pub yeshua_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
