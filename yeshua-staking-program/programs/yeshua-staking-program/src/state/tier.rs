use anchor_lang::prelude::*;

#[derive(Clone, Copy, AnchorSerialize, AnchorDeserialize, InitSpace)]
pub struct Tier {
    pub id: u8,
    pub lock_period: u64,
    pub apy: u16,
}
