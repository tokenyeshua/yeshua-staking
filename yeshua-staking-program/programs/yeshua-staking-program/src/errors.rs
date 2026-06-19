use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("Tier solicitado no existe.")]
    InvalidTier,
    #[msg("Desbordamiento matemático en el contador.")]
    MathOverflow,
    #[msg("La posición ya se encuentra inactiva.")]
    PositionAlreadyInactive,
    #[msg("La posición sigue activa, requiere realizar unstake primero.")]
    PositionStillActive,
    #[msg("El periodo de cooldown de 7 días no ha finalizado.")]
    CooldownNotElapsed,
    #[msg("El programa de staking se encuentra pausado.")]
    ProgramPaused,
    #[msg("No autorizado para realizar esta acción.")]
    Unauthorized,
}
