import { Account } from '@aptos-labs/ts-sdk';

export function generateCryptographicIdentity(providedWalletAddress?: string): {
  did: string;
  walletAddress: string;
} {
  let address: string;

  // valid 64-hex aptos address diya hai toh wahi use karo, warna naya generate karo
  if (providedWalletAddress && /^0x[a-fA-F0-9]{64}$/.test(providedWalletAddress)) {
    address = providedWalletAddress.toLowerCase();
  } else {
    const account = Account.generate();
    address = account.accountAddress.toString().toLowerCase();
  }

  const did = `did:authentra:aptos:${address}`;

  return {
    did,
    walletAddress: address,
  };
}

export function formatDidForDisplay(did: string): string {
  if (!did) return '';
  if (did.length <= 24) return did;
  return `${did.substring(0, 20)}...${did.substring(did.length - 6)}`;
}
