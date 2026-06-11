pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;
use instructions::*;
use state::*;

declare_id!("EzM882qdtv2yhFAqvjDMGVdLmjdk9jXJqG1hKgZ45Ke5");

#[program]
pub mod yeshua_staking_program {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>) -> Result<()> {
        instructions::init_config(ctx)
    }
}
