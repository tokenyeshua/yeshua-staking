use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("Tier solicitado no existe.")]
    InvalidTier,
}
