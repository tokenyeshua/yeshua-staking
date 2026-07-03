use super::tier::*;
use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct StakingConfig {
    pub admin: Pubkey, // Wallet / Multisig con autoridad para modificar la configuración
    pub yeshua_mint: Pubkey, // Mint del token $YESHUA
    pub staking_vault: Pubkey, // Bóveda PDA que almacena los tokens en custodia
    pub early_unstake_penalty_pct: u16, // Penalización por salida temprana en base points (ej: 5000 para 50%)
    pub cooldown_period: i64,           // Periodo de cooldown en segundos (ej: 7 días = 604800)
    pub is_paused: bool,                // Interruptor de emergencia (circuit breaker)
    #[max_len(4)]
    pub tier_list: Vec<Tier>,
    pub bump: u8,
}
