use anchor_lang::prelude::*;
use anchor_spl::token_2022::spl_token_2022;

pub fn invoke_transfer_checked_with_remaining_accounts<'info>(
    token_program: &AccountInfo<'info>,
    from: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    signers_seeds: &[&[&[u8]]],
    amount: u64,
    decimals: u8,
    remaining_accounts: &[AccountInfo<'info>],
) -> Result<()> {
    // 1. Build the transfer checked instruction using spl-token-2022
    let mut instruction = spl_token_2022::instruction::transfer_checked(
        token_program.key,
        from.key,
        mint.key,
        to.key,
        authority.key,
        &[authority.key], // standard authority is a signer
        amount,
        decimals,
    )?;

    // 2. Append the remaining accounts (transfer hook program ID, extra accounts, etc.)
    for account in remaining_accounts.iter() {
        instruction.accounts.push(AccountMeta {
            pubkey: *account.key,
            is_signer: account.is_signer,
            is_writable: account.is_writable,
        });
    }

    // 3. Assemble all AccountInfos for invoke/invoke_signed
    let mut account_infos = vec![
        from.clone(),
        mint.clone(),
        to.clone(),
        authority.clone(),
        token_program.clone(),
    ];
    account_infos.extend(remaining_accounts.iter().cloned());

    // 4. Execute the invocation
    if signers_seeds.is_empty() {
        anchor_lang::solana_program::program::invoke(&instruction, &account_infos)?;
    } else {
        anchor_lang::solana_program::program::invoke_signed(&instruction, &account_infos, signers_seeds)?;
    }

    Ok(())
}
