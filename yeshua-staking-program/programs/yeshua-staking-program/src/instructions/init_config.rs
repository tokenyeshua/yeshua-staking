use crate::{constants::TRANSFER_HOOK_PUBKEY, state::*};

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken, token_2022::{Token2022}, token_interface::{Mint, TokenAccount},
};
use anchor_spl::token_2022::spl_token_2022::extension::{
    ExtensionType, StateWithExtensions, BaseStateWithExtensions,                                                                                                             
    transfer_hook::TransferHook, // <-- Importante  
};
use anchor_spl::token_2022::spl_token_2022::state::Mint as mint_state;
use crate::errors::ErrorCode;
use crate::constants::ADMIN_PUBKEY;

pub const TIER_LIST: &[Tier] = &[
    Tier {
        id: 1,
        lock_period: 30 * 24 * 60 * 60, // 30 days
        apy: 27770,                     // 2.777% APY
    },
    Tier {
        id: 2,
        lock_period: 90 * 24 * 60 * 60, // 90 days
        apy: 36101,                     // 3.6101% APY
    },
    Tier {
        id: 3,
        lock_period: 180 * 24 * 60 * 60, // 180 days
        apy: 41655,                     // 4.1655% APY
    },
    Tier {
        id: 4,
        lock_period: 365 * 24 * 60 * 60, // 365 days
        apy: 49986,                     // 4.9986% APY (Absolute ceiling)
    },
];

pub fn init_config(ctx: Context<InitConfig>) -> Result<()> {
    let mint_account_info = ctx.accounts.yeshua_mint.to_account_info();
    let mint_data = mint_account_info.try_borrow_data()?;
    let mint_state = StateWithExtensions::<mint_state>::unpack(&mint_data)?;

    // Validar que no contenga freeze_authority si se requiere inmutabilidad total
    require!(
        mint_state.base.freeze_authority.is_none(),
        ErrorCode::FreezeAuthorityNotRevoked
    );

    // Iterar extensiones permitidas (whitelist)
    for extension_type in mint_state.get_extension_types()? {
        match extension_type {
            ExtensionType::MetadataPointer | ExtensionType::TokenMetadata => {
                // Extensiones permitidas
            }
            ExtensionType::TransferHook => {                                                                                                                                    
                    // 2. Extraer los datos específicos de la extensión TransferHook                                                                                                
                    let transfer_hook_data = mint_state.get_extension::<TransferHook>()?;                                                                                           
                                                                                                                                                                                    
                    // 3. Convertir el OptionalNonZeroPubkey a Option<Pubkey>                                                                                                       
                    let hook_program_id: Option<Pubkey> = Option::from(transfer_hook_data.program_id);                                                                              
                                                                                                                                                                                    
                    // 4. Comparar que coincida con el Transfer Hook de la whitelist                                                                                                
                    require!(
                        hook_program_id == Some(TRANSFER_HOOK_PUBKEY),
                        ErrorCode::InvalidTransferHook
                    );
                }
            _ => return Err(ErrorCode::UnsupportedMintExtension.into()),
        }
    }

    //1. Init staking config
    let staking_config = &mut ctx.accounts.staking_config;
    staking_config.admin = ctx.accounts.admin.key();
    staking_config.yeshua_mint = ctx.accounts.yeshua_mint.key();
    staking_config.staking_vault = ctx.accounts.staking_vault.key();
    staking_config.reward_vault = ctx.accounts.reward_vault.key();
    staking_config.early_unstake_penalty_pct = 5000;
    staking_config.cooldown_period = 7 * 24 * 60 * 60; // 7 days in seconds (604,800)
    staking_config.is_paused = false;
    staking_config.tier_list = TIER_LIST.to_vec();
    staking_config.bump = ctx.bumps.staking_config;
    Ok(())
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut, constraint = admin.key() == ADMIN_PUBKEY @ ErrorCode::UnauthorizedAdmin)]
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
