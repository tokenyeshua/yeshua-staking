use anchor_lang::prelude::*;
use anchor_spl::token_2022::{self, TransferChecked};

pub fn invoke_transfer_checked<'info>(
    token_program: &AccountInfo<'info>,
    from: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    signers_seeds: &[&[&[u8]]],
    amount: u64,
    decimals: u8,
) -> Result<()> {
    let cpi_accounts = TransferChecked {
        from: from.clone(),
        mint: mint.clone(),
        to: to.clone(),
        authority: authority.clone(),
    };

    let cpi_ctx = if signers_seeds.is_empty() {
        CpiContext::new(token_program.clone(), cpi_accounts)
    } else {
        CpiContext::new_with_signer(token_program.clone(), cpi_accounts, signers_seeds)
    };

    token_2022::transfer_checked(cpi_ctx, amount, decimals)?;
    Ok(())
}
