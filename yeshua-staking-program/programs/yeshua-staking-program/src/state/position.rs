use anchor_lang::prelude::*;

// Se crea por cada posicion que abra el usuario
#[account]
#[derive(InitSpace)]
pub struct StakePosition {
    pub investor: Pubkey,
    pub amount: u64,
    pub lock_start: i64,
    pub lock_end: i64,
    pub tier: u8,
    pub rewards_accumulated: u64,
    pub is_active: bool,
}

// Se crea una sola vez por usuario
#[account]
#[derive(InitSpace)]
pub struct UserPositionCounter {
    pub count: u32,
}
