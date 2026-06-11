use anchor_lang::prelude::*;

// Cada tier
pub struct Tier {
    pub id: u8,
    pub lock_period: u8,
    pub apy: u8,
}
