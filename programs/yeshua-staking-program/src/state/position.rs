use anchor_lang::prelude::*;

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
    pub last_claimed_at: i64,
    pub unstake_requested_at: i64,
    pub index: u32,
    pub auto_compound: bool,
}

impl StakePosition {
    pub fn calculate_pending_rewards(&self, current_time: i64, apy: u16) -> Result<u64> {
        let calculation_end_time = std::cmp::min(current_time, self.lock_end);
        let elapsed_time = if calculation_end_time > self.last_claimed_at {
            calculation_end_time.checked_sub(self.last_claimed_at).unwrap_or(0) as u64
        } else {
            0
        };

        if elapsed_time == 0 {
            return Ok(0);
        }

        let numerator = (self.amount as u128)
            .checked_mul(apy as u128).ok_or(error!(crate::errors::ErrorCode::MathOverflow))?
            .checked_mul(elapsed_time as u128).ok_or(error!(crate::errors::ErrorCode::MathOverflow))?;

        let denominator = 31536000000000u128; // 365 * 24 * 3600 * 1000000 (precisión de 4 decimales)

        let pending = numerator
            .checked_div(denominator)
            .ok_or(error!(crate::errors::ErrorCode::MathOverflow))? as u64;

        Ok(pending)
    }
}

// Se crea una sola vez por usuario
#[account]
#[derive(InitSpace)]
pub struct UserPositionCounter {
    pub count: u32,
}
